"""
Công cụ Read-only đa máy trạm truy xuất Hồ sơ Bệnh án Sản phẩm Đúc VICO từ PostgreSQL (vico_readonly)
kết hợp liệt kê file thực tế trong Folder Sản phẩm (khóa cứng các thư mục thương mại 'Hợp đồng', 'ĐH,HĐ', 'Báo giá').

Hỗ trợ mô hình Nhiều Kỹ sư NCCN — Mỗi kỹ sư mở trực tiếp 1 thư mục sản phẩm riêng trên máy cá nhân:
  powershell -ExecutionPolicy Bypass -File run_dossier.ps1 list
  powershell -ExecutionPolicy Bypass -File run_dossier.ps1 dossier .
  powershell -ExecutionPolicy Bypass -File run_dossier.ps1 dossier AL.WW02
"""
from __future__ import annotations

import math
import os
from pathlib import Path
import re
import sys
import unicodedata

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

DEFAULT_READONLY_DSN = "postgresql://vico_readonly:vico_readonly_2026@127.0.0.1:5433/vico_qms"
ALLOWED_SUBFOLDERS = ("HDCN", "Ảnh lỗi", "Báo cáo chất lượng")
DIRECT_DOC_EXTENSIONS = {".pdf", ".docx", ".xlsx", ".xlsm", ".pptx", ".md", ".txt", ".csv"}
FORBIDDEN_KEYWORDS_ASCII = ("hop dong", "hop_dong", "dh,hd", "dh_hd", "don hang", "don_hang", "bao gia", "bao_gia")


def _load_user_config() -> None:
    """Tự động nạp ~/.vico-nccn/config.env trên máy từng Kỹ sư NCCN mà không cần khởi động lại IDE."""
    cfg = Path.home() / ".vico-nccn" / "config.env"
    if not cfg.is_file():
        return
    for raw_line in cfg.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        if k and v and k not in os.environ:
            os.environ[k] = v


def _strip_accents(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", (text or "").replace("đ", "d").replace("Đ", "D"))
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch)).lower()


def _is_commercial_filename(name: str) -> bool:
    norm = _strip_accents(name)
    return any(kw in norm for kw in FORBIDDEN_KEYWORDS_ASCII)


def _detect_drive_root() -> Path | None:
    """Tự động dò thư mục gốc Ho_so_ky_thuat_VICO trên máy bất kỳ (qua config, CWD hoặc NTFS Junction)."""
    env_val = os.getenv("VICO_DRIVE_ROOT", "").strip()
    if env_val and Path(env_val).is_dir():
        return Path(env_val).resolve()

    cwd = Path.cwd().resolve()
    for p in (cwd, *cwd.parents):
        if _strip_accents(p.name) in {"ho_so_ky_thuat_vico", "ho so ky thuat vico"}:
            return p

    script_real = Path(__file__).resolve()
    for p in script_real.parents:
        if _strip_accents(p.name) in {"ho_so_ky_thuat_vico", "ho so ky thuat vico"}:
            return p
        sandbox_cand = p / "drive_sandbox" / "Ho_so_ky_thuat_VICO"
        if sandbox_cand.is_dir():
            return sandbox_cand
    return None


def _find_local_product_dir(target_path: Path) -> Path | None:
    """Nếu kỹ sư mở thẳng folder 1 sản phẩm (hoặc đứng trong Ảnh lỗi/HDCN), dò ra đúng gốc folder SP đó."""
    cur = target_path.resolve()
    if cur.is_file():
        cur = cur.parent
    for cand in (cur, *list(cur.parents)[:2]):
        if _strip_accents(cand.name) in {"ho_so_ky_thuat_vico", "ho so ky thuat vico"}:
            break
        if any((cand / sub).is_dir() for sub in ALLOWED_SUBFOLDERS):
            return cand
    if cur.is_dir() and _strip_accents(cur.name) not in {"ho_so_ky_thuat_vico", "ho so ky thuat vico"}:
        return cur
    return None


def _fmt_vac(vmin: float | None, vmax: float | None) -> str:
    def _one(v: float) -> str:
        return f"-{abs(v):g}".replace(".", ",")

    if vmin is not None and vmax is not None:
        if abs(vmin - vmax) < 1e-6:
            return f"{_one(vmin)} kg/cm²"
        return f"{_one(vmin)} ÷ {_one(vmax)} kg/cm²"
    if vmin is not None:
        return f"≥ {_one(vmin)} kg/cm² (độ lớn ≥ {vmin:g})"
    if vmax is not None:
        return f"≤ {_one(vmax)} kg/cm²"
    return "—"


def _wilson_upper_95(k: int, n: int) -> float:
    if n <= 0:
        return 100.0
    z = 1.96
    p = k / n
    denom = 1.0 + (z * z) / n
    center = p + (z * z) / (2.0 * n)
    rad = z * math.sqrt((p * (1.0 - p) + (z * z) / (4.0 * n)) / n)
    return round(min(1.0, (center + rad) / denom) * 100.0, 1)


def _connect():
    import psycopg
    from psycopg.rows import dict_row

    dsn = os.getenv("VICO_QMS_READONLY_DSN", DEFAULT_READONLY_DSN)
    timeout_sec = int(os.getenv("VICO_QMS_CONNECT_TIMEOUT", "2"))
    return psycopg.connect(dsn, autocommit=True, row_factory=dict_row, connect_timeout=timeout_sec)


def _mask_dsn(dsn: str) -> str:
    return re.sub(r"://([^:/@]+):([^@]+)@", r"://\1:***@", dsn)


KB_AUTHORITY_BOOST = {
    "HDCN_DOC": 3.0,
    "HDCN": 3.0,
    "SOP": 2.4,
    "RD_EXPERIMENT": 1.8,
    "LESSON_CARD": 1.8,
}
DEFECT_STOPWORDS = {"cua", "cho", "tai", "cac", "khong", "khi", "theo", "trong", "sau", "truoc", "nhu", "bi", "va", "hay"}


def _contains_phrase(haystack_norm: str, phrase_norm: str) -> bool:
    if not phrase_norm or not haystack_norm:
        return False
    return bool(re.search(rf"(?<!\w){re.escape(phrase_norm)}(?!\w)", haystack_norm))


def _build_defect_context(prod: dict, eval_rows: list[dict], tickets: list[dict]) -> tuple[list[str], str]:
    phrase_candidates: list[str] = []
    extra_notes: list[str] = [str(prod.get("casting_process") or ""), str(prod.get("steel_grade") or "")]
    for r in eval_rows[:15]:
        for key in ("rework_name", "scrap_name"):
            val = (r.get(key) or "").strip()
            if val and val != "—":
                phrase_candidates.append(val)
        for key in ("loc_name", "note"):
            val = (r.get(key) or "").strip()
            if val and val != "—":
                extra_notes.append(val)
    for t in tickets[:10]:
        for key in ("symptom_name", "metallurgical_defect_class"):
            val = (t.get(key) or "").strip()
            if val:
                phrase_candidates.append(val)
        if t.get("verified_root_cause"):
            extra_notes.append(str(t["verified_root_cause"]))

    seen: set[str] = set()
    phrases_norm: list[str] = []
    for p in phrase_candidates:
        pn = _strip_accents(p).strip()
        if len(pn) >= 4 and pn not in seen:
            seen.add(pn)
            phrases_norm.append(pn)
    ctx_norm = _strip_accents(" ".join([*phrase_candidates, *extra_notes]))
    return phrases_norm, ctx_norm


def _match_ontology_rules(
    conn,
    *,
    excluded_scope: str,
    defect_phrases: list[str],
    defect_ctx_norm: str,
) -> tuple[list[dict], list[str]]:
    if not defect_phrases and not defect_ctx_norm.strip():
        return [], []
    try:
        rules = conn.execute(
            """
            SELECT concept_code, canonical_name, metallurgical_class, process_scope,
                   shop_synonyms_json, linked_process_params_json, recommended_checks_markdown
            FROM foundry_ontology_rules
            WHERE is_active = true
            ORDER BY id ASC
            """
        ).fetchall()
    except Exception:
        return [], []

    matched: list[dict] = []
    expanded: list[str] = []
    for r in rules:
        r_scope = (r.get("process_scope") or "ALL").strip()
        if excluded_scope and r_scope == excluded_scope:
            continue
        terms = [r.get("canonical_name") or "", r.get("metallurgical_class") or "", *(r.get("shop_synonyms_json") or [])]
        hit = False
        for t in terms:
            tn = _strip_accents(str(t)).strip()
            if len(tn) >= 3 and _contains_phrase(defect_ctx_norm, tn):
                hit = True
                break
            if len(tn) >= 4 and any(_contains_phrase(tn, dp) for dp in defect_phrases):
                hit = True
                break
        if hit:
            matched.append(r)
            expanded.append(str(r.get("canonical_name") or ""))
            expanded.append(str(r.get("metallurgical_class") or ""))
            expanded.extend(str(p) for p in (r.get("linked_process_params_json") or [])[:4])
            expanded.extend(str(s) for s in (r.get("shop_synonyms_json") or [])[:4])
    return matched, expanded


def _select_top_kb_entries(
    conn,
    *,
    pid: int,
    group_code: str,
    excluded_scope: str,
    defect_phrases: list[str],
    defect_ctx_norm: str,
    expanded_terms: list[str],
    limit: int = 6,
) -> list[dict]:
    try:
        candidates = conn.execute(
            """
            SELECT id, source_type, doc_code, title, page_label,
                   product_id, product_group_code, process_scope, raw_text
            FROM knowledge_entries
            WHERE (product_id = %s OR product_group_code = %s OR product_id IS NULL)
              AND sync_status != 'OBSOLETE'
              AND NOT (source_type IN ('RD_EXPERIMENT', 'LESSON_CARD') AND sync_status = 'NEEDS_REVIEW')
              AND id NOT IN (
                  SELECT DISTINCT parent_entry_id
                  FROM knowledge_entries
                  WHERE parent_entry_id IS NOT NULL
              )
              AND (%s = '' OR COALESCE(process_scope, 'ALL') != %s)
            ORDER BY
              CASE WHEN product_id = %s THEN 0 WHEN product_group_code = %s THEN 1 ELSE 2 END,
              CASE source_type
                WHEN 'HDCN_DOC' THEN 1
                WHEN 'SOP' THEN 2
                WHEN 'RD_EXPERIMENT' THEN 3
                WHEN 'LESSON_CARD' THEN 3
                ELSE 5
              END,
              id DESC
            LIMIT 60
            """,
            (pid, group_code, excluded_scope, excluded_scope, pid, group_code),
        ).fetchall()
    except Exception:
        return []

    search_blob = _strip_accents(" ".join([defect_ctx_norm, *expanded_terms]))
    tokens = sorted({t for t in re.findall(r"[a-z0-9]{3,}", search_blob) if t not in DEFECT_STOPWORDS})

    scored: list[tuple[float, int, dict]] = []
    for k in candidates:
        score = 0.0
        if k.get("product_id") == pid:
            score += 10.0
        elif group_code and k.get("product_group_code") == group_code:
            score += 4.0

        score += KB_AUTHORITY_BOOST.get(k.get("source_type") or "", 0.8)

        hay_norm = _strip_accents(
            f"{k.get('title') or ''} {k.get('doc_code') or ''} {k.get('page_label') or ''} {k.get('raw_text') or ''}"
        )
        for dp in defect_phrases:
            if _contains_phrase(hay_norm, dp):
                score += 2.2
        if tokens:
            hits = sum(1 for tok in tokens if _contains_phrase(hay_norm, tok))
            score += min(5.0, (hits / max(1, len(tokens))) * 4.5 + min(hits, 6) * 0.25)

        scored.append((round(score, 3), int(k.get("id") or 0), k))

    scored.sort(key=lambda item: (-item[0], -item[1]))
    return [item[2] for item in scored[:limit]]


def _print_local_files_section(prod_dir: Path | None) -> None:
    print("\n## 5. Tệp Kỹ thuật Thực tế trong Folder Sản phẩm (Đã khóa cứng `Hợp đồng` / `ĐH,HĐ` / `Báo giá`)")
    if not prod_dir or not prod_dir.is_dir():
        print("- Chưa xác định được thư mục sản phẩm cục bộ trên máy này (kiểm tra đồng bộ Google Drive for Desktop).")
        return

    print(f"- **Đường dẫn gốc SP trên máy này:** `{prod_dir}`")
    direct_docs = sorted(
        [
            p
            for p in prod_dir.iterdir()
            if p.is_file()
            and p.suffix.lower() in DIRECT_DOC_EXTENSIONS
            and not _is_commercial_filename(p.name)
        ]
    )
    if direct_docs:
        print(f"- **Tài liệu kỹ thuật đặt trực tiếp tại gốc SP ({len(direct_docs)} tệp):**")
        for fp in direct_docs[:15]:
            print(f"  - `{fp}`")

    for sub in ALLOWED_SUBFOLDERS:
        sub_dir = prod_dir / sub
        files = (
            sorted([p for p in sub_dir.rglob("*") if p.is_file() and not _is_commercial_filename(p.name)])
            if sub_dir.exists()
            else []
        )
        print(f"- **Thư mục `{sub}/` ({len(files)} tệp):**")
        for fp in files[:15]:
            print(f"  - `{fp}`")


def cmd_list() -> None:
    _load_user_config()
    try:
        conn_ctx = _connect()
    except Exception as exc:
        dsn_masked = _mask_dsn(os.getenv("VICO_QMS_READONLY_DSN", DEFAULT_READONLY_DSN))
        print(
            f"⚠️ Không kết nối được CSDL QMS (`{dsn_masked}`): {exc}\n"
            "Hãy kiểm tra kết nối mạng nội bộ / Tailscale VPN tới VPS VICO (hoặc cấu hình trong `~/.vico-nccn/config.env`)."
        )
        drive_root = _detect_drive_root()
        if drive_root and drive_root.is_dir():
            print(f"\n### Danh sách Folder Sản phẩm Cục bộ trên Shared Drive (`{drive_root}`)\n")
            for cust_dir in sorted([d for d in drive_root.iterdir() if d.is_dir() and not d.name.startswith((".", "_"))]):
                for sp_dir in sorted([d for d in cust_dir.iterdir() if d.is_dir() and not d.name.startswith(".")]):
                    print(f"- `{cust_dir.name}/{sp_dir.name}`")
        return

    with conn_ctx as conn:
        rows = conn.execute(
            """
            SELECT p.id, p.code, p.name, p.steel_grade, p.casting_process,
                   p.is_active_production, p.drive_folder_ref,
                   COALESCE((
                       SELECT SUM(rl.evaluated_qty)
                       FROM report_lines rl
                       JOIN daily_reports dr ON dr.id = rl.daily_report_id
                       WHERE rl.product_id = p.id AND dr.form_code = 'BM.KTCN.04.03'
                   ), 0) AS eval_qty,
                   (
                       SELECT COUNT(*)
                       FROM report_lines rl
                       JOIN daily_reports dr ON dr.id = rl.daily_report_id
                       WHERE rl.product_id = p.id AND dr.form_code = 'BM.KTCN.04.02'
                   ) AS cast_batches
            FROM products p
            WHERE p.approval_status = 'APPROVED'
            ORDER BY p.is_active_production DESC, p.code ASC
            """
        ).fetchall()

    print("### Danh mục Sản phẩm VICO (Read-only QMS DB)\n")
    print("| Mã SP | Tên sản phẩm | Đang SX | Mác thép | Công nghệ | Tổng SL ĐG (04.03) | Số mẻ Đúc 1 (04.02) | Thư mục Drive |")
    print("| :--- | :--- | :---: | :--- | :---: | ---: | ---: | :--- |")
    for r in rows:
        flag = "Có" if r["is_active_production"] else "Tạm dừng"
        print(
            f"| `{r['code']}` | {r['name']} | {flag} | {r['steel_grade']} | `{r['casting_process']}` "
            f"| {r['eval_qty']} | {r['cast_batches']} | `{r['drive_folder_ref'] or '—'}` |"
        )


def _resolve_product(conn, target: str, local_prod_dir: Path | None) -> dict:
    raw = target.strip()
    candidates: list[str] = []
    if local_prod_dir is not None:
        folder_name = local_prod_dir.name
        m = re.match(r"^([A-Za-z]{1,2}\.[A-Za-z0-9.]+)", folder_name)
        if m:
            candidates.append(m.group(1))
        candidates.append(folder_name)
    else:
        candidates.append(raw)

    for cand in candidates:
        prod = conn.execute(
            """
            SELECT p.*, c.name AS customer_name, c.code AS customer_code
            FROM products p
            LEFT JOIN customers c ON c.id = p.customer_id
            WHERE LOWER(p.code) = LOWER(%s)
               OR LOWER(p.name) LIKE LOWER(%s)
               OR LOWER(COALESCE(p.drive_folder_ref, '')) LIKE LOWER(%s)
            ORDER BY CASE WHEN LOWER(p.code) = LOWER(%s) THEN 0 ELSE 1 END, p.id
            LIMIT 1
            """,
            (cand, f"%{cand}%", f"%{cand}%", cand),
        ).fetchone()
        if prod:
            return prod

    sys.exit(f"Không tìm thấy sản phẩm khớp '{target}' trong CSDL QMS.")


def cmd_dossier(target: str) -> None:
    _load_user_config()
    drive_root = _detect_drive_root()
    local_prod_dir: Path | None = None
    if target.strip() in {".", "./", ".\\"} or os.path.exists(target.strip()):
        local_prod_dir = _find_local_product_dir(Path(target.strip()))

    try:
        conn_ctx = _connect()
    except Exception as exc:
        dsn_masked = _mask_dsn(os.getenv("VICO_QMS_READONLY_DSN", DEFAULT_READONLY_DSN))
        label = local_prod_dir.name if local_prod_dir else target
        print(f"# HỒ SƠ CỤC BỘ SẢN PHẨM VICO — `{label}` (Chế độ Offline DB)\n")
        print(
            f"- **⚠️ Tạm thời chưa kết nối được CSDL QMS (`{dsn_masked}`):** `{exc}`\n"
            "- **Hướng xử lý:** Bật kết nối mạng nội bộ / Tailscale VPN tới VPS VICO để lấy thống kê `BM.KTCN.04.03` và mẻ đúc trễ 5 ngày `BM.KTCN.04.02`. Trong lúc chờ mạng, vẫn đọc được tài liệu `HDCN/` và ảnh lỗi cục bộ bên dưới:"
        )
        _print_local_files_section(local_prod_dir)
        return

    with conn_ctx as conn:
        prod = _resolve_product(conn, target, local_prod_dir)
        pid = prod["id"]

        versions = conn.execute(
            "SELECT * FROM product_tech_versions WHERE product_id = %s ORDER BY version_no DESC",
            (pid,),
        ).fetchall()

        eval_rows = conn.execute(
            """
            SELECT dr.report_date, dr.shift_label, wu.name AS workshop_name,
                   rl.id AS line_id, rl.evaluated_qty, rl.is_100_pass,
                   rdr.rework_qty, rdr.scrap_qty, rdr.handling_mode, rdr.trend_vs_previous, rdr.note,
                   dt_rw.name AS rework_name, dt_sc.name AS scrap_name, dl.name AS loc_name
            FROM report_lines rl
            JOIN daily_reports dr ON dr.id = rl.daily_report_id
            JOIN workshop_units wu ON wu.id = dr.workshop_unit_id
            LEFT JOIN report_defect_rows rdr ON rdr.report_line_id = rl.id
            LEFT JOIN defect_types dt_rw ON dt_rw.id = rdr.rework_defect_type_id
            LEFT JOIN defect_types dt_sc ON dt_sc.id = rdr.scrap_defect_type_id
            LEFT JOIN defect_locations dl ON dl.id = rdr.defect_location_id
            WHERE rl.product_id = %s AND dr.form_code = 'BM.KTCN.04.03'
            ORDER BY dr.report_date DESC, rl.id DESC, rdr.row_order ASC
            """,
            (pid,),
        ).fetchall()

        cast_rows = conn.execute(
            """
            SELECT dr.report_date, dr.shift_label, rl.id AS line_id, rl.pour_group_id,
                   rl.heat_code, rl.cast_qty_text, rl.cast_total_pcs,
                   rl.vacuum_actual_min_kgcm2, rl.vacuum_actual_max_kgcm2,
                   rl.pour_temp_actual_c, rl.pour_speed_actual_kgs,
                   rl.has_spec_violation, rl.violation_flags_json, rl.anomaly_note
            FROM report_lines rl
            JOIN daily_reports dr ON dr.id = rl.daily_report_id
            WHERE rl.product_id = %s AND dr.form_code = 'BM.KTCN.04.02'
            ORDER BY dr.report_date DESC, rl.id DESC
            """,
            (pid,),
        ).fetchall()

        pour_group_ids = [c["pour_group_id"] for c in cast_rows if c["pour_group_id"]]
        peers = []
        if pour_group_ids:
            peers = conn.execute(
                """
                SELECT DISTINCT p2.code, p2.name, dr.report_date AS cast_date,
                       COALESCE((
                           SELECT SUM(rl3.evaluated_qty)
                           FROM report_lines rl3
                           JOIN daily_reports dr3 ON dr3.id = rl3.daily_report_id
                           WHERE rl3.product_id = p2.id AND dr3.form_code = 'BM.KTCN.04.03'
                       ), 0) AS peer_eval_qty,
                       COALESCE((
                           SELECT SUM(rdr3.rework_qty + rdr3.scrap_qty)
                           FROM report_lines rl3
                           JOIN daily_reports dr3 ON dr3.id = rl3.daily_report_id
                           JOIN report_defect_rows rdr3 ON rdr3.report_line_id = rl3.id
                           WHERE rl3.product_id = p2.id AND dr3.form_code = 'BM.KTCN.04.03'
                       ), 0) AS peer_def_qty
                FROM report_lines rl2
                JOIN products p2 ON p2.id = rl2.product_id
                JOIN daily_reports dr ON dr.id = rl2.daily_report_id
                WHERE rl2.pour_group_id = ANY(%s) AND rl2.product_id != %s
                """,
                (pour_group_ids, pid),
            ).fetchall()

        tickets = conn.execute(
            """
            SELECT dt.code, dt.status, dt.metallurgical_defect_class, dt.verified_root_cause,
                   dt.interview_facts_json, dtyp.name AS symptom_name
            FROM defect_tickets dt
            JOIN defect_types dtyp ON dtyp.id = dt.symptom_defect_type_id
            WHERE dt.product_id = %s
            ORDER BY dt.id DESC
            """,
            (pid,),
        ).fetchall()

        kaizens = conn.execute(
            """
            SELECT code, name, status, before_defect_rate_pct, after_defect_rate_pct,
                   process_params_json, conclusion_note
            FROM kaizen_projects WHERE product_id = %s ORDER BY id DESC
            """,
            (pid,),
        ).fetchall()

        group_code = prod["code"].split(".")[0] if "." in prod["code"] else ""
        cast_proc = (prod.get("casting_process") or "").upper()
        excluded_scope = (
            "MOLDING_ALFASET"
            if cast_proc == "LFC"
            else ("MOLDING_LFC" if cast_proc == "ALFASET" else "")
        )
        defect_phrases, defect_ctx_norm = _build_defect_context(prod, eval_rows, tickets)
        ontology_matches, expanded_terms = _match_ontology_rules(
            conn,
            excluded_scope=excluded_scope,
            defect_phrases=defect_phrases,
            defect_ctx_norm=defect_ctx_norm,
        )
        kb_docs = _select_top_kb_entries(
            conn,
            pid=pid,
            group_code=group_code,
            excluded_scope=excluded_scope,
            defect_phrases=defect_phrases,
            defect_ctx_norm=defect_ctx_norm,
            expanded_terms=expanded_terms,
            limit=6,
        )

        plant_prof = None
        try:
            plant_prof = conn.execute(
                "SELECT * FROM plant_profiles WHERE singleton_key = 'DEFAULT' LIMIT 1"
            ).fetchone()
        except Exception:
            plant_prof = None

    by_line: dict[int, dict] = {}
    for r in eval_rows:
        lid = r["line_id"]
        if lid not in by_line:
            by_line[lid] = {"eval": r["evaluated_qty"], "is_pass": r["is_100_pass"], "rw": 0, "sc": 0}
        if not r["is_100_pass"]:
            by_line[lid]["rw"] = max(by_line[lid]["rw"], r["rework_qty"] or 0)
            by_line[lid]["sc"] += r["scrap_qty"] or 0

    tot_eval = sum(v["eval"] for v in by_line.values())
    tot_rw = sum(v["rw"] for v in by_line.values())
    tot_sc = sum(v["sc"] for v in by_line.values())
    rw_pct = round(tot_rw * 100.0 / tot_eval, 1) if tot_eval > 0 else 0.0
    sc_pct = round(tot_sc * 100.0 / tot_eval, 1) if tot_eval > 0 else 0.0
    wilson95 = _wilson_upper_95(tot_rw + tot_sc, tot_eval)

    print(f"# HỒ SƠ CHẨN ĐOÁN KỸ THUẬT ĐÚC VICO — `{prod['code']}` ({prod['name']})\n")
    if plant_prof:
        print("## 0. Hồ sơ Nền Nhà máy VICO (Tầng 1 — Giới hạn Thiết bị & KSCL bắt buộc tuân thủ)")
        print(plant_prof.get("equipment_limits_markdown") or "")
        print(plant_prof.get("qc_instruments_markdown") or "")
        print()

    print("## 1. Thông số Công nghệ Chuẩn & Đặc trưng Hình học (NCCN Data Hub)")
    print(f"- **Khách hàng:** {prod['customer_name'] or '—'} (`{prod['customer_code'] or '—'}`)")
    print(f"- **Mác thép xuyên suốt:** `{prod['steel_grade']}` | **Công nghệ đúc:** `{prod['casting_process']}` | **Phiên bản hiện hành:** `v{prod['current_tech_version_no']}`")
    print(
        f"- **Đặc trưng hình học:** Dày thành `{prod.get('wall_thickness_min_mm') or '—'} ÷ {prod.get('wall_thickness_max_mm') or '—'} mm` | "
        f"Lõi cát: `{'Có' if prod.get('has_sand_core') else 'Không'}` | "
        f"Kích thước bao: `{prod.get('bounding_box_mm') or '—'}` | "
        f"Số nút nhiệt chính: `{prod.get('thermal_hotspot_count') or '—'}`"
    )
    print(f"- **Ngưỡng chân không yêu cầu:** `{_fmt_vac(prod['vacuum_min_kgcm2'], prod['vacuum_max_kgcm2'])}`")
    print(f"- **Nhiệt độ rót chuẩn:** `{prod['pour_temp_min_c'] or '—'} ÷ {prod['pour_temp_max_c'] or '—'} °C` | **Vận tốc rót chuẩn:** `{prod['pour_speed_min_kgs'] or '—'} ÷ {prod['pour_speed_max_kgs'] or '—'} kg/s`")
    for v in versions[:3]:
        print(f"  - *Lịch sử `v{v['version_no']}` ({v['effective_from']}):* {v['change_summary'] or 'Bản gốc'}")

    print("\n## 2. Thống kê Đánh giá & Khuyết tật (`BM.KTCN.04.03`)")
    if tot_eval == 0:
        print("- **CẢNH BÁO TRUNG THỰC (`N = 0`):** Chưa có báo cáo kiểm tra `BM.KTCN.04.03` trong CSDL. Không đủ căn cứ thống kê kết luận nguyên nhân thực nghiệm.")
    else:
        print(
            f"- **Tổng mẫu đánh giá:** `N = {tot_eval}` SP | **Xử lý (sửa lại):** `{tot_rw}` SP (`{rw_pct}%`) | "
            f"**Hỏng (hủy):** `{tot_sc}` SP (`{sc_pct}%`) | **Biên trên Wilson 95% tổng lỗi:** `{wilson95}%`"
        )
        for r in eval_rows[:10]:
            if r["is_100_pass"]:
                print(f"  - `{r['report_date']}` [{r['workshop_name']}]: Đánh giá `{r['evaluated_qty']}` SP → **Đạt 100%**.")
            else:
                print(
                    f"  - `{r['report_date']}` [{r['workshop_name']}]: ĐG `{r['evaluated_qty']}` SP | "
                    f"Xử lý: `{r['rework_qty'] or 0}` ({r['rework_name'] or '—'}) | "
                    f"Hỏng: `{r['scrap_qty'] or 0}` ({r['scrap_name'] or '—'}) | "
                    f"Vị trí: *{r['loc_name'] or 'Chưa ghi'}* | Xử lý: `{r['handling_mode'] or '—'}` | Ghi chú: {r['note'] or '—'}"
                )

    print("\n## 3. Truy vết Mẻ Đúc 1 (`BM.KTCN.04.02` — Cửa sổ trễ ~5 ngày & Mã Rót Chung Thùng)")
    latest_eval_date = eval_rows[0]["report_date"] if eval_rows else None
    if not cast_rows:
        print("- Chưa có dòng báo cáo Đúc 1 (`BM.KTCN.04.02`) cho mã này.")
    else:
        for c in cast_rows[:8]:
            lag_note = ""
            if latest_eval_date:
                lag_days = (latest_eval_date - c["report_date"]).days
                in_win = " — TRONG CỬA SỔ TRỄ ĐÚC 2–10 NGÀY" if 1 <= lag_days <= 10 else ""
                lag_note = f" *(cách ngày báo lỗi {lag_days} ngày{in_win})*"
            viol = f" ⚠️ VI PHẠM NGƯỠNG `{c['violation_flags_json']}`" if c["has_spec_violation"] else " (Đạt ngưỡng)"
            print(
                f"- Ngày đúc `{c['report_date']}` ({c['shift_label']}){lag_note}: SL `{c['cast_qty_text']}` (`{c['cast_total_pcs']}` cái) | "
                f"Áp thực tế `{_fmt_vac(c['vacuum_actual_min_kgcm2'], c['vacuum_actual_max_kgcm2'])}` | "
                f"Nhiệt `{c['pour_temp_actual_c']} °C` | Vận tốc `{c['pour_speed_actual_kgs']} kg/s`{viol} | "
                f"Bất thường: *{c['anomaly_note'] or 'Không'}*"
            )
    if peers:
        print("- **Đối chiếu Mã Rót Chung Thùng (`PourGroup`):**")
        for p in peers:
            p_pct = round(p["peer_def_qty"] * 100.0 / p["peer_eval_qty"], 1) if p["peer_eval_qty"] > 0 else 0.0
            print(
                f"  - `{p['code']} ({p['name']})` rót chung ngày `{p['cast_date']}`: "
                f"Đánh giá `{p['peer_eval_qty']}` SP → Tổng lỗi hạ nguồn `{p_pct}%`."
            )

    print("\n## 4. Vấn đề Công nghệ, Dự án Kaizen & Kho Tri thức Dùng Chung Phòng NCCN (`KnowledgeEntry`)")
    for t in tickets:
        print(
            f"- **Ticket `{t['code']}` (`{t['status']}`):** Triệu chứng *{t['symptom_name']}* → "
            f"Bản chất đúc: `{t['metallurgical_defect_class'] or 'Chưa phân lớp'}` | "
            f"Dữ kiện hiện trường: `{t['interview_facts_json'] or {}}` | Chốt gốc: {t['verified_root_cause'] or 'Đang điều tra'}"
        )
    for kz in kaizens:
        print(
            f"- **Dự án Kaizen `{kz['code']}` ({kz['name']} — `{kz['status']}`):** "
            f"Lỗi trước `{kz['before_defect_rate_pct']}%` → sau `{kz['after_defect_rate_pct']}%` | Kết luận: {kz['conclusion_note'] or '—'}"
        )
    if ontology_matches:
        print("- **Quy tắc Ontology khớp ngữ cảnh lỗi thực tế (`FoundryOntologyRule`):**")
        for r in ontology_matches[:5]:
            params_str = ", ".join(str(p) for p in (r.get("linked_process_params_json") or []))
            print(f"  - **`{r['concept_code']}` — {r['canonical_name']}** (`{r['metallurgical_class']}` | Phạm vi: `{r['process_scope']}`)")
            if params_str:
                print(f"    - *Biến công nghệ liên quan:* {params_str}")
            if r.get("recommended_checks_markdown"):
                print(f"    - *Kiểm tra khuyến nghị:* {r['recommended_checks_markdown']}")

    for k in kb_docs:
        raw_txt = (k.get("raw_text") or "").strip()
        excerpt = raw_txt[:1600] + ("\n  ... (còn tiếp)" if len(raw_txt) > 1600 else "")
        page_lbl = k.get("page_label") or "Toàn văn"
        print(f"- **[{k['source_type']}] `{k['doc_code'] or k['title']}`** — {k['title']} *(Nhãn: `{page_lbl}`)*:")
        for line in excerpt.splitlines():
            print(f"  {line}" if line.strip() else "")

    resolved_prod_dir: Path | None = None
    if prod.get("drive_folder_ref") and drive_root:
        cand_dir = drive_root / prod["drive_folder_ref"]
        if cand_dir.is_dir():
            resolved_prod_dir = cand_dir
    if resolved_prod_dir is None and local_prod_dir is not None:
        resolved_prod_dir = local_prod_dir

    _print_local_files_section(resolved_prod_dir)


if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] == "list":
        cmd_list()
    elif sys.argv[1] == "dossier":
        cmd_dossier(sys.argv[2] if len(sys.argv) >= 3 else ".")
    else:
        cmd_dossier(sys.argv[1])
