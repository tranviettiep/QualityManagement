from tests.conftest import login_headers


def test_agent_lessons_blocks_workshop_with_403(client_and_sandbox):
    client, _ = client_and_sandbox
    assert client.get("/api/agent-lessons/summary").status_code == 401
    for ws_email in ("hoanthien@vico.vn", "duc1@vico.vn"):
        headers = login_headers(client, ws_email)
        assert client.get("/api/agent-lessons/summary", headers=headers).status_code == 403
        assert client.get("/api/agent-lessons", headers=headers).status_code == 403
        assert (
            client.post(
                "/api/agent-lessons",
                headers=headers,
                json={
                    "agent_name": "cad-expert",
                    "title": "Test",
                    "raw_markdown": "Body",
                },
            ).status_code
            == 403
        )


def test_agent_lessons_upsert_dedup_and_commercial_block(client_and_sandbox):
    client, _ = client_and_sandbox
    nccn_headers = login_headers(client, "kysu.nccn@vico.vn")

    payload = {
        "agent_name": "vico-casting-professor",
        "lesson_key": "LFC-901",
        "category": "lfc",
        "title": "Giữ áp suất chân không âm ổn định khi rót LFC",
        "symptom": "Rỗ bề mặt ở góc nóng",
        "root_cause": "Hụt áp -0.45 so với yêu cầu -0.55",
        "rule_fix": "Kiểm tra màng PE và áp đáy thùng trước khi rót",
        "raw_markdown": "### [LFC-901] Giữ áp suất chân không âm ổn định khi rót LFC\nKiểm tra màng PE.",
        "source_file": "lessons_lfc.md",
        "product_code": "AL.WW02",
    }

    r1 = client.post("/api/agent-lessons", headers=nccn_headers, json=payload)
    assert r1.status_code == 201, r1.text
    d1 = r1.json()
    assert d1["created"] is True
    assert d1["lesson"]["status"] == "PENDING_REVIEW"

    # Push identical lesson -> deduped
    r2 = client.post("/api/agent-lessons", headers=nccn_headers, json=payload)
    assert r2.status_code == 201, r2.text
    assert r2.json()["created"] is False
    assert r2.json()["lesson"]["id"] == d1["lesson"]["id"]

    # Commercial keyword blocked (VI + EN)
    for bad_text in ("Xem trong Hợp đồng số 123", "Check quotation file first"):
        bad = client.post(
            "/api/agent-lessons",
            headers=nccn_headers,
            json={
                "agent_name": "vico-casting-professor",
                "title": "Bad lesson",
                "raw_markdown": bad_text,
            },
        )
        assert bad.status_code == 400, bad.text

    # Batch ingest with 1 new + 1 dup + 1 commercial rejected
    batch = client.post(
        "/api/agent-lessons/batch",
        headers=nccn_headers,
        json={
            "lessons": [
                payload,
                {
                    "agent_name": "cad-expert",
                    "lesson_key": "BH-99",
                    "category": "cad_2d",
                    "title": "Khóa chéo biên dạng 3 hình chiếu trước khi dựng khối",
                    "raw_markdown": "### BH-99: Khóa chéo biên dạng\nĐảm bảo khớp cả 3 chiếu.",
                    "source_file": "cad-lessons-learned.md",
                },
                {
                    "agent_name": "cam-expert",
                    "title": "Invalid commercial",
                    "raw_markdown": "Đơn hàng khách VIP giá 5000 USD",
                },
            ]
        },
    )
    assert batch.status_code == 200, batch.text
    bdata = batch.json()
    assert bdata["created_count"] == 1
    assert bdata["duplicate_count"] == 1
    assert len(bdata["rejected"]) == 1


def test_agent_learning_promote_kb_quick_review_and_proposal_lifecycle(client_and_sandbox):
    client, _ = client_and_sandbox
    nccn_headers = login_headers(client, "kysu.nccn@vico.vn")
    admin_headers = login_headers(client, "admin@vico.vn")
    bgd_headers = login_headers(client, "chutich@vico.vn")

    r = client.post(
        "/api/agent-lessons",
        headers=nccn_headers,
        json={
            "agent_name": "vico-casting-professor",
            "lesson_key": "MET-901",
            "category": "metallurgy",
            "title": "Kiểm soát nhiệt rót Mn18Cr2 tránh nứt nóng",
            "symptom": "Nứt nóng tại cổ đậu ngót",
            "root_cause": "Nhiệt rót quá cao làm hạt thô",
            "rule_fix": "Khống chế nhiệt rót theo HDCN hiện hành",
            "raw_markdown": "Khống chế nhiệt rót Mn18Cr2",
            "product_code": "AL.WW02",
        },
    )
    assert r.status_code == 201, r.text
    lesson_id = r.json()["lesson"]["id"]

    # Non-curator (BAN_GIAM_DOC has ai_chat.access but not kb.curate) gets 403
    assert (
        client.post(f"/api/agent-lessons/{lesson_id}/promote-kb", headers=bgd_headers).status_code
        == 403
    )
    assert (
        client.post("/api/agent-lessons/quick-review", headers=bgd_headers).status_code
        == 403
    )

    # Admin (has kb.curate) triggers quick review offline (heuristic fallback)
    qr = client.post("/api/agent-lessons/quick-review", headers=admin_headers)
    assert qr.status_code == 200, qr.text
    qdata = qr.json()
    assert qdata["analyzed_lessons"] >= 1
    assert qdata["created_count"] >= 1
    proposal_id = qdata["proposals"][0]["id"]

    # Mark applied before APPROVED must fail
    bad_apply = client.post(
        f"/api/agent-lessons/proposals/{proposal_id}/mark-applied",
        headers=admin_headers,
        json={"applied_commit": "abc123"},
    )
    assert bad_apply.status_code == 400

    # Approve -> Mark Applied
    dec = client.post(
        f"/api/agent-lessons/proposals/{proposal_id}/decide",
        headers=admin_headers,
        json={"status": "APPROVED", "decision_note": "Đồng ý áp dụng"},
    )
    assert dec.status_code == 200, dec.text
    assert dec.json()["status"] == "APPROVED"

    app_resp = client.post(
        f"/api/agent-lessons/proposals/{proposal_id}/mark-applied",
        headers=admin_headers,
        json={"applied_commit": "local-patch-v1"},
    )
    assert app_resp.status_code == 200, app_resp.text
    assert app_resp.json()["status"] == "APPLIED"
    assert app_resp.json()["applied_commit"] == "local-patch-v1"

    # Promote lesson to KB LESSON_CARD
    prom = client.post(
        f"/api/agent-lessons/{lesson_id}/promote-kb", headers=admin_headers
    )
    assert prom.status_code == 200, prom.text
    kb_entry_id = prom.json()["kb_entry_id"]
    assert kb_entry_id > 0

    kb_list = client.get("/api/kb/entries?source_type=LESSON_CARD", headers=admin_headers)
    assert kb_list.status_code == 200
    assert any(e["id"] == kb_entry_id for e in kb_list.json())

    # Summary matches state
    summary = client.get("/api/agent-lessons/summary", headers=admin_headers)
    assert summary.status_code == 200
    s = summary.json()
    assert s["total_lessons"] >= 1
    assert s["promoted_lessons"] >= 1
    assert s["applied_proposals"] >= 1


def test_agent_lesson_upsert_by_key_and_unproposed_filter(client_and_sandbox):
    client, _ = client_and_sandbox
    nccn_headers = login_headers(client, "kysu.nccn@vico.vn")
    admin_headers = login_headers(client, "admin@vico.vn")

    base_payload = {
        "agent_name": "cad-expert",
        "lesson_key": "BH-77",
        "category": "cad_2d",
        "title": "Tiêu đề bản đầu BH-77",
        "rule_fix": "Quy tắc bản đầu",
        "raw_markdown": "### BH-77: Tiêu đề bản đầu\nQuy tắc bản đầu.",
        "source_file": "cad-lessons-learned.md",
    }
    r1 = client.post("/api/agent-lessons", headers=nccn_headers, json=base_payload)
    assert r1.status_code == 201, r1.text
    assert r1.json()["created"] is True
    assert r1.json()["updated"] is False
    lid = r1.json()["lesson"]["id"]

    # Edit wording of same BH-77 -> updates in place (no duplicate row)
    edited_payload = dict(base_payload)
    edited_payload["title"] = "Tiêu đề BH-77 đã tinh gọn"
    edited_payload["raw_markdown"] = "### BH-77: Đã tinh gọn\nNội dung mới."
    r2 = client.post("/api/agent-lessons", headers=nccn_headers, json=edited_payload)
    assert r2.status_code == 201, r2.text
    assert r2.json()["created"] is False
    assert r2.json()["updated"] is True
    assert r2.json()["lesson"]["id"] == lid
    assert r2.json()["lesson"]["title"] == "Tiêu đề BH-77 đã tinh gọn"

    all_bh77 = [
        x
        for x in client.get("/api/agent-lessons?agent_name=cad-expert", headers=nccn_headers).json()
        if x["lesson_key"] == "BH-77"
    ]
    assert len(all_bh77) == 1

    # Create a PENDING proposal referencing [lid] -> only_unproposed=true excludes it
    prop = client.post(
        "/api/agent-lessons/proposals",
        headers=admin_headers,
        json={
            "agent_name": "cad-expert",
            "proposal_type": "RULE_UPDATE",
            "title": "Cập nhật BH-77",
            "summary": "Áp dụng BH-77 đã tinh gọn",
            "related_lesson_ids": [lid],
        },
    )
    assert prop.status_code == 201, prop.text

    unproposed = client.get(
        "/api/agent-lessons?status=PENDING_REVIEW&only_unproposed=true",
        headers=nccn_headers,
    )
    assert unproposed.status_code == 200
    assert all(x["id"] != lid for x in unproposed.json())

    # Quick review again -> must not create duplicate proposal for already-proposed lesson
    qr = client.post("/api/agent-lessons/quick-review", headers=admin_headers)
    assert qr.status_code == 200
    assert qr.json()["analyzed_lessons"] == 0
    assert qr.json()["created_count"] == 0


def test_agent_evaluations_metrics_and_before_after_impact(client_and_sandbox):
    client, _ = client_and_sandbox
    nccn_headers = login_headers(client, "kysu.nccn@vico.vn")
    admin_headers = login_headers(client, "admin@vico.vn")
    ws_headers = login_headers(client, "hoanthien@vico.vn")

    # Workshop blocked 403
    assert client.get("/api/agent-lessons/metrics", headers=ws_headers).status_code == 403
    assert (
        client.post(
            "/api/agent-lessons/evaluations",
            headers=ws_headers,
            json={
                "agent_name": "cam-expert",
                "task_summary": "Test",
                "outcome_level": "PASS_FIRST_TRY",
            },
        ).status_code
        == 403
    )

    # Commercial leak blocked 400
    bad = client.post(
        "/api/agent-lessons/evaluations",
        headers=nccn_headers,
        json={
            "agent_name": "vico-casting-professor",
            "task_summary": "Phân tích Hợp đồng 999",
            "outcome_level": "MINOR_FIX",
        },
    )
    assert bad.status_code == 400

    # Create 2 evaluations for cad-expert
    e1 = client.post(
        "/api/agent-lessons/evaluations",
        headers=nccn_headers,
        json={
            "agent_name": "cad-expert",
            "task_ref": "DEMO-01",
            "task_summary": "Dựng 3D nắp hộp đơn giản",
            "outcome_level": "PASS_FIRST_TRY",
            "iterations": 1,
            "auto_gate_status": "PASS",
        },
    )
    assert e1.status_code == 201, e1.text
    assert e1.json()["satisfaction_pct"] == 100
    assert e1.json()["first_pass_ok"] is True

    e2 = client.post(
        "/api/agent-lessons/evaluations",
        headers=nccn_headers,
        json={
            "agent_name": "cad-expert",
            "task_ref": "DEMO-02",
            "task_summary": "Xuất TechDraw A4",
            "outcome_level": "MAJOR_REWORK",
            "iterations": 3,
            "auto_gate_status": "FAIL",
            "failure_tags": ["TechDraw", "Đọc sai bản vẽ"],
        },
    )
    assert e2.status_code == 201, e2.text
    ev2_id = e2.json()["id"]
    assert e2.json()["satisfaction_pct"] == 40
    assert e2.json()["first_pass_ok"] is False

    # Verify outcome by curator
    ver = client.patch(
        f"/api/agent-lessons/evaluations/{ev2_id}/verify",
        headers=admin_headers,
        json={"verified_outcome": "VERIFIED_PARTIAL", "verified_note": "Cần chỉnh dim"},
    )
    assert ver.status_code == 200, ver.text
    assert ver.json()["verified_outcome"] == "VERIFIED_PARTIAL"

    # Metrics check
    met = client.get("/api/agent-lessons/metrics?days=30", headers=nccn_headers)
    assert met.status_code == 200, met.text
    m = met.json()
    assert m["overall_eval_count"] == 2
    assert m["overall_avg_satisfaction_pct"] == 70.0
    assert m["overall_first_pass_rate_pct"] == 50.0
    cad_bucket = next(b for b in m["by_agent"] if b["agent_name"] == "cad-expert")
    assert cad_bucket["eval_count"] == 2
    assert cad_bucket["top_failure_tags"][0]["tag"] in ("TechDraw", "Đọc sai bản vẽ")
