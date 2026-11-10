from pathlib import Path
import pytest

from app.services.drive_adapter import (
    PRODUCT_REQUIRED_SUBFOLDERS,
    LocalSandboxDriveAdapter,
    extract_google_drive_folder_id,
)


def test_create_4_canonical_subfolders_and_enforce_rag_hop_dong_exclusion(tmp_path: Path):
    adapter = LocalSandboxDriveAdapter(tmp_path / "Ho_so_ky_thuat_VICO")
    tree = adapter.ensure_product_folder_tree(
        customer_folder_name="WW - Win-Win",
        product_folder_name="IS.WW01 - ISHIZUE 457-1150",
    )

    assert set(tree.subfolders.keys()) == set(PRODUCT_REQUIRED_SUBFOLDERS)
    prod_dir = adapter.root_dir / tree.folder_ref
    for sub in ("HDCN", "Hợp đồng", "Ảnh lỗi", "Báo cáo chất lượng"):
        assert (prod_dir / sub).is_dir()

    # Đặt file giả lập vào cả 4 thư mục con
    (prod_dir / "HDCN" / "HDCN_IS_WW01.pdf").write_bytes(b"hdcn-content")
    (prod_dir / "Báo cáo chất lượng" / "Tong_ket_cai_tien.pdf").write_bytes(b"qa-report")
    (prod_dir / "Hợp đồng" / "Bao_gia_khach_hang_MAT.pdf").write_bytes(b"top-secret-price")
    (prod_dir / "Ảnh lỗi" / "2026-10-24_HoanThien_01.jpg").write_bytes(b"jpeg-bytes")

    # Quy luật 6: Bộ đọc AI RAG chỉ đọc HDCN và Báo cáo chất lượng, TUYỆT ĐỐI bỏ qua Hợp đồng
    rag_files = adapter.list_rag_allowed_files(tree.folder_ref)
    rag_names = {f.name for f in rag_files}
    rag_subfolders = {f.subfolder for f in rag_files}

    assert rag_names == {"HDCN_IS_WW01.pdf", "Tong_ket_cai_tien.pdf"}
    assert rag_subfolders == {"HDCN", "Báo cáo chất lượng"}
    assert "Bao_gia_khach_hang_MAT.pdf" not in rag_names
    assert "Hợp đồng" not in rag_subfolders


def test_sync_existing_legacy_folder_preserves_existing_files_and_suggests_match(tmp_path: Path):
    root = tmp_path / "Ho_so_ky_thuat_VICO"
    legacy_dir = root / "Win - Win" / "ISHIZUE 406Dw850"
    (legacy_dir / "HDCN").mkdir(parents=True)
    (legacy_dir / "Hợp đồng").mkdir(parents=True)
    existing_hdcn = legacy_dir / "HDCN" / "BVCN_cu.pdf"
    existing_contract = legacy_dir / "Hợp đồng" / "HopDong_2025.docx"
    existing_hdcn.write_text("ban ve cu", encoding="utf-8")
    existing_contract.write_text("hop dong cu", encoding="utf-8")

    adapter = LocalSandboxDriveAdapter(root)

    # Quét gợi ý folder gần đúng cho SP có alias '406-850' / 'ISHIZUE 406Dw850'
    candidates = adapter.scan_and_suggest_legacy_folders(
        customer_name="Win-Win",
        customer_aliases=["Win - Win", "W-W"],
        product_code="IS.WW05",
        product_name="ISHIZUE 406-850",
        product_aliases=["ISHIZUE 406Dw850"],
    )
    assert len(candidates) >= 1
    assert candidates[0].folder_ref == "Win - Win/ISHIZUE 406Dw850"

    # Đồng bộ thêm 2 thư mục con Ảnh lỗi & Báo cáo chất lượng mà không xóa dữ liệu cũ
    synced = adapter.ensure_product_folder_tree(
        customer_folder_name="Win-Win",
        product_folder_name="IS.WW05",
        existing_folder_ref=candidates[0].folder_ref,
    )
    assert (legacy_dir / "Ảnh lỗi").is_dir()
    assert (legacy_dir / "Báo cáo chất lượng").is_dir()
    assert existing_hdcn.read_text(encoding="utf-8") == "ban ve cu"
    assert existing_contract.read_text(encoding="utf-8") == "hop dong cu"
    assert set(synced.subfolders.keys()) == set(PRODUCT_REQUIRED_SUBFOLDERS)

    # Chặn path traversal ra ngoài sandbox
    with pytest.raises(ValueError):
        adapter.inspect_product_folder("../../outside_secret")


def test_extract_google_drive_folder_id_and_manual_folder_security_guard(tmp_path: Path):
    assert (
        extract_google_drive_folder_id(
            "https://drive.google.com/drive/folders/1njR0gNKqIjf2M0kCMNtKN7LCwlmLWMsp?usp=drive_link"
        )
        == "1njR0gNKqIjf2M0kCMNtKN7LCwlmLWMsp"
    )
    assert (
        extract_google_drive_folder_id(
            "https://drive.google.com/drive/u/0/folders/1QdETgLHl0ILcT0Yl20HI0EaH0B9njHCe"
        )
        == "1QdETgLHl0ILcT0Yl20HI0EaH0B9njHCe"
    )
    assert (
        extract_google_drive_folder_id("1QdETgLHl0ILcT0Yl20HI0EaH0B9njHCe")
        == "1QdETgLHl0ILcT0Yl20HI0EaH0B9njHCe"
    )
    with pytest.raises(ValueError, match="tệp tin"):
        extract_google_drive_folder_id(
            "https://drive.google.com/file/d/1QdETgLHl0ILcT0Yl20HI0EaH0B9njHCe/view"
        )

    adapter = LocalSandboxDriveAdapter(tmp_path / "Ho_so_ky_thuat_VICO")
    # Chặn trỏ thủ công vào thư mục Hợp đồng / ĐH,HĐ bảo mật
    with pytest.raises(ValueError, match="bảo mật"):
        adapter.resolve_manual_folder_ref("Cơ khí Thịnh Hưng/ĐH,HĐ")
    with pytest.raises(ValueError, match="bảo mật"):
        adapter.resolve_manual_folder_ref("Win-Win/Hợp đồng")

    # Trỏ thủ công vào folder Sản phẩm thực tế không tự sinh rác 4 folder con
    resolved = adapter.resolve_manual_folder_ref(
        "Cơ khí Thịnh Hưng/Sản phẩm/PT.TH01 - Guồng bi"
    )
    assert resolved["folder_ref"] == "Cơ khí Thịnh Hưng/Sản phẩm/PT.TH01 - Guồng bi"
    prod_dir = adapter.root_dir / resolved["folder_ref"]
    assert prod_dir.is_dir()
    assert list(prod_dir.iterdir()) == []

    # File kỹ thuật đặt trực tiếp ngay trong gốc folder Sản phẩm (như cấu trúc Drive thực tế VICO)
    # được phép quét cho RAG, nhưng file Hợp đồng / Báo giá / Ảnh lỗi đặt trực tiếp vẫn bị chặn 100%
    (prod_dir / "2026-10-17 Guồng bi- Định hướng bi máy MJ1516.pdf").write_bytes(b"pdf-spec")
    (prod_dir / "Bao_gia_khach_hang_PT_TH01.pdf").write_bytes(b"secret-quote")
    (prod_dir / "Hop_dong_kinh_te_2026.docx").write_bytes(b"secret-contract")
    (prod_dir / "20261017_PT.TH01_Ro-khi_01.jpg").write_bytes(b"defect-image")

    direct_rag = adapter.list_rag_allowed_files(resolved["folder_ref"])
    assert [f.name for f in direct_rag] == ["2026-10-17 Guồng bi- Định hướng bi máy MJ1516.pdf"]
    assert direct_rag[0].subfolder == "HDCN"
