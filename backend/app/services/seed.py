from datetime import UTC, date, datetime
import secrets
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.models import (
    Customer,
    DailyReport,
    DefectLocation,
    DefectTicket,
    DefectType,
    Factory,
    FoundryOntologyRule,
    KaizenProject,
    KaizenReportDocument,
    KaizenTask,
    KbEvalCase,
    KnowledgeEntry,
    PourGroup,
    PressurePoint,
    Product,
    ProductAlias,
    ProductFamily,
    ProductGroup,
    ProductTechVersion,
    RecommendationVersion,
    ReportDefectRow,
    ReportLine,
    RolePermission,
    Shift,
    TrialSample,
    User,
    WorkshopUnit,
)
from app.security import PERMISSION_DEFINITIONS, hash_password
from app.services.code_generator import (
    CANONICAL_PRODUCT_GROUPS,
    generate_accompanying_doc_codes,
)
from app.services.drive_adapter import DriveAdapter, LocalSandboxDriveAdapter
from app.services.ai_gateway_service import get_or_create_ai_config
from app.services.embedding_service import compute_text_embedding_with_model
from app.services.kb_service import (
    create_lesson_card_entry,
    get_or_create_plant_profile,
    sync_drive_hdcn_to_kb,
)


def seed_rbac_permissions(db: Session) -> None:
    existing = {
        (rp.role_code, rp.permission_key): rp
        for rp in db.scalars(select(RolePermission)).all()
    }
    for perm_def in PERMISSION_DEFINITIONS:
        perm_key = str(perm_def["key"])
        defaults = dict(perm_def["defaults"])  # type: ignore[arg-type]
        for role_code, is_allowed in defaults.items():
            if (role_code, perm_key) not in existing:
                db.add(
                    RolePermission(
                        role_code=role_code,
                        permission_key=perm_key,
                        is_allowed=bool(is_allowed),
                        updated_by="system_seed",
                    )
                )
    db.flush()


_SEED_PASSWORD_CACHE: dict[str, str] = {}


def _default_seed_password_hash() -> str | None:
    raw = settings.default_seed_password.strip()
    if not raw:
        return None
    cached = _SEED_PASSWORD_CACHE.get(raw)
    if cached is None:
        cached = hash_password(raw)
        _SEED_PASSWORD_CACHE[raw] = cached
    return cached


def seed_master_data(db: Session, drive_adapter: DriveAdapter | None = None) -> None:
    seed_rbac_permissions(db)
    get_or_create_ai_config(db)
    get_or_create_plant_profile(db)
    default_pw_hash = _default_seed_password_hash()
    now_utc = datetime.now(UTC)

    # Nếu cơ sở dữ liệu đã được khởi tạo trước đó, không khôi phục các danh mục người dùng đã xóa
    if db.scalar(select(User.id).limit(1)) is not None:
        if db.scalar(select(User.id).where(User.email == "gd.kythuat@vico.vn")) is None:
            db.add(
                User(
                    email="gd.kythuat@vico.vn",
                    full_name="Giám đốc Kỹ thuật VICO",
                    role_code="GIAM_DOC_KY_THUAT",
                    workshop_unit_id=None,
                    password_hash=default_pw_hash,
                    password_updated_at=now_utc if default_pw_hash else None,
                    created_by="system_seed",
                )
            )
        if db.scalar(select(User.id).where(User.email == "kscl@vico.vn")) is None:
            kscl_ws = db.scalar(
                select(WorkshopUnit).where(WorkshopUnit.code == "PHONG_KSCL")
            )
            db.add(
                User(
                    email="kscl@vico.vn",
                    full_name="Phòng Kiểm soát Chất lượng (KSCL / KCS)",
                    role_code="PHONG_KSCL",
                    workshop_unit_id=kscl_ws.id if kscl_ws else None,
                    password_hash=default_pw_hash,
                    password_updated_at=now_utc if default_pw_hash else None,
                    created_by="system_seed",
                )
            )
        if default_pw_hash:
            seed_users_without_pw = db.scalars(
                select(User).where(
                    User.created_by == "system_seed",
                    User.password_hash.is_(None),
                )
            ).all()
            for u in seed_users_without_pw:
                u.password_hash = default_pw_hash
                u.password_updated_at = now_utc
        db.commit()
        return

    # 1. Nhà máy (Nhà máy Chính & Nhà máy DISA)
    factories_seed = [
        (
            "MAIN",
            "Nhà máy Chính (LFC & Alfaset)",
            "Tuyến chuẩn: Mẫu xốp → Khuôn → Đúc 1 → Nhiệt luyện 1 → GCCK → Hoàn thiện",
        ),
        (
            "DISA",
            "Nhà máy DISA (DISAMATIC)",
            "Dây chuyền khuôn cát tươi DISAMATIC: Đúc 2 → Nhiệt luyện 2 (tạm chưa bật báo cáo ngày)",
        ),
    ]
    factory_map: dict[str, Factory] = {
        f.code: f for f in db.scalars(select(Factory)).all()
    }
    for code, name, desc in factories_seed:
        if code not in factory_map:
            f = Factory(code=code, name=name, description=desc, created_by="system_seed")
            db.add(f)
            db.flush()
            factory_map[code] = f

    # 2. Phân xưởng & Phòng ban (chỉ 4 phân xưởng nhà máy chính bật cờ báo cáo ngày trong MVP)
    workshops_seed = [
        ("MAIN", "PX_MAU_XOP", "PX Mẫu xốp", 1, False, None, "Tạo mẫu xốp, gắn công nghệ, sơn & sấy >= 24h"),
        ("MAIN", "PX_KHUON", "PX Khuôn (Alfaset)", 2, False, None, "Làm khuôn cát nhựa Alfaset"),
        ("MAIN", "PX_DUC_1", "PX Đúc 1 (LFC & Alfaset)", 3, True, "BM.KTCN.04.02", "Rót LFC & Alfaset, chủ lực ca đêm 21h–6h sáng"),
        ("MAIN", "PX_NHIET_LUYEN_1", "PX Nhiệt luyện 1", 4, True, "BM.KTCN.04.03", "Kiêm Làm sạch / Bắn bi / Cắt đậu sau đúc & Nhiệt luyện"),
        ("MAIN", "PX_GCCK", "PX Gia công cơ khí (GCCK)", 5, True, "BM.KTCN.04.03", "Tiện/phay (3 ca); lộ rỗ đánh dấu chuyển Hoàn thiện hàn đắp"),
        ("MAIN", "PX_HOAN_THIEN", "PX Hoàn thiện", 6, True, "BM.KTCN.04.03", "Đơn vị thí điểm đầu tiên: hàn đắp, mài phẳng, sơn, kiêm Bao gói"),
        ("MAIN", "PHONG_KSCL", "Phòng KSCL (QC)", 7, False, None, "10 nhân sự kiểm tra các công đoạn, quyết định Đạt/Sửa/Hủy, không lập BC riêng"),
        ("DISA", "PX_DUC_2", "PX Đúc 2 (DISAMATIC)", 8, False, None, "Dây chuyền DISAMATIC (2 ca) — tạm tắt cờ báo cáo ngày"),
        ("DISA", "PX_NHIET_LUYEN_2", "PX Nhiệt luyện 2 (DISA)", 9, False, None, "Nhiệt luyện DISA (3 ca) — tạm tắt cờ báo cáo ngày"),
    ]
    ws_map: dict[str, WorkshopUnit] = {
        w.code: w for w in db.scalars(select(WorkshopUnit)).all()
    }
    for f_code, code, name, seq, has_rep, form_code, desc in workshops_seed:
        if code not in ws_map:
            ws = WorkshopUnit(
                factory_id=factory_map[f_code].id,
                code=code,
                name=name,
                sequence_order=seq,
                has_daily_report=has_rep,
                default_form_code=form_code,
                description=desc,
                created_by="system_seed",
            )
            db.add(ws)
            db.flush()
            ws_map[code] = ws

    # 3. Ca làm việc chuẩn (Câu 4)
    shifts_seed = [
        ("CA_NGAY_CHUNG", "Ca ngày (07:00–17:00)", None, "07:00", "17:00", False),
        ("DUC1_CA_DEM", "Ca đêm Đúc 1 (21:00–06:00)", "PX_DUC_1", "21:00", "06:00", True),
        ("DUC1_CA_NGAY", "Ca ngày Đúc 1 (07:00–17:00)", "PX_DUC_1", "07:00", "17:00", False),
        ("GCCK_CA_1", "Ca 1 GCCK (06:00–14:00)", "PX_GCCK", "06:00", "14:00", False),
        ("GCCK_CA_2", "Ca 2 GCCK (14:00–22:00)", "PX_GCCK", "14:00", "22:00", False),
        ("GCCK_CA_3", "Ca 3 GCCK (22:00–06:00)", "PX_GCCK", "22:00", "06:00", True),
        ("DUC2_CA_1", "Ca 1 Đúc 2 (06:00–14:00)", "PX_DUC_2", "06:00", "14:00", False),
        ("DUC2_CA_2", "Ca 2 Đúc 2 (14:00–22:00)", "PX_DUC_2", "14:00", "22:00", False),
        ("NL2_CA_1", "Ca 1 NL2 (06:00–14:00)", "PX_NHIET_LUYEN_2", "06:00", "14:00", False),
        ("NL2_CA_2", "Ca 2 NL2 (14:00–22:00)", "PX_NHIET_LUYEN_2", "14:00", "22:00", False),
        ("NL2_CA_3", "Ca 3 NL2 (22:00–06:00)", "PX_NHIET_LUYEN_2", "22:00", "06:00", True),
    ]
    existing_shifts = {s.code for s in db.scalars(select(Shift)).all()}
    for s_code, s_name, ws_code, st, et, cross in shifts_seed:
        if s_code not in existing_shifts:
            db.add(
                Shift(
                    code=s_code,
                    name=s_name,
                    workshop_unit_id=ws_map[ws_code].id if ws_code else None,
                    start_time=st,
                    end_time=et,
                    crosses_midnight=cross,
                    created_by="system_seed",
                )
            )
    db.flush()

    # 4. Tài khoản người dùng mẫu phục vụ Google SSO & Dev Role Switcher
    users_seed = [
        ("admin@vico.vn", "Quản trị viên Hệ thống (Admin)", "ADMIN", None),
        ("dulieu.nccn@vico.vn", "Chuyên trách Dữ liệu Phòng NCCN", "QT_DU_LIEU_NCCN", None),
        ("kysu.nccn@vico.vn", "Kỹ sư Công nghệ & Thư ký Họp Công nghệ", "KY_SU_NCCN", None),
        ("kscl@vico.vn", "Phòng Kiểm soát Chất lượng (KSCL / KCS)", "PHONG_KSCL", "PHONG_KSCL"),
        ("gd.kythuat@vico.vn", "Giám đốc Kỹ thuật VICO", "GIAM_DOC_KY_THUAT", None),
        ("chutich@vico.vn", "Chủ tịch / Ban Giám đốc VICO", "BAN_GIAM_DOC", None),
        ("hoanthien@vico.vn", "Tài khoản chung PX Hoàn thiện", "PHAN_XUONG", "PX_HOAN_THIEN"),
        ("gcck@vico.vn", "Tài khoản chung PX GCCK", "PHAN_XUONG", "PX_GCCK"),
        ("nhietluyen1@vico.vn", "Tài khoản chung PX Nhiệt luyện 1", "PHAN_XUONG", "PX_NHIET_LUYEN_1"),
        ("duc1@vico.vn", "Tài khoản chung PX Đúc 1 (Ca đêm)", "PHAN_XUONG", "PX_DUC_1"),
    ]
    existing_users = {u.email for u in db.scalars(select(User)).all()}
    for email, fname, role_code, ws_code in users_seed:
        if email not in existing_users:
            db.add(
                User(
                    email=email,
                    full_name=fname,
                    role_code=role_code,
                    workshop_unit_id=ws_map[ws_code].id if ws_code else None,
                    password_hash=default_pw_hash,
                    password_updated_at=now_utc if default_pw_hash else None,
                    created_by="system_seed",
                )
            )
    db.flush()

    # 5a. Họ sản phẩm cơ bản VICO (Phụ tùng, Bi nghiền, Cánh xoắn & khớp nối, CR)
    families_seed = [
        (
            "PHU_TUNG",
            "Phụ tùng",
            1,
            "Các chi tiết phụ tùng đúc chung: tấm lót, hàm nghiền, búa, bạc, bích, bánh răng, dao, sàng...",
        ),
        (
            "BI_NGHIEN",
            "Bi nghiền",
            2,
            "Dòng sản phẩm bi nghiền hợp kim chống mài mòn",
        ),
        (
            "CANH_XOAN_KHOP_NOI",
            "Cánh xoắn & khớp nối",
            3,
            "Cánh xoắn, Auger và các dòng khớp nối cọc bê tông (Ishizue, Alkatop, Omega...)",
        ),
        (
            "CR",
            "CR",
            4,
            "Dòng sản phẩm thuộc họ CR (CS-CR, L-CR và chi tiết khách hàng CR)",
        ),
    ]
    existing_families = {
        pf.code: pf for pf in db.scalars(select(ProductFamily)).all()
    }
    for f_code, f_name, f_seq, f_desc in families_seed:
        if f_code not in existing_families:
            pf = ProductFamily(
                code=f_code,
                name=f_name,
                sequence_order=f_seq,
                description=f_desc,
                created_by="system_seed",
            )
            db.add(pf)
            db.flush()
            existing_families[f_code] = pf

    def _default_family_for_group(g_code: str) -> ProductFamily:
        if g_code == "BI":
            return existing_families["BI_NGHIEN"]
        if g_code in ("CX", "AU", "IS", "AL", "OM"):
            return existing_families["CANH_XOAN_KHOP_NOI"]
        if g_code in ("CS", "L"):
            return existing_families["CR"]
        return existing_families["PHU_TUNG"]

    # 5b. 25 Nhóm sản phẩm chuẩn (Phụ lục A — Quy định 6.3.1, gồm cả L và O dài 1 ký tự)
    existing_groups = {g.code: g for g in db.scalars(select(ProductGroup)).all()}
    for g_code, g_name in CANONICAL_PRODUCT_GROUPS:
        if g_code not in existing_groups:
            grp = ProductGroup(
                code=g_code,
                name=g_name,
                product_family_id=_default_family_for_group(g_code).id,
                description=f"Nhóm sản phẩm chuẩn 6.3.1 ({len(g_code)} ký tự)",
                created_by="system_seed",
            )
            db.add(grp)
            db.flush()
            existing_groups[g_code] = grp

    # 6. Khách hàng mẫu theo Quy định 6.1
    customers_seed = [
        ("WW", "Win-Win", "ENTERPRISE", ["Win - Win", "Win win", "W-W"]),
        ("TFG", "TFG", "ENTERPRISE", ["TFG Global"]),
        ("VAUTID", "VAUTID", "ENTERPRISE", ["Vautid"]),
        ("CH", "Công ty Cổ phần Cân Hà", "ENTERPRISE", ["Cân Hà", "Can Ha"]),
        ("ĐPHU", "Công ty TNHH MTV Cơ khí Chính xác Đại Phú", "ENTERPRISE", ["Đại Phú", "Dai Phu"]),
        ("CR", "CR", "ENTERPRISE", ["CR Group"]),
        ("Z179", "Nhà máy Z179", "ENTERPRISE", ["Z179"]),
        ("0NVA", "Nguyễn Văn Anh (Khách lẻ)", "INDIVIDUAL", []),
    ]
    cust_map: dict[str, Customer] = {
        c.code: c for c in db.scalars(select(Customer)).all()
    }
    for c_code, c_name, c_type, aliases in customers_seed:
        if c_code not in cust_map:
            cust = Customer(
                code=c_code,
                name=c_name,
                customer_type=c_type,
                legacy_aliases=aliases,
                drive_folder_name=f"{c_code} - {c_name}",
                created_by="system_seed",
            )
            db.add(cust)
            db.flush()
            cust_map[c_code] = cust

    # 7. Danh mục Loại lỗi dùng chung (cho cả Xử lý & Hỏng — Câu 51)
    defects_seed = [
        ("RO_MIENG_GC", "Rỗ miệng gia công", "Khuyết tật rỗ", False, ["Rỗ miệng", "Rỗ mặt gia công"]),
        ("RO_KHI", "Rỗ khí", "Khuyết tật rỗ", False, ["Lỗ khí"]),
        ("RO_XUYEN_CANH", "Rỗ xuyên cánh", "Khuyết tật rỗ", False, ["Thủng cánh"]),
        (
            "BE_MAT_RO_TAP_CHAT",
            "Bề mặt rỗ, cháy bám tạp chất, nhăn khớp",
            "Khuyết tật bề mặt (Gộp)",
            True,
            ["Bề mặt rỗ cháy bám tạp chất", "Nhăn khớp"],
        ),
        ("DUN_THEP", "Đùn thép, bavia, lệch khuôn", "Hình học / Khuôn", True, ["Đùn thép"]),
        ("CONG_VENH", "Cong cánh / Biến dạng hình học", "Biến dạng", False, ["Cong vênh"]),
        ("RO_NGOT", "Rỗ co / Rỗ ngót", "Co ngót", False, ["Lõm co"]),
        ("NUT_NHIET", "Nứt nóng / Nứt nhiệt luyện", "Nứt", False, ["Nứt"]),
        ("CHAY_CAT", "Cháy cát bám dính", "Bề mặt", False, ["Cháy cát"]),
        ("SAI_KICH_THUOC", "Sai lệch kích thước / Hụt phôi", "Kích thước", False, ["Hụt kích thước"]),
    ]
    existing_defects = {d.code for d in db.scalars(select(DefectType)).all()}
    for d_code, d_name, d_cat, is_comp, leg in defects_seed:
        if d_code not in existing_defects:
            db.add(
                DefectType(
                    code=d_code,
                    name=d_name,
                    category=d_cat,
                    is_compound=is_comp,
                    legacy_names=leg,
                    created_by="system_seed",
                )
            )

    # 8. Danh mục Vị trí lỗi
    locations_seed = [
        ("MAT_TREN_DUC", "Mặt trên khi đặt mẫu trong thùng đúc"),
        ("MAT_DUOI_THANH_BEN", "Mặt dưới / Thành bên"),
        ("SAT_CO_DAU", "Sát cổ đậu ngót / Rãnh dẫn"),
        ("MAT_GIA_CONG", "Bề mặt gia công cơ khí (tiện/phay)"),
        ("GOC_LUON_THANH_DAY", "Góc lượn / Chỗ chuyển tiếp thành dày"),
    ]
    existing_locs = {l.code for l in db.scalars(select(DefectLocation)).all()}
    for l_code, l_name in locations_seed:
        if l_code not in existing_locs:
            db.add(
                DefectLocation(
                    code=l_code,
                    name=l_name,
                    created_by="system_seed",
                )
            )
    db.flush()

    # 9. Sản phẩm mẫu thực tế VICO (phân biệt rõ 1130M và 1130H; tạo cây folder Drive)
    products_seed = [
        {
            "code": "IS.WW01",
            "name": "ISHIZUE 457-1150",
            "group": "IS",
            "cust": "WW",
            "drawing_seq": 1,
            "part_seq": None,
            "multi_part": False,
            "steel_grade": "SCW480",
            "process": "LFC",
            "vac_min": 0.55,
            "vac_max": 0.68,
            "temp_min": 1560.0,
            "temp_max": 1590.0,
            "active": True,
            "aliases": ["Ishizue 457-1150", "ISHIZUE 457Dw1150"],
        },
        {
            "code": "AL.WW01",
            "name": "ALKTOP 1130M",
            "group": "AL",
            "cust": "WW",
            "drawing_seq": 1,
            "part_seq": None,
            "multi_part": False,
            "steel_grade": "SCW410 (C0.14÷0.16 Si0.55÷0.70)",
            "process": "LFC",
            "vac_min": 0.55,
            "vac_max": 0.65,
            "temp_min": 1570.0,
            "temp_max": 1600.0,
            "active": True,
            "aliases": ["ALKATOP 1130M", "ALKTOP 1130 M"],
        },
        {
            "code": "AL.WW02",
            "name": "ALKTOP 1130H",
            "group": "AL",
            "cust": "WW",
            "drawing_seq": 2,
            "part_seq": None,
            "multi_part": False,
            "steel_grade": "SCW480",
            "process": "LFC",
            "vac_min": 0.55,
            "vac_max": 0.65,
            "temp_min": 1570.0,
            "temp_max": 1600.0,
            "active": True,
            "aliases": ["ALKATOP 1130H", "ALKTOP 1130 H"],
        },
        {
            "code": "AL.WW03",
            "name": "ALKTOP 1342M",
            "group": "AL",
            "cust": "WW",
            "drawing_seq": 3,
            "part_seq": None,
            "multi_part": False,
            "steel_grade": "SCW410",
            "process": "LFC",
            "vac_min": 0.55,
            "vac_max": 0.65,
            "temp_min": 1565.0,
            "temp_max": 1595.0,
            "active": True,
            "aliases": ["ALKATOP 1342M"],
        },
        {
            "code": "AL.WW04",
            "name": "ALKTOP 1950H",
            "group": "AL",
            "cust": "WW",
            "drawing_seq": 4,
            "part_seq": None,
            "multi_part": False,
            "steel_grade": "SCW480",
            "process": "LFC",
            "vac_min": 0.55,
            "vac_max": 0.68,
            "temp_min": 1565.0,
            "temp_max": 1595.0,
            "active": True,
            "aliases": ["ALKATOP 1950H"],
        },
        {
            "code": "BU.CH01.01",
            "name": "Búa nghiền Cân Hà (Chi tiết 01)",
            "group": "BU",
            "cust": "CH",
            "drawing_seq": 1,
            "part_seq": 1,
            "multi_part": True,
            "steel_grade": "Mn13Cr2",
            "process": "ALFASET",
            "vac_min": None,
            "vac_max": None,
            "temp_min": 1460.0,
            "temp_max": 1500.0,
            "active": True,
            "aliases": [],
        },
        {
            "code": "L.CR01",
            "name": "Tấm lót L-CR bản vẽ 01",
            "group": "L",
            "cust": "CR",
            "drawing_seq": 1,
            "part_seq": None,
            "multi_part": False,
            "steel_grade": "Cr26",
            "process": "LFC",
            "vac_min": 0.50,
            "vac_max": 0.65,
            "temp_min": 1520.0,
            "temp_max": 1550.0,
            "active": False,  # Ngừng SX tạm thời để kiểm chứng bộ lọc dropdown ở xưởng
            "aliases": [],
        },
    ]

    existing_prods = {p.code for p in db.scalars(select(Product)).all()}
    for item in products_seed:
        if item["code"] in existing_prods:
            continue
        cust = cust_map[str(item["cust"])]
        grp = existing_groups[str(item["group"])]
        doc_codes = generate_accompanying_doc_codes(
            group_code=grp.code,
            customer_code=cust.code,
            drawing_seq=int(item["drawing_seq"]),
        )
        folder_ref = None
        subfolders_json = None
        if drive_adapter is not None:
            tree = drive_adapter.ensure_product_folder_tree(
                customer_folder_name=cust.drive_folder_name or cust.name,
                product_folder_name=f"{item['code']} - {item['name']}",
            )
            folder_ref = tree.folder_ref
            subfolders_json = tree.subfolders

        prod = Product(
            code=str(item["code"]),
            name=str(item["name"]),
            customer_id=cust.id,
            product_group_id=grp.id,
            product_family_id=(
                existing_families["CR"].id
                if cust.code.upper() == "CR"
                else grp.product_family_id
            ),
            drawing_seq=int(item["drawing_seq"]),
            part_seq=item["part_seq"],  # type: ignore[arg-type]
            is_multi_part_drawing=bool(item["multi_part"]),
            is_multi_group_drawing=False,
            steel_grade=str(item["steel_grade"]),
            casting_process=str(item["process"]),
            vacuum_min_kgcm2=item["vac_min"],  # type: ignore[arg-type]
            vacuum_max_kgcm2=item["vac_max"],  # type: ignore[arg-type]
            pour_temp_min_c=item["temp_min"],  # type: ignore[arg-type]
            pour_temp_max_c=item["temp_max"],  # type: ignore[arg-type]
            is_active_production=bool(item["active"]),
            approval_status="APPROVED",
            current_tech_version_no=1,
            drive_folder_ref=folder_ref,
            drive_subfolders_json=subfolders_json,
            suggested_doc_codes_json=doc_codes,
            created_by="system_seed",
        )
        db.add(prod)
        db.flush()

        db.add(
            ProductTechVersion(
                product_id=prod.id,
                version_no=1,
                steel_grade=prod.steel_grade,
                casting_process=prod.casting_process,
                vacuum_min_kgcm2=prod.vacuum_min_kgcm2,
                vacuum_max_kgcm2=prod.vacuum_max_kgcm2,
                pour_temp_min_c=prod.pour_temp_min_c,
                pour_temp_max_c=prod.pour_temp_max_c,
                change_summary="Khởi tạo thông số công nghệ gốc (v1)",
                effective_from=date.today(),
                created_by="system_seed",
            )
        )
        for al in item["aliases"]:  # type: ignore[attr-defined]
            db.add(
                ProductAlias(
                    product_id=prod.id,
                    alias_name=str(al),
                    source_hint="Excel lịch sử",
                    created_by="system_seed",
                )
            )

    # Tạo thêm 2 folder kiểu cũ (chỉ có HDCN & Hợp đồng) trong Local Sandbox để test gợi ý ghép ~1.000 folder cũ
    if isinstance(drive_adapter, LocalSandboxDriveAdapter):
        legacy_1 = drive_adapter.root_dir / "Win - Win (Legacy)" / "ISHIZUE 406Dw850"
        (legacy_1 / "HDCN").mkdir(parents=True, exist_ok=True)
        (legacy_1 / "Hợp đồng").mkdir(parents=True, exist_ok=True)
        sample_hdcn = legacy_1 / "HDCN" / "HDCN_406Dw850_v1.txt"
        sample_contract = legacy_1 / "Hợp đồng" / "Bao_gia_thuong_mai_MAT.txt"
        if not sample_hdcn.exists():
            sample_hdcn.write_text("Thông số công nghệ chuẩn ISHIZUE 406Dw850: Mác SCW480, Chân không >0.55 kg/cm2", encoding="utf-8")
        if not sample_contract.exists():
            sample_contract.write_text("TÀI LIỆU THƯƠNG MẠI BẢO MẬT - AI RAG TUYỆT ĐỐI KHÔNG ĐỌC", encoding="utf-8")

    # 10. Seed báo cáo mẫu thực tế ngày 23/10/2026 tại PX Hoàn thiện (phục vụ đối chiếu 'So với lần trước' & khóa 24h)
    ht_ws = ws_map.get("PX_HOAN_THIEN")
    if ht_ws is not None:
        hist_date = date(2026, 10, 23)
        existing_rep = db.scalar(
            select(DailyReport).where(
                DailyReport.workshop_unit_id == ht_ws.id,
                DailyReport.report_date == hist_date,
                DailyReport.shift_code == "CA_NGAY_CHUNG",
            )
        )
        if existing_rep is None:
            prods_by_code = {p.code: p for p in db.scalars(select(Product)).all()}
            defs_by_code = {d.code: d for d in db.scalars(select(DefectType)).all()}
            locs_by_code = {l.code: l for l in db.scalars(select(DefectLocation)).all()}

            hist_rep = DailyReport(
                workshop_unit_id=ht_ws.id,
                form_code="BM.KTCN.04.03",
                report_date=hist_date,
                shift_code="CA_NGAY_CHUNG",
                shift_label="Ca ngày (23/10/2026)",
                reporter_name="Quản đốc Hoàn thiện",
                status="SUBMITTED",
                submitted_at=datetime(2026, 10, 23, 9, 0, tzinfo=UTC),
                album_share_token=secrets.token_urlsafe(18),
                notes="Số liệu thực tế mẫu ngày 23/10/2026",
                created_by="hoanthien@vico.vn",
            )
            db.add(hist_rep)
            db.flush()

            # Dòng 1: ALKTOP 1130H (70 cái)
            l1 = ReportLine(
                daily_report_id=hist_rep.id,
                line_no=1,
                product_id=prods_by_code["AL.WW02"].id,
                evaluated_qty=70,
                is_100_pass=False,
                created_by="hoanthien@vico.vn",
            )
            db.add(l1)
            db.flush()
            db.add_all(
                [
                    ReportDefectRow(
                        report_line_id=l1.id,
                        row_order=1,
                        rework_defect_type_id=defs_by_code["RO_MIENG_GC"].id,
                        pass_qty=42,
                        rework_qty=28,
                        scrap_qty=0,
                        handling_mode="SELF",
                        defect_location_id=locs_by_code["MAT_GIA_CONG"].id,
                        defect_location_note="Bề mặt gia công cơ khí (tiện/phay)",
                        trend_vs_previous="NO_CHANGE",
                        created_by="hoanthien@vico.vn",
                    ),
                    ReportDefectRow(
                        report_line_id=l1.id,
                        row_order=2,
                        rework_defect_type_id=defs_by_code["BE_MAT_RO_TAP_CHAT"].id,
                        pass_qty=58,
                        rework_qty=12,
                        scrap_qty=0,
                        handling_mode="SELF",
                        trend_vs_previous="NO_CHANGE",
                        created_by="hoanthien@vico.vn",
                    ),
                ]
            )

            # Dòng 2: ALKTOP 1342M (15 cái — ví dụ chuẩn Câu 50 tự trừ 1 cái Hỏng xuyên suốt 3 dòng)
            l2 = ReportLine(
                daily_report_id=hist_rep.id,
                line_no=2,
                product_id=prods_by_code["AL.WW03"].id,
                evaluated_qty=15,
                is_100_pass=False,
                created_by="hoanthien@vico.vn",
            )
            db.add(l2)
            db.flush()
            db.add_all(
                [
                    ReportDefectRow(
                        report_line_id=l2.id,
                        row_order=1,
                        rework_defect_type_id=defs_by_code["RO_MIENG_GC"].id,
                        scrap_defect_type_id=defs_by_code["RO_XUYEN_CANH"].id,
                        pass_qty=6,
                        rework_qty=8,
                        scrap_qty=1,
                        handling_mode="REQUEST_NCCN",
                        defect_location_id=locs_by_code["MAT_GIA_CONG"].id,
                        defect_location_note="Bề mặt gia công cơ khí (tiện/phay)",
                        trend_vs_previous="NO_CHANGE",
                        created_by="hoanthien@vico.vn",
                    ),
                    ReportDefectRow(
                        report_line_id=l2.id,
                        row_order=2,
                        rework_defect_type_id=defs_by_code["BE_MAT_RO_TAP_CHAT"].id,
                        pass_qty=8,
                        rework_qty=6,
                        scrap_qty=0,
                        handling_mode="SELF",
                        trend_vs_previous="NO_CHANGE",
                        created_by="hoanthien@vico.vn",
                    ),
                    ReportDefectRow(
                        report_line_id=l2.id,
                        row_order=3,
                        rework_defect_type_id=defs_by_code["DUN_THEP"].id,
                        pass_qty=5,
                        rework_qty=9,
                        scrap_qty=0,
                        handling_mode="SELF",
                        trend_vs_previous="NO_CHANGE",
                        created_by="hoanthien@vico.vn",
                    ),
                ]
            )

            # Dòng 3: ISHIZUE 457-1150 (20 cái Đạt 100% — Câu 53)
            l3 = ReportLine(
                daily_report_id=hist_rep.id,
                line_no=3,
                product_id=prods_by_code["IS.WW01"].id,
                evaluated_qty=20,
                is_100_pass=True,
                created_by="hoanthien@vico.vn",
            )
            db.add(l3)
            db.flush()
            db.add(
                ReportDefectRow(
                    report_line_id=l3.id,
                    row_order=1,
                    pass_qty=20,
                    rework_qty=0,
                    scrap_qty=0,
                    created_by="hoanthien@vico.vn",
                )
            )

    # Bổ sung ngưỡng Vận tốc rót chuẩn (kg/s) cho các mã LFC mẫu (Slice 3)
    prods_by_code_all = {p.code: p for p in db.scalars(select(Product)).all()}
    defs_by_code_all = {d.code: d for d in db.scalars(select(DefectType)).all()}
    locs_by_code_all = {l.code: l for l in db.scalars(select(DefectLocation)).all()}
    speed_specs = {
        "IS.WW01": (8.0, 15.0),
        "AL.WW01": (10.0, 16.0),
        "AL.WW02": (10.0, 16.0),
        "AL.WW03": (10.0, 16.0),
        "AL.WW04": (10.0, 16.5),
    }
    for p_code, (s_min, s_max) in speed_specs.items():
        p_obj = prods_by_code_all.get(p_code)
        if p_obj is not None and p_obj.pour_speed_min_kgs is None:
            p_obj.pour_speed_min_kgs = s_min
            p_obj.pour_speed_max_kgs = s_max
    db.flush()

    # 11. Seed Báo cáo Đúc 1 (BM.KTCN.04.02):
    #     - Mẻ 18/10/2026 (lùi 5 ngày trước 23/10, rót chung thùng AL-01 giữa 1130H & 1130M)
    #     - Ca đêm 24/10 -> 25/10 nộp sáng nay (phục vụ Họp Công nghệ 15h–17h)
    duc1_ws = ws_map.get("PX_DUC_1")
    if duc1_ws is not None and "AL.WW02" in prods_by_code_all:
        lag_date = date(2026, 10, 18)
        existing_duc_lag = db.scalar(
            select(DailyReport).where(
                DailyReport.workshop_unit_id == duc1_ws.id,
                DailyReport.report_date == lag_date,
                DailyReport.shift_code == "DUC1_CA_DEM",
            )
        )
        if existing_duc_lag is None:
            duc_lag_rep = DailyReport(
                workshop_unit_id=duc1_ws.id,
                form_code="BM.KTCN.04.02",
                report_date=lag_date,
                shift_code="DUC1_CA_DEM",
                shift_label="Ca đêm Đúc 1 (18/10 → 19/10/2026)",
                reporter_name="Tổ trưởng Đúc Ca Đêm",
                status="SUBMITTED",
                submitted_at=datetime(2026, 10, 19, 5, 45, tzinfo=UTC),
                album_share_token=secrets.token_urlsafe(18),
                notes="Mẻ đúc LFC lùi 5 ngày trước lô kiểm Hoàn thiện 23/10",
                created_by="duc1@vico.vn",
            )
            db.add(duc_lag_rep)
            db.flush()

            pg_al01 = PourGroup(
                daily_report_id=duc_lag_rep.id,
                group_code="THUNG-AL-01",
                vacuum_actual_min_kgcm2=0.48,
                vacuum_actual_max_kgcm2=0.60,
                pour_temp_c=1582.0,
                pour_weight_kg=520.0,
                pour_time_s=42.0,
                pour_speed_kgs=12.4,
                pour_start_at="23:15",
                created_by="duc1@vico.vn",
            )
            db.add(pg_al01)
            db.flush()

            db.add_all(
                [
                    ReportLine(
                        daily_report_id=duc_lag_rep.id,
                        line_no=1,
                        product_id=prods_by_code_all["AL.WW02"].id,
                        pour_group_id=pg_al01.id,
                        heat_code="ME-1018-A",
                        cast_qty_text="22x4",
                        cast_total_pcs=88,
                        vacuum_actual_min_kgcm2=0.48,
                        vacuum_actual_max_kgcm2=0.60,
                        pour_temp_actual_c=1582.0,
                        pour_weight_kg=520.0,
                        pour_time_s=42.0,
                        pour_speed_actual_kgs=12.4,
                        pour_start_at="23:15",
                        anomaly_note="Tụt chân không nhẹ xuống -0,48 kg/cm² ở giây thứ 25 khi rót thùng chung AL-01",
                        has_spec_violation=True,
                        violation_flags_json={
                            "vacuum": True,
                            "pour_temp": False,
                            "pour_speed": False,
                        },
                        created_by="duc1@vico.vn",
                    ),
                    ReportLine(
                        daily_report_id=duc_lag_rep.id,
                        line_no=2,
                        product_id=prods_by_code_all["AL.WW01"].id,
                        pour_group_id=pg_al01.id,
                        heat_code="ME-1018-A",
                        cast_qty_text="12x4",
                        cast_total_pcs=48,
                        vacuum_actual_min_kgcm2=0.48,
                        vacuum_actual_max_kgcm2=0.60,
                        pour_temp_actual_c=1582.0,
                        pour_weight_kg=520.0,
                        pour_time_s=42.0,
                        pour_speed_actual_kgs=12.4,
                        pour_start_at="23:15",
                        anomaly_note="Rót chung thùng AL-01 cùng mẻ với ALKTOP 1130H",
                        has_spec_violation=True,
                        violation_flags_json={
                            "vacuum": True,
                            "pour_temp": False,
                            "pour_speed": False,
                        },
                        created_by="duc1@vico.vn",
                    ),
                    ReportLine(
                        daily_report_id=duc_lag_rep.id,
                        line_no=3,
                        product_id=prods_by_code_all["IS.WW01"].id,
                        heat_code="ME-1018-B",
                        cast_qty_text="4hx1",
                        cast_total_pcs=4,
                        vacuum_actual_min_kgcm2=0.56,
                        vacuum_actual_max_kgcm2=0.62,
                        pour_temp_actual_c=1580.0,
                        pour_weight_kg=272.0,
                        pour_time_s=20.0,
                        pour_speed_actual_kgs=13.6,
                        pour_start_at="01:40",
                        has_spec_violation=False,
                        violation_flags_json={
                            "vacuum": False,
                            "pour_temp": False,
                            "pour_speed": False,
                        },
                        created_by="duc1@vico.vn",
                    ),
                ]
            )

        morning_duc_date = date(2026, 10, 24)
        existing_duc_morning = db.scalar(
            select(DailyReport).where(
                DailyReport.workshop_unit_id == duc1_ws.id,
                DailyReport.report_date == morning_duc_date,
                DailyReport.shift_code == "DUC1_CA_DEM",
            )
        )
        if existing_duc_morning is None:
            duc_m_rep = DailyReport(
                workshop_unit_id=duc1_ws.id,
                form_code="BM.KTCN.04.02",
                report_date=morning_duc_date,
                shift_code="DUC1_CA_DEM",
                shift_label="Ca đêm Đúc 1 (24/10 → 25/10/2026)",
                reporter_name="Tổ trưởng Đúc Ca Đêm",
                status="SUBMITTED",
                submitted_at=datetime(2026, 10, 25, 5, 40, tzinfo=UTC),
                album_share_token=secrets.token_urlsafe(18),
                notes="Nộp 05:40 sáng 25/10 phục vụ Họp Công nghệ 15h chiều",
                created_by="duc1@vico.vn",
            )
            db.add(duc_m_rep)
            db.flush()
            db.add_all(
                [
                    ReportLine(
                        daily_report_id=duc_m_rep.id,
                        line_no=1,
                        product_id=prods_by_code_all["AL.WW02"].id,
                        heat_code="ME-1024-A",
                        cast_qty_text="18x4",
                        cast_total_pcs=72,
                        vacuum_actual_min_kgcm2=0.52,
                        vacuum_actual_max_kgcm2=0.62,
                        pour_temp_actual_c=1578.0,
                        pour_weight_kg=460.0,
                        pour_time_s=36.0,
                        pour_speed_actual_kgs=12.8,
                        pour_start_at="23:50",
                        anomaly_note="Van chân không thùng số 2 dao động xuống -0,52 kg/cm² cuối quá trình rót",
                        has_spec_violation=True,
                        violation_flags_json={
                            "vacuum": True,
                            "pour_temp": False,
                            "pour_speed": False,
                        },
                        created_by="duc1@vico.vn",
                    ),
                    ReportLine(
                        daily_report_id=duc_m_rep.id,
                        line_no=2,
                        product_id=prods_by_code_all["AL.WW03"].id,
                        heat_code="ME-1024-B",
                        cast_qty_text="10x2",
                        cast_total_pcs=20,
                        vacuum_actual_min_kgcm2=0.57,
                        vacuum_actual_max_kgcm2=0.63,
                        pour_temp_actual_c=1580.0,
                        pour_weight_kg=240.0,
                        pour_time_s=19.0,
                        pour_speed_actual_kgs=12.6,
                        pour_start_at="02:10",
                        has_spec_violation=False,
                        violation_flags_json={
                            "vacuum": False,
                            "pour_temp": False,
                            "pour_speed": False,
                        },
                        created_by="duc1@vico.vn",
                    ),
                ]
            )

    # 12. Seed báo cáo BM.KTCN.04.03 ngày 24/10/2026 tại PX GCCK & PX Nhiệt luyện 1
    #     (Tách riêng % Hỏng & % Xử lý trên Dashboard Chủ tịch + đối chiếu mã rót chung 1130M Đạt 100%)
    gcck_ws = ws_map.get("PX_GCCK")
    if gcck_ws is not None and "AL.WW02" in prods_by_code_all:
        yest_date = date(2026, 10, 24)
        if (
            db.scalar(
                select(DailyReport).where(
                    DailyReport.workshop_unit_id == gcck_ws.id,
                    DailyReport.report_date == yest_date,
                    DailyReport.shift_code == "GCCK_CA_1",
                )
            )
            is None
        ):
            gcck_rep = DailyReport(
                workshop_unit_id=gcck_ws.id,
                form_code="BM.KTCN.04.03",
                report_date=yest_date,
                shift_code="GCCK_CA_1",
                shift_label="Ca 1 GCCK (24/10/2026)",
                reporter_name="Quản đốc GCCK",
                status="SUBMITTED",
                submitted_at=datetime(2026, 10, 24, 15, 0, tzinfo=UTC),
                album_share_token=secrets.token_urlsafe(18),
                notes="Phát hiện rỗ miệng sau tiện thô trên 1130H; mã rót chung 1130M đạt 100%",
                created_by="gcck@vico.vn",
            )
            db.add(gcck_rep)
            db.flush()

            gl1 = ReportLine(
                daily_report_id=gcck_rep.id,
                line_no=1,
                product_id=prods_by_code_all["AL.WW02"].id,
                evaluated_qty=40,
                is_100_pass=False,
                created_by="gcck@vico.vn",
            )
            gl2 = ReportLine(
                daily_report_id=gcck_rep.id,
                line_no=2,
                product_id=prods_by_code_all["AL.WW01"].id,
                evaluated_qty=48,
                is_100_pass=True,
                created_by="gcck@vico.vn",
            )
            db.add_all([gl1, gl2])
            db.flush()
            db.add_all(
                [
                    ReportDefectRow(
                        report_line_id=gl1.id,
                        row_order=1,
                        rework_defect_type_id=defs_by_code_all["RO_MIENG_GC"].id,
                        scrap_defect_type_id=defs_by_code_all["RO_XUYEN_CANH"].id,
                        pass_qty=27,
                        rework_qty=12,
                        scrap_qty=1,
                        handling_mode="REQUEST_NCCN",
                        defect_location_id=locs_by_code_all["MAT_GIA_CONG"].id,
                        defect_location_note="Bề mặt gia công cơ khí (tiện/phay)",
                        trend_vs_previous="FIRST_TIME",
                        created_by="gcck@vico.vn",
                    ),
                    ReportDefectRow(
                        report_line_id=gl2.id,
                        row_order=1,
                        pass_qty=48,
                        rework_qty=0,
                        scrap_qty=0,
                        created_by="gcck@vico.vn",
                    ),
                ]
            )

    nl1_ws = ws_map.get("PX_NHIET_LUYEN_1")
    if nl1_ws is not None and "IS.WW01" in prods_by_code_all:
        yest_date = date(2026, 10, 24)
        if (
            db.scalar(
                select(DailyReport).where(
                    DailyReport.workshop_unit_id == nl1_ws.id,
                    DailyReport.report_date == yest_date,
                    DailyReport.shift_code == "CA_NGAY_CHUNG",
                )
            )
            is None
        ):
            nl1_rep = DailyReport(
                workshop_unit_id=nl1_ws.id,
                form_code="BM.KTCN.04.03",
                report_date=yest_date,
                shift_code="CA_NGAY_CHUNG",
                shift_label="Ca ngày NL1 (24/10/2026)",
                reporter_name="Tổ trưởng Nhiệt luyện 1",
                status="SUBMITTED",
                submitted_at=datetime(2026, 10, 24, 15, 30, tzinfo=UTC),
                album_share_token=secrets.token_urlsafe(18),
                created_by="nhietluyen1@vico.vn",
            )
            db.add(nl1_rep)
            db.flush()

            nl_l1 = ReportLine(
                daily_report_id=nl1_rep.id,
                line_no=1,
                product_id=prods_by_code_all["IS.WW01"].id,
                evaluated_qty=30,
                is_100_pass=False,
                created_by="nhietluyen1@vico.vn",
            )
            nl_l2 = ReportLine(
                daily_report_id=nl1_rep.id,
                line_no=2,
                product_id=prods_by_code_all["BU.CH01.01"].id,
                evaluated_qty=25,
                is_100_pass=False,
                created_by="nhietluyen1@vico.vn",
            )
            db.add_all([nl_l1, nl_l2])
            db.flush()
            db.add_all(
                [
                    ReportDefectRow(
                        report_line_id=nl_l1.id,
                        row_order=1,
                        rework_defect_type_id=defs_by_code_all["CHAY_CAT"].id,
                        pass_qty=27,
                        rework_qty=3,
                        scrap_qty=0,
                        handling_mode="SELF",
                        trend_vs_previous="FIRST_TIME",
                        created_by="nhietluyen1@vico.vn",
                    ),
                    ReportDefectRow(
                        report_line_id=nl_l2.id,
                        row_order=1,
                        rework_defect_type_id=defs_by_code_all["CONG_VENH"].id,
                        scrap_defect_type_id=defs_by_code_all["NUT_NHIET"].id,
                        pass_qty=22,
                        rework_qty=2,
                        scrap_qty=1,
                        handling_mode="SELF",
                        trend_vs_previous="FIRST_TIME",
                        created_by="nhietluyen1@vico.vn",
                    ),
                ]
            )

    # 13. Seed Kho Tri Thức pgvector: HDCN mẫu cho AL.WW02 (kèm Hợp đồng mật để chứng minh chặn RAG) + Thẻ Bài học
    al1130h = prods_by_code_all.get("AL.WW02")
    if (
        isinstance(drive_adapter, LocalSandboxDriveAdapter)
        and al1130h
        and al1130h.drive_folder_ref
        and (drive_adapter.root_dir / al1130h.drive_folder_ref / "HDCN").is_dir()
    ):
        al_dir = drive_adapter.root_dir / al1130h.drive_folder_ref
        hdcn_file = al_dir / "HDCN" / "HDCN_AL_WW02_v1.txt"
        secret_contract = al_dir / "Hợp đồng" / "Bao_gia_WW_1130H_MAT.txt"
        if not hdcn_file.exists():
            hdcn_file.write_text(
                "HƯỚNG DẪN CÔNG NGHỆ HDCN-AL-WW02 (v1) — Sản phẩm: ALKTOP 1130H (SCW480, LFC).\n"
                "- Tỷ trọng mẫu xốp EPS: 20 ± 1 g/l; Sấy buồng 45-50°C tối thiểu 24h (độ ẩm < 0,5%).\n"
                "- Sơn chịu lửa: Baume 42-45, nhúng 2 lớp (dày 1,0 - 1,3 mm), sấy khô hoàn toàn mối dán keo.\n"
                "- Áp suất chân không yêu cầu: -0,55 ÷ -0,65 kg/cm² duy trì suốt quá trình rót & đông đặc.\n"
                "- Nhiệt độ rót yêu cầu: 1570 ÷ 1600°C; Vận tốc rót: 10 ÷ 16 kg/s, giữ cốm phủ kín cốc rót.",
                encoding="utf-8",
            )
        if not secret_contract.exists():
            secret_contract.write_text(
                "HỢP ĐỒNG THƯƠNG MẠI MẬT - ĐƠN GIÁ XUẤT KHẨU USD - AI TUYỆT ĐỐI KHÔNG ĐƯỢC ĐỌC",
                encoding="utf-8",
            )
        sample_photo_dir = al_dir / "Ảnh lỗi" / "2026-10-23_PX_HOAN_THIEN"
        sample_photo_dir.mkdir(parents=True, exist_ok=True)
        sample_p1 = sample_photo_dir / "ro_mieng_1130H_mat_bich_01.png"
        sample_p2 = sample_photo_dir / "ro_xi_1130H_co_dau_02.png"
        if not sample_p1.exists() or not sample_p2.exists():
            from PIL import Image, ImageDraw

            for p_file, bg, label in (
                (sample_p1, (58, 66, 78), "AL.WW02 - Ro mieng mat bich (23/10)"),
                (sample_p2, (74, 62, 56), "AL.WW02 - Can xop sat co dau (23/10)"),
            ):
                if not p_file.exists():
                    im = Image.new("RGB", (360, 240), color=bg)
                    dr = ImageDraw.Draw(im)
                    dr.ellipse((135, 75, 225, 160), fill=(26, 28, 32), outline=(235, 120, 60), width=3)
                    dr.text((16, 16), label, fill=(248, 250, 252))
                    im.save(p_file, format="PNG")
        sync_drive_hdcn_to_kb(
            db,
            drive_adapter=drive_adapter,
            actor_email="system_seed",
            product_id=al1130h.id,
        )

    if (
        al1130h is not None
        and db.scalar(
            select(KnowledgeEntry).where(KnowledgeEntry.doc_code == "BH-LFC-001")
        )
        is None
    ):
        create_lesson_card_entry(
            db,
            product=al1130h,
            title="Bài học kinh nghiệm: Xử lý rỗ xỉ / cặn xốp mặt trên gia công dòng ALKTOP LFC",
            symptom="Rỗ miệng gia công sau tiện mặt bích trên (hố không đều, có váng đen cặn pyrolysis xốp)",
            root_cause=(
                "Keo dán mối ghép chùm mẫu xốp hơi dày kết hợp chân không tụt dưới -0,50 kg/cm² ở giữa quá trình rót "
                "làm khí & cặn nhiệt phân EPS không thoát kịp qua lớp sơn ra cát."
            ),
            successful_fix=(
                "Kiểm soát lượng keo dán mỏng đều, sấy mẫu đủ >= 28h ở 48°C, khóa van duy trì chân không ổn định "
                "-0,58 ÷ -0,62 kg/cm² và đặt mặt gia công quay xuống dưới/thành đứng trong thùng đúc."
            ),
            failed_fixes="Chỉ tăng nhiệt độ rót lên 1605°C nhưng không giữ chân không gây sập cát cục bộ.",
            source_type="LESSON_CARD",
            doc_code="BH-LFC-001",
            actor_email="system_seed",
        )

    # 14. Chuẩn hóa mã cũ VD-... sang KPH-... & Seed Hồ sơ KPH đang mở KPH-2026-001
    legacy_vd_tickets = list(
        db.scalars(select(DefectTicket).where(DefectTicket.code.like("VD-%"))).all()
    )
    for lt in legacy_vd_tickets:
        new_code = "KPH-" + lt.code[3:]
        if db.scalar(select(DefectTicket.id).where(DefectTicket.code == new_code)) is None:
            old_code = lt.code
            lt.code = new_code
            linked_kb = list(
                db.scalars(
                    select(KnowledgeEntry).where(KnowledgeEntry.doc_code == old_code)
                ).all()
            )
            for kb in linked_kb:
                kb.doc_code = new_code
    db.flush()

    if (
        al1130h is not None
        and db.scalar(select(DefectTicket).where(DefectTicket.code == "KPH-2026-001")) is None
    ):
        seed_ticket = DefectTicket(
            code="KPH-2026-001",
            product_id=al1130h.id,
            symptom_defect_type_id=defs_by_code_all["RO_MIENG_GC"].id,
            metallurgical_defect_class=None,
            status="MONITORING",
            created_by="kysu.nccn@vico.vn",
        )
        db.add(seed_ticket)
        db.flush()
        db.add(
            RecommendationVersion(
                ticket_id=seed_ticket.id,
                version_no=1,
                meeting_date=date(2026, 10, 24),
                approved_by="Chủ tịch & Phòng NCCN",
                current_goods_action="PX Hoàn thiện hàn đắp que chịu lực theo quy trình sửa nguội, mài phẳng và siêu âm PT 100%.",
                process_change_summary="Kiểm tra keo dán mẫu 1130H, nâng mức chân không khóa van tối thiểu -0,58 kg/cm² khi rót thùng chung.",
                process_change_json={"vacuum_target_min": 0.58, "glue_inspection": "100%"},
                needs_hdcn_reissue=True,
                effectiveness_status="PENDING",
                created_by="kysu.nccn@vico.vn",
            )
        )

    # 15. Seed Dự án cải tiến chuẩn thực tế VICO: Ishizue 457-1150 (3 mẫu 11S, 22S, Sập — 0s..90s)
    ishizue = prods_by_code_all.get("IS.WW01")
    if (
        ishizue is not None
        and db.scalar(select(KaizenProject).where(KaizenProject.code == "DA-2026-001"))
        is None
    ):
        kaizen = KaizenProject(
            code="DA-2026-001",
            name="Dự án cải tiến Ishizue 457-1150 — Tối ưu vận tốc rót & chế độ chân không LFC",
            product_id=ishizue.id,
            product_group_id=ishizue.product_group_id,
            product_ids_json=[ishizue.id],
            process_scope="MOLDING_LFC",
            target_defect_type_id=defs_by_code_all["RO_MIENG_GC"].id,
            status="COMPLETED",
            owner_name="Kỹ sư NCCN",
            problem_statement="Giảm lỗi rỗ miệng & sập vòm cát khi rót mẫu xốp kích thước lớn Ishizue 457-1150.",
            metric_unit="% lỗi",
            start_date=date(2026, 10, 15),
            end_date=date(2026, 10, 22),
            process_params_json={
                "coating_type": "Sơn Zircon-Graphite chịu lửa LFC",
                "baume": "43.5 °Bé (2 lớp, dày 1.2 mm)",
                "drying_hours": "28 giờ @ 48°C",
                "flask_layout": "4 hòm x 1 sản phẩm, hút chân không đối xứng 2 bên",
            },
            before_defect_rate_pct=26.5,
            target_metric_value=5.0,
            after_defect_rate_pct=3.8,
            conclusion_note=(
                "Mẫu 22S (1580°C, vận tốc rót 13,6 kg/s, chân không 0,5 - 0,44 - 0,6 kg/cm², "
                "cháy lên đậu ở giây 42) cho chất lượng bề mặt & bên trong tối ưu nhất, không sập khuôn."
            ),
            created_by="kysu.nccn@vico.vn",
        )
        db.add(kaizen)
        db.flush()

        samples_data = [
            {
                "order": 1,
                "code": "11S",
                "date": date(2026, 10, 19),
                "temp": 1580.0,
                "vac_text": "0,48 - 0,4 - 0,58",
                "speed": 8.4,
                "collapsed": False,
                "collapse_sec": None,
                "best": False,
                "summary": "Rót chậm (8,4 kg/s), cháy lên đậu muộn ở giây 69, còn lấm tấm xỉ nhẹ ở gờ trên.",
                "points": [
                    (0, 0.48, None),
                    (10, 0.45, None),
                    (20, 0.42, None),
                    (30, 0.40, None),
                    (40, 0.41, None),
                    (50, 0.44, None),
                    (60, 0.49, None),
                    (70, 0.55, "Thời điểm cháy lên đậu ở giây 69"),
                    (80, 0.58, None),
                    (90, 0.58, None),
                ],
            },
            {
                "order": 2,
                "code": "22S",
                "date": date(2026, 10, 19),
                "temp": 1580.0,
                "vac_text": "0,5 - 0,44 - 0,6",
                "speed": 13.6,
                "collapsed": False,
                "collapse_sec": None,
                "best": True,
                "summary": "Phương án tối ưu: Rót 13,6 kg/s điền đầy êm, cháy lên đậu ở giây 42, phôi sạch 100%.",
                "points": [
                    (0, 0.50, None),
                    (10, 0.47, None),
                    (20, 0.44, None),
                    (30, 0.46, None),
                    (40, 0.52, "Thời điểm cháy lên đậu ở giây 42"),
                    (50, 0.57, None),
                    (60, 0.60, None),
                    (70, 0.60, None),
                    (80, 0.59, None),
                    (90, 0.59, None),
                ],
            },
            {
                "order": 3,
                "code": "Sập",
                "date": date(2026, 10, 19),
                "temp": 1597.0,
                "vac_text": "0,5 - 0,4 - Sập",
                "speed": 9.4,
                "collapsed": True,
                "collapse_sec": 35,
                "best": False,
                "summary": "Nhiệt độ rót cao 1597°C gây bức xạ nhiệt mạnh làm sập vòm cát ở giây 35.",
                "points": [
                    (0, 0.50, None),
                    (10, 0.46, None),
                    (20, 0.42, None),
                    (30, 0.40, None),
                    (35, 0.12, "Thời điểm sập (giây 35)"),
                ],
            },
        ]
        for sd in samples_data:
            is_best = bool(sd["best"])
            is_col = bool(sd["collapsed"])
            ts = TrialSample(
                kaizen_project_id=kaizen.id,
                sample_order=int(sd["order"]),
                sample_code=str(sd["code"]),
                trial_date=sd["date"],  # type: ignore[arg-type]
                change_summary=(
                    f"Nhiệt rót {sd['temp']:g}°C · Vận tốc {sd['speed']:g} kg/s · Dải CK {sd['vac_text']}"
                ),
                outcome_status="ADOPTED" if is_best else ("FAILED" if is_col else "PROMISING"),
                custom_params_json={
                    "Nhiệt độ rót": f"{sd['temp']:g} °C",
                    "Vận tốc rót": f"{sd['speed']:g} kg/s",
                    "Dải chân không": str(sd["vac_text"]),
                },
                pour_temp_c=float(sd["temp"]),  # type: ignore[arg-type]
                vacuum_summary_text=str(sd["vac_text"]),
                pour_speed_kgs=float(sd["speed"]),  # type: ignore[arg-type]
                is_collapsed=is_col,
                collapse_second=sd["collapse_sec"],  # type: ignore[arg-type]
                is_best_sample=is_best,
                result_summary=str(sd["summary"]),
                created_by="kysu.nccn@vico.vn",
            )
            db.add(ts)
            db.flush()
            for sec, vac, lbl in sd["points"]:  # type: ignore[attr-defined]
                db.add(
                    PressurePoint(
                        trial_sample_id=ts.id,
                        second_mark=int(sec),
                        vacuum_load_kgcm2=float(vac),
                        event_label=lbl,
                    )
                )

        db.add_all(
            [
                KaizenTask(
                    kaizen_project_id=kaizen.id,
                    task_order=1,
                    title="Thử nghiệm 3 mức vận tốc rót & kiểm tra độ bền sơn sấy 28h",
                    assignee_name="Kỹ sư Công nghệ NCCN",
                    due_date=date(2026, 10, 19),
                    status="COMPLETED",
                    created_by="kysu.nccn@vico.vn",
                ),
                KaizenTask(
                    kaizen_project_id=kaizen.id,
                    task_order=2,
                    title="Cập nhật HDCN chính thức thông số mẫu 22S (13,6 kg/s) cho PX Đúc 1",
                    assignee_name="Chuyên trách Dữ liệu NCCN",
                    due_date=date(2026, 10, 22),
                    status="COMPLETED",
                    created_by="kysu.nccn@vico.vn",
                ),
            ]
        )
        db.add(
            KaizenReportDocument(
                kaizen_project_id=kaizen.id,
                title="Báo cáo tổng kết đúc thử Ishizue 457-1150 (Chốt mẫu 22S)",
                report_content=(
                    "1. Kết quả thử nghiệm: Đã rót đối chứng 3 mẫu (11S, 22S, Sập @35s).\n"
                    "2. Kết luận: Chốt áp dụng thông số mẫu 22S (nhiệt độ rót 1580°C, vận tốc rót 13,6 kg/s, "
                    "duy trì chân không 0,50 – 0,60 kg/cm²). Tỷ lệ lỗi giảm từ 26,5% xuống 3,8%."
                ),
                status="COMPLETED",
                approved_by="Giám đốc Kỹ thuật VICO",
                approved_at=datetime.now(UTC),
                created_by="kysu.nccn@vico.vn",
            )
        )

    # 16. KB v2: Cấu hình Ngân sách AI, Hồ sơ Nền Nhà máy (Tầng 1), Đặc trưng hình học SP, Ontology & Golden Eval
    get_or_create_ai_config(db)
    get_or_create_plant_profile(db)

    geometry_seed: dict[str, tuple[float, float, bool, str, int]] = {
        "AL.WW01": (12.0, 38.0, False, "620x480x260", 2),
        "AL.WW02": (12.0, 40.0, False, "640x480x270", 2),
        "AL.WW03": (14.0, 44.0, True, "710x520x310", 3),
        "IS.WW01": (16.0, 52.0, True, "850x620x380", 3),
    }
    for p_code, (wmin, wmax, has_core, bbox, hotspots) in geometry_seed.items():
        p_obj = prods_by_code_all.get(p_code)
        if p_obj is not None and p_obj.wall_thickness_min_mm is None:
            p_obj.wall_thickness_min_mm = wmin
            p_obj.wall_thickness_max_mm = wmax
            p_obj.has_sand_core = has_core
            p_obj.bounding_box_mm = bbox
            p_obj.thermal_hotspot_count = hotspots

    ontology_seed = [
        (
            "GAS_POROSITY",
            "Rỗ khí xâm nhập (Lòng lỗ nhẵn bóng, tròn)",
            "Khuyết tật khí ngoại sinh (Blowhole / Pinholes)",
            "MOLDING_LFC",
            ["rỗ bọt", "rỗ kim", "lỗ khí tròn", "bọt khí mặt gia công", "châm kim"],
            ["Độ ẩm xốp sấy", "Thời gian sấy sơn (>=24h)", "Áp âm chân không", "Nhiệt độ rót"],
            "Kiểm tra độ ẩm buồng sấy xốp/sơn, độ dày đường keo dán mẫu và độ thông khí lớp sơn.",
        ),
        (
            "EPS_SLAG_CARBON",
            "Rỗ xỉ / Cặn nhiệt phân xốp EPS (Hố nhám, váng đen carbon)",
            "Khuyết tật nhiệt phân mẫu cháy LFC (Lustrous Carbon / Slag)",
            "MOLDING_LFC",
            ["váng đen", "cặn xốp", "rỗ xỉ mặt trên", "đen mép keo", "kẹt xỉ bích trên"],
            ["Định lượng keo dán mẫu", "Áp âm chân không (-0,55..-0,65 kg/cm²)", "Hướng đặt mặt gia công", "Nhiệt độ rót"],
            "Giảm định lượng keo mép ghép, đặt mặt gia công quay xuống dưới/thành đứng và giữ áp âm ổn định suốt quá trình rót.",
        ),
        (
            "SHRINKAGE_CAVITY",
            "Rỗ co ngót nút nhiệt (Hốc sắc cạnh dạng nhánh cây)",
            "Khuyết tật co ngót thể tích khi đông đặc (Shrinkage Porosity)",
            "MELTING_POURING",
            ["hốc co", "lõm co", "rỗ co cổ biên", "xốp co tâm thành dày"],
            ["Kích thước & cổ đậu ngót", "Vật liệu chèn nguội (Chill)", "Nhiệt độ rót quá cao", "Chiều dày thành nút nhiệt"],
            "Đo kiểm mô-đun nhiệt tại chỗ giao thành dày, bổ sung đậu ngót / vật làm nguội và hạ nhiệt rót về cận dưới HDCN.",
        ),
        (
            "METAL_PENETRATION",
            "Cháy cát / Xâm nhập kim loại (Bề mặt sần bám cát kim loại hóa)",
            "Thủng màng sơn chịu lửa / Xâm nhập cơ-nhiệt (Metal Penetration)",
            "MOLDING_LFC",
            ["bám cát", "cháy cát góc lượn", "thủng sơn", "xù xì hốc lõi"],
            ["Độ nhớt Baume sơn", "Độ dày màng sơn (mm)", "Độ đầm chặt cát rung", "Áp âm chân không quá cao cục bộ"],
            "Kiểm tra độ Baume sơn (42–45 °Bé), sơn đúp 2 lớp tại góc lượn nóng và kiểm tra chế độ rung chặt cát hốc khuất.",
        ),
        (
            "FLASK_COLLAPSE",
            "Sập khuôn / Sập vòm cát LFC trong khi rót",
            "Mất cân bằng áp suất khí – chân không (Mold Collapse)",
            "MOLDING_LFC",
            ["sập hòm", "sập cát", "phụt lửa miệng rót", "mất chân không giữa chừng"],
            ["Vận tốc rót (kg/s)", "Đường cong chân không 0s–90s", "Nhiệt độ rót", "Độ kín nilon mặt thùng"],
            "Rót điền đầy nhanh liên tục không ngắt dòng, tránh nhiệt độ rót quá cao gây bức xạ sập vòm cát trước khi kim loại dâng.",
        ),
        (
            "HOT_TEAR_CRACK",
            "Nứt nóng / Nứt nguội sau đúc & nhiệt luyện",
            "Ứng suất co cản trở cơ học & nhiệt (Hot Tear / Cold Crack)",
            "HEAT_TREAT",
            ["nứt chân đậu", "xé góc", "nứt gân", "nứt sau tôi"],
            ["Hàm lượng P & S (quang phổ)", "Bán kính góc lượn R", "Độ bền cốc cát nhựa Alfaset", "Tốc độ nung/làm nguội lò NL"],
            "Kiểm soát S, P thấp trên quang phổ, tăng gân trợ lực/góc lượn và rà soát biểu đồ giữ nhiệt lò Nhiệt luyện 1.",
        ),
    ]
    existing_onto = {
        r.concept_code for r in db.scalars(select(FoundryOntologyRule)).all()
    }
    for c_code, c_name, m_class, p_scope, syns, params, checks in ontology_seed:
        if c_code not in existing_onto:
            db.add(
                FoundryOntologyRule(
                    concept_code=c_code,
                    canonical_name=c_name,
                    metallurgical_class=m_class,
                    process_scope=p_scope,
                    shop_synonyms_json=syns,
                    linked_process_params_json=params,
                    recommended_checks_markdown=checks,
                    created_by="system_seed",
                )
            )
    db.flush()

    if db.scalar(select(KnowledgeEntry).where(KnowledgeEntry.doc_code == "SOP-KSCL-001")) is None:
        sop_txt = (
            "QUY TRÌNH KIỂM SOÁT CHẤT LƯỢNG & HÀN SỬA PHÔI ĐÚC VICO (SOP-KSCL-001):\n"
            "1. Cổng 1 (PX Mẫu xốp): Kiểm tỷ trọng hạt EPS, kiểm mối dán keo <= 0.8 mm, đo độ Baume sơn 42–45 °Bé, sấy khô >= 24h ở 45–50°C.\n"
            "2. Cổng 2 (PX Đúc 1 — BM.KTCN.04.02): Đo quang phổ trước ra lò, đo nhiệt gầu rót và duy trì áp âm chân không theo đúng HDCN từng mã.\n"
            "3. Cổng 3 (NL1 & Hoàn thiện — BM.KTCN.04.03): Kiểm tra ngoại quan, kích thước và NDT (PT/MT/UT); chỉ hàn sửa tại vùng cho phép trong HDCN."
        )
        sop_emb, sop_model = compute_text_embedding_with_model(db, sop_txt)
        db.add(
            KnowledgeEntry(
                source_type="SOP",
                process_scope="FINISHING_QC",
                title="Quy trình Kiểm soát Chất lượng 5 Cổng & Quy định Hàn sửa Phôi Đúc VICO",
                doc_code="SOP-KSCL-001",
                raw_text=sop_txt,
                structured_json={"category": "QC_CONTROL_PLAN"},
                sync_status="READY",
                embedding_model=sop_model,
                embedding=sop_emb,
                created_by="system_seed",
            )
        )

    if (
        ishizue is not None
        and db.scalar(
            select(KnowledgeEntry).where(KnowledgeEntry.doc_code == "RD-2026-ISHIZUE")
        )
        is None
    ):
        rd_txt = (
            "Báo cáo thí nghiệm R&D Ishizue 457-1150 (IS.WW01, mác SCW480):\n"
            "- Mục tiêu: Khắc phục sập khuôn LFC & rỗ xỉ gờ trên.\n"
            "- Phương án THẤT BẠI (Cấm lặp lại): Rót ở 1597°C vận tốc 9,4 kg/s làm sập vòm cát ở giây 35; rót chậm 8,4 kg/s cháy lên đậu muộn (69s) bị đọng xỉ.\n"
            "- Phương án THÀNH CÔNG: Rót ở 1580°C với vận tốc 13,6 kg/s, giữ chân không -0,50 -> -0,44 -> -0,60 kg/cm², cháy lên đậu ở giây 42, giảm lỗi từ 26,5% xuống 3,8%."
        )
        rd_emb, rd_model = compute_text_embedding_with_model(db, rd_txt)
        db.add(
            KnowledgeEntry(
                source_type="RD_EXPERIMENT",
                product_id=ishizue.id,
                product_group_code="IS",
                process_scope="MOLDING_LFC",
                title="Báo cáo Thí nghiệm R&D: Tối ưu vận tốc rót 13,6 kg/s chống sập khuôn Ishizue 457-1150",
                doc_code="RD-2026-ISHIZUE",
                raw_text=rd_txt,
                structured_json={
                    "problem_and_goal": "Khắc phục sập khuôn LFC và rỗ xỉ mặt trên sản phẩm Ishizue 457-1150",
                    "scope": "Công nghệ LFC, mác thép SCW480, mã IS.WW01",
                    "failed_trials": "Mẫu Sập (1597°C, 9.4 kg/s) bị sập vòm cát ở giây 35; Mẫu 11S (8.4 kg/s) đọng xỉ gờ trên.",
                    "verified_solution": "Mẫu 22S: Nhiệt rót 1580°C, vận tốc rót 13.6 kg/s, chân không -0.50 đến -0.60 kg/cm², cháy lên đậu giây 42.",
                    "boundary_conditions": "Sơn Zircon-Graphite 43.5 °Bé dày 1.2mm, sấy đủ 28h @ 48°C.",
                    "verified_failed_trials": True,
                    "verified_solution_confirm": True,
                },
                sync_status="READY",
                embedding_model=rd_model,
                embedding=rd_emb,
                created_by="system_seed",
            )
        )
    db.flush()

    if db.scalar(select(KbEvalCase.id).limit(1)) is None:
        eval_seeds = [
            (
                "Bị váng đen mép keo mặt bích sau tiện dòng ALKTOP xử lý thế nào?",
                "LESSON_CARD",
                ["keo dan", "0,58"],
                al1130h.id if al1130h else None,
                "Kiểm tra mở rộng từ lóng xưởng 'váng đen mép keo' -> LESSON_CARD BH-LFC-001",
            ),
            (
                "Thí nghiệm Ishizue 457-1150 mẫu nào bị sập khuôn ở giây 35 và thông số chốt thành công là bao nhiêu?",
                "RD_EXPERIMENT",
                ["1597", "13,6"],
                ishizue.id if ishizue else None,
                "Kiểm tra báo cáo R&D tách bạch thông số mẫu hỏng (1597°C) và mẫu tối ưu (13,6 kg/s)",
            ),
            (
                "Quy trình kiểm soát chất lượng 5 cổng quy định độ Baume sơn và thời gian sấy mẫu xốp bao nhiêu?",
                "SOP",
                ["baume", "24h"],
                None,
                "Kiểm tra tra cứu SOP kiểm soát chất lượng chung",
            ),
            (
                "Thông số HDCN sản phẩm ALKTOP 1130H yêu cầu những gì?",
                "HDCN_DOC",
                ["1130h"],
                al1130h.id if al1130h else None,
                "Kiểm tra ưu tiên Mức 1 — HDCN hiện hành theo mã SP",
            ),
        ]
        for q_txt, exp_type, exp_kws, pid, note in eval_seeds:
            db.add(
                KbEvalCase(
                    question=q_txt,
                    expected_source_type=exp_type,
                    expected_keywords_json=exp_kws,
                    product_id=pid,
                    notes=note,
                    created_by="system_seed",
                )
            )

    db.commit()
