from datetime import date, datetime

from tests.conftest import login_headers


def test_duc1_night_shift_opened_at_5_30_am_resolves_to_previous_day(client_and_sandbox):
    client, _ = client_and_sandbox
    headers = login_headers(client, "duc1@vico.vn")

    # Mở báo cáo lúc 05:30 sáng ngày 24/10/2026 tại PX Đúc 1 -> phải hiểu là Ca đêm 23/10 -> 24/10
    resp = client.get(
        "/api/catalog/shifts/resolve",
        params={"workshop_code": "PX_DUC_1", "at": "2026-10-24T05:30:00"},
        headers=headers,
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["report_date"] == str(date(2026, 10, 23))
    assert data["shift_code"] == "DUC1_CA_DEM"
    assert data["crosses_midnight"] is True
    assert data["form_code"] == "BM.KTCN.04.02"
    assert "23/10 → 24/10" in data["display_label"]

    # Mở lúc 06:15 sáng ngay sau khi kết thúc ca lúc 6h vẫn gắn về Ca đêm 23/10 -> 24/10
    resp_after_6 = client.get(
        "/api/catalog/shifts/resolve",
        params={"workshop_code": "PX_DUC_1", "at": "2026-10-24T06:15:00"},
        headers=headers,
    )
    assert resp_after_6.status_code == 200
    assert resp_after_6.json()["report_date"] == "2026-10-23"

    # Mở lúc 22:15 tối ngày 23/10/2026 -> bắt đầu ca đêm 23/10 -> 24/10
    resp_evening = client.get(
        "/api/catalog/shifts/resolve",
        params={"workshop_code": "PX_DUC_1", "at": "2026-10-23T22:15:00"},
        headers=headers,
    )
    assert resp_evening.status_code == 200
    assert resp_evening.json()["report_date"] == "2026-10-23"


def test_hoan_thien_day_shift_and_gcck_three_shifts(client_and_sandbox):
    client, _ = client_and_sandbox
    headers = login_headers(client, "hoanthien@vico.vn")

    # PX Hoàn thiện mở lúc 16:00 chiều ngày 24/10/2026
    resp_ht = client.get(
        "/api/catalog/shifts/resolve",
        params={"workshop_code": "PX_HOAN_THIEN", "at": datetime(2026, 10, 24, 16, 0).isoformat()},
        headers=headers,
    )
    assert resp_ht.status_code == 200
    ht = resp_ht.json()
    assert ht["report_date"] == "2026-10-24"
    assert ht["crosses_midnight"] is False
    assert ht["form_code"] == "BM.KTCN.04.03"

    # PX GCCK Ca 3 mở lúc 01:30 sáng ngày 24/10/2026 -> report_date lùi về 23/10/2026
    resp_gcck = client.get(
        "/api/catalog/shifts/resolve",
        params={"workshop_code": "PX_GCCK", "at": "2026-10-24T01:30:00"},
        headers=headers,
    )
    assert resp_gcck.status_code == 200
    gcck = resp_gcck.json()
    assert gcck["shift_code"] == "GCCK_CA_3"
    assert gcck["report_date"] == "2026-10-23"
