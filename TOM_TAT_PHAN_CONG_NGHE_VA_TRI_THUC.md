# TÓM TẮT HIỆN TRẠNG PHÂN HỆ "CÔNG NGHỆ & TRI THỨC" — VICO QMS

> **Mục đích tài liệu:** Tổng hợp toàn bộ cấu trúc màn hình, chức năng, luồng dữ liệu và ma trận phân quyền hiện hành của nhóm menu **Công nghệ & Tri thức** sau đợt tinh chỉnh tách riêng màn hình **Dự Án & Chương Trình Cải Tiến** và bổ sung vai trò **Giám đốc Kỹ thuật**.

---

## 1. Bức tranh Tổng thể trên Thanh Điều hướng (Sidebar)

Hiện tại nhóm **Công nghệ & Tri thức** trên thanh menu trái (`frontend/src/components/Layout.tsx`) gồm **4 màn hình chính**:

```mermaid
flowchart LR
    subgraph SIDEBAR["Nhóm menu: CÔNG NGHỆ & TRI THỨC"]
        M1["1. Họp Công nghệ 15h–17h<br/>(3 Tab con)"]
        M2["2. Dự Án & Chương Trình Cải Tiến<br/>(2 Tab: Dự án & Báo cáo)"]
        M3["3. Kho Tri Thức Công Nghệ<br/>(3 Tab con)"]
        M4["4. Hồ sơ Kỹ thuật SP<br/>(4 Tab con)"]
    end

    BC["Báo cáo Ca sản xuất<br/>(04.02 Đúc 1 & 04.03 Đánh giá)"] --> M1
    BC --> M4
    DRV["Google Drive<br/>(Folder SP)"] <--> M3
    DRV <--> M4
    M1 -- "Chốt Ticket thành công -> Sinh Thẻ bài học + Xuất PDF" --> M3
    M1 -- "Bấm nút Xem Hồ sơ SP" --> M4
    M2 -- "Duyệt Báo cáo Hoàn thành -> Vector hóa / Cập nhật Tri thức" --> M3
    M2 -- "Dự án & Báo cáo gắn SP/Nhóm SP" --> M4
    M3 -- "Tài liệu KB + Hồ sơ nền" --> M4
```

| STT | Tên mục trên Menu | File giao diện chính | File API Backend | Đối tượng dùng chính |
| :-: | :--- | :--- | :--- | :--- |
| **1** | **Họp Công nghệ 15h–17h** | `frontend/src/components/TechMeetingPage.tsx` | `backend/app/routers/tech_meeting.py` | Kỹ sư NCCN, Giám đốc Kỹ thuật, Ban Giám đốc, Phân xưởng (chỉ xem) |
| **2** | **Dự Án & Chương Trình Cải Tiến** | `frontend/src/components/KaizenProjectsPage.tsx` | `backend/app/routers/kb_and_kaizen.py` | Kỹ sư NCCN, Chuyên trách DL NCCN, Giám đốc Kỹ thuật (phê duyệt), Ban Giám đốc |
| **3** | **Kho Tri Thức Công Nghệ** | `frontend/src/components/KaizenAndKbPage.tsx` | `backend/app/routers/kb_and_kaizen.py` | Kỹ sư NCCN, Chuyên trách DL NCCN, Giám đốc Kỹ thuật, Ban Giám đốc |
| **4** | **Hồ sơ Kỹ thuật SP** | `frontend/src/components/AiChatPreviewPage.tsx` | `backend/app/routers/ai_product_chat.py` | Kỹ sư NCCN, Chuyên trách DL NCCN, Giám đốc Kỹ thuật, Ban Giám đốc (ẩn với Xưởng) |

---

## 2. Chi tiết Chức năng Từng Màn hình & Tab con

### MÀN HÌNH 1: Họp Công nghệ 15h–17h (`TechMeetingPage.tsx`)
Phục vụ cuộc họp giao ban công nghệ hàng chiều, nối dữ liệu báo cáo lỗi dưới xưởng với chỉ đạo xử lý.

* **Dải cảnh báo đầu trang:** Tự động nhắc danh sách các mã sản phẩm đang nợ **ban hành lại Hướng dẫn Công nghệ (HDCN)** sau khi đã đổi thông số.
* **Tab 1.1 — Bảng Tổng Hợp Lỗi 30 Ngày:**
  * Gom nhóm lỗi theo từng cặp `(Mã sản phẩm + Loại lỗi)` trong 30 ngày gần nhất từ báo cáo `BM.KTCN.04.03`.
  * Tự gắn **4 cờ cảnh báo**: `🆘 Đề nghị NCCN`, `📈 Có phế hủy`, `⏳ Chưa cải thiện`, `🆕 Mới phát sinh`.
  * Thao tác trên dòng: **Đưa vào Họp 15h / Mở Hồ sơ vấn đề** và nút nhảy nhanh sang **Hồ sơ SP**.
* **Tab 1.2 — Chương Trình Họp 15h–17h (Theo ngày chọn):**
  * **Khối A (Lỗi đánh giá hôm qua & hôm nay):** Liệt kê các lô bị sửa/phế ở các xưởng Hoàn thiện, GCCK, NL1 kèm link mở Album ảnh lỗi.
  * **Khối B (Cảnh báo ca đêm Đúc 1 — `BM.KTCN.04.02`):** Liệt kê các mẻ đúc ca đêm nộp lúc 5h–6h sáng có thông số thực tế (Áp suất chân không, Nhiệt độ rót, Vận tốc rót) vượt ngưỡng chuẩn của sản phẩm.
* **Tab 1.3 — Vấn Đề 3 Lớp & Phương Án v1, v2 (`DefectTicket`):**
  * Hiển thị cấu trúc chẩn đoán **3 lớp**: *(1) Triệu chứng tại xưởng* → *(2) Bản chất khuyết tật đúc* → *(3) Nguyên nhân gốc đã kiểm chứng*.
  * **Lịch sử Phương án bất biến (`v1`, `v2`...):** Không ghi đè phương án cũ; mỗi phiên bản ghi rõ *Chỉ đạo xử lý lô hàng hiện tại* và *Điều chỉnh thông số đợt đúc tới*.
  * **Chốt Hồ sơ Cải tiến Thành công:** Nhập Nguyên nhân gốc + Giải pháp thành công → Hệ thống **tự động tạo Thẻ bài học băm vector vào Kho Tri Thức** và **xuất file PDF báo cáo lưu vào thư mục sản phẩm trên Drive**.

---

### MÀN HÌNH 2: Dự Án & Chương Trình Cải Tiến (`KaizenProjectsPage.tsx`)
Quản lý tập trung mọi dự án và chương trình cải tiến chạy song song theo quy trình tinh gọn.

* **Tab 2.1 — Tổng hợp Dự án:**
  * **2 kiểu xem chuyển đổi 1 chạm:** **Bảng Kanban** (3 cột trực quan) và **Danh sách (Bảng)**, đi kèm **Bộ lọc** (từ khóa, trạng thái, người phụ trách, sản phẩm / nhóm SP).
  * **3 trạng thái dự án:** `Tạo mới` (`NEW`), `Đang triển khai` (`IN_PROGRESS`), `Hoàn thành` (`COMPLETED` — yêu cầu quyền phê duyệt của Giám đốc Kỹ thuật / Ban Giám đốc).
  * **Form Tạo / Sửa Dự án tối giản:** Bắt buộc `Tên dự án *` và `Phụ trách dự án *`; không bắt buộc `Nội dung dự án`, `Ngày bắt đầu`, `Ngày kết thúc`, `Ghi chú` và liên kết `Nhóm SP / Mã SP`.
  * **Chi tiết Dự án & Các Task nhỏ (`KaizenTask`):** Mỗi dự án chia thành các đầu việc nhỏ với **2 trạng thái** (`Đang triển khai` / `Hoàn thành`) tích đổi nhanh 1 chạm, đồng thời quản lý danh sách nhiều báo cáo thuộc dự án đó.
* **Tab 2.2 — Quản lý Báo cáo Dự án (Dạng bảng có bộ lọc):**
  * Quản lý tập trung toàn bộ báo cáo của các dự án (1 dự án có thể có nhiều báo cáo), lọc theo từ khóa, dự án, trạng thái duyệt (`Chờ duyệt` / `Hoàn thành`) và trạng thái Vector Kho Tri Thức (`Đã chuyển Vector` / `Chưa Vector hóa`).
  * **Biểu mẫu Báo cáo Dự án:** Chọn dự án, nhập tiêu đề, gõ nội dung báo cáo trực tiếp và/hoặc đính kèm tệp (PDF/Word/Excel/Ảnh đọc trực tiếp ngay trên App qua `MarkdownDocViewer`).
  * **Luồng Duyệt → Vector hóa → Sửa & Cập nhật Tri thức:** Báo cáo sau khi được **Giám đốc Kỹ thuật** duyệt sang `Hoàn thành` sẽ mở nút **Vector hóa sang Kho Tri Thức** (`KZ-REP-{id}`). Khi chỉnh sửa lại báo cáo, có thể bấm **Lưu & Cập nhật Tri thức** để băm lại vector ngay trên bản ghi Kho Tri Thức cũ mà không sinh bản ghi trùng.

---

### MÀN HÌNH 3: Kho Tri Thức Công Nghệ (`KaizenAndKbPage.tsx`)
Nơi lưu trữ, chuẩn hóa tri thức kỹ thuật ngành đúc và cấu hình AI.

* **Tab 3.1 — Kho Tri Thức & Cổng Nạp Đa Định Dạng:**
  * Tra cứu lai `Vector 1536 chiều + Từ khóa + Từ điển Ontology` và **Hỏi Tư vấn** theo **5 bậc ưu tiên nguồn** *(HDCN > SOP/KSCL > Báo cáo R&D & Dự án cải tiến > Thẻ kinh nghiệm > Sách tham khảo)*.
  * **Đồng bộ HDCN & Báo cáo từ Drive**, duyệt đối chiếu 2 cột cho tài liệu R&D, cổng nạp đa định dạng (`.pdf`, `.docx`, `.xlsx`, `.pptx`, ảnh scan, ghi âm) và ghi nhận nhanh thẻ kinh nghiệm.
* **Tab 3.2 — Hồ Sơ Nền Nhà Máy & Ontology:** Cấu hình 4 khối Hồ sơ nền nhà máy VICO và Từ điển đồng nghĩa hiện trường ↔ thuật ngữ kỹ thuật chuẩn.
* **Tab 3.3 — Ngân Sách AI (`≤ 300 USD`) & Kiểm Chuẩn:** Kiểm soát trần chi phí AI hàng tháng, quản lý model Vector, cấu hình API Key và bộ câu hỏi kiểm chuẩn `Hit@5`.

---

### MÀN HÌNH 4: Hồ sơ Kỹ thuật SP (`AiChatPreviewPage.tsx`)
Không gian tra cứu "Tất cả trong một" theo từng Mã sản phẩm (ẩn hoàn toàn với tài khoản Phân xưởng):
* **Tab 4.1 — Công nghệ & Báo cáo RCA:** Tài liệu `HDCN`/`RCA`/`Bài học`, các Dự án & Báo cáo Cải tiến áp dụng cho SP (đọc trực tiếp trên App), lịch sử phiên bản công nghệ và học chéo từ các mã SP tương đồng.
* **Tab 4.2 — Báo cáo Lỗi 04.03:** Lịch sử Hồ sơ vấn đề Họp công nghệ & thống kê các ca kiểm tra `BM.KTCN.04.03`.
* **Tab 4.3 — Nhật ký Đúc 04.02:** Lịch sử mẻ nấu, thông số thực tế so với chuẩn và các mã SP rót chung thùng.
* **Tab 4.4 — Ảnh hiện trường Drive:** Lưới ảnh hiện trường xem phóng to (Lightbox) và khóa bảo mật thư mục `Hợp đồng`.

---

## 3. Ma trận Phân quyền Hiện tại của Cụm "Công nghệ & Tri thức"

| Quyền hệ thống (`permission_key`) | Phân xưởng (`PHAN_XUONG`) | Chuyên trách DL NCCN (`QT_DU_LIEU_NCCN`) | Kỹ sư NCCN (`KY_SU_NCCN`) | Giám đốc Kỹ thuật (`GIAM_DOC_KY_THUAT`) | Ban Giám đốc (`BAN_GIAM_DOC`) | Admin (`ADMIN`) |
| :--- | :-: | :-: | :-: | :-: | :-: | :-: |
| `tech_meeting.view` *(Xem Họp CN 15h)* | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `tech_meeting.manage` *(Điều hành Họp 15h, lập PA v1/v2)* | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |
| `kaizen.view` *(Xem Dự án Cải tiến & Báo cáo dự án)* | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `kaizen.manage` *(Tạo/sửa Dự án, Task nhỏ & Báo cáo dự án)* | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `kaizen.approve` *(Phê duyệt Dự án & Duyệt Báo cáo sang Hoàn thành)* | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ |
| `kb.curate` *(Nạp/duyệt tài liệu KB, sửa Hồ sơ nền & Ontology)* | ❌ | ✅ | ✅ | ✅ | ❌ | ✅ |
| `kb.view_restricted` *(Xem tài liệu/sách hạn chế)* | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `ai_chat.access` *(Xem Hồ sơ Kỹ thuật SP tổng hợp)* | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ |
