import pytest

from app.services.code_generator import (
    CANONICAL_PRODUCT_GROUPS,
    generate_accompanying_doc_codes,
    generate_product_code,
    generate_shared_hdcn_code,
    suggest_individual_customer_code,
)


def test_canonical_25_product_groups_include_single_char_codes():
    assert len(CANONICAL_PRODUCT_GROUPS) == 25
    codes = {code for code, _ in CANONICAL_PRODUCT_GROUPS}
    assert "L" in codes
    assert "O" in codes
    assert "IS" in codes
    assert "AL" in codes
    assert "PT" in codes
    assert all(1 <= len(code) <= 2 for code in codes)


def test_single_part_product_codes():
    assert (
        generate_product_code(group_code="IS", customer_code="WW", drawing_seq=1)
        == "IS.WW01"
    )
    # 1-char group codes per Phụ lục A
    assert (
        generate_product_code(group_code="L", customer_code="CR", drawing_seq=1)
        == "L.CR01"
    )
    assert (
        generate_product_code(group_code="O", customer_code="WW", drawing_seq=9)
        == "O.WW09"
    )
    # Vietnamese Đ in enterprise customer code
    assert (
        generate_product_code(group_code="BA", customer_code="ĐPHU", drawing_seq=12)
        == "BA.ĐPHU12"
    )


def test_multi_part_product_codes_same_group_and_multi_group_pt_fallback():
    # Cùng 1 nhóm đặc tính -> giữ nguyên mã nhóm BU
    assert (
        generate_product_code(
            group_code="BU",
            customer_code="CH",
            drawing_seq=1,
            is_multi_part_drawing=True,
            is_multi_group_drawing=False,
            part_seq=1,
        )
        == "BU.CH01.01"
    )
    assert (
        generate_product_code(
            group_code="BU",
            customer_code="CH",
            drawing_seq=1,
            is_multi_part_drawing=True,
            is_multi_group_drawing=False,
            part_seq=2,
        )
        == "BU.CH01.02"
    )

    # Quy định III.2: Bản vẽ có nhiều chi tiết thuộc nhiều nhóm khác nhau -> tự động XX = PT
    assert (
        generate_product_code(
            group_code="BU",
            customer_code="CH",
            drawing_seq=1,
            is_multi_part_drawing=True,
            is_multi_group_drawing=True,
            part_seq=1,
        )
        == "PT.CH01.01"
    )


def test_invalid_inputs_raise_value_error():
    with pytest.raises(ValueError):
        generate_product_code(group_code="ABC", customer_code="WW", drawing_seq=1)
    with pytest.raises(ValueError):
        generate_product_code(group_code="IS", customer_code="WW", drawing_seq=0)
    with pytest.raises(ValueError):
        generate_product_code(
            group_code="BU",
            customer_code="CH",
            drawing_seq=1,
            is_multi_part_drawing=True,
            part_seq=None,
        )


def test_individual_customer_code_suggestion_and_collision_handling():
    assert suggest_individual_customer_code("Nguyễn Văn Anh") == "0NVA"
    assert (
        suggest_individual_customer_code("Nguyễn Văn Anh", existing_codes=["0NVA"])
        == "01NVA"
    )
    assert (
        suggest_individual_customer_code(
            "Đặng Quốc Bảo", existing_codes=["0DQB", "01DQB"]
        )
        == "02DQB"
    )


def test_accompanying_document_codes():
    docs = generate_accompanying_doc_codes(
        group_code="IS", customer_code="WW", drawing_seq=1, doc_version=1
    )
    assert docs["BVKT"] == "CN-BVKT-IS-WW01-V01"
    assert docs["BVCN"] == "CN-BVCN-IS-WW01-V01"
    assert docs["BVK"] == "CN-BVK-IS-WW01-V01"
    assert docs["BVM"] == "CN-BVM-IS-WW01-V01"
    assert docs["HDCN"] == "HDCN-IS-WW01"
    assert docs["HDNL"] == "HDNL-IS-WW-01"

    assert generate_shared_hdcn_code("WW", [3, 1, 2]) == "HDCN-WW(01,02,03)"
