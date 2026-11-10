# TIẾN ĐỘ & QUY ƯỚC TRIỂN KHAI — VICO QMS & AI-RCA

- **Thư mục dự án chính thức (Local NVMe SSD):** `F:\Projects\QualityManagement`
- **Cập nhật lần cuối:** 2026-10-26
- **Tài liệu gốc bắt buộc đọc trước khi code:**
  0. [KE_HOACH_TRIEN_KHAI_V2_HYBRID_VICO_QMS.md](KE_HOACH_TRIEN_KHAI_V2_HYBRID_VICO_QMS.md) — **Kế hoạch Triển khai Version 2 (Kiến trúc Hybrid hiện hành: Web App QMS Data Hub + Antigravity Casting Lab).**
  1. [KE_HOACH_TRIEN_KHAI_MVP_VICO_QMS.md](KE_HOACH_TRIEN_KHAI_MVP_VICO_QMS.md) — Kế hoạch MVP hợp nhất v1 (đã chốt toàn bộ kiến trúc, quy ước nghiệp vụ, CSDL).
  2. [LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md](LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md) — Lưu đồ 6 vai trò, đường đi dữ liệu, Phễu phỏng vấn AI 3 tầng & Phản biện chéo đa AI.
  3. [CAU_HOI_PHONG_VAN_VICO_QMS.md](CAU_HOI_PHONG_VAN_VICO_QMS.md) — 64 câu phỏng vấn thực tế tại VICO (Vòng 1 & Vòng 2).
  4. `du_lieu_vico/` — Ảnh báo cáo ngày thật (`23/10/2026`), 140+ ảnh lỗi thực tế, `HDCN`, bản vẽ công nghệ, dự án cải tiến `Ishizue 457-1150`.

---

## 1. Các Quy Luật Nghiệp Vụ "Bất Di Bất Dịch" Khi Lập Trình

1. **Tối giản 100% thao tác báo cáo ở xưởng:** Tự sinh `Nhà máy`, `Phân xưởng`, `Ngày báo cáo`, `Ca` (kể cả ca đêm Đúc 1 mở lúc 5h–6h sáng tự hiểu là *Ca đêm hôm trước → sáng nay*), `STT`. Tên `Người lập` nhập 1 lần tự nhớ mãi trên trình duyệt PC xưởng.
2. **Mã & Sản phẩm chuẩn:** 25 mã nhóm SP dài **1–2 ký tự** (`L`, `O` chỉ 1 ký tự); Mã SP `XX.YYzz` hoặc `XX.YYzz.aa`; **1 ô `Mác thép` duy nhất** xuyên suốt; dropdown ở xưởng chỉ hiện SP có cờ `Đang sản xuất` (`is_active_production = true`). `1130M` và `1130H` là 2 SP khác nhau.
3. **4 phân xưởng có báo cáo ngày trong MVP (Nhà máy chính):** `PX Hoàn thiện` (thí điểm đầu tiên), `PX GCCK`, `PX Nhiệt luyện 1` (kiêm Làm sạch/Bắn bi/Cắt đậu) dùng `BM.KTCN.04.03`; `PX Đúc 1` (LFC & Alfaset) dùng `BM.KTCN.04.02` (không có cột Hỏng). Nhà máy DISA (`Đúc 2`, `Nhiệt luyện 2`), `Mẫu xốp`, `Khuôn`, `KSCL` tạm tắt cờ báo cáo ngày.
4. **Công thức `BM.KTCN.04.03`:** Nhập cả lô **Đạt 100%** (`0 Xử lý, 0 Hỏng`). Hai cột `Tình trạng lỗi` (Xử lý) và `Tình trạng hỏng` (Hỏng) cùng chọn từ 1 `Danh mục Loại lỗi` chung. Tự tính `SL Đạt dòng i = SL Đánh giá - Tổng SL Hỏng của SP - SL Xử lý dòng i` (cho sửa tay). Không cộng gộp lỗi giữa các xưởng; Dashboard Chủ tịch tách riêng `% Hỏng` và `% Xử lý` theo từng xưởng. Ảnh xuất Zalo giữ y hệt số cột Excel cũ + Link Album ảnh.
5. **Quy ước Áp suất chân không & Đúc (`BM.KTCN.04.02`):** Đơn vị `kg/cm²`, nhập & lưu độ lớn dương (`0.45`), hiển thị âm (`-0,45 kg/cm²`), tự tô đỏ khi ngoài ngưỡng. `Số lượng đúc` (`số chùm * số cái`, VD `22x4`) tự nhân ra tổng chi tiết (`88`).
6. **Cấu trúc Folder SP trên Google Drive:** Gồm 4 thư mục con `HDCN`, `Hợp đồng`, `Ảnh lỗi`, `Báo cáo chất lượng`. Bộ đọc AI RAG **chỉ đọc `HDCN` và `Báo cáo chất lượng`, tuyệt đối bỏ qua `Hợp đồng`**.
7. **Phân quyền & Khóa báo cáo:** Xưởng tự sửa báo cáo trong **24h** (có `audit_log`). Có màn hình **Cài đặt Phân quyền RBAC** động; **ẩn hoàn toàn Phòng Chat AI nội bộ** đối với tài khoản Phân xưởng.
8. **AI Chẩn đoán & Phản biện chéo (Cách B — OpenAI + Gemini + Claude):** Lưu tách 3 lớp trên `DEFECT_TICKET` (`Triệu chứng xưởng báo` → `Bản chất khuyết tật đúc` → `Nguyên nhân gốc công nghệ`), phỏng vấn 2 tầng + Read-only SQL/Vector Tools (kèm tra mẻ đúc trễ ~5 ngày) + `[⚔️ Phản biện chéo đa AI]`.

---

## 2. Lộ Trình 6 Lát Cắt Dọc (Vertical Slices)

- [x] **Slice 1 — Nền móng, Phân quyền RBAC & NCCN Data Hub:**
  - Khung Docker Compose (`PostgreSQL + pgvector`, Backend `FastAPI + SQLAlchemy + Alembic`, Frontend `React + Vite + Tailwind + TypeScript`).
  - Đăng nhập (kèm *Dev Role Switcher* khi chạy local) + Màn hình Cài đặt Phân quyền RBAC động.
  - Danh mục chuẩn: Nhà máy, Phân xưởng, Ca, Khách hàng, 25 Nhóm SP, Sản phẩm (Bộ sinh mã tự động `XX.YYzz` / `XX.YYzz.aa`, 1 Mác thép, cờ Đang SX, Phiên bản công nghệ), Loại lỗi, Vị trí lỗi.
  - Tích hợp Google Drive Adapter (chế độ `Local Sandbox` tạo cây 4 thư mục con ngay trên ổ cứng để test + chuyển mượt sang Google Drive API thật qua `.env`).
  - Kiểm thử tự động (`pytest`) toàn bộ quy tắc sinh mã & phân quyền.
- [x] **Slice 2 — Báo cáo `BM.KTCN.04.03` hoàn chỉnh (Sẵn sàng thí điểm PX Hoàn thiện):**
  - Nhập tối giản (tự điền Ngày/Ca/STT/nhớ Người lập), lô Đạt 100%, đa dòng lỗi tự trừ tổng Hỏng, gợi ý so với lần trước.
  - **Khay ảnh tạm (Photo Tray)** + `Ctrl+V` kéo-thả 100+ ảnh Zalo vào từng dòng lỗi con → tự đẩy vào folder `Ảnh lỗi` của SP.
  - Khóa sửa sau 24h (`audit_log`), nút `[📸 Xuất ảnh báo cáo]` giống hệt mẫu Excel cũ + Link xem Album ảnh.
- [x] **Slice 3 — Báo cáo Đúc 1 (`BM.KTCN.04.02`) & Bộ nạp Excel lịch sử:**
  - Nhóm rót chung, `22x4 → 88`, áp suất âm, `kg/s`, tự tô đỏ vượt ngưỡng; mở rộng cho GCCK & Nhiệt luyện 1.
  - Công cụ đọc file Excel báo cáo tháng cũ (nhiều sheet ngày) + màn hình ghép tên `Alias`.
- [x] **Slice 4 — Tổng hợp lỗi, Họp Công nghệ 15h–17h & Dashboard Chủ tịch:**
  - Bảng tổng hợp lỗi, Vấn đề công nghệ (3 lớp dữ liệu), Phương án `v1/v2` thay biên bản họp, nhắc ban hành lại `HDCN`.
  - Dashboard Chủ tịch tách riêng `% Hỏng` & `% Xử lý` từng xưởng.
- [x] **Slice 5 — Kho tri thức `pgvector` & Dự án cải tiến (`Ishizue`):**
  - Bộ đọc thư mục `HDCN` (bỏ qua `Hợp đồng`) bằng `Gemini Flash` + Màn hình xem trạng thái & soi chữ AI đọc.
  - Quản lý Dự án cải tiến (thông số sơn/Baume/thùng + biểu đồ chồng đường cong áp suất `0s–90s`).
- [x] **Slice 6 — Phòng Chat AI Phỏng vấn Chẩn đoán 4 Bước & Phản biện chéo đa AI:**
  - Hồ sơ bệnh án tự động, Phễu phỏng vấn 2 tầng (bấm chọn nhanh), Read-only SQL/Vector Tools (tra mẻ đúc trễ ~5 ngày).
  - `[⚔️ Phản biện chéo đa AI]` (OpenAI vs Claude/Gemini), tự đúc kết Thẻ bài học vào `pgvector` & xuất PDF báo cáo tổng; kịch bản `./update.sh` lên VPS.
- [x] **Nâng cấp Phòng Chat AI Nội Bộ 2/3 Panel theo Hạng mục Sản phẩm Đang sản xuất (2026-10-26):**
  - Giao diện **2 Panel mặc định** (Panel 1: Hạng mục SP đang sản xuất + 3 nhóm dữ liệu gom chuẩn `Công nghệ & HDCN`, `Báo cáo Hỏng & Xử lý BM.04.03`, `Báo cáo Dữ liệu Công nghệ Đúc BM.04.02`; Panel 2: Khung Chat AI tự nhiên quen thuộc), **mở rộng thành 3 Panel** với **Panel Preview** bên phải (xem thông số `v1..vN`, nội dung `HDCN`, đường cong SVG `Kaizen 0s–90s`, ảnh xuất PNG tờ báo cáo & ảnh lỗi).
  - Bộ tính **Xác suất chính xác tính toán (`%`) & Cam kết Trung thực Kỹ thuật (`Epistemic Honesty`)**: trần độ tin cậy `88%` trước thực nghiệm, khoảng tin cậy Wilson 95% cho lô Đạt 100%, từ chối đoán mò khi `N = 0`, công khai các biến hiện trường chưa đo.
  - Gọi **Debate đa AI ngay trong khung chat** qua nút `[⚔️ Gọi Debate]` trên thanh nhập tin nhắn hoặc lệnh `/debate ...`.
- [x] **Chuyển sang Kiến trúc Hybrid Version 2 — Web QMS + Antigravity Casting Lab (2026-10-26):**
  - Tài khoản PostgreSQL Read-only `vico_readonly` (`default_transaction_read_only = on`, thu hồi quyền bảng key) + công cụ rút Hồ sơ Bệnh án `.agents/skills/vico-casting-consultant/scripts/qms_dossier.py`.
  - Chốt chặn cứng 2 lớp bảo vệ thư mục `Hợp đồng/` (`.gitignore` + `PreToolUse` Hook `guard_vico_safety.py`) và đồng bộ biên bản RCA từ `Báo cáo chất lượng/` thẳng lên Web App QMS.
