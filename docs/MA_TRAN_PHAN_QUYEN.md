# MA TRẬN PHÂN QUYỀN & ĐẶC TẢ NGHIỆP VỤ HỆ THỐNG VICO QMS (CẬP NHẬT v2.1)

- **Tên phần mềm:** VICO QMS (`VICO QMS API v2.0.0` — Cập nhật bản đặc tả **v2.1**, ngày **14/12/2026**)
- **Đơn vị sử dụng:** Công ty TNHH Thắng Lợi (VICO)
- **Nguồn trích xuất:** Kiểm tra trực tiếp 100% mã nguồn Backend (`backend/app/`, migration `0022_permission_hardening.py`) và Frontend (`frontend/src/`).
- **Quy ước đánh dấu thay đổi so với bản cũ (v2.0):** Các ô/dòng mới được gắn nhãn **`[MỚI]`**, các ô/dòng thay đổi được gắn nhãn **`[SỬA]`** để đối chiếu nhanh với [BANG_THAY_DOI_HDSD.md](BANG_THAY_DOI_HDSD.md).

---

## 1. Tổng quan Hệ thống, Vai trò & Cơ chế Phân quyền

### 1.1. Danh sách 7 Vai trò (Role) trong Hệ thống

Theo `backend/app/security.py` (`ROLE_DEFINITIONS`), `backend/app/services/seed.py` và `frontend/src/utils/navigation.ts`:

| STT | Mã vai trò (`role_code`) | Tên hiển thị trên hệ thống | Tài khoản mẫu (Seed) | Phạm vi dữ liệu (`workshop_scope`) | Màn hình mở mặc định (`pickDefaultTab`) |
| :---: | :--- | :--- | :--- | :--- | :--- |
| 1 | `PHAN_XUONG` | Phân xưởng (Đúc 1, NL1, GCCK, Hoàn thiện) | `duc1@vico.vn`<br>`hoanthien@vico.vn`<br>`gcck@vico.vn`<br>`nhietluyen1@vico.vn` | Chỉ dữ liệu của **phân xưởng mình** (`workshop_unit_id` bắt buộc khác `NULL` **`[SỬA]`**) | **Báo cáo Ca sản xuất** (`daily_report`) |
| 2 | `PHONG_KSCL` | Phòng KSCL (KCS) | `kscl@vico.vn` | Toàn công ty (tất cả phân xưởng) | **Khoán & Hàng hủy/Lỗi** (`piecework_scrap`) |
| 3 | `QT_DU_LIEU_NCCN` | Chuyên trách Dữ liệu NCCN | `dulieu.nccn@vico.vn` | Toàn công ty | **Danh mục Chuẩn NCCN** (`nccn_hub`) |
| 4 | `KY_SU_NCCN` | Kỹ sư NCCN / Thư ký họp | `kysu.nccn@vico.vn` | Toàn công ty | **Họp CN & Hồ sơ KPH** (`tech_meeting`) |
| 5 | `GIAM_DOC_KY_THUAT` | Giám đốc Kỹ thuật | `gd.kythuat@vico.vn` | Toàn công ty | **Dashboard Điều hành** (`chairman_dashboard`) |
| 6 | `BAN_GIAM_DOC` | Chủ tịch / Ban Giám đốc | `chutich@vico.vn` | Toàn công ty | **Dashboard Điều hành** (`chairman_dashboard`) |
| 7 | `ADMIN` | Admin Hệ thống | `admin@vico.vn` | Toàn công ty (**25/26 quyền mặc định** — không duyệt cuối lương khoán **`[SỬA]`**) | **Dashboard Điều hành** (`chairman_dashboard`) |

> **Lưu ý tách 2 nhóm nghiệp vụ thực tế trong vai trò `PHAN_XUONG`:**
> - **Nhóm A — PX Đúc 1 (`PX_DUC_1`, `duc1@vico.vn`):** Dùng biểu mẫu **`BM.KTCN.04.02`** (Báo cáo Công nghệ Đúc) và phân hệ **Vận hành Bãi rót LFC**. **KHÔNG** truy cập được phân hệ **Khoán & Hàng hủy/Lỗi**.
> - **Nhóm B — PX Hoàn thiện, PX GCCK, PX Nhiệt luyện 1 (`hoanthien@vico.vn`, `gcck@vico.vn`, `nhietluyen1@vico.vn`):** Dùng biểu mẫu **`BM.KTCN.04.03`** (Báo cáo Đánh giá Chất lượng Ngày) và phân hệ **Khoán & Hàng hủy/Lỗi**. **KHÔNG** truy cập được phân hệ **Vận hành Bãi rót LFC**.

### 1.2. Cơ chế Xác thực & Middleware Phân quyền

1. **Xác thực người dùng (`get_current_user`, `get_session_user`, `get_optional_user`, `auth.py`, `security.py`, `login_guard.py`):**
   - Dùng JWT Bearer (`HS256`), hạn mỗi token 7 ngày (`24 * 7` giờ), tự gia hạn trượt khi gọi `/api/auth/me` nhưng giới hạn tuyệt đối **`MAX_SESSION_DAYS = 30` ngày** kể từ lúc đăng nhập (`signed_in_at`) **`[MỚI]`**.
   - **`[MỚI]` Hủy phiên toàn thiết bị khi đổi/đặt lại mật khẩu (`pv`):** Token gắn dấu thời gian đổi mật khẩu (`pv`); khi người dùng đổi MK hoặc Admin đặt lại MK, mọi token cũ trên các thiết bị khác lập tức bị từ chối (`401`). Không cho đổi trùng mật khẩu hiện tại (`400`).
   - **`[MỚI]` Chống dò mật khẩu (`login_guard.py`):** Nhập sai mật khẩu **10 lần trong 10 phút** (tính theo từng email) bị khóa tạm **10 phút** (`429`); Admin đặt lại mật khẩu sẽ mở khóa ngay. Ghi nhận lịch sử `LOGIN_SUCCESS` / `LOGIN_FAILED` / `LOGIN_UNLOCKED` vào Audit Log.
   - **`[MỚI]` Ép đổi mật khẩu ở Backend (`must_change_password`):** Khi cờ này bật (kể cả mọi tài khoản seed khởi tạo mới trên Production), mọi API nghiệp vụ đều trả `403` cho tới khi đổi mật khẩu xong; giao diện ẩn toàn bộ `Layout` và chỉ hiển thị hộp thoại đổi MK.
   - **`[SỬA]` Đăng nhập Dev (`dev-login`):** Khóa cứng tắt ở môi trường `production`/`prod` bất kể biến `ENABLE_DEV_AUTH`.
2. **Kiểm tra quyền RBAC động & Quyền tiên quyết (`security.py`):**
   - **`[SỬA]`** Mở rộng từ **24 lên 26 mã quyền** trong bảng `role_permissions` (thêm `tech_meeting.view_complaints`, `product_dossier.edit`; đổi mặc định `ADMIN` ở `piecework.approve_tech_director` thành `False`).
   - **`[MỚI]` Quyền tiên quyết (`PERMISSION_PREREQUISITES`):** 14 quyền hành động/duyệt tự động bị vô hiệu (`False`/`403`) nếu tắt quyền Xem tương ứng (VD: tắt `catalog.view` → khóa `catalog.manage` & `kb.curate`; tắt `ai_chat.access` → khóa `product_dossier.edit`; tắt `lfc_ops.view` → khóa `lfc_ops.operate`). Đồng thời loại bỏ toàn bộ fallback quyền ở LFC, Kho Tri thức và Vector hóa Kaizen.
3. **Kiểm tra phạm vi Phân xưởng & Tách biệt nhiệm vụ (SoD):**
   - **`[SỬA]`** Tài khoản `PHAN_XUONG` bắt buộc gắn `workshop_unit_id` (khi tạo/sửa ở Admin UI & kiểm tra ở Backend); nếu thiếu sẽ bị chặn `403` trên Báo cáo ngày và LFC.
   - **`[MỚI]`** Trên **Lương khoán (`piecework.py`)**, áp dụng **Tách biệt nhiệm vụ (SoD)**: không cho tự KCS xác nhận dòng mình kê khai, không cho tự KSCL thẩm tra phiếu mình lập/sửa/gửi, không cho tự GĐKT duyệt phiếu mình lập/gửi/KCS XN/KSCL thẩm tra (`403`). Tên ký lấy cố định từ `user.full_name`.
   - **`[MỚI]`** Khóa bảo vệ sau duyệt: Hồ sơ KPH sau Bước 6 (`CLOSED_EFFECTIVE`) và Dự án/Task/Đợt thử/Báo cáo Kaizen sau khi duyệt `COMPLETED` bị khóa sửa/xóa với `KY_SU_NCCN` (`403`).
4. **Cổng truy cập đặc biệt (ngoài RBAC thông thường):**
   - **`[SỬA]` Link Album ảnh lỗi công khai (`/?album=<share_token>`):** Hết hạn sau **30 ngày** (`album_expires_at`, trả `410` với khách chưa đăng nhập), hỗ trợ **Gia hạn (+30 ngày)** và **Thu hồi ngay** (`404`). Khách Zalo / xưởng khác bị **ẩn tên Khách hàng** và **ẩn link Drive**; người dùng nội bộ có quyền xem vẫn mở được ảnh qua khóa ký `?k=<album_photo_key>`.
   - **`[MỚI]` API Hướng dẫn sử dụng tích hợp Web (`/api/guide/*`):** Công khai 2 bài đăng nhập & cài PWA (`/api/guide/public`), các bài còn lại lọc tự động theo vai trò, quyền RBAC hiện hành và biểu mẫu phân xưởng (`BM.04.02` vs `BM.04.03`).
   - **Thiết bị MiniPC Edge (`POST /api/vacuum/batches`):** Xác thực bằng header `X-Edge-Api-Key`.
   - **Google OAuth Callback (`GET /api/drive/admin/oauth/callback`):** Xác thực bằng `state` dùng một lần (hạn 600 giây).

---

## 2. Bảng Ma trận 26 Quyền RBAC Gốc trong Hệ thống (`PERMISSION_DEFINITIONS`) `[SỬA]`

Nguồn: `backend/app/security.py` (dòng 57–443), `backend/app/services/seed.py`, `backend/alembic/versions/0022_permission_hardening.py`.

| STT | Nhóm phân hệ | Mã quyền (`permission_key`) | Mô tả chức năng (kèm quyền tiên quyết nếu có) | `PHAN_XUONG` | `PHONG_KSCL` | `QT_DU_LIEU_NCCN` | `KY_SU_NCCN` | `GIAM_DOC_KY_THUAT` | `BAN_GIAM_DOC` | `ADMIN` |
| :---: | :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| 1 | Báo cáo ngày | `reports.view_own` | Xem sổ & chi tiết báo cáo chất lượng của riêng phân xưởng mình | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 2 | Báo cáo ngày | `reports.view_all` | Xem sổ báo cáo chất lượng của tất cả phân xưởng | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 3 | Báo cáo ngày | `reports.create_edit_own_24h` | Lập & tự sửa báo cáo ngày xưởng mình trong 24h *(cần #1 hoặc #2)* | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ |
| 4 | Báo cáo ngày | `reports.unlock_override_24h` | Mở khóa / sửa báo cáo ngày đã quá 24h *(cần #1 hoặc #2)* | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ | ✓ |
| 5 | Lương phát sinh (Lỗi/Hủy) | `piecework.view` | Xem sổ thống kê hàng lỗi/hủy & phiếu bổ sung lương khoán công đoạn | ✓ *(3 PX)* | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 6 | Lương phát sinh (Lỗi/Hủy) | `piecework.create_edit_own` | Kê khai dòng hàng lỗi/hủy & lập phiếu bổ sung lương khoán xưởng mình *(cần #5)* | ✓ *(3 PX)* | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ |
| 7 | Lương phát sinh (Lỗi/Hủy) | `piecework.verify_kscl` | KCS xác nhận hàng lỗi/hủy hằng ngày & P.KSCL thẩm tra phiếu tổng hợp kỳ *(cần #5)* | ✗ | ✓ | ✗ | ✗ | ✗ | ✗ | ✓ |
| 8 | Lương phát sinh (Lỗi/Hủy) | `piecework.approve_tech_director` **`[SỬA]`** | GĐKT (hoặc BGĐ duyệt thay) phê duyệt cuối phiếu bổ sung lương khoán *(cần #5)* | ✗ | ✗ | ✗ | ✗ | ✓ | ✓ | **✗ `[SỬA]`** |
| 9 | Danh mục & NCCN Hub | `products.propose_new` | Đề xuất Sản phẩm mới khi gặp mã chưa có | ✓ | ✗ | ✓ | ✗ | ✗ | ✗ | ✓ |
| 10 | Danh mục & NCCN Hub | `catalog.view` | Xem tra cứu Danh mục chuẩn, Mã SP, Folder Drive, KB *(Ẩn với xưởng)* | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 11 | Danh mục & NCCN Hub | `catalog.manage` | Quản trị Danh mục chuẩn, duyệt SP mới, tạo Mã SP & Folder Drive *(cần #10)* | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ | ✓ |
| 12 | Kho Tri Thức & AI | `kb.curate` | Nạp tài liệu đa định dạng, duyệt R&D đối chiếu & cập nhật Hồ sơ nền *(cần #10)* | ✗ | ✗ | ✓ | ✓ | ✓ | ✗ | ✓ |
| 13 | Kho Tri Thức & AI | `kb.view_restricted` | Xem Sách chuyên ngành & Tài liệu độc quyền hạn chế (`REFERENCE_BOOK`) | ✗ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 14 | Họp Công nghệ | `tech_meeting.view` | Xem Bảng tổng hợp lỗi, Chương trình họp & Hồ sơ KPH | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 15 | Họp Công nghệ | `tech_meeting.view_complaints` **`[MỚI]`** | Xem Khiếu nại khách hàng, tên khách hàng trên Hồ sơ KPH & bản tóm tắt KPH cho AI *(cần #14)* | **✗ `[MỚI]`** | **✓ `[MỚI]`** | **✓ `[MỚI]`** | **✓ `[MỚI]`** | **✓ `[MỚI]`** | **✓ `[MỚI]`** | **✓ `[MỚI]`** |
| 16 | Họp Công nghệ | `tech_meeting.manage` | Điều hành Họp Công nghệ & Phê duyệt Phương án / Đóng Hồ sơ KPH *(cần #14)* | ✗ | ✗ | ✗ | ✓ | ✓ | ✓ | ✓ |
| 17 | Họp Công nghệ | `tech_meeting.approve_lesson` | Phê duyệt Thẻ bài học kinh nghiệm của Hồ sơ KPH vào Kho Tri Thức *(cần #14)* | ✗ | ✗ | ✗ | ✗ | ✓ | ✓ | ✓ |
| 18 | Dự án Cải tiến | `kaizen.view` | Xem Dự án & Chương trình Cải tiến, đọc báo cáo dự án trên App | ✗ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 19 | Dự án Cải tiến | `kaizen.manage` | Tạo, cập nhật Dự án Cải tiến, task nhỏ & lập báo cáo dự án *(cần #18)* | ✗ | ✗ | ✗ | ✓ | ✓ | ✗ | ✓ |
| 20 | Dự án Cải tiến | `kaizen.approve` | Phê duyệt nghiệm thu Dự án Cải tiến & Duyệt Báo cáo dự án sang Hoàn thành *(cần #18)* | ✗ | ✗ | ✗ | ✗ | ✓ | ✓ | ✓ |
| 21 | Hồ sơ Kỹ thuật SP | `ai_chat.access` | Tra cứu Hồ sơ Kỹ thuật SP tổng hợp *(Ẩn hoàn toàn với Phân xưởng & KSCL)* | ✗ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 22 | Hồ sơ Kỹ thuật SP | `product_dossier.edit` **`[MỚI]`** | Tải ảnh hiện trường & đồng bộ Drive trong Hồ sơ Kỹ thuật SP *(cần #21)* | **✗ `[MỚI]`** | **✗ `[MỚI]`** | **✓ `[MỚI]`** | **✓ `[MỚI]`** | **✓ `[MỚI]`** | **✗ `[MỚI]`** | **✓ `[MỚI]`** |
| 23 | Dashboard Chủ tịch | `dashboard.view_all_workshops` **`[SỬA]`** | Xem Dashboard % Hỏng & % Xử lý toàn công ty *(Tắt = không vào được Dashboard)* | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 24 | Quản trị Hệ thống | `system_settings.manage_rbac` | Cài đặt Phân quyền RBAC, Tài khoản & Tích hợp hệ thống *(Khóa cứng bật với ADMIN)* | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ |
| 25 | Đúc 1 LFC & Chân không | `lfc_ops.view` | Xem kế hoạch đúc, rung chèn LFC, bãi rót & biểu đồ chân không 1 Hz | ✓ *(PX Đúc 1)* | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 26 | Đúc 1 LFC & Chân không | `lfc_ops.operate` | Import kế hoạch đúc, xếp thùng rung chèn & thao tác bấm giờ bãi rót LFC *(cần #25)* | ✓ *(PX Đúc 1)* | ✗ | ✓ | ✓ | ✗ | ✗ | ✓ |

---

## 3. Danh mục Toàn bộ Màn hình, Menu, Route, Nút bấm, Form & Popup

Hệ thống gồm **10 phân hệ cấp 1** chia 3 nhóm trên thanh điều hướng bên trái (`Layout.tsx`), cộng thêm **Trang Trung tâm Hướng dẫn Sử dụng (`?tab=user_guide`)** **`[MỚI]`** và **Trang Album Ảnh Lỗi Công khai (`?album=<share_token>`)**.

### 3.1. Màn hình & Tiện ích Dùng chung (Mọi vai trò)

| Thành phần | Đường dẫn / Vị trí | Thành phần giao diện, Nút bấm, Form & Popup |
| :--- | :--- | :--- |
| **Màn hình Đăng nhập** (`App.tsx`) **`[SỬA]`** | Khi chưa đăng nhập | Form: `Email tài khoản công vụ`, `Mật khẩu` (placeholder **`Nhập mật khẩu`**), nút **Đăng nhập VICO QMS**; nút **`Hướng dẫn đăng nhập và cài app`** **`[MỚI]`** (mở ngăn trợ giúp công khai); nút **Cài đặt App**, nút chuyển Sáng/Tối; nút **Google SSO** (nếu bật); khu vực chọn nhanh Dev (luôn tắt ở Production). |
| **Thanh trên cùng & Điều hướng** (`Layout.tsx`) **`[SỬA]`** | Cố định trên mọi trang | Breadcrumb; nút **Tìm kiếm phân hệ... (Ctrl+K)** (gồm cả mục **`Hướng dẫn sử dụng`** **`[MỚI]`**); nút **Sáng / Tối**; nút **`?`** (*"Hướng dẫn cho màn hình này"*) **`[MỚI]`**; nút **Chuông Thông báo nhắc nhở**; **Menu tài khoản** (**Đổi mật khẩu**, **`Hướng dẫn sử dụng`** **`[MỚI]`**, **Cài đặt ứng dụng VICO QMS**, **Đăng xuất**). |
| **Ngăn Trợ giúp Ngữ cảnh (`GuideDrawer`)** **`[MỚI]`** | Nút **`?`** trên Topbar / nút trên màn hình Đăng nhập / nút **`Xem cách xử lý`** trên lỗi | Trượt từ bên phải (không mất dữ liệu đang nhập): ô **`Tìm, gõ không dấu cũng được`**, mục **`Màn hình đang mở`**, **`Thao tác chung`**, hộp **`Làm nhanh`** (tối đa 5 bước), nút **`Xem chi tiết và hình minh họa`** / **`Thu gọn chi tiết`**, nút **`Mở toàn trang`**, thẻ xử lý lỗi (**`Vì sao:` / `Cách xử lý:` / `Bài liên quan`**). |
| **Trang Trung tâm HDSD (`UserGuidePage`)** **`[MỚI]`** | `?tab=user_guide` (mở tab mới từ Menu TK / `Ctrl+K` / Drawer) | Tự lọc bài theo vai trò & xưởng; Lãnh đạo/Admin có nút **`Việc của tôi` \| `Tất cả vai trò`**; tìm kiếm tiếng Việt không dấu; nút **`Tải Word`** (xuất `.docx` theo quyền), nút **`In A4`** (chờ tải đủ ảnh), Lightbox phóng to ảnh; tự tải sẵn (prefetch) bài & ảnh cho tài khoản Phân xưởng để xem Offline. |
| **Modal Đổi mật khẩu** (`ChangePasswordModal.tsx`) **`[SỬA]`** | Menu tài khoản > **Đổi mật khẩu** (hoặc màn hình riêng khi `must_change_password=true`) | Khi bắt buộc đổi MK: ẩn toàn bộ giao diện chính cho đến khi đổi xong. Không cho trùng MK cũ; sau khi đổi tự cập nhật token thiết bị hiện tại và đá toàn bộ phiên trên thiết bị khác. |
| **Modal Cài đặt Ứng dụng PWA** (`PwaInstallModal.tsx`) | Màn hình đăng nhập / Menu tài khoản / `Ctrl+K` | 3 tab: **iPhone / iPad**, **Android**, **Máy tính**; nút cài đặt & sao chép link. |
| **Trang Album Ảnh Lỗi Công khai** (`AlbumViewerPage.tsx`) **`[SỬA]`** | `/?album=<share_token>` *(không cần đăng nhập, hạn 30 ngày)* | Hiển thị thông tin ca, 4 thẻ KPI, lưới ảnh theo dòng lỗi, Lightbox. **`[SỬA]`** Khách chưa đăng nhập (Zalo) hoặc xưởng khác bị **ẩn tên Khách hàng** & **ẩn link Drive**, báo hết hạn (`410`) nếu quá 30 ngày hoặc `404` nếu đã thu hồi. |

### 3.2. Các điểm Thay đổi Giao diện & Nút bấm tại 10 Phân hệ (Tóm tắt đối chiếu)

- **1) Dashboard Điều hành (`?tab=chairman_dashboard`):** Không đổi bố cục; riêng `ADMIN` mặc định `canApproveDirector=false` do `piecework.approve_tech_director=False`. *(Ghi chú: Hàng đợi Chờ Duyệt hiển thị cho `GIAM_DOC_KY_THUAT`, `BAN_GIAM_DOC`, `PHONG_KSCL`).*
- **2) Họp CN & Hồ sơ KPH (`?tab=tech_meeting`) `[SỬA]`:**
  - Tab **`Khiếu nại khách hàng`** yêu cầu **`tech_meeting.manage` VÀ `tech_meeting.view_complaints`**.
  - Nút **`Copy Hồ sơ cho AI (Antigravity / Claude)`** yêu cầu `tech_meeting.manage` VÀ `tech_meeting.view_complaints`.
  - Với `PHAN_XUONG`: ẩn tên khách hàng (`—`), ẩn Drive, ẩn ghi chú/PO nguồn khiếu nại KH (cả trên UI và PDF xuất ra), ẩn `album_share_token` xưởng khác.
  - Hồ sơ KPH đã duyệt Bước 6 (`CLOSED_EFFECTIVE`): **ẩn nút Sửa/Xóa** với `KY_SU_NCCN` (chỉ còn cho cấp có `tech_meeting.approve_lesson`).
- **3) Kho Tri thức & AI (`?tab=kaizen`) `[SỬA]`:** Toàn bộ thao tác biên tập (Đồng bộ Drive, Ghi thẻ bài học, Nạp tài liệu, Duyệt R&D, Sửa, Ngừng HL, Hồ sơ nền, Ontology, Tạo lại Vector, Kiểm chuẩn) chỉ kiểm tra đúng **`kb.curate`** (bỏ fallback `catalog.manage`). Thẻ bài học KPH đã `READY` khóa sửa/ngừng HL với người không có `tech_meeting.approve_lesson`.
- **4) Vận hành Bãi rót LFC (`?tab=lfc_plan_packing`) `[SỬA]`:** Mọi thao tác Import KH, xếp thùng, bấm giờ, đồng bộ TB chỉ kiểm tra đúng **`lfc_ops.operate`** (bỏ fallback `reports.create_edit_own_24h`). Nút **`Sang Báo cáo BM.04.02`** chỉ hiện khi có `reports.create_edit_own_24h` (`PX Đúc 1`, `ADMIN`). Banner lỗi LFC Mobile có gắn **`Xem cách xử lý`**.
- **5) Báo cáo Ca sản xuất (`?tab=daily_report`) `[SỬA]`:**
  - Thêm khung **`ReportContextNotice`** khóa tạm nhập liệu khi đang nạp hoặc lỗi mạng kèm nút **`Thử lại`**.
  - Trong popup **Ảnh Báo cáo Ngày chuẩn 14 cột (`BM.04.03`)**: thêm dòng **`Link mở được đến DD/MM/YYYY.`** và nút 2 bước **`Thu hồi link đã gửi`** → **`Bấm lần nữa để thu hồi (link đã gửi sẽ hỏng)`** (với người có quyền sửa/mở khóa phiếu).
  - Banner lỗi của `BM.04.02` và `BM.04.03` có gắn **`Xem cách xử lý`**.
- **6) Sổ Báo cáo Chất lượng (`?tab=report_book`):** Giữ nguyên; ảnh thumbnail dùng chữ ký `album_photo_key`.
- **7) Khoán & Hàng hủy/Lỗi (`?tab=piecework_scrap`) `[SỬA]`:**
  - Trong Modal Chi tiết Phiếu: ô nhập tên người thẩm tra KSCL / người duyệt GĐKT đổi thành nhãn **chỉ đọc** (**`Người thẩm tra: <Họ tên tài khoản>`** / **`Người duyệt: <Họ tên tài khoản>`**).
  - `ADMIN` mặc định không thấy nút duyệt/trả lại ở bước GĐKT (`piecework.approve_tech_director = False`).
  - Áp dụng **Tách biệt nhiệm vụ (SoD)** ở Backend cho cả thao tác đơn lẻ và hàng loạt.
- **8) Dự án Cải tiến (`?tab=kaizen_projects`) `[SỬA]`:**
  - Nút **`Vector hóa Tri thức`** chỉ kiểm tra đúng **`kb.curate`** (bỏ fallback `kaizen.manage` / `catalog.manage`).
  - Dự án & Báo cáo sau khi duyệt **`Hoàn thành` (`COMPLETED`)** bị khóa sửa/xóa (gồm cả Task & Đợt thử) đối với `KY_SU_NCCN`; chỉ người có `kaizen.approve` mới mở lại/sửa/xóa được.
- **9) Danh mục Chuẩn NCCN & Hồ sơ Kỹ thuật SP (`?tab=nccn_hub`) `[SỬA]`:**
  - Trong `Hồ sơ Kỹ thuật SP`: nút **`Đồng bộ Folder Drive`** và **`+ Tải ảnh hiện trường`** chuyển sang quyền **`product_dossier.edit`** (`BAN_GIAM_DOC` không còn thấy 2 nút này).
  - Trong Lightbox ảnh hiện trường: thêm nút **`Xóa ảnh`** (chỉ hiện cho `catalog.manage` — `QT_DU_LIEU_NCCN` & `ADMIN` — và chỉ xóa được ảnh tải độc lập không gắn với báo cáo ngày).
  - Tài liệu hạn chế (`is_restricted=True`) trong Hồ sơ SP tự lọc theo `kb.view_restricted`.
- **10) Quản trị Hệ thống (`?tab=rbac_settings`) `[SỬA]`:**
  - Ma trận RBAC hiển thị **26 quyền**; `ADMIN` ở dòng `piecework.approve_tech_director` mặc định **`Ẩn/Khóa`**.
  - Form tạo tài khoản: khi chọn `Vai trò = PHAN_XUONG`, dropdown Phân xưởng bắt buộc (`-- Chọn phân xưởng (bắt buộc) --`).
  - Audit Log thêm 2 tab lọc: **`Thay đổi dữ liệu`** (mặc định) và **`Đăng nhập`**.
  - Banner lỗi Google Drive trong `Tích hợp Hệ thống` có gắn **`Xem cách xử lý`**.

---

## 4. Ma trận Phân quyền Chi tiết: Tính năng × Vai trò `[SỬA]`

Quy ước: **✓** = Được phép; **✗** = Không được phép / Ẩn giao diện & chặn `403`.

### 4.1. Bảng Ma trận Tổng hợp theo Chức năng

| Nhóm / Tính năng cụ thể | `PHAN_XUONG` (PX Đúc 1) | `PHAN_XUONG` (PX HT / GCCK / NL1) | `PHONG_KSCL` (KCS) | `QT_DU_LIEU_NCCN` | `KY_SU_NCCN` | `GIAM_DOC_KY_THUAT` | `BAN_GIAM_DOC` | `ADMIN` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **A. Thao tác chung & HDSD trên Web** | | | | | | | | |
| Đăng nhập / Đăng xuất / Đổi MK cá nhân (khác MK cũ, hủy phiên cũ) **`[SỬA]`** | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Tìm kiếm nhanh (`Ctrl+K`) / Sáng-Tối / Cài PWA | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Ngăn Trợ giúp (`?`), Trang HDSD (`?tab=user_guide`), Tải Word theo quyền, `Xem cách xử lý` **`[MỚI]`** | ✓ *(Đúc 1)* | ✓ *(3 PX)* | ✓ *(KSCL)* | ✓ *(QT DL)* | ✓ *(KS NCCN)* | ✓ *(Tất cả)* | ✓ *(Tất cả)* | ✓ *(Tất cả)* |
| Chuông Thông báo Nhắc việc (KPH / HDCN / Lương) **`[SỬA]`** | ✓ *(KPH)* | ✓ *(KPH & Trả lại)* | ✓ *(KPH & Chờ KSCL)* | ✓ *(KPH)* | ✓ *(KPH)* | ✓ *(KPH & Chờ GĐKT)* | ✓ *(KPH & Chờ GĐKT)* | ✓ *(Trừ chờ GĐKT lương)* **`[SỬA]`** |
| **B. Báo cáo Ca & Sổ Báo cáo Chất lượng** | | | | | | | | |
| Lập mới & sửa báo cáo `BM.KTCN.04.02` trong 24h | ✓ *(Đúc 1)* | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ |
| Lập mới & sửa báo cáo `BM.KTCN.04.03` trong 24h | ✗ | ✓ *(Xưởng mình)* | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ |
| Tải ảnh / Xóa ảnh / Đổi ca trên báo cáo đang mở sửa | ✓ *(Đúc 1, ≤24h)* | ✓ *(Xưởng mình, ≤24h)* | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ |
| Mở khóa báo cáo đã quá hạn 24h (`unlock` 1–72h) | ✗ | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ | ✓ |
| Xem Sổ Báo cáo, Xuất PNG, In A4, Gia hạn link Album (+30 ngày) **`[SỬA]`** | ✓ *(Đúc 1)* | ✓ *(Xưởng mình)* | ✓ *(Tất cả)* | ✓ *(Tất cả)* | ✓ *(Tất cả)* | ✓ *(Tất cả)* | ✓ *(Tất cả)* | ✓ *(Tất cả)* |
| Thu hồi link Album Zalo đã gửi **`[MỚI]`** | ✓ *(Đúc 1)* | ✓ *(Xưởng mình)* | ✗ | ✓ *(Tất cả)* | ✗ | ✗ | ✗ | ✓ *(Tất cả)* |
| Xem Album ảnh công khai (`/?album=...`, hạn 30 ngày, ẩn tên KH với khách) **`[SỬA]`** | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| **C. Vận hành Bãi rót LFC & Chân không** | | | | | | | | |
| Xem Kế hoạch đúc, Thùng rót & Biểu đồ chân không 1 Hz | ✓ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Import KH đúc, Xếp thùng, Bấm giờ 1 chạm, Đồng bộ TB (`lfc_ops.operate`) | ✓ | ✗ | ✗ | ✓ | ✓ | ✗ | ✗ | ✓ |
| **D. Khoán & Hàng hủy/Lỗi (`Piecework`)** | | | | | | | | |
| Xem Sổ hàng hủy, Sổ hàng lỗi & Phiếu tổng hợp | ✗ | ✓ *(Xưởng mình)* | ✓ *(Tất cả 3 PX)* | ✓ *(Tất cả 3 PX)* | ✓ *(Tất cả 3 PX)* | ✓ *(Tất cả 3 PX)* | ✓ *(Tất cả 3 PX)* | ✓ *(Tất cả 3 PX)* |
| Kê khai/Sửa/Xóa dòng chưa XN, Sửa đơn giá, Lập & Gửi phiếu | ✗ | ✓ *(Xưởng mình)* | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ |
| KCS xác nhận / Mở khóa xác nhận dòng; Thẩm tra / Trả lại phiếu *(SoD)* **`[SỬA]`** | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ | ✗ | ✓ *(Khác người lập)* |
| GĐKT / BGĐ Phê duyệt chính thức (`APPROVED`) / Trả lại phiếu *(SoD)* **`[SỬA]`** | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ | ✓ | **✗ `[SỬA]`** |
| Xuất Excel (`.xlsx`) & In phiếu chuẩn A4 | ✗ | ✓ *(Xưởng mình)* | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| **E. Họp Công nghệ, Khiếu nại KH & Hồ sơ KPH** | | | | | | | | |
| Xem Bảng tổng hợp lỗi & Sổ/Chi tiết KPH / Tải PDF & In A4 **`[SỬA]`** | ✓ *(Ẩn tên KH)* | ✓ *(Ẩn tên KH)* | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Xem thông tin Khách hàng trên KPH, AI Brief & API Khiếu nại KH **`[MỚI]`** | **✗ `[MỚI]`** | **✗ `[MỚI]`** | **✓ `[MỚI]`** | **✓ `[MỚI]`** | **✓ `[MỚI]`** | **✓ `[MỚI]`** | **✓ `[MỚI]`** | **✓ `[MỚI]`** |
| Tab Khiếu nại KH (Xem/Tạo/Sửa/Xóa `KN-...`) & Copy Hồ sơ cho AI **`[SỬA]`** | ✗ | ✗ | ✗ *(UI ẩn)* | ✗ *(UI ẩn)* | ✓ | ✓ | ✓ | ✓ |
| Mở / Sửa / Xóa KPH đang mở (B1–B5) *(Khóa sau Bước 6 với `KY_SU_NCCN`)* **`[SỬA]`** | ✗ | ✗ | ✗ | ✗ | ✓ *(Chưa đóng B6)* | ✓ | ✓ | ✓ |
| Phê duyệt Bước 6 (Nạp Bài học vào KB) & Sửa/Xóa KPH đã đóng **`[SỬA]`** | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ | ✓ | ✓ |
| **F. Danh mục Chuẩn NCCN, Vật liệu & Hồ sơ Kỹ thuật SP** | | | | | | | | |
| Đề xuất Sản phẩm mới (`CHO_DUYET`) | ✓ | ✓ | ✗ | ✓ | ✗ | ✗ | ✗ | ✓ |
| Xem Danh mục chuẩn, Vật liệu, Quang phổ, Xuất Excel | ✗ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Quản trị Danh mục & Vật liệu, Duyệt SP, Import Excel LS & Xóa ảnh độc lập SP **`[SỬA]`** | ✗ | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ | ✓ |
| Xem Hồ sơ Kỹ thuật SP (`ProductDossierView`) **`[SỬA]`** | ✗ | ✗ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Đồng bộ Folder Drive & Tải ảnh hiện trường trong Hồ sơ SP (`product_dossier.edit`) **`[MỚI]`** | **✗** | **✗** | **✗** | **✓** | **✓** | **✓** | **✗ `[MỚI]`** | **✓** |
| **G. Kho Tri Thức & Dự án Cải tiến (Kaizen)** | | | | | | | | |
| Tra cứu Kho Tri Thức, Tìm lai Vector, Xem Ontology & Hồ sơ nền | ✗ | ✗ | ✓ *(API)* | ✓ | ✓ | ✓ | ✓ | ✓ |
| Xem tài liệu độc quyền hạn chế (`REFERENCE_BOOK`) | ✗ | ✗ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Biên tập Kho Tri Thức, Duyệt R&D, Ontology/Hồ sơ nền, Eval (`kb.curate`) **`[SỬA]`** | ✗ | ✗ | ✗ | ✓ | ✓ | ✓ | ✗ | ✓ |
| Xem Dự án Cải tiến & Đọc Báo cáo Dự án | ✗ | ✗ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Tạo / Sửa / Xóa Dự án, Task, Đợt thử & Báo cáo *(Khóa khi đã `COMPLETED` với KS NCCN)* **`[SỬA]`** | ✗ | ✗ | ✗ | ✗ | ✓ *(Chưa HT)* | ✓ | ✗ | ✓ |
| Phê duyệt Hoàn thành / Mở lại Dự án & Báo cáo Dự án **`[SỬA]`** | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ | ✓ | ✓ |
| Vector hóa Dự án / Báo cáo đã Hoàn thành vào Kho Tri Thức (`kb.curate`) **`[SỬA]`** | ✗ | ✗ | ✗ | ✓ | ✓ | ✓ | ✗ | ✓ |
| **H. Dashboard Điều hành & Quản trị Hệ thống** | | | | | | | | |
| Xem Dashboard Điều hành toàn công ty | ✗ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Xem Tab Ngân sách AI & Chi phí API | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ *(Chỉ xem)* | ✓ |
| Cấu hình RBAC (26 quyền), Tài khoản, Audit Log (Dữ liệu + Đăng nhập), Tích hợp **`[SỬA]`** | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ |

### 4.2. Tóm tắt Thay đổi Chính Theo Từng Vai trò (So với v2.0)

1. **`PHAN_XUONG` (PX Đúc 1 & 3 PX sau đúc):** Thêm HDSD trên web (lọc đúng biểu mẫu xưởng + tải sẵn Offline), nút **Thu hồi link Album** (`BM.04.03`), khung khóa tạm `ReportContextNotice`; bị **ẩn tên Khách hàng** & đường dẫn Drive trên KPH/Bảng lỗi/PDF và bị chặn nếu tài khoản chưa gán xưởng.
2. **`PHONG_KSCL` (KCS):** Thêm HDSD trên web; ô tên người thẩm tra KSCL đổi sang cố định theo tài khoản (không gõ tay); áp dụng quy tắc không tự xác nhận/thẩm tra dòng hoặc phiếu mình lập; có quyền `tech_meeting.view_complaints` (xem được tên KH trên KPH).
3. **`QT_DU_LIEU_NCCN`:** Thêm HDSD trên web, quyền **Thu hồi link Album**, nút **Xóa ảnh hiện trường độc lập** trong Hồ sơ SP; quyền chỉnh sửa Hồ sơ SP tách sang `product_dossier.edit`; quyền biên tập KB & Vector hóa Kaizen chỉ phụ thuộc `kb.curate`.
4. **`KY_SU_NCCN`:** Thêm HDSD trên web; **không còn sửa/xóa được** Hồ sơ KPH sau khi duyệt Bước 6 (`CLOSED_EFFECTIVE`), Thẻ bài học KPH đã `READY`, và Dự án/Task/Đợt thử/Báo cáo Kaizen sau khi duyệt `COMPLETED`.
5. **`GIAM_DOC_KY_THUAT`:** Thêm HDSD trên web (xem được **Tất cả vai trò**); tên người duyệt lương khoán lấy cứng theo tài khoản; áp dụng SoD; được quyền sửa/mở lại KPH đã đóng hoặc Kaizen đã Hoàn thành.
6. **`BAN_GIAM_DOC`:** Thêm HDSD trên web (xem được **Tất cả vai trò**); tại **Hồ sơ Kỹ thuật SP** chuyển sang chế độ **chỉ xem** (`product_dossier.edit = ✗`, ẩn nút Đồng bộ Drive & Tải ảnh hiện trường); tên duyệt lương lấy cứng theo tài khoản + SoD.
7. **`ADMIN`:** Mặc định nắm **25/26 quyền** (tắt mặc định `piecework.approve_tech_director` — không duyệt cuối lương khoán & không hiện chuông nhắc duyệt lương); Ma trận RBAC có 26 quyền; bắt buộc chọn phân xưởng khi tạo TK `PHAN_XUONG`; Audit Log có thêm tab **`Đăng nhập`**; đặt lại MK tự mở khóa tài khoản bị khóa do nhập sai 10 lần và đăng xuất mọi thiết bị cũ.

---

## 5. Luồng Nghiệp vụ & Vòng đời Trạng thái (Cập nhật v2.1)

*(Giữ nguyên toàn bộ 7 sơ đồ FSM tại bản v2.0 và bổ sung 4 điểm cập nhật quan trọng)*:
1. **`[MỚI]` Vòng đời Link Album Zalo (30 ngày):** Tạo báo cáo (`BM.04.03` / `BM.04.02`) → `Đang mở` (30 ngày) → Copy link khi còn `< 7 ngày` tự động gia hạn +30 ngày → Quá 30 ngày tự hết hạn với khách (`410`) → Hoặc bấm **Thu hồi link đã gửi** (2 lần bấm) → xoay token mới & vô hiệu ngay link cũ (`404`).
2. **`[SỬA]` Luồng Lương khoán (SoD & Chữ ký cứng):** Giữ nguyên luồng duy nhất có `RETURNED` (`DRAFT` → `PENDING_KSCL` ↔ `RETURNED` → `PENDING_TECH_DIRECTOR` ↔ `RETURNED` → `APPROVED`). Bổ sung bắt buộc tách biệt người thực hiện qua từng bước (`Kê khai ≠ KCS XN ≠ KSCL Thẩm tra ≠ GĐKT Duyệt`), tên ký lấy theo tài khoản đăng nhập.
3. **`[SỬA]` Luồng KPH 6 Bước:** Cấm đổi tắt trạng thái sang `PENDING_LESSON_APPROVAL`/`CLOSED_EFFECTIVE` qua sửa trực tiếp (`400`); sau khi duyệt Bước 6 (`CLOSED_EFFECTIVE`), khóa hồ sơ và Thẻ bài học `READY` đối với vai trò không có `tech_meeting.approve_lesson`.
4. **`[SỬA]` Luồng Dự án & Báo cáo Kaizen:** Sau khi duyệt `COMPLETED`, khóa sửa/xóa toàn bộ Dự án, Task, Đợt thử và Báo cáo đối với `KY_SU_NCCN`; đồng bộ Drive không ghi đè báo cáo `COMPLETED`; nếu người có quyền `kaizen.approve` mở lại dự án thì tự xóa `approved_by`.

---

## 6. Quy tắc Kiểm tra Dữ liệu & Danh sách Thông báo Lỗi Mới `[SỬA]`

### 6.1. Quy tắc Dữ liệu Mới / Điều chỉnh
- **Mật khẩu & Đăng nhập `[MỚI]`:** Sai 10 lần trong 10 phút → khóa tạm 10 phút (`429`); đổi MK phải khác MK hiện tại (`400`); phiên tối đa 30 ngày; khi `must_change_password=True` chặn `403` mọi API khác.
- **Tài khoản `PHAN_XUONG` `[SỬA]`:** Email đúng định dạng regex; bắt buộc chọn Phân xưởng hợp lệ khi tạo/sửa.
- **Báo cáo & Ảnh `[SỬA]`:** Chặn tệp ảnh 0 byte (`BM.04.03` & Hồ sơ SP); chặn xóa ảnh đang gắn phiếu báo cáo (`409`); chặn tệp Excel trống/hỏng khi Import kế hoạch đúc & Excel lịch sử.
- **LFC `[SỬA]`:** Số thùng song song (`parallel_flasks`) nâng giới hạn từ `20` lên **`200`**; đồng bộ Offline tách savepoint từng sự kiện.
- **Hàng hủy & Khiếu nại KH `[SỬA]`:** Bắt buộc nhập `Mã số phôi` không trống khi tạo/sửa dòng Hàng hủy; `Nội dung phản ánh` Khiếu nại KH không được chỉ có khoảng trắng.

### 6.2. 8 Mã Lỗi Có Nút `Xem cách xử lý` & Các Thông báo Lỗi Mới `[MỚI]`

| Mã lỗi / Thông báo hiển thị | Nguyên nhân | Cách khắc phục |
| :--- | :--- | :--- |
| **`REPORT_LOCKED_24H`** — *Báo cáo đã khóa sau 24 giờ* | Phiếu quá 24h kể từ lúc gửi. | Nhờ `QT_DU_LIEU_NCCN` hoặc `ADMIN` bấm **Mở khóa 24h**. |
| **`REPORT_SHIFT_EXISTS`** — *Ca này đã có báo cáo* | Trùng ngày/ca/xưởng đã tồn tại. | Mở phiếu có sẵn trong **Sổ Báo cáo Chất lượng** để sửa hoặc đổi ca. |
| **`DEFECT_QTY_EXCEEDS`** — *Số lỗi lớn hơn số đã đánh giá* | Tổng SL Hỏng (hoặc Xử lý + Hỏng) > SL Đánh giá. | Kiểm tra lại SL Đánh giá và SL lỗi từng dòng. |
| **`VACUUM_PRESSURE_RANGE`** — *Áp suất chân không sai đơn vị* | Nhập `|P| > 1,033` (nhầm đơn vị kPa). | Nhập đúng đơn vị `kg/cm²` (VD: `0.58`). |
| **`PIECEWORK_DUPLICATE_SERIAL`** — *Mã phôi đã kê khai hủy* | Trùng `Mã số phôi (VF...)` đã khai trước đó. | Kiểm tra lại mã thực tế trên phôi, không khai trùng. |
| **`PIECEWORK_KCS_REQUIRED`** — *Có dòng chưa được KCS xác nhận* | Có dòng chưa KCS XN hoặc vừa bị reset do sửa kỹ thuật. | Nhờ KCS bấm **Xác nhận** lại các dòng đó. |
| **`PIECEWORK_UNIT_PRICE_REQUIRED`** — *Thiếu đơn giá* | Có dòng Hàng hủy chưa nhập Đơn giá trước khi gửi KSCL. | Điền đủ Đơn giá (đ/kg) cho mọi dòng Hàng hủy. |
| **`DRIVE_TOKEN_EXPIRED`** — *Google Drive hết hạn kết nối* | OAuth Token Drive hết hạn (`invalid_grant`). | Báo `ADMIN` vào **Quản trị Hệ thống > Tích hợp Hệ thống** gia hạn Google Drive. |
| *`Đã nhập sai mật khẩu 10 lần. Vui lòng thử lại sau 10 phút hoặc nhờ Admin đặt lại mật khẩu.`* **`[MỚI]`** | Nhập sai MK 10 lần liên tiếp trong 10 phút (`429`). | Chờ 10 phút hoặc nhờ `ADMIN` bấm **Đặt lại MK** để mở khóa ngay. |
| *`Mật khẩu mới phải khác mật khẩu hiện tại.`* **`[MỚI]`** | Nhập mật khẩu mới trùng mật khẩu cũ. | Chọn mật khẩu mới khác mật khẩu đang dùng. |
| *`Mật khẩu đã thay đổi hoặc phiên đã cũ. Vui lòng đăng nhập lại.`* **`[MỚI]`** | Đổi/đặt lại MK ở thiết bị khác hoặc phiên quá 30 ngày. | Đăng nhập lại bằng mật khẩu mới. |
| *`Link Album đã hết hạn. Hãy đăng nhập để xem hoặc nhờ phân xưởng gửi lại link.`* **`[MỚI]`** | Mở link Zalo quá 30 ngày khi chưa đăng nhập (`410`). | Đăng nhập VICO QMS để xem hoặc nhờ xưởng bấm copy/gửi lại link mới. |
| *`Dòng #... do chính tài khoản này kê khai, không thể tự xác nhận KCS.`* / *`...không được thẩm tra/phê duyệt cuối. Cần một tài khoản khác thực hiện.`* **`[MỚI]`** | Vi phạm tách biệt nhiệm vụ (SoD) trên Lương khoán (`403`). | Dùng tài khoản đúng vai trò độc lập thực hiện bước xác nhận/thẩm tra/duyệt. |
| *`Hồ sơ KPH-... đã được duyệt đóng...`* / *`...đã được duyệt Hoàn thành. Chỉ người có quyền nghiệm thu mới sửa hoặc xóa được.`* **`[MỚI]`** | Sửa/xóa KPH sau Bước 6 hoặc Kaizen sau Hoàn thành không đủ quyền duyệt (`403`). | Liên hệ **Giám đốc Kỹ thuật** hoặc **Ban Giám đốc** nếu cần mở lại/điều chỉnh. |
| *`Ảnh này đang gắn với một phiếu báo cáo. Hãy xóa ảnh từ phiếu báo cáo đó.`* **`[MỚI]`** | Xóa ảnh báo cáo ngày từ màn hình Hồ sơ SP (`409`). | Mở đúng phiếu báo cáo ngày (trong 24h) để xóa ảnh. |
| *`Tài khoản vai trò Phân xưởng bắt buộc phải gán một phân xưởng.`* **`[MỚI]`** | Tạo/sửa TK `PHAN_XUONG` quên chọn phân xưởng. | Chọn đúng phân xưởng trong ô **Phân xưởng** rồi lưu lại. |
