# Bảng Đối Chiếu Policy Oracle vs Code (`security.py` & Routers) — Chờ Ký Duyệt

Tài liệu này được rút trích độc lập từ [`LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md`](file:///f:/Projects/QualityManagement/LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md) (Mục II & Mục III) đối chiếu trực tiếp với `PERMISSION_DEFINITIONS` trong [`backend/app/security.py`](file:///f:/Projects/QualityManagement/backend/app/security.py) và các FastAPI routers trong `backend/app/routers/`.

---

## 1. Bảng Tổng Hợp 6 Điểm Lệch Giữa Tài Liệu Nghiệp Vụ & Code Hiện Tại

| Mã lệch | Chức năng / Permission | Tài liệu `LUU_DO_ROLE...md` (Mục III) | Code hiện tại (`security.py` / Routers) | Đề xuất trong `qa/policy/` (Oracle) |
| :--- | :--- | :--- | :--- | :--- |
| **DIFF-01** | Danh sách Role & nhóm quyền Công nhật (`piecework.*`) | Bảng Mục III chỉ liệt kê **5 role** (`PHAN_XUONG`, `QT_DU_LIEU_NCCN`, `KY_SU_NCCN`, `BAN_GIAM_DOC`, `ADMIN`), chưa cập nhật **2 role mới** (`PHONG_KSCL`, `GIAM_DOC_KY_THUAT`) và 4 quyền `piecework.*`. | `security.py` và `seed.py` có **7 role** và **22 quyền** (gồm 4 quyền `piecework.view`, `piecework.create_edit_own`, `piecework.verify_kscl`, `piecework.approve_tech_director`). | **Giữ 7 role & 4 quyền `piecework.*`** theo đúng thiết kế luồng duyệt công nhật đã xác nhận. |
| **DIFF-02** | Xem báo cáo ngày chéo xưởng (`reports.view_all` & `previous-trend`) | Mục III Dòng 1 ghi `PHAN_XUONG = ✅ Xem` báo cáo ngày của xưởng mình & xưởng khác. | `security.py` đặt `reports.view_all = False` cho `PHAN_XUONG` (chỉ được xem xưởng mình). **Tuy nhiên**, `GET /api/reports/bm0403/previous-trend` quên gọi `resolve_report_view_workshop_scope`, làm rò rỉ dữ liệu xu hướng lỗi của xưởng khác (IDOR). | **Cấm xem/sửa chéo xưởng (`own_workshop`)** đối với `PHAN_XUONG` (theo đúng `docs/qa/day1_plan.md` Bước 5). |
| **DIFF-03** | Quyền Tạo / Sửa / Xóa Dự án Cải tiến (`kaizen.manage`) | Mục III Dòng 6 ghi: `QT_DU_LIEU_NCCN = ✅ Xem` (chỉ xem), `KY_SU_NCCN = ✅ Tạo & Theo dõi`, `BAN_GIAM_DOC = ✅ Xem & Duyệt`. | `security.py` cấp `kaizen.manage = True` cho cả `QT_DU_LIEU_NCCN` và `BAN_GIAM_DOC` (cho phép tạo, sửa và **xóa** Dự án Cải tiến). | **Bám sát tài liệu:** `kaizen.manage` chỉ cấp cho `KY_SU_NCCN`, `GIAM_DOC_KY_THUAT`, `ADMIN`. (`QT_DU_LIEU_NCCN` và `BAN_GIAM_DOC` không được tạo/xóa dự án Kaizen). |
| **DIFF-04** | Xem chi phí AI & Cập nhật API Key AI (`GET/PUT /api/kb/ai-config`) | Mục III Dòng 9 (*"Cài đặt Phân quyền RBAC, API Key AI, Hệ thống"*): `PHAN_XUONG`, `QT_DU_LIEU_NCCN`, `KY_SU_NCCN` = `❌ Ẩn`; `BAN_GIAM_DOC` = `👁️ Xem chi phí`; `ADMIN` = `✅ Toàn quyền`. | `GET /api/kb/ai-config` chỉ kiểm tra `catalog.view` (mở cho 6 role). Nguy hiểm hơn, `PUT /api/kb/ai-config` dùng `require_any_permission("system_settings.manage_rbac", "catalog.manage")`, cho phép `QT_DU_LIEU_NCCN` ghi đè API Key AI và ngân sách USD. | **Bám sát tài liệu:** `GET /api/kb/ai-config` chỉ cho `BAN_GIAM_DOC` & `ADMIN`; `PUT /api/kb/ai-config` chỉ cho `ADMIN`. |
| **DIFF-05** | Tra cứu Danh mục Vật liệu (`/api/materials/*`) & Chính sách Drive (`/api/drive/policy`) | Mục III Dòng 4 (*"Quản trị Danh mục chuẩn, Mã SP, Folder Drive"*): `PHAN_XUONG = ❌ Ẩn`. | 5 endpoint trong `materials.py` (`GET /api/materials`, `/meta`, `/compare`, `/{vk_key}`, `POST /spectrometer-match`) và `GET /api/drive/policy`, `GET /api/reports/excel-import/sample.xlsx` chỉ dùng `Depends(get_current_user)` thay vì `require_permission("catalog.view")` / `reports.import_excel`. | **Bám sát tài liệu:** Yêu cầu `catalog.view` (và `reports.import_excel` cho file mẫu import), `PHAN_XUONG` phải nhận `403`. |
| **DIFF-06** | Dashboard Chủ tịch (`GET /api/tech-meeting/chairman-dashboard`) | Mục III Dòng 8 (*"Dashboard Chủ tịch"*): `PHAN_XUONG = ❌ Ẩn`. | `GET /api/tech-meeting/chairman-dashboard` chỉ dùng `Depends(get_current_user)` và trả về thẻ thống kê xưởng của `PHAN_XUONG` (200 OK) thay vì chặn `403`. | **Bám sát tài liệu:** Yêu cầu `dashboard.view_all_workshops`, `PHAN_XUONG` phải nhận `403`. |

---

## 2. Xác Nhận Quy Tắc Vòng Đời Trạng Thái (`qa/policy/fsm.yaml`)

- **`PieceworkClaimSheet` (Phiếu bổ sung lương khoán):** Là đối tượng **DUY NHẤT** có luồng trả lại (`RETURNED`):
  - `DRAFT` → `PENDING_KSCL` (`submit`)
  - `PENDING_KSCL` → `PENDING_TECH_DIRECTOR` (`kscl-review?decision=approve`) hoặc → `RETURNED` (`kscl-review?decision=return`, bắt buộc có `note`)
  - `PENDING_TECH_DIRECTOR` → `APPROVED` (`director-decision?decision=approve`) hoặc → `RETURNED` (`director-decision?decision=return`, bắt buộc có `note`)
  - `RETURNED` → `PENDING_KSCL` (`submit` lại sau khi chỉnh sửa)
- **Các đối tượng khác (`DailyReport`, `ProductProposal`, `DefectTicket`, `KaizenProject`, `KaizenReportDocument`):** Không có luồng trả lại (`allow_return: false`).
- **Ủy quyền (`delegation`):** Không luồng nào có ủy quyền (`allow_delegation: false`).
