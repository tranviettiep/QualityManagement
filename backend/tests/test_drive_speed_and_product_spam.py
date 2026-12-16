"""Chống bấm liên tục khi tạo Sản phẩm + tăng tốc các thao tác Google Drive."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import threading
import time
from typing import Any

from app.main import app
from app.services import drive_adapter as drive_mod
from app.services.ai_product_chat_service import count_drive_photos_for_folders
from app.services.drive_adapter import (
    GoogleDriveApiAdapter,
    LocalSandboxDriveAdapter,
    get_drive_adapter,
    invalidate_photo_count,
)
from tests.conftest import login_headers


class _SlowCountingSandbox(LocalSandboxDriveAdapter):
    """Giả lập Drive chậm (như Google thật) và đếm số lần tạo cây thư mục."""

    calls = 0
    lock = threading.Lock()

    def ensure_product_folder_tree(self, **kwargs: Any):  # type: ignore[override]
        with _SlowCountingSandbox.lock:
            _SlowCountingSandbox.calls += 1
        time.sleep(0.4)
        return super().ensure_product_folder_tree(**kwargs)


def _create_payload(client, headers, name: str) -> dict[str, Any]:
    custs = {c["code"]: c for c in client.get("/api/catalog/customers", headers=headers).json()}
    grps = {g["code"]: g for g in client.get("/api/catalog/product-groups", headers=headers).json()}
    return {
        "name": name,
        "customer_id": custs["WW"]["id"],
        "product_group_id": grps["IS"]["id"],
        "steel_grade": "SCW480",
        "create_drive_folders": True,
    }


def test_spam_create_product_makes_one_product_and_one_drive_tree(client_and_sandbox) -> None:
    client, sandbox_root = client_and_sandbox
    nccn = login_headers(client, "dulieu.nccn@vico.vn")
    payload = _create_payload(client, nccn, "ISHIZUE BAM LIEN TUC 01")

    _SlowCountingSandbox.calls = 0
    app.dependency_overrides[get_drive_adapter] = lambda: _SlowCountingSandbox(sandbox_root)

    def _post(_: int):
        return client.post("/api/products", headers=nccn, json=payload)

    with ThreadPoolExecutor(max_workers=6) as pool:
        responses = list(pool.map(_post, range(6)))

    codes = sorted(r.status_code for r in responses)
    assert codes == [201, 409, 409, 409, 409, 409], [r.text for r in responses]
    assert all(r.status_code != 500 for r in responses)
    assert _SlowCountingSandbox.calls == 1, "Chỉ yêu cầu thắng mới được tạo cây thư mục Drive"

    same_name = [
        p
        for p in client.get("/api/products", headers=nccn).json()
        if p["name"] == "ISHIZUE BAM LIEN TUC 01"
    ]
    assert len(same_name) == 1
    rejected = next(r for r in responses if r.status_code == 409)
    assert "đã có sản phẩm" in rejected.json()["detail"]


def test_duplicate_product_name_is_blocked_case_and_space_insensitive(client_and_sandbox) -> None:
    client, _ = client_and_sandbox
    nccn = login_headers(client, "dulieu.nccn@vico.vn")
    first = client.post(
        "/api/products", headers=nccn, json=_create_payload(client, nccn, "Sản phẩm test 5")
    )
    assert first.status_code == 201, first.text

    again = client.post(
        "/api/products", headers=nccn, json=_create_payload(client, nccn, "  sản phẩm   TEST 5 ")
    )
    assert again.status_code == 409
    assert first.json()["code"] in again.json()["detail"]


class _FakeGoogleAdapter:
    backend_name = "google_drive"

    def __init__(self) -> None:
        self.calls: list[str] = []
        self.lock = threading.Lock()

    def for_worker_thread(self):
        return self

    def list_defect_photos_in_drive(self, ref: str) -> list[dict[str, Any]]:
        with self.lock:
            self.calls.append(ref)
        time.sleep(0.2)
        if ref == "loi":
            raise RuntimeError("Drive 404")
        return [{"name": f"{ref}-{i}"} for i in range(len(ref))]


def test_photo_counts_run_in_parallel_and_are_cached() -> None:
    invalidate_photo_count(None)
    fake = _FakeGoogleAdapter()
    refs = ["a", "bb", "ccc", "dddd", "loi", "a"]

    started = time.perf_counter()
    counts = count_drive_photos_for_folders(fake, refs)  # type: ignore[arg-type]
    elapsed = time.perf_counter() - started

    assert counts == {"a": 1, "bb": 2, "ccc": 3, "dddd": 4, "loi": 0}
    assert sorted(fake.calls) == ["a", "bb", "ccc", "dddd", "loi"]  # ref trùng chỉ đếm 1 lần
    assert elapsed < 0.6, f"Phải gọi song song (5 x 0,2 s tuần tự = 1 s), đo được {elapsed:.2f}s"

    # Lần mở trang tiếp theo trong 5 phút: không gọi Drive nữa
    fake.calls.clear()
    assert count_drive_photos_for_folders(fake, refs) == counts  # type: ignore[arg-type]
    assert fake.calls == []

    # Tải/xóa ảnh qua hệ thống -> quên số cũ của đúng folder đó
    invalidate_photo_count("bb")
    count_drive_photos_for_folders(fake, refs)  # type: ignore[arg-type]
    assert fake.calls == ["bb"]
    invalidate_photo_count(None)


def test_drive_folder_ids_are_remembered_between_photo_uploads(monkeypatch) -> None:
    drive_mod.clear_drive_folder_cache()
    adapter = GoogleDriveApiAdapter(root_folder_id="ROOT", oauth_token_file="unused.json")
    lookups: list[tuple[str, str]] = []

    def _fake_uncached(parent_id: str, name: str) -> str:
        lookups.append((parent_id, name))
        return f"{parent_id}/{name}"

    monkeypatch.setattr(adapter, "_find_or_create_child_folder_uncached", _fake_uncached)

    for _ in range(5):  # 5 ảnh cùng 1 đợt báo cáo
        anh_loi = adapter._find_or_create_child_folder("PROD", "Ảnh lỗi")
        adapter._find_or_create_child_folder(anh_loi, "20261216_PX_CA1")

    assert lookups == [("PROD", "Ảnh lỗi"), ("PROD/Ảnh lỗi", "20261216_PX_CA1")]
    drive_mod.clear_drive_folder_cache()
