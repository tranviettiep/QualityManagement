from __future__ import annotations

from collections import defaultdict
import csv
from dataclasses import dataclass
import gzip
import io
import json
from pathlib import Path
import re
from typing import Any
import urllib.parse
import urllib.request

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import MaterialCatalogOverride, Product

DATA_DIR = Path(__file__).resolve().parent.parent / "data" / "vico_materials"

VICO_GSHEET_ID = "1IcZfCBDyr1oQjFc1bkEJ_0ZdO2imQ114SVj0KYR5u4c"
VICO_GSHEET_NAME = "NCCN-Vật liệu - Mác thép"

STD_PRIORITY = {
    "NOI_BO": 0,
    "TCVN": 1,
    "JIS": 2,
    "ASTM": 3,
    "AISI": 4,
    "SAE": 5,
    "DIN": 6,
    "EN": 7,
    "GOST": 8,
    "GB": 9,
    "ISO": 10,
}

ELEMENT_ALIASES = {
    "C": "C",
    "SI": "Si",
    "MN": "Mn",
    "P": "P",
    "S": "S",
    "CR": "Cr",
    "CROM": "Cr",
    "NI": "Ni",
    "MO": "Mo",
    "CU": "Cu",
    "V": "V",
    "W": "W",
    "AL": "Al",
    "TI": "Ti",
    "T": "Ti",
    "NB": "Nb",
    "B": "B",
    "MG": "Mg",
    "CO": "Co",
    "N": "N",
    "ZR": "Zr",
    "ZIRCON": "Zr",
    "CA": "Ca",
    "SN": "Sn",
    "PB": "Pb",
}


def normalize_material_code(text: str | None) -> str:
    if not text:
        return ""
    return re.sub(r"[^A-Z0-9]", "", text.upper())


def extract_nccn_subgroup_name(raw_subgroup: str | None) -> str:
    base = (raw_subgroup or "").split("[")[0].strip()
    return base if base else "Khác / Chưa phân nhóm"


def build_chem_mech_previews(
    chem_list: list[dict[str, Any]],
    mech_list: list[dict[str, Any]],
) -> tuple[str, str]:
    c_parts: list[str] = []
    for c in chem_list[:6]:
        el = str(c.get("element") or "").strip()
        if not el:
            continue
        cmin = c.get("c_min")
        cmax = c.get("c_max")
        capr = c.get("c_approx")
        if cmin is not None and cmax is not None:
            c_parts.append(f"{el}: {cmin:g}-{cmax:g}" if cmin != cmax else f"{el}: {cmin:g}")
        elif cmax is not None:
            c_parts.append(f"{el}: ≤{cmax:g}")
        elif cmin is not None:
            c_parts.append(f"{el}: ≥{cmin:g}")
        elif capr is not None:
            c_parts.append(f"{el}: ~{capr:g}")

    m_parts: list[str] = []
    if mech_list:
        m0 = mech_list[0]
        ymin, ymax = m0.get("y_min"), m0.get("y_max")
        tmin, tmax = m0.get("t_min"), m0.get("t_max")
        emin = m0.get("e_min")
        imin = m0.get("i_min")
        hard = str(m0.get("hardness") or "").strip()
        if ymin is not None or ymax is not None:
            v = (
                f"{ymin:g}-{ymax:g}"
                if (ymin is not None and ymax is not None)
                else f"≥{ymin:g}"
                if ymin is not None
                else f"≤{ymax:g}"
            )
            m_parts.append(f"Re: {v} MPa")
        if tmin is not None or tmax is not None:
            v = (
                f"{tmin:g}-{tmax:g}"
                if (tmin is not None and tmax is not None)
                else f"≥{tmin:g}"
                if tmin is not None
                else f"≤{tmax:g}"
            )
            m_parts.append(f"Rm: {v} MPa")
        if emin is not None:
            m_parts.append(f"A: ≥{emin:g}%")
        if imin is not None:
            m_parts.append(f"KV: ≥{imin:g}J")
        if hard:
            m_parts.append(f"Độ cứng: {hard}")

    return " | ".join(c_parts), " | ".join(m_parts)


def parse_free_text_chem(raw_text: str | None) -> list[dict[str, Any]]:
    if not raw_text:
        return []
    clean = (
        str(raw_text)
        .replace(",", ".")
        .replace("÷", "-")
        .replace("~", "≈")
    )
    results: list[dict[str, Any]] = []
    seen: set[str] = set()
    pattern = re.compile(
        r"(?:^|[\s;|(/])(?:(P\s*[.+]\s*S|S\s*[.+]\s*P|PS)|([A-Za-z]+))\s*(?:từ|=|:)?\s*([<>≤≥≈]?\s*\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?)\s*%?"
    )
    for m in pattern.finditer(clean):
        ps_comb, el_raw, val_raw = m.group(1), m.group(2), m.group(3)
        val_str = re.sub(r"\s+", "", val_raw)
        cmin: float | None = None
        cmax: float | None = None
        if "-" in val_str:
            parts = re.sub(r"^[<>≤≥≈]+", "", val_str).split("-", 1)
            try:
                cmin = float(parts[0])
                cmax = float(parts[1])
            except ValueError:
                continue
        elif val_str.startswith(("<", "≤")):
            try:
                cmax = float(re.sub(r"^[<≤]+", "", val_str))
            except ValueError:
                continue
        elif val_str.startswith((">", "≥")):
            try:
                cmin = float(re.sub(r"^[>≥]+", "", val_str))
            except ValueError:
                continue
        else:
            try:
                v = float(re.sub(r"^[≈]+", "", val_str))
                cmin, cmax = v, v
            except ValueError:
                continue

        if ps_comb:
            for e in ("P", "S"):
                if e not in seen:
                    seen.add(e)
                    results.append(
                        {
                            "element": e,
                            "c_min": cmin,
                            "c_max": cmax,
                            "c_approx": None,
                            "internal_min": cmin,
                            "internal_max": cmax,
                            "c_text": "",
                        }
                    )
        elif el_raw:
            std_el = ELEMENT_ALIASES.get(el_raw.upper())
            if std_el and std_el not in seen:
                seen.add(std_el)
                results.append(
                    {
                        "element": std_el,
                        "c_min": cmin,
                        "c_max": cmax,
                        "c_approx": None,
                        "internal_min": cmin,
                        "internal_max": cmax,
                        "c_text": "",
                    }
                )
    return results


@dataclass
class _BaseMaterialStore:
    standards: list[dict[str, Any]]
    steel_groups: list[dict[str, Any]]
    common_elements: list[str]
    grp_map: dict[int, str]
    std_country_map: dict[str, str]
    materials: list[dict[str, Any]]
    mat_by_vk: dict[int, dict[str, Any]]
    chem_by_vk: dict[int, list[list[Any]]]
    mech_by_vk: dict[int, list[list[Any]]]
    desc_by_vk: dict[int, list[str]]
    vk_to_crt: dict[int, list[int]]
    crt_to_vk: dict[int, list[int]]


_STORE_SINGLETON: _BaseMaterialStore | None = None


def _load_gz_json(path: Path) -> Any:
    with gzip.open(path, "rt", encoding="utf-8") as f:
        return json.load(f)


def _get_base_store() -> _BaseMaterialStore:
    global _STORE_SINGLETON
    if _STORE_SINGLETON is not None:
        return _STORE_SINGLETON

    with (DATA_DIR / "meta.json").open("r", encoding="utf-8") as f:
        meta = json.load(f)

    raw_mats: list[list[Any]] = _load_gz_json(DATA_DIR / "materials.json.gz")
    raw_chem: dict[str, list[list[Any]]] = _load_gz_json(DATA_DIR / "chem.json.gz")
    raw_mech: dict[str, list[list[Any]]] = _load_gz_json(DATA_DIR / "mech.json.gz")
    raw_crt: dict[str, dict[str, list[int]]] = _load_gz_json(DATA_DIR / "crt.json.gz")
    raw_desc: dict[str, list[str]] = _load_gz_json(DATA_DIR / "desc.json.gz")

    grp_map: dict[int, str] = {
        int(g["grp_code"]): str(g["grp_desc_vi"]) for g in meta.get("steel_groups", [])
    }
    std_country_map: dict[str, str] = {
        str(s["standard"]): str(s["country"]) for s in meta.get("standards", [])
    }

    chem_by_vk = {int(k): v for k, v in raw_chem.items()}
    mech_by_vk = {int(k): v for k, v in raw_mech.items()}
    desc_by_vk = {int(k): v for k, v in raw_desc.items()}
    vk_to_crt = {int(k): [int(x) for x in v] for k, v in raw_crt.get("vk_to_crt", {}).items()}
    crt_to_vk = {int(k): [int(x) for x in v] for k, v in raw_crt.get("crt_to_vk", {}).items()}

    materials: list[dict[str, Any]] = []
    mat_by_vk: dict[int, dict[str, Any]] = {}
    for r in raw_mats:
        vk = int(r[0])
        std = str(r[3] or "")
        grp_code = int(r[4]) if r[4] is not None else 6
        d_arr = desc_by_vk.get(vk) or ["", "", "", "", "", ""]
        obj = {
            "vk_key": vk,
            "material": str(r[1] or ""),
            "material_norm": str(r[2] or normalize_material_code(str(r[1] or ""))),
            "standard": std,
            "country": std_country_map.get(std, ""),
            "grp_code": grp_code,
            "grp_desc_vi": grp_map.get(grp_code, ""),
            "subgroup": str(r[5] or ""),
            "chem_preview": str(r[6] or ""),
            "mech_preview": str(r[7] or ""),
            "is_internal": int(r[8] or 0),
            "internal_code": str(r[9] or ""),
            "application": d_arr[2] if len(d_arr) > 2 else "",
            "casting_notes": d_arr[5] if len(d_arr) > 5 else "",
        }
        materials.append(obj)
        mat_by_vk[vk] = obj

    _STORE_SINGLETON = _BaseMaterialStore(
        standards=meta.get("standards", []),
        steel_groups=meta.get("steel_groups", []),
        common_elements=meta.get("common_elements", []),
        grp_map=grp_map,
        std_country_map=std_country_map,
        materials=materials,
        mat_by_vk=mat_by_vk,
        chem_by_vk=chem_by_vk,
        mech_by_vk=mech_by_vk,
        desc_by_vk=desc_by_vk,
        vk_to_crt=vk_to_crt,
        crt_to_vk=crt_to_vk,
    )
    return _STORE_SINGLETON


@dataclass
class _EffectiveMaterialView:
    store: _BaseMaterialStore
    materials: list[dict[str, Any]]
    mat_by_vk: dict[int, dict[str, Any]]
    chem_overrides: dict[int, list[list[Any]]]
    mech_overrides: dict[int, list[list[Any]]]
    desc_overrides: dict[int, list[str]]
    vk_to_crt_overrides: dict[int, list[int]]
    extra_crt_members: dict[int, set[int]]
    deleted_vks: set[int]
    qms_counts_by_norm: dict[str, tuple[int, str]]

    def get_chem(self, vk: int) -> list[list[Any]]:
        if vk in self.chem_overrides:
            return self.chem_overrides[vk]
        return self.store.chem_by_vk.get(vk, [])

    def get_mech(self, vk: int) -> list[list[Any]]:
        if vk in self.mech_overrides:
            return self.mech_overrides[vk]
        return self.store.mech_by_vk.get(vk, [])

    def get_desc(self, vk: int) -> list[str]:
        if vk in self.desc_overrides:
            return self.desc_overrides[vk]
        return self.store.desc_by_vk.get(vk, ["", "", "", "", "", ""])

    def get_crt_nums(self, vk: int) -> list[int]:
        if vk in self.vk_to_crt_overrides:
            return self.vk_to_crt_overrides[vk]
        return self.store.vk_to_crt.get(vk, [])

    def get_crt_vks(self, crt_num: int) -> list[int]:
        base = self.store.crt_to_vk.get(crt_num, [])
        extra = self.extra_crt_members.get(crt_num)
        if not extra and not self.deleted_vks:
            return base
        merged = [v for v in base if v not in self.deleted_vks]
        if extra:
            for v in extra:
                if v not in self.deleted_vks and v not in merged:
                    merged.append(v)
        return merged

    def enrich_qms_link(self, item: dict[str, Any]) -> dict[str, Any]:
        norm = item.get("material_norm") or ""
        qms_hit = self.qms_counts_by_norm.get(norm) if norm else None
        out = dict(item)
        out["qms_product_count"] = qms_hit[0] if qms_hit else 0
        out["qms_matched_grade"] = qms_hit[1] if qms_hit else None
        return out


def _build_qms_grade_counts(db: Session) -> dict[str, tuple[int, str]]:
    rows = db.execute(
        select(Product.steel_grade, func.count(Product.id))
        .where(Product.approval_status == "APPROVED")
        .group_by(Product.steel_grade)
    ).all()
    by_norm: dict[str, tuple[int, str]] = {}
    for raw_grade, cnt in rows:
        g = (raw_grade or "").strip()
        norm = normalize_material_code(g)
        if not norm:
            continue
        prev = by_norm.get(norm)
        if prev is None:
            by_norm[norm] = (int(cnt), g)
        else:
            by_norm[norm] = (prev[0] + int(cnt), prev[1])
    return by_norm


def _build_effective_view(db: Session) -> _EffectiveMaterialView:
    store = _get_base_store()
    overrides = list(
        db.scalars(select(MaterialCatalogOverride).order_by(MaterialCatalogOverride.vk_key)).all()
    )
    qms_counts = _build_qms_grade_counts(db)

    if not overrides:
        return _EffectiveMaterialView(
            store=store,
            materials=store.materials,
            mat_by_vk=store.mat_by_vk,
            chem_overrides={},
            mech_overrides={},
            desc_overrides={},
            vk_to_crt_overrides={},
            extra_crt_members={},
            deleted_vks=set(),
            qms_counts_by_norm=qms_counts,
        )

    deleted_vks: set[int] = set()
    upserted_mats: dict[int, dict[str, Any]] = {}
    chem_overrides: dict[int, list[list[Any]]] = {}
    mech_overrides: dict[int, list[list[Any]]] = {}
    desc_overrides: dict[int, list[str]] = {}
    vk_to_crt_overrides: dict[int, list[int]] = {}
    extra_crt_members: dict[int, set[int]] = defaultdict(set)

    max_base_crt = max(store.crt_to_vk.keys(), default=100000)

    for ov in overrides:
        vk = int(ov.vk_key)
        if ov.is_deleted:
            deleted_vks.add(vk)
            continue
        p = ov.payload_json or {}
        chem_in = p.get("chem") or []
        mech_in = p.get("mech") or []
        c_prev, m_prev = build_chem_mech_previews(chem_in, mech_in)
        grp_code = int(p.get("grp_code") or 6)
        std = str(p.get("standard") or "NOI_BO").strip() or "NOI_BO"
        mat_name = str(p.get("material") or ov.material_name).strip()
        subgroup = str(p.get("subgroup") or "").strip()
        application = str(p.get("application") or "").strip()
        casting_notes = str(p.get("casting_notes") or "").strip()
        heat_treatment = str(p.get("heat_treatment") or "").strip()
        product_form = str(p.get("product_form") or "").strip()
        subgroup_desc = str(p.get("subgroup_desc") or subgroup).strip()
        comment = str(p.get("comment") or "").strip()

        mat_obj = {
            "vk_key": vk,
            "material": mat_name,
            "material_norm": normalize_material_code(mat_name),
            "standard": std,
            "country": str(p.get("country") or store.std_country_map.get(std) or "Tiêu chuẩn Nội bộ VICO"),
            "grp_code": grp_code,
            "grp_desc_vi": store.grp_map.get(grp_code, ""),
            "subgroup": subgroup,
            "chem_preview": c_prev or str(p.get("chem_preview") or ""),
            "mech_preview": m_prev or str(p.get("mech_preview") or ""),
            "is_internal": 1,
            "internal_code": str(p.get("internal_code") or "").strip(),
            "application": application,
            "casting_notes": casting_notes,
        }
        upserted_mats[vk] = mat_obj
        chem_overrides[vk] = [
            [
                str(c.get("element") or "").strip(),
                c.get("c_min"),
                c.get("c_max"),
                c.get("c_approx"),
                c.get("internal_min"),
                c.get("internal_max"),
                str(c.get("c_text") or ""),
            ]
            for c in chem_in
            if str(c.get("element") or "").strip()
        ]
        mech_overrides[vk] = [
            [
                str(m.get("dimen") or ""),
                m.get("y_min"),
                m.get("y_max"),
                m.get("t_min"),
                m.get("t_max"),
                m.get("e_min"),
                m.get("i_min"),
                str(m.get("hardness") or ""),
            ]
            for m in mech_in
        ]
        desc_overrides[vk] = [
            subgroup_desc,
            comment,
            application,
            product_form,
            heat_treatment,
            casting_notes,
        ]

        crts: list[int] = []
        if p.get("crt_num"):
            crts.append(int(p["crt_num"]))
        eq_vk = p.get("equivalent_vk_key")
        if eq_vk:
            eq_vk_int = int(eq_vk)
            eq_crts = vk_to_crt_overrides.get(eq_vk_int) or store.vk_to_crt.get(eq_vk_int) or []
            if eq_crts:
                for c_num in eq_crts:
                    if c_num not in crts:
                        crts.append(c_num)
            elif not crts:
                max_base_crt += 1
                crts.append(max_base_crt)
                extra_crt_members[max_base_crt].add(eq_vk_int)
        if crts:
            vk_to_crt_overrides[vk] = crts
            for c_num in crts:
                extra_crt_members[c_num].add(vk)

    merged_materials: list[dict[str, Any]] = []
    merged_by_vk: dict[int, dict[str, Any]] = {}

    # Thêm mới (chưa có trong base) lên đầu phần nội bộ
    for vk, m_obj in sorted(upserted_mats.items(), key=lambda kv: kv[1]["material"]):
        if vk not in store.mat_by_vk:
            merged_materials.append(m_obj)
            merged_by_vk[vk] = m_obj

    for base_m in store.materials:
        vk = base_m["vk_key"]
        if vk in deleted_vks:
            continue
        actual = upserted_mats.get(vk, base_m)
        merged_materials.append(actual)
        merged_by_vk[vk] = actual

    return _EffectiveMaterialView(
        store=store,
        materials=merged_materials,
        mat_by_vk=merged_by_vk,
        chem_overrides=chem_overrides,
        mech_overrides=mech_overrides,
        desc_overrides=desc_overrides,
        vk_to_crt_overrides=vk_to_crt_overrides,
        extra_crt_members=extra_crt_members,
        deleted_vks=deleted_vks,
        qms_counts_by_norm=qms_counts,
    )


def get_materials_metadata(db: Session) -> dict[str, Any]:
    view = _build_effective_view(db)
    internal_mats = [m for m in view.materials if m["is_internal"] == 1]

    sub_counts: dict[str, int] = defaultdict(int)
    internal_grade_names: list[str] = []
    seen_names: set[str] = set()

    for m in internal_mats:
        sg = extract_nccn_subgroup_name(m.get("subgroup"))
        sub_counts[sg] += 1
        name = m["material"].strip()
        if name and name not in seen_names:
            seen_names.add(name)
            internal_grade_names.append(name)

    sorted_subgroups = [
        {"name": sg, "count": cnt}
        for sg, cnt in sorted(sub_counts.items(), key=lambda x: (-x[1], x[0]))
    ]

    grp_counts: dict[int, int] = defaultdict(int)
    std_counts: dict[str, int] = defaultdict(int)
    qms_linked_count = 0
    all_norms: set[str] = set()

    for m in view.materials:
        grp_counts[m["grp_code"]] += 1
        std_counts[m["standard"]] += 1
        if m["material_norm"]:
            all_norms.add(m["material_norm"])

    for norm in view.qms_counts_by_norm:
        if norm in all_norms:
            qms_linked_count += 1

    standards = []
    for s in view.store.standards:
        std_code = str(s["standard"])
        standards.append(
            {
                "standard": std_code,
                "country": s["country"],
                "is_internal": s["is_internal"],
                "mat_count": std_counts.get(std_code, 0),
            }
        )

    steel_groups = []
    for g in view.store.steel_groups:
        gc = int(g["grp_code"])
        steel_groups.append(
            {
                "grp_code": gc,
                "grp_desc": g["grp_desc"],
                "grp_desc_vi": g["grp_desc_vi"],
                "mat_count": grp_counts.get(gc, 0),
            }
        )

    return {
        "total_materials": len(view.materials),
        "internal_materials": len(internal_mats),
        "cast_steel_count": grp_counts.get(6, 0),
        "cast_iron_count": grp_counts.get(10, 0),
        "qms_linked_grade_count": qms_linked_count,
        "standards": standards,
        "steel_groups": steel_groups,
        "internal_subgroups": sorted_subgroups,
        "common_elements": view.store.common_elements,
        "internal_grade_names": sorted(internal_grade_names),
    }


def search_materials_catalog(
    db: Session,
    *,
    q: str = "",
    standard: str = "",
    grp_code: int | None = None,
    only_internal: bool = False,
    internal_subgroup: str = "",
    only_qms_linked: bool = False,
    y_min: float | None = None,
    t_min: float | None = None,
    t_max: float | None = None,
    e_min: float | None = None,
    i_min: float | None = None,
    hardness_q: str = "",
    ht_q: str = "",
    page: int = 1,
    page_size: int = 30,
) -> dict[str, Any]:
    view = _build_effective_view(db)
    q_clean = q.strip().upper()
    q_norm = normalize_material_code(q_clean)
    std = standard.strip()
    sub_filter = internal_subgroup.strip()
    hard_q = hardness_q.strip().upper()
    ht_clean = ht_q.strip().upper()
    has_mech = any(
        x is not None for x in (y_min, t_min, t_max, e_min, i_min)
    ) or bool(hard_q)

    matched: list[dict[str, Any]] = []
    for m in view.materials:
        if only_internal and m["is_internal"] != 1:
            continue
        if std and m["standard"] != std:
            continue
        if grp_code is not None and m["grp_code"] != grp_code:
            continue
        if sub_filter:
            if extract_nccn_subgroup_name(m.get("subgroup")) != sub_filter:
                continue
        if only_qms_linked:
            if m["material_norm"] not in view.qms_counts_by_norm:
                continue
        if q_clean:
            hit = (
                (q_norm and q_norm in m["material_norm"])
                or q_clean in m["material"].upper()
                or (m["internal_code"] and q_clean in m["internal_code"].upper())
                or (m["subgroup"] and q_clean in m["subgroup"].upper())
                or (m["is_internal"] == 1 and q_clean in m["chem_preview"].upper())
                or (m["is_internal"] == 1 and q_clean in (m.get("application") or "").upper())
            )
            if not hit:
                continue
        if ht_clean:
            d_arr = view.get_desc(m["vk_key"])
            if ht_clean not in " ".join(d_arr).upper():
                continue
        if has_mech:
            m_rows = view.get_mech(m["vk_key"])
            ok_mech = False
            for r in m_rows:
                # [dimen, y_min, y_max, t_min, t_max, e_min, i_min, hardness]
                r_y = r[1] if r[1] is not None else r[2]
                r_tmin = r[3] if r[3] is not None else r[4]
                r_tmax = r[4] if r[4] is not None else r[3]
                r_e = r[5]
                r_i = r[6]
                r_h = str(r[7] or "").upper()
                if y_min is not None and (r_y is None or r_y < y_min):
                    continue
                if t_min is not None and (r_tmax is None or r_tmax < t_min):
                    continue
                if t_max is not None and (r_tmin is None or r_tmin > t_max):
                    continue
                if e_min is not None and (r_e is None or r_e < e_min):
                    continue
                if i_min is not None and (r_i is None or r_i < i_min):
                    continue
                if hard_q and hard_q not in r_h:
                    continue
                ok_mech = True
                break
            if not ok_mech:
                continue
        matched.append(m)

    if q_norm:
        def _rank(x: dict[str, Any]) -> tuple[int, int, str]:
            mn = x["material_norm"]
            ic = (x["internal_code"] or "").upper()
            if mn == q_norm:
                r = 0 if x["is_internal"] == 1 else 1
            elif ic == q_clean:
                r = 2
            elif x["is_internal"] == 1 and mn.startswith(q_norm):
                r = 3
            elif mn.startswith(q_norm):
                r = 4
            elif x["is_internal"] == 1:
                r = 5
            else:
                r = 6
            return (r, len(x["material"]), x["material"])

        matched.sort(key=_rank)

    total = len(matched)
    start = (page - 1) * page_size
    page_items = [view.enrich_qms_link(x) for x in matched[start : start + page_size]]
    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": page_items,
    }


def get_material_detail_by_vk(db: Session, vk_key: int) -> dict[str, Any]:
    view = _build_effective_view(db)
    return _assemble_detail(view, vk_key)


def _assemble_detail(view: _EffectiveMaterialView, vk_key: int) -> dict[str, Any]:
    m = view.mat_by_vk.get(vk_key)
    if m is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy mác vật liệu.")

    d_arr = view.get_desc(vk_key)
    padded_desc = list(d_arr) + [""] * max(0, 6 - len(d_arr))
    chem = [
        {
            "element": r[0],
            "c_min": r[1],
            "c_max": r[2],
            "c_approx": r[3],
            "internal_min": r[4],
            "internal_max": r[5],
            "c_text": r[6] or "",
            "subgroup": m.get("subgroup") or "",
        }
        for r in view.get_chem(vk_key)
    ]
    mech = [
        {
            "dimen": r[0] or "",
            "y_min": r[1],
            "y_max": r[2],
            "t_min": r[3],
            "t_max": r[4],
            "e_min": r[5],
            "i_min": r[6],
            "hardness": r[7] or "",
            "subgroup": m.get("subgroup") or "",
        }
        for r in view.get_mech(vk_key)
    ]

    crt_nums = view.get_crt_nums(vk_key)
    eq_vks: list[int] = []
    seen_eq: set[int] = {vk_key}
    for c_num in crt_nums:
        for cand_vk in view.get_crt_vks(c_num):
            if cand_vk not in seen_eq and cand_vk in view.mat_by_vk:
                seen_eq.add(cand_vk)
                eq_vks.append(cand_vk)

    equivalents = [view.enrich_qms_link(view.mat_by_vk[v]) for v in eq_vks]
    equivalents.sort(
        key=lambda e: (
            -int(e["is_internal"]),
            STD_PRIORITY.get(e["standard"], 99),
            e["standard"],
            e["material"],
        )
    )

    out = view.enrich_qms_link(m)
    out.update(
        {
            "subgroup_desc": padded_desc[0],
            "comment": padded_desc[1],
            "application": padded_desc[2] or m.get("application") or "",
            "product_form": padded_desc[3],
            "heat_treatment": padded_desc[4],
            "casting_notes": padded_desc[5] or m.get("casting_notes") or "",
            "chem": chem,
            "mech": mech,
            "crt_nums": crt_nums,
            "equivalents": equivalents,
        }
    )
    return out


def match_spectrometer_composition(
    db: Session,
    *,
    elements: dict[str, float],
    tolerance_pct: float = 15.0,
    standard: str | None = None,
    grp_code: int | None = None,
    only_internal: bool = False,
    limit: int = 40,
) -> dict[str, Any]:
    active_elems = {
        k.strip(): float(v)
        for k, v in elements.items()
        if v is not None and str(v).strip() != "" and float(v) >= 0
    }
    if not active_elems:
        raise HTTPException(
            status_code=400,
            detail="Vui lòng nhập ít nhất 1 nguyên tố hóa học (VD: C, Si, Mn, Cr...).",
        )

    view = _build_effective_view(db)
    tol_ratio = max(tolerance_pct, 5.0) / 100.0
    input_upper = {k.upper(): (k, v) for k, v in active_elems.items()}

    evaluated = 0
    results: list[dict[str, Any]] = []

    for m in view.materials:
        if only_internal and m["is_internal"] != 1:
            continue
        if standard and m["standard"] != standard:
            continue
        if grp_code is not None and m["grp_code"] != grp_code:
            continue

        c_rows = view.get_chem(m["vk_key"])
        if not c_rows:
            continue

        spec_elems: dict[str, dict[str, Any]] = {}
        for r in c_rows:
            if r[1] is None and r[2] is None and r[3] is None:
                continue
            el_up = str(r[0]).upper()
            if el_up not in spec_elems:
                spec_elems[el_up] = {
                    "element": r[0],
                    "c_min": r[1],
                    "c_max": r[2],
                    "c_approx": r[3],
                    "internal_min": r[4],
                    "internal_max": r[5],
                }
        if not spec_elems:
            continue

        evaluated += 1
        total_weight = 0.0
        earned_score = 0.0
        bounded_count = 0
        hard_reject = False
        elem_details: list[dict[str, Any]] = []

        for el_up, (el_orig, val) in input_upper.items():
            weight = 2.5 if el_up in ("C", "SI", "MN", "CR", "NI", "MO", "MG") else 1.0
            spec = spec_elems.get(el_up)

            if not spec:
                if val >= 0.35 and el_up != "FE":
                    total_weight += weight
                    elem_details.append(
                        {
                            "element": el_orig,
                            "actual": val,
                            "range": "Không quy định",
                            "status": "excess",
                            "note": f"Dư {el_orig} ({val:g}%)",
                        }
                    )
                elif val >= 0.08 and el_up not in ("FE", "SI", "MN"):
                    total_weight += 0.35
                continue

            total_weight += weight
            cmin = spec["c_min"]
            cmax = spec["c_max"]
            capr = spec["c_approx"]
            imin = spec["internal_min"]
            imax = spec["internal_max"]

            if cmin is not None and cmax is not None:
                bounded_count += 1
            if cmin is None and cmax is None and capr is not None:
                cmin = round(capr * 0.85, 4)
                cmax = round(capr * 1.15, 4)

            range_str = (
                f"{cmin:g} - {cmax:g}"
                if (cmin is not None and cmax is not None)
                else f"≤ {cmax:g}"
                if cmax is not None
                else f"≥ {cmin:g}"
                if cmin is not None
                else "N/A"
            )

            in_std = True
            dev_ratio = 0.0
            st = "ok"
            note = "Đạt chuẩn"

            if cmin is not None and val < cmin:
                in_std = False
                span = (
                    max(cmax - cmin, cmin * 0.2, 0.05)
                    if cmax is not None
                    else max(cmin * 0.25, 0.05)
                )
                dev_ratio = (cmin - val) / span
                st = "low"
                note = f"Thấp hơn Min ({val - cmin:+.3f}%)"
            elif cmax is not None and val > cmax:
                in_std = False
                span = (
                    max(cmax - cmin, cmax * 0.2, 0.05)
                    if cmin is not None
                    else max(cmax * 0.25, 0.02)
                )
                dev_ratio = (val - cmax) / span
                st = "high"
                note = f"Vượt Max ({val - cmax:+.3f}%)"

            if in_std:
                if (imin is not None and val < imin) or (imax is not None and val > imax):
                    earned_score += weight * 0.94
                    note = f"Đạt chuẩn (Ngoài dải lò nội bộ {imin if imin is not None else 0:g}-{imax if imax is not None else 'Max'})"
                else:
                    earned_score += weight * 1.0
            else:
                if dev_ratio > 2.5:
                    hard_reject = True
                    break
                elem_score = max(0.0, 1.0 - (dev_ratio / (1.0 + tol_ratio * 4.0)))
                earned_score += weight * elem_score

            elem_details.append(
                {
                    "element": el_orig,
                    "actual": val,
                    "range": range_str,
                    "status": st,
                    "note": note,
                }
            )

        if hard_reject or total_weight == 0:
            continue

        for el_up, spec in spec_elems.items():
            if el_up not in input_upper and el_up not in ("FE", "(C+MN)/6", "CE", "CEV"):
                cmin = spec["c_min"]
                if cmin is not None and cmin >= 0.20:
                    pen_w = 2.5 if cmin >= 1.0 else 1.2
                    total_weight += pen_w
                    elem_details.append(
                        {
                            "element": spec["element"],
                            "actual": 0.0,
                            "range": (
                                f"{cmin:g} - {spec['c_max']:g}"
                                if spec["c_max"] is not None
                                else f"≥ {cmin:g}"
                            ),
                            "status": "missing",
                            "note": f"Thiếu {spec['element']} (Yêu cầu ≥ {cmin:g}%)",
                        }
                    )

        match_pct = round((earned_score / total_weight) * 100.0, 1)
        if match_pct >= 40.0:
            item_out = view.enrich_qms_link(m)
            item_out["match_pct"] = match_pct
            item_out["bounded_count"] = bounded_count
            item_out["elem_details"] = elem_details
            results.append(item_out)

    results.sort(
        key=lambda x: (x["match_pct"], x["is_internal"], x["bounded_count"]),
        reverse=True,
    )
    return {
        "total_evaluated": evaluated,
        "items": results[: max(1, min(limit, 100))],
    }


def compare_materials_by_keys(db: Session, vk_keys: list[int]) -> dict[str, Any]:
    view = _build_effective_view(db)
    items = [_assemble_detail(view, k) for k in vk_keys[:6]]
    all_elements: list[str] = []
    for item in items:
        for c in item["chem"]:
            el = c["element"]
            if el and el not in all_elements:
                all_elements.append(el)
    return {
        "materials": items,
        "all_elements": all_elements,
    }


def upsert_internal_material(
    db: Session,
    *,
    vk_key: int | None,
    payload: dict[str, Any],
    actor_email: str,
) -> dict[str, Any]:
    mat_name = str(payload.get("material") or "").strip()
    if not mat_name:
        raise HTTPException(status_code=400, detail="Tên mác vật liệu không được để trống.")

    view = _build_effective_view(db)
    if vk_key is not None:
        existing_base = view.store.mat_by_vk.get(vk_key)
        if existing_base is not None and existing_base["is_internal"] != 1:
            raise HTTPException(
                status_code=400,
                detail="Không thể sửa trực tiếp mác chuẩn quốc tế (hãy dùng chức năng Nhân bản sang Mác nội bộ).",
            )
        if vk_key not in view.mat_by_vk and existing_base is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy mác vật liệu nội bộ.")
        target_vk = vk_key
    else:
        max_vk = max((m["vk_key"] for m in view.materials), default=9001000)
        max_ov = db.scalar(select(func.max(MaterialCatalogOverride.vk_key))) or 9001000
        target_vk = max(9001000, max_vk, int(max_ov)) + 1

    clean_payload = {
        "material": mat_name,
        "internal_code": str(payload.get("internal_code") or "").strip(),
        "standard": str(payload.get("standard") or "NOI_BO").strip() or "NOI_BO",
        "country": str(payload.get("country") or "Tiêu chuẩn Nội bộ VICO").strip(),
        "grp_code": int(payload.get("grp_code") or 6),
        "subgroup": str(payload.get("subgroup") or "").strip(),
        "subgroup_desc": str(payload.get("subgroup_desc") or "").strip(),
        "comment": str(payload.get("comment") or "").strip(),
        "application": str(payload.get("application") or "").strip(),
        "product_form": str(payload.get("product_form") or "").strip(),
        "heat_treatment": str(payload.get("heat_treatment") or "").strip(),
        "casting_notes": str(payload.get("casting_notes") or "").strip(),
        "equivalent_vk_key": payload.get("equivalent_vk_key"),
        "crt_num": payload.get("crt_num"),
        "chem": payload.get("chem") or [],
        "mech": payload.get("mech") or [],
    }

    ov = db.scalar(
        select(MaterialCatalogOverride).where(MaterialCatalogOverride.vk_key == target_vk)
    )
    if ov is None:
        ov = MaterialCatalogOverride(
            vk_key=target_vk,
            material_name=mat_name,
            is_deleted=False,
            payload_json=clean_payload,
            updated_by=actor_email,
        )
        db.add(ov)
    else:
        ov.material_name = mat_name
        ov.is_deleted = False
        ov.payload_json = clean_payload
        ov.updated_by = actor_email

    db.flush()
    return get_material_detail_by_vk(db, target_vk)


def delete_internal_material_by_vk(
    db: Session,
    *,
    vk_key: int,
    actor_email: str,
) -> dict[str, Any]:
    view = _build_effective_view(db)
    target = view.mat_by_vk.get(vk_key)
    if target is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy mác vật liệu.")
    if target["is_internal"] != 1:
        raise HTTPException(
            status_code=400,
            detail="Không thể xóa mác vật liệu chuẩn quốc tế của Key to Steel.",
        )

    ov = db.scalar(
        select(MaterialCatalogOverride).where(MaterialCatalogOverride.vk_key == vk_key)
    )
    if ov is None:
        ov = MaterialCatalogOverride(
            vk_key=vk_key,
            material_name=target["material"],
            is_deleted=True,
            payload_json=None,
            updated_by=actor_email,
        )
        db.add(ov)
    else:
        ov.is_deleted = True
        ov.updated_by = actor_email

    db.flush()
    return target


def list_materials_for_export(db: Session, vk_keys: list[int] | None = None) -> list[dict[str, Any]]:
    view = _build_effective_view(db)
    if vk_keys:
        keys = [k for k in vk_keys if k in view.mat_by_vk]
    else:
        keys = [m["vk_key"] for m in view.materials if m["is_internal"] == 1]
    return [_assemble_detail(view, k) for k in keys]


def sync_from_vico_google_sheet(db: Session, *, actor_email: str) -> dict[str, int]:
    sheet_name_enc = urllib.parse.quote(VICO_GSHEET_NAME)
    url = (
        f"https://docs.google.com/spreadsheets/d/{VICO_GSHEET_ID}"
        f"/gviz/tq?tqx=out:csv&sheet={sheet_name_enc}"
    )
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        raw_csv = urllib.request.urlopen(req, timeout=20).read().decode("utf-8")
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Không thể kết nối tới Google Sheet '{VICO_GSHEET_NAME}': {exc}",
        ) from exc

    csv_rows = list(csv.reader(io.StringIO(raw_csv)))
    if len(csv_rows) < 2:
        raise HTTPException(status_code=400, detail="Google Sheet không có dữ liệu hợp lệ.")

    view = _build_effective_view(db)
    existing_internal_by_upper = {
        m["material"].strip().upper(): m
        for m in view.materials
        if m["is_internal"] == 1
    }

    created_count = 0
    updated_count = 0

    for r in csv_rows[1:]:
        vals = list(r) + [""] * 7
        stt, code, name, std_hint, chem_raw, mech_raw, note_raw = [
            str(x).strip() for x in vals[:7]
        ]
        if not code:
            continue

        existing = existing_internal_by_upper.get(code.upper())
        parsed_chem = parse_free_text_chem(chem_raw or code)

        if existing is None:
            sub_base = "Mác nội bộ VICO (Đồng bộ Google Sheet)"
            subgroup = f"{sub_base} [{std_hint}]" if std_hint else sub_base
            payload = {
                "material": code,
                "internal_code": f"VICO-{stt}" if stt else "",
                "standard": "NOI_BO",
                "grp_code": 6,
                "subgroup": subgroup,
                "product_form": "Đúc / Gia công cơ khí VICO",
                "application": note_raw or name,
                "casting_notes": f"TPHH gốc trên Google Sheet: {chem_raw}" if chem_raw else name,
                "heat_treatment": "",
                "chem": parsed_chem,
                "mech": [{"dimen": "Theo Google Sheet", "hardness": mech_raw}] if mech_raw else [],
            }
            created_detail = upsert_internal_material(
                db, vk_key=None, payload=payload, actor_email=actor_email
            )
            existing_internal_by_upper[code.upper()] = created_detail
            created_count += 1
        elif chem_raw and not existing.get("chem_preview") and parsed_chem:
            cur_detail = _assemble_detail(view, existing["vk_key"])
            payload = {
                **cur_detail,
                "application": note_raw or cur_detail.get("application") or "",
                "casting_notes": f"TPHH cập nhật từ Google Sheet: {chem_raw}",
                "chem": parsed_chem,
            }
            upsert_internal_material(
                db,
                vk_key=existing["vk_key"],
                payload=payload,
                actor_email=actor_email,
            )
            updated_count += 1

    return {
        "sheet_rows": len(csv_rows) - 1,
        "created_count": created_count,
        "updated_count": updated_count,
    }
