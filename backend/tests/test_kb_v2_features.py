from __future__ import annotations

import io

import docx
import openpyxl
from pptx import Presentation

from tests.conftest import login_headers


def _make_sample_rnd_docx_bytes() -> bytes:
    d = docx.Document()
    d.add_heading("Báo cáo Thí nghiệm Cải tiến Sơn Khuôn LFC Mã ALKTOP", level=1)
    d.add_paragraph("Mục tiêu: Khắc phục hiện tượng cháy cát góc lượn hốc sâu.")
    d.add_paragraph(
        "Phương án 1 thất bại: Độ Baume sơn 38 °Bé quá loãng gây thủng màng sơn và bám cát nặng (không đạt, cấm lặp lại)."
    )
    d.add_paragraph(
        "Phương án chốt thành công: Nâng độ Baume sơn Zircon lên 44,5 °Bé, sơn 2 lớp sấy 28h ở 48°C giúp bề mặt sạch 100%."
    )
    tbl = d.add_table(rows=2, cols=3)
    tbl.rows[0].cells[0].text = "Mẫu thử"
    tbl.rows[0].cells[1].text = "Độ Baume"
    tbl.rows[0].cells[2].text = "Kết quả"
    tbl.rows[1].cells[0].text = "Mẫu M2"
    tbl.rows[1].cells[1].text = "44.5 °Bé"
    tbl.rows[1].cells[2].text = "Thành công tối ưu"
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


def _make_sample_xlsx_bytes() -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "ThongSoLo"
    ws.append(["Thiết bị", "Giới hạn Min", "Giới hạn Max"])
    ws.append(["Lò cảm ứng trung tần 1 tấn", "1540 °C", "1625 °C"])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _make_sample_pptx_bytes() -> bytes:
    prs = Presentation()
    slide_layout = prs.slide_layouts[1]
    slide = prs.slides.add_slide(slide_layout)
    slide.shapes.title.text = "Chuyên đề Kiểm soát Độ ẩm Xốp EPS Mùa Nồm"
    slide.placeholders[1].text = (
        "Dấu hiệu: bọt khí tròn nhẵn dưới lớp gia công khi độ ẩm phòng sấy vượt 45%."
    )
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


def test_kb_v2_end_to_end_governance_and_multiformat(client_and_sandbox):
    client, sandbox_dir = client_and_sandbox
    admin_headers = login_headers(client, "admin@vico.vn")
    nccn_headers = login_headers(client, "dulieu.nccn@vico.vn")
    kysu_headers = login_headers(client, "kysu.nccn@vico.vn")
    gdkt_headers = login_headers(client, "gd.kythuat@vico.vn")

    # 1. Tầng 1: Hồ sơ Nền Nhà máy & Từ điển Ontology nhẹ
    prof_resp = client.get("/api/kb/plant-profile", headers=kysu_headers)
    assert prof_resp.status_code == 200
    assert "Lost Foam LFC" in prof_resp.json()["plant_scale_markdown"]

    upd_prof = client.put(
        "/api/kb/plant-profile",
        headers=kysu_headers,
        json={
            "plant_scale_markdown": prof_resp.json()["plant_scale_markdown"]
            + "\n- Công suất lò 1000kg/mẻ.",
            "equipment_limits_markdown": prof_resp.json()["equipment_limits_markdown"],
            "qc_instruments_markdown": prof_resp.json()["qc_instruments_markdown"],
            "qc_gates_and_weld_rules_markdown": prof_resp.json()[
                "qc_gates_and_weld_rules_markdown"
            ],
        },
    )
    assert upd_prof.status_code == 200
    assert "1000kg/mẻ" in upd_prof.json()["plant_scale_markdown"]

    onto = client.get("/api/kb/ontology", headers=kysu_headers).json()
    assert len(onto) >= 6

    # 2. Chặn tuyệt đối file Hợp đồng / Báo giá thương mại ở cổng upload
    blocked = client.post(
        "/api/kb/upload-document",
        headers=kysu_headers,
        files={
            "file": (
                "Hop_dong_bao_gia_khach_hang.docx",
                _make_sample_rnd_docx_bytes(),
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
        data={"source_type": "SOP", "process_scope": "ALL"},
    )
    assert blocked.status_code == 400
    assert "cấm tuyệt đối" in blocked.json()["detail"].lower()

    # 3. Upload báo cáo R&D (.docx có bảng) -> bắt buộc NEEDS_REVIEW & Duyệt đối chiếu song song
    up_rnd = client.post(
        "/api/kb/upload-document",
        headers=kysu_headers,
        files={
            "file": (
                "BC_Thi_Nghiem_Son_Zircon_445Be.docx",
                _make_sample_rnd_docx_bytes(),
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
        data={
            "source_type": "RD_EXPERIMENT",
            "process_scope": "MOLDING_LFC",
            "title": "Thí nghiệm độ Baume sơn Zircon 44.5 °Bé chống cháy cát",
        },
    )
    assert up_rnd.status_code == 200, up_rnd.text
    rnd_entry = up_rnd.json()["entry"]
    assert rnd_entry["sync_status"] == "NEEDS_REVIEW"
    assert "| Mẫu thử | Độ Baume | Kết quả |" in rnd_entry["raw_text"]
    assert "38" in rnd_entry["structured_json"]["failed_trials"]
    assert "44,5" in rnd_entry["structured_json"]["verified_solution"]

    # Khi chưa duyệt READY -> không được lọt vào kết quả tra cứu AI RAG
    pre_hits = client.get(
        "/api/kb/search",
        params={"q": "sơn Zircon 44.5 °Bé chống cháy cát"},
        headers=kysu_headers,
    ).json()
    assert all(h["id"] != rnd_entry["id"] for h in pre_hits)

    # Cố bấm duyệt READY khi chưa tick xác nhận đủ 2 trường đối chiếu -> bị chặn 400
    bad_approve = client.put(
        f"/api/kb/entries/{rnd_entry['id']}",
        headers=kysu_headers,
        json={"sync_status": "READY", "verified_failed_trials": True},
    )
    assert bad_approve.status_code == 400

    # Tick xác nhận đủ cả failed_trials & verified_solution -> lên READY thành công!
    good_approve = client.put(
        f"/api/kb/entries/{rnd_entry['id']}",
        headers=kysu_headers,
        json={
            "sync_status": "READY",
            "verified_failed_trials": True,
            "verified_solution_confirm": True,
        },
    )
    assert good_approve.status_code == 200
    assert good_approve.json()["sync_status"] == "READY"

    post_hits = client.get(
        "/api/kb/search",
        params={"q": "sơn Zircon 44.5 °Bé chống cháy cát"},
        headers=kysu_headers,
    ).json()
    assert any(h["id"] == rnd_entry["id"] for h in post_hits)

    # 4. Upload Excel (.xlsx) & PowerPoint (.pptx) & Sách độc quyền dài chia đoạn (REFERENCE_BOOK)
    up_xlsx = client.post(
        "/api/kb/upload-document",
        headers=nccn_headers,
        files={
            "file": (
                "Bang_gioi_han_lo_trung_tan.xlsx",
                _make_sample_xlsx_bytes(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
        data={"source_type": "SOP", "process_scope": "MELTING_POURING"},
    )
    assert up_xlsx.status_code == 200
    assert "1625 °C" in up_xlsx.json()["entry"]["raw_text"]

    up_pptx = client.post(
        "/api/kb/upload-document",
        headers=kysu_headers,
        files={
            "file": (
                "Chuyen_de_say_xop_mua_nom.pptx",
                _make_sample_pptx_bytes(),
                "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            )
        },
        data={"source_type": "LESSON_CARD", "process_scope": "FOAM_PATTERN"},
    )
    assert up_pptx.status_code == 200
    assert "phòng sấy vượt 45%" in up_pptx.json()["entry"]["raw_text"]

    long_book_md = (
        "[Trang 1]\n# Chương 1: Cơ chế Nhiệt phân Xốp EPS\n"
        + ("Nhiệt phân polystyrene sinh khí styrene và carbon bóng ở khe hẹp khuôn cát. " * 60)
        + "\n| Nhiệt độ | Tốc độ thoát khí |\n| --- | --- |\n| 1580 °C | Ổn định |\n"
        + "\n[Trang 2]\n# Chương 2: Kiểm soát Nhựa Alfaset Độc Quyền\n"
        + ("Tỷ lệ chất đóng rắn ester quyết định thời gian tháo mẫu và độ bền uốn khuôn cát nhựa. " * 60)
    ).encode("utf-8")

    up_book = client.post(
        "/api/kb/upload-document",
        headers=nccn_headers,
        files={"file": ("So_tay_doc_quyen_VICO.md", long_book_md, "text/markdown")},
        data={
            "source_type": "REFERENCE_BOOK",
            "process_scope": "ALL",
            "title": "Sổ tay Công nghệ Đúc Độc Quyền VICO",
            "is_restricted": "true",
        },
    )
    assert up_book.status_code == 200, up_book.text
    assert up_book.json()["chunks_created"] >= 2

    # Kiểm tra phân quyền kb.view_restricted: tắt quyền của KY_SU_NCCN -> không thấy sách hạn chế
    client.put(
        "/api/rbac/matrix",
        headers=admin_headers,
        json={
            "updates": [
                {
                    "role_code": "KY_SU_NCCN",
                    "permission_key": "kb.view_restricted",
                    "is_allowed": False,
                }
            ]
        },
    )
    restricted_hits = client.get(
        "/api/kb/search",
        params={"q": "chất đóng rắn ester khuôn cát nhựa"},
        headers=kysu_headers,
    ).json()
    assert all(not h["is_restricted"] for h in restricted_hits)

    # Admin có quyền kb.view_restricted -> tìm thấy đúng đoạn Chương 2 kèm page_label!
    admin_book_hits = client.get(
        "/api/kb/search",
        params={"q": "chất đóng rắn ester khuôn cát nhựa"},
        headers=admin_headers,
    ).json()
    assert any(
        h["is_restricted"] and "Trang 2" in (h["page_label"] or "")
        for h in admin_book_hits
    )

    # Khôi phục quyền mặc định
    client.post("/api/rbac/reset-defaults", headers=admin_headers)

    # 5. Đặc trưng hình học SP & Tìm mã tương đồng học chéo + Bộ câu hỏi kiểm chuẩn + Ngân sách AI
    prods = client.get("/api/products", headers=nccn_headers).json()
    target_p = next(p for p in prods if p["code"] == "AL.WW02")
    patched_p = client.patch(
        f"/api/products/{target_p['id']}",
        headers=nccn_headers,
        json={
            "wall_thickness_min_mm": 12.5,
            "wall_thickness_max_mm": 40.0,
            "has_sand_core": False,
            "bounding_box_mm": "640x480x270",
            "thermal_hotspot_count": 2,
        },
    )
    assert patched_p.status_code == 200
    assert patched_p.json()["wall_thickness_min_mm"] == 12.5

    sim_prods = client.get(
        f"/api/kb/similar-products/{target_p['id']}", headers=kysu_headers
    ).json()
    assert len(sim_prods) >= 1
    assert any(sp["product_code"] == "AL.WW01" for sp in sim_prods)

    # Chạy bộ câu hỏi kiểm chuẩn (Golden Test Set)
    eval_res = client.post("/api/kb/eval-run", headers=kysu_headers)
    assert eval_res.status_code == 200
    assert eval_res.json()["total_cases"] >= 4
    assert eval_res.json()["hit_at_5_pct"] >= 75.0

    # Kiểm tra cấu hình AI & che khóa API an toàn + Trợ lý tư vấn dự phòng mượt
    cfg_upd = client.put(
        "/api/kb/ai-config",
        headers=admin_headers,
        json={
            "monthly_budget_limit_usd": 300.0,
            "warn_threshold_usd": 200.0,
            "flash_only_threshold_usd": 270.0,
        },
    )
    assert cfg_upd.status_code == 200
    assert cfg_upd.json()["monthly_budget_limit_usd"] == 300.0

    ask_resp = client.post(
        "/api/kb/ask",
        headers=kysu_headers,
        json={
            "question": "Bị váng đen mép keo mặt bích dòng ALKTOP cần kiểm tra gì?",
            "product_id": target_p["id"],
        },
    )
    assert ask_resp.status_code == 200
    ask_body = ask_resp.json()
    assert len(ask_body["ontology_matches"]) >= 1
    assert len(ask_body["citations"]) >= 1
    assert "HDCN" in ask_body["hierarchy_rule"]

    reidx = client.post("/api/kb/reindex", headers=nccn_headers)
    assert reidx.status_code == 200
    assert reidx.json()["reindexed_count"] >= 4

    # 6. Đồng bộ tài liệu kỹ thuật đặt trực tiếp ở gốc folder Sản phẩm trên Drive (chặn Báo giá/Ảnh)
    manual_prod_dir = sandbox_dir / "Co_khi_Thinh_Hung" / "San_pham" / "PT_TH01_Guong_bi"
    manual_prod_dir.mkdir(parents=True, exist_ok=True)
    (manual_prod_dir / "2026-10-17_Guong_bi_MJ1516.txt").write_text(
        "HDCN thực tế Guồng bi định hướng máy MJ1516: độ cứng sau tôi 58–62 HRC, không rỗ co gờ bi.",
        encoding="utf-8",
    )
    (manual_prod_dir / "Bao_gia_thuong_mai_MJ1516.txt").write_text(
        "Đơn giá mật cấm nạp RAG", encoding="utf-8"
    )
    (manual_prod_dir / "20261017_anh_loi.jpg").write_bytes(b"fake-jpg")

    linked_resp = client.patch(
        f"/api/products/{target_p['id']}",
        headers=nccn_headers,
        json={"manual_drive_folder_url": "Co_khi_Thinh_Hung/San_pham/PT_TH01_Guong_bi"},
    )
    assert linked_resp.status_code == 200, linked_resp.text

    sync_resp = client.post(
        f"/api/kb/sync-drive?product_id={target_p['id']}", headers=nccn_headers
    )
    assert sync_resp.status_code == 200, sync_resp.text
    assert sync_resp.json()["synced_files"] == 1

    direct_hits = client.get(
        "/api/kb/search",
        params={"q": "Guồng bi định hướng máy MJ1516 58–62 HRC"},
        headers=kysu_headers,
    ).json()
    assert any("2026-10-17_Guong_bi_MJ1516.txt" in h["title"] for h in direct_hits)
    assert all("Bao_gia_thuong_mai" not in h["title"] for h in direct_hits)

    # 7. Dự án cải tiến 0s–90s: Vector hóa dự án có sẵn & Tự động vector hóa khi tạo dự án mới
    kaizen_list = client.get("/api/kaizen/projects", headers=kysu_headers).json()
    da001 = next(kp for kp in kaizen_list if kp["code"] == "DA-2026-001")
    vec_da001 = client.post(
        f"/api/kaizen/projects/{da001['id']}/vectorize", headers=kysu_headers
    )
    assert vec_da001.status_code == 200, vec_da001.text
    assert vec_da001.json()["doc_code"] == "KAIZEN-DA-2026-001"
    assert vec_da001.json()["sync_status"] == "READY"
    assert "SẬP KHUÔN @35s" in vec_da001.json()["structured_json"]["failed_trials"]
    assert "13.6 kg/s" in vec_da001.json()["structured_json"]["verified_solution"]

    # Kỹ sư không có quyền tự chốt COMPLETED khi chưa được Giám đốc Kỹ thuật duyệt
    forbid_kz = client.post(
        "/api/kaizen/projects",
        headers=kysu_headers,
        json={
            "code": "DA-2026-099",
            "name": "Cải tiến áp âm chân không đúc LFC bích cọc 1342M",
            "owner_name": "Kỹ sư NCCN",
            "status": "COMPLETED",
        },
    )
    assert forbid_kz.status_code == 403

    new_kz = client.post(
        "/api/kaizen/projects",
        headers=gdkt_headers,
        json={
            "code": "DA-2026-099",
            "name": "Cải tiến áp âm chân không đúc LFC bích cọc 1342M",
            "owner_name": "Kỹ sư NCCN",
            "product_id": target_p["id"],
            "status": "COMPLETED",
            "start_date": "2026-11-01",
            "end_date": "2026-11-01",
            "before_defect_rate_pct": 18.5,
            "after_defect_rate_pct": 2.1,
            "process_params_json": {"baume": "44.0 °Bé", "drying_hours": "30h @ 48°C"},
            "conclusion_note": "Chốt vận tốc rót 14.8 kg/s và giữ áp âm -0.58 kg/cm² giúp triệt tiêu kẹt xỉ.",
            "auto_vectorize_to_kb": True,
            "samples": [
                {
                    "sample_order": 1,
                    "sample_code": "T1-Hỏng",
                    "trial_date": "2026-11-01",
                    "pour_temp_c": 1602.0,
                    "vacuum_summary_text": "0.45 - Sập",
                    "pour_speed_kgs": 8.9,
                    "is_collapsed": True,
                    "collapse_second": 28,
                    "is_best_sample": False,
                    "result_summary": "Sập vòm cát sớm ở giây 28",
                    "pressure_points": [
                        {"second_mark": 0, "vacuum_load_kgcm2": 0.48},
                        {"second_mark": 28, "vacuum_load_kgcm2": 0.15, "event_label": "Sập giây 28"},
                    ],
                },
                {
                    "sample_order": 2,
                    "sample_code": "T2-Chốt",
                    "trial_date": "2026-11-01",
                    "pour_temp_c": 1578.0,
                    "vacuum_summary_text": "0.56 - 0.61",
                    "pour_speed_kgs": 14.8,
                    "is_collapsed": False,
                    "is_best_sample": True,
                    "result_summary": "Cháy lên đậu giây 38, phôi đạt 100%",
                    "pressure_points": [
                        {"second_mark": 0, "vacuum_load_kgcm2": 0.56},
                        {"second_mark": 38, "vacuum_load_kgcm2": 0.61, "event_label": "Cháy lên đậu giây 38"},
                    ],
                },
            ],
        },
    )
    assert new_kz.status_code == 201, new_kz.text

    kz_hits = client.get(
        "/api/kb/search",
        params={"q": "vận tốc rót 14.8 kg/s cháy lên đậu giây 38"},
        headers=kysu_headers,
    ).json()
    assert any(h["doc_code"] == "KAIZEN-DA-2026-099" for h in kz_hits)

    # 8. Chương trình cải tiến đa sản phẩm / nhóm SP + Báo cáo đọc trực tiếp trên App + Quyền QT_DU_LIEU_NCCN
    me_nccn = client.get("/api/auth/me", headers=nccn_headers).json()
    assert me_nccn["permissions"]["kaizen.manage"] is True

    proj_drive_dir = sandbox_dir / "Du_an_Cai_tien_Drive" / "DA_NHOM_ALKTOP"
    proj_drive_dir.mkdir(parents=True, exist_ok=True)
    (proj_drive_dir / "Bao_cao_nhiet_luyen_dot_1.txt").write_text(
        "Kết quả đo độ cứng HB sau thường hóa 920°C đạt đồng đều 165-178 HB trên toàn bộ gân bích.",
        encoding="utf-8",
    )
    (proj_drive_dir / "Hop_dong_mua_bi_thep.txt").write_text(
        "Giá mật cấm đồng bộ", encoding="utf-8"
    )

    p_second = prods[1] if len(prods) > 1 else target_p
    multi_kz = client.post(
        "/api/kaizen/projects",
        headers=nccn_headers,
        json={
            "code": "DA-2026-MULTI",
            "name": "Chương trình giảm lượng nhựa Alfaset & ổn định độ cứng nhóm ALKTOP",
            "product_ids": [target_p["id"], p_second["id"]],
            "process_scope": "MOLDING_ALFASET",
            "status": "ACTIVE",
            "owner_name": "Phòng NCCN",
            "problem_statement": "Giảm tiêu hao nhựa Alfaset từ 1.35% xuống 1.10% mà không giảm cường độ nén.",
            "metric_unit": "% nhựa/cát",
            "before_defect_rate_pct": 1.35,
            "target_metric_value": 1.10,
            "start_date": "2026-11-01",
            "drive_folder_url": "Du_an_Cai_tien_Drive/DA_NHOM_ALKTOP",
        },
    )
    assert multi_kz.status_code == 201, multi_kz.text
    multi_proj = multi_kz.json()
    assert len(multi_proj["linked_products"]) >= 1

    # Thêm đợt thử nghiệm tùy biến (không có đường cong 0s-90s)
    tr_resp = client.post(
        f"/api/kaizen/projects/{multi_proj['id']}/trials",
        headers=nccn_headers,
        json={
            "sample_code": "Đợt 1",
            "trial_date": "2026-11-01",
            "change_summary": "Hạ nhựa từ 1.35% xuống 1.12%, sàng bụi mịn < 0.2%",
            "outcome_status": "ADOPTED",
            "custom_params_json": {"Tỷ lệ nhựa": "1.12%", "Cường độ 2h": "1.45 MPa"},
            "result_summary": "Khuôn cứng chắc, bề mặt vật đúc sạch bóng.",
        },
    )
    assert tr_resp.status_code == 201, tr_resp.text

    # Tải trực tiếp file báo cáo tùy biến lên dự án & đọc nội dung ngay trên App
    up_rep = client.post(
        f"/api/kaizen/projects/{multi_proj['id']}/reports/upload",
        headers=nccn_headers,
        data={"title": "Bảng tổng kết mẻ thử Alfaset"},
        files={
            "file": (
                "Tong_ket_Alfaset.md",
                "Tiết kiệm 18% chi phí nhựa Ester-cured Phenolic, không cháy cát góc R.".encode(
                    "utf-8"
                ),
                "text/markdown",
            )
        },
    )
    assert up_rep.status_code == 201, up_rep.text
    rep_item = up_rep.json()
    assert "Ester-cured Phenolic" in rep_item["extracted_markdown"]

    stream_resp = client.get(
        f"/api/kaizen/reports/{rep_item['id']}/content", headers=kysu_headers
    )
    assert stream_resp.status_code == 200
    assert "Ester-cured Phenolic" in stream_resp.content.decode("utf-8")

    # Đồng bộ báo cáo từ Folder Google Drive riêng của dự án (chặn Hợp đồng)
    sync_kz = client.post(
        f"/api/kaizen/projects/{multi_proj['id']}/sync-drive", headers=nccn_headers
    )
    assert sync_kz.status_code == 200, sync_kz.text
    synced_proj = sync_kz.json()["project"]
    rep_titles = [r["title"] for r in synced_proj["reports"]]
    assert any("Bao_cao_nhiet_luyen_dot_1.txt" in t for t in rep_titles)
    assert all("Hop_dong" not in t for t in rep_titles)

    # Chốt nghiệm thu dự án (yêu cầu quyền Giám đốc Kỹ thuật) & Vector hóa sang Kho Tri Thức
    assert (
        client.patch(
            f"/api/kaizen/projects/{multi_proj['id']}",
            headers=nccn_headers,
            json={"status": "COMPLETED"},
        ).status_code
        == 403
    )
    upd_kz = client.patch(
        f"/api/kaizen/projects/{multi_proj['id']}",
        headers=gdkt_headers,
        json={
            "status": "COMPLETED",
            "after_defect_rate_pct": 1.12,
            "conclusion_note": "Chuẩn hóa tỷ lệ nhựa Alfaset 1.12% cho toàn nhóm ALKTOP.",
            "auto_vectorize_to_kb": True,
        },
    )
    assert upd_kz.status_code == 200, upd_kz.text

    multi_hits = client.get(
        "/api/kb/search",
        params={"q": "Ester-cured Phenolic 165-178 HB", "product_id": p_second["id"]},
        headers=kysu_headers,
    ).json()
    assert any(h["doc_code"] == "KAIZEN-DA-2026-MULTI" for h in multi_hits)

    # Kiểm tra sản phẩm thứ 2 trong danh sách cũng thấy dự án cải tiến & báo cáo trên Hồ sơ Kỹ thuật SP
    ws_p2 = client.get(
        f"/api/ai-chat/products/{p_second['id']}/workspace", headers=nccn_headers
    ).json()
    assert any(
        kp["code"] == "DA-2026-MULTI" and len(kp["reports"]) >= 2
        for kp in ws_p2["tech_group"]["kaizen_projects"]
    )

    # 9. Màn hình Dự Án & Chương Trình Cải Tiến (Kanban 3 trạng thái, Task nhỏ, Báo cáo Dự án duyệt -> Vector hóa & Sửa cập nhật KB, Giám đốc Kỹ thuật)
    me_gdkt = client.get("/api/auth/me", headers=gdkt_headers).json()
    assert me_gdkt["user"]["role_code"] == "GIAM_DOC_KY_THUAT"
    assert me_gdkt["permissions"]["kaizen.approve"] is True
    assert client.get("/api/auth/me", headers=kysu_headers).json()["permissions"]["kaizen.approve"] is False

    # 9.1 Tạo dự án tối giản (chỉ bắt buộc Tên dự án & Phụ trách dự án) -> Mặc định NEW (Tạo mới)
    minimal_proj_resp = client.post(
        "/api/kaizen/projects",
        headers=kysu_headers,
        json={
            "name": "Cải tiến lọc bọt gốm Ceramic bích trụ điện gió",
            "owner_name": "KS. Trần Minh Quân",
            "problem_statement": "Khử tạp chất xỉ li ti mặt trên sau tiện tinh.",
            "notes": "Thử song song lưới lọc 10ppi và 20ppi.",
            "product_ids": [target_p["id"]],
        },
    )
    assert minimal_proj_resp.status_code == 201, minimal_proj_resp.text
    min_proj = minimal_proj_resp.json()
    assert min_proj["status"] == "NEW"
    assert min_proj["start_date"] is None
    assert min_proj["owner_name"] == "KS. Trần Minh Quân"

    # Chuyển dự án sang Đang triển khai (IN_PROGRESS)
    in_prog_resp = client.patch(
        f"/api/kaizen/projects/{min_proj['id']}",
        headers=kysu_headers,
        json={"status": "IN_PROGRESS", "start_date": "2026-11-02"},
    )
    assert in_prog_resp.status_code == 200
    assert in_prog_resp.json()["status"] == "IN_PROGRESS"

    # 9.2 Thêm các task nhỏ trong dự án (Đang triển khai / Hoàn thành)
    t1_resp = client.post(
        f"/api/kaizen/projects/{min_proj['id']}/tasks",
        headers=kysu_headers,
        json={"title": "Đặt mua 50 viên lọc gốm SiC 15ppi", "assignee_name": "Vật tư & NCCN"},
    )
    assert t1_resp.status_code == 201
    t1 = t1_resp.json()
    assert t1["status"] == "IN_PROGRESS"

    t2_resp = client.post(
        f"/api/kaizen/projects/{min_proj['id']}/tasks",
        headers=kysu_headers,
        json={"title": "Rót thử 5 khuôn mẻ đầu tiên", "assignee_name": "PX Đúc 1"},
    )
    assert t2_resp.status_code == 201
    t2 = t2_resp.json()

    t1_done = client.patch(
        f"/api/kaizen/projects/{min_proj['id']}/tasks/{t1['id']}",
        headers=kysu_headers,
        json={"status": "COMPLETED"},
    )
    assert t1_done.status_code == 200
    assert t1_done.json()["status"] == "COMPLETED"

    assert (
        client.delete(
            f"/api/kaizen/projects/{min_proj['id']}/tasks/{t2['id']}",
            headers=kysu_headers,
        ).status_code
        == 200
    )

    # 9.3 Một dự án có nhiều báo cáo (báo cáo gõ trực tiếp không cần file + báo cáo kèm file)
    rep_a_resp = client.post(
        "/api/kaizen/reports",
        headers=kysu_headers,
        data={
            "kaizen_project_id": str(min_proj["id"]),
            "title": "Báo cáo đợt 1 — Thử lọc gốm SiC 15ppi",
            "report_content": "Đặt cốc lọc SiC 15ppi tại chân ống rót giúp giữ sạch xỉ nhôm silicat, năng suất rót giảm 6%.",
        },
    )
    assert rep_a_resp.status_code == 201, rep_a_resp.text
    rep_a = rep_a_resp.json()
    assert rep_a["status"] == "PENDING_APPROVAL"
    assert rep_a["original_filename"] is None

    rep_b_resp = client.post(
        "/api/kaizen/reports",
        headers=kysu_headers,
        data={
            "kaizen_project_id": str(min_proj["id"]),
            "title": "Báo cáo đợt 2 — Siêu âm UT & Chốt kích thước hốc lọc",
            "report_content": "Mở rộng tiết diện rãnh dẫn sau lọc tỉ lệ 1 : 1.2 : 1.4.",
        },
        files={
            "file": (
                "Ket_qua_UT_dot2.md",
                "Kiểm tra UT 100% đạt cấp 1, không còn tín hiệu dội xỉ.".encode("utf-8"),
                "text/markdown",
            )
        },
    )
    assert rep_b_resp.status_code == 201, rep_b_resp.text
    rep_b = rep_b_resp.json()
    assert rep_b["status"] == "PENDING_APPROVAL"

    # Chưa duyệt -> chưa cho phép Vector hóa sang Kho Tri Thức
    assert (
        client.post(
            f"/api/kaizen/reports/{rep_a['id']}/vectorize", headers=kysu_headers
        ).status_code
        == 400
    )
    # Kỹ sư không được tự duyệt báo cáo
    assert (
        client.post(
            f"/api/kaizen/reports/{rep_a['id']}/approve", headers=kysu_headers
        ).status_code
        == 403
    )

    # 9.4 Giám đốc Kỹ thuật phê duyệt báo cáo sang Hoàn thành -> Chuyển Vector hóa sang Kho Tri Thức
    app_rep_a = client.post(
        f"/api/kaizen/reports/{rep_a['id']}/approve", headers=gdkt_headers
    )
    assert app_rep_a.status_code == 200, app_rep_a.text
    assert app_rep_a.json()["status"] == "COMPLETED"
    assert app_rep_a.json()["approved_by"] is not None

    vec_rep_a = client.post(
        f"/api/kaizen/reports/{rep_a['id']}/vectorize", headers=kysu_headers
    )
    assert vec_rep_a.status_code == 200, vec_rep_a.text
    vec_data = vec_rep_a.json()
    kb_id_first = vec_data["kb_entry_id"]
    assert kb_id_first is not None
    assert vec_data["kb_doc_code"] == f"KZ-REP-{rep_a['id']}"
    assert vec_data["kb_sync_status"] == "READY"

    hits_v1 = client.get(
        "/api/kb/search",
        params={"q": "cốc lọc SiC 15ppi xỉ nhôm silicat", "product_id": target_p["id"]},
        headers=kysu_headers,
    ).json()
    assert any(h["id"] == kb_id_first for h in hits_v1)

    # 9.5 Sửa báo cáo & bấm Cập nhật Tri thức -> Cập nhật đúng bản ghi KB cũ (không sinh trùng)
    edit_rep_a = client.put(
        f"/api/kaizen/reports/{rep_a['id']}",
        headers=kysu_headers,
        data={
            "title": "Báo cáo đợt 1 (Đã hiệu chỉnh) — Lọc gốm SiC 20ppi chuẩn hóa",
            "report_content": "Chốt đổi sang lọc gốm SiC 20ppi kích thước 75x75x22mm, nhiệt độ rót bù thêm +12°C (1592°C).",
            "update_kb": "true",
        },
    )
    assert edit_rep_a.status_code == 200, edit_rep_a.text
    edited_rep = edit_rep_a.json()
    assert edited_rep["kb_entry_id"] == kb_id_first

    hits_v2 = client.get(
        "/api/kb/search",
        params={"q": "SiC 20ppi kích thước 75x75x22mm 1592°C"},
        headers=kysu_headers,
    ).json()
    assert any(h["id"] == kb_id_first for h in hits_v2)

    all_entries_for_rep = [
        e
        for e in client.get("/api/kb/entries", headers=kysu_headers).json()
        if e["doc_code"] == f"KZ-REP-{rep_a['id']}"
    ]
    assert len(all_entries_for_rep) == 1

    # 9.6 Tab Quản lý Báo cáo Dự án dạng bảng có bộ lọc
    filtered_reps = client.get(
        "/api/kaizen/reports",
        params={
            "project_id": min_proj["id"],
            "status": "COMPLETED",
            "vector_status": "VECTORIZED",
        },
        headers=kysu_headers,
    ).json()
    assert len(filtered_reps) == 1
    assert filtered_reps[0]["id"] == rep_a["id"]
    assert filtered_reps[0]["project_code"] == min_proj["code"]

    # 9.7 Giám đốc Kỹ thuật phê duyệt nghiệm thu Dự án sang Hoàn thành
    assert (
        client.post(
            f"/api/kaizen/projects/{min_proj['id']}/approve", headers=kysu_headers
        ).status_code
        == 403
    )
    approved_proj = client.post(
        f"/api/kaizen/projects/{min_proj['id']}/approve", headers=gdkt_headers
    )
    assert approved_proj.status_code == 200, approved_proj.text
    assert approved_proj.json()["status"] == "COMPLETED"
    assert approved_proj.json()["approved_by"] is not None



def _google_http_error(status: int, reason: str = "notFound"):
    import json

    import httplib2
    from googleapiclient.errors import HttpError

    body = json.dumps(
        {"error": {"code": status, "message": reason, "errors": [{"reason": reason}]}}
    ).encode()
    return HttpError(httplib2.Response({"status": status}), body)


def test_kb_sync_drive_skips_inaccessible_folders_and_files(client_and_sandbox, monkeypatch):
    """Một thư mục/tệp 404/403 không được làm dừng đồng bộ các sản phẩm còn lại."""
    from app.services.drive_adapter import LocalSandboxDriveAdapter

    client, _ = client_and_sandbox
    headers = login_headers(client, "dulieu.nccn@vico.vn")
    baseline = client.post("/api/kb/sync-drive", headers=headers).json()
    assert baseline["synced_files"] >= 1
    assert baseline["skipped_folders"] == []

    orig_list = LocalSandboxDriveAdapter.list_rag_allowed_files
    refs: list[str] = []

    def record(self, ref):
        refs.append(ref)
        return orig_list(self, ref)

    monkeypatch.setattr(LocalSandboxDriveAdapter, "list_rag_allowed_files", record)
    client.post("/api/kb/sync-drive", headers=headers)
    assert len(refs) >= 2
    broken = {refs[0]: _google_http_error(404)}

    def flaky(self, ref):
        if ref in broken:
            raise broken[ref]
        return orig_list(self, ref)

    monkeypatch.setattr(LocalSandboxDriveAdapter, "list_rag_allowed_files", flaky)
    for status, reason in ((404, "notFound"), (403, "insufficientFilePermissions")):
        broken[refs[0]] = _google_http_error(status, reason)
        resp = client.post("/api/kb/sync-drive", headers=headers)
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["products_scanned"] == baseline["products_scanned"]
        assert body["skipped_folders_count"] >= 1
        assert str(status) in body["skipped_folders"][0]["reason"]

    # Đồng bộ riêng 1 sản phẩm hỏng phải báo rõ, không được báo thành công
    bad_id = body["skipped_folders"][0]["product_id"]
    one = client.post(f"/api/ai-chat/products/{bad_id}/sync-drive", headers=headers)
    assert one.status_code == 400
    assert body["skipped_folders"][0]["product_code"] in one.json()["detail"]

    # Vượt hạn mức gọi API không phải lỗi của riêng thư mục -> vẫn phải báo lỗi
    broken[refs[0]] = _google_http_error(403, "userRateLimitExceeded")
    assert client.post("/api/kb/sync-drive", headers=headers).status_code == 502

    # Tệp không tải được: bỏ qua từng tệp
    broken.clear()

    def denied(self, ref):
        raise _google_http_error(404)

    monkeypatch.setattr(LocalSandboxDriveAdapter, "read_photo_bytes", denied)
    body = client.post("/api/kb/sync-drive", headers=headers).json()
    assert body["synced_files"] == 0
    assert body["skipped_files_count"] == baseline["synced_files"]
