"""
Công cụ Read-only truy xuất Hồ sơ Bệnh án Sản phẩm Đúc VICO từ PostgreSQL (tài khoản vico_readonly)
kết hợp liệt kê file thực tế trong Folder Sản phẩm (khóa cứng thư mục 'Hợp đồng').

Cách chạy:
  F:/Projects/QualityManagement/.venv/Scripts/python.exe qms_dossier.py list
  F:/Projects/QualityManagement/.venv/Scripts/python.exe qms_dossier.py dossier AL.WW02
  F:/Projects/QualityManagement/.venv/Scripts/python.exe qms_dossier.py dossier .
"""
from __future__ import annotations

from datetime import timedelta
import math
import os
from pathlib import Path
import re
import sys

import psycopg
from psycopg.rows import dict_row

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

DEFAULT_READONLY_DSN = "postgresql://vico_readonly:vico_readonly_2026@localhost:5433/vico_qms"
DEFAULT_DRIVE_ROOT = Path(r"F:\Projects\QualityManagement\drive_sandbox\Ho_so_ky_thuat_VICO")
ALLOWED_SUBFOLDERS = ("HDCN", "Ảnh lỗi", "Báo cáo chất lượng")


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
    dsn = os.getenv("VICO_QMS_READONLY_DSN", DEFAULT_READONLY_DSN)
    return psycopg.connect(dsn, autocommit=True, row_factory=dict_row)


def cmd_list() -> None:
    with _connect() as conn:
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
    print("| Mã SP | Tên sản phẩm | Đang SX | Mác thép | Công nghệ | Tổng SL ĐG (04.03) | Số mẻ Đúc 1 (04.02) | Thư mục Drive/Sandbox |")
    print("| :--- | :--- | :---: | :--- | :---: | ---: | ---: | :--- |")
    for r in rows:
        flag = "Có" if r["is_active_production"] else "Tạm dừng"
        print(
            f"| `{r['code']}` | {r['name']} | {flag} | {r['steel_grade']} | `{r['casting_process']}` "
            f"| {r['eval_qty']} | {r['cast_batches']} | `{r['drive_folder_ref'] or '—'}` |"
        )


def _resolve_product(conn, target: str) -> dict:
    raw = target.strip()
    if raw in {".", "./", ".\\"} or os.path.exists(raw):
        folder_name = Path(raw).resolve().name
        m = re.match(r"^([A-Za-z]{1,2}\.[A-Za-z0-9.]+)", folder_name)
        raw = m.group(1) if m else folder_name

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
        (raw, f"%{raw}%", f"%{raw}%", raw),
    ).fetchone()
    if not prod:
        sys.exit(f"Không tìm thấy sản phẩm khớp '{target}' trong CSDL QMS.")
    return prod


def cmd_dossier(target: str) -> None:
    drive_root = Path(os.getenv("VICO_DRIVE_ROOT", str(DEFAULT_DRIVE_ROOT)))
    with _connect() as conn:
        prod = _resolve_product(conn, target)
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

        kb_docs = conn.execute(
            """
            SELECT source_type, doc_code, title, raw_text
            FROM knowledge_entries
            WHERE (product_id = %s OR product_group_code = %s OR product_id IS NULL)
              AND sync_status != 'OBSOLETE'
              AND NOT (source_type = 'RD_EXPERIMENT' AND sync_status = 'NEEDS_REVIEW')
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
            LIMIT 8
            """,
            (pid, prod["code"].split(".")[0], pid, prod["code"].split(".")[0]),
        ).fetchall()

        plant_prof = None
        try:
            plant_prof = conn.execute(
                "SELECT * FROM plant_profiles WHERE singleton_key = 'DEFAULT' LIMIT 1"
            ).fetchone()
        except Exception:
            plant_prof = None

    # Tổng hợp thống kê BM.04.03 không cộng trùng giữa các dòng lỗi con của cùng 1 line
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

    print("\n## 4. Vấn đề Công nghệ, Dự án Kaizen & Kho Tri thức (`KnowledgeEntry`)")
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
    for k in kb_docs:
        snippet = (k["raw_text"] or "").replace("\n", " ")[:280]
        print(f"- **[{k['source_type']}] `{k['doc_code'] or k['title']}`:** {snippet}...")

    print("\n## 5. Tệp Thực tế trong Folder Sản phẩm (Đã khóa cứng `Hợp đồng`)")
    if prod["drive_folder_ref"]:
        prod_dir = drive_root / prod["drive_folder_ref"]
        print(f"- **Đường dẫn gốc SP:** `{prod_dir}`")
        for sub in ALLOWED_SUBFOLDERS:
            sub_dir = prod_dir / sub
            files = sorted([p for p in sub_dir.rglob("*") if p.is_file()]) if sub_dir.exists() else []
            print(f"- **Thư mục `{sub}/` ({len(files)} tệp):**")
            for fp in files[:15]:
                print(f"  - `{fp}`")
    else:
        print("- Sản phẩm chưa gắn `drive_folder_ref`.")


if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] == "list":
        cmd_list()
    elif sys.argv[1] == "dossier":
        cmd_dossier(sys.argv[2] if len(sys.argv) >= 3 else ".")
    else:
        cmd_dossier(sys.argv[1])
