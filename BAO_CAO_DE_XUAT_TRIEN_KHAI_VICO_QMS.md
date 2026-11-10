# BÁO CÁO ĐỀ XUẤT TRIỂN KHAI DỰ ÁN
# HỆ THỐNG QUẢN TRỊ CHẤT LƯỢNG, KHO TRI THỨC KỸ THUẬT & CHẨN ĐOÁN LỖI ĐÚC THÔNG MINH (VICO QMS & AI-RCA)

- **Kính gửi:** Chủ tịch, Ban Giám đốc & Phòng Nghiên cứu Công nghệ (NCCN) — Công ty TNHH Thắng Lợi (VICO)
- **Đơn vị đề xuất & phát triển:** Nhóm Dự án Chuyển đổi số Chất lượng & Công nghệ Đúc
- **Phạm vi giai đoạn 1:** Nhà máy chính (`Lost Foam LFC` & `Alfaset`) — Phòng NCCN, Phòng KSCL & 4 Phân xưởng (`Đúc 1`, `Nhiệt luyện 1`, `Gia công Cơ khí`, `Hoàn thiện`)
- **Trạng thái hiện tại:** **Đã hoàn thành 100% nguyên mẫu phần mềm (Working System)** trên dữ liệu báo cáo & ảnh lỗi thực tế của VICO — Sẵn sàng triển khai thí điểm thực địa
- **Ngày lập báo cáo:** 27/10/2026

---

## TÓM TẮT ĐIỀU HÀNH (EXECUTIVE SUMMARY)

Mỗi năm VICO vận hành hàng nghìn mã sản phẩm đúc thép hợp kim cao (trung bình **20–40 mã mới/tháng**, khoảng **30 mã chạy đồng thời** dưới xưởng và **~1.000 thư mục hồ sơ kỹ thuật** trên Google Drive). Tuy nhiên, luồng thông tin chất lượng hiện đang đứt gãy giữa **Excel rời rạc — Tin nhắn ảnh Zalo — Họp Công nghệ không biên bản — Trí nhớ cá nhân**, gây mất nhiều thời gian tổng hợp cho Phòng NCCN và làm thất thoát tri thức xử lý lỗi khi mã hàng cũ quay lại.

Dự án **VICO QMS & AI-RCA** được xây dựng chuyên biệt theo đúng đặc thù dây chuyền đúc `Lost Foam (LFC)` & `Alfaset` của VICO nhằm giải quyết dứt điểm 3 bài toán cốt lõi:
1. **Thông suốt dữ liệu từ Phân xưởng lên Google Drive & Phòng họp trong 1 thao tác:** Số hóa biểu mẫu `BM.KTCN.04.02` (Đúc 1 ca đêm) và `BM.KTCN.04.03` (Nhiệt luyện 1, GCCK, Hoàn thiện); tự động cất hàng trăm ảnh lỗi Zalo mỗi ngày vào đúng thư mục sản phẩm trên Drive; giữ nguyên thói quen gửi **1 ảnh bảng chuẩn Excel + Link Album ảnh nét** lên nhóm Zalo Chủ tịch.
2. **Chuẩn hóa điều hành Họp Công nghệ 15h–17h & Dashboard Chủ tịch:** Hiển thị tức thời tỷ lệ **`% Hỏng` (phế phẩm hủy)** tách bạch với **`% Xử lý` (hàn/mài sửa)** độc lập từng phân xưởng; tự động truy vết ngược **mẻ đúc trễ ~5 ngày**; lưu vết phê duyệt **`Phương án v1, v2...`** thay biên bản giấy và nhắc ban hành lại `HDCN`.
3. **Xây dựng Kho Tri Thức Kỹ thuật Sống & Chẩn đoán RCA bằng AI có kiểm soát:** Quy hoạch toàn bộ `HDCN`, giới hạn thiết bị nhà máy, quy trình `KSCL`, báo cáo `R&D/Cải tiến` và kinh nghiệm thực chiến vào CSDL `PostgreSQL + pgvector` kết hợp **Phòng Lab Chẩn đoán Sâu (Antigravity Casting Lab)** cho kỹ sư NCCN — giúp tra cứu chéo hàng nghìn mã hàng, soi ảnh khuyết tật gốc, đối chiếu cảm biến IoT `ThingsBoard` và tự động tích lũy **Thẻ bài học** sau mỗi ca xử lý thành công.

> **Điểm khác biệt cốt lõi khi trình duyệt:** Toàn bộ phần mềm Web App (8 phân hệ), Kho Tri Thức v2 và bộ công cụ Chẩn đoán NCCN **đã được lập trình và kiểm thử hoàn chỉnh trên dữ liệu thật của VICO** — Công ty **không mất chi phí thuê ngoài viết phần mềm**, tận dụng hạ tầng **VPS & Google Workspace sẵn có**, kiểm soát cứng trần ngân sách AI (`≤ 300 USD/tháng`) và bảo mật tuyệt đối thư mục `Hợp đồng/`. Đề xuất triển khai thực tế toàn Nhà máy chính trong **8 tuần** (bắt đầu thí điểm tại **PX Hoàn thiện** từ Tuần 2).

---

## 1. BỐI CẢNH & 5 "ĐIỂM NGHẼN" THỰC TẾ TẠI VICO HIỆN NAY

Qua khảo sát trực tiếp quy trình tại các phân xưởng, bộ báo cáo ngày thực tế và hơn 140 ảnh chụp khuyết tật tại hiện trường, hệ thống quản lý chất lượng hiện tại đang gặp **5 điểm nghẽn lớn**:

| # | Điểm nghẽn thực tế | Hệ quả đối với Ban Giám đốc & Phòng NCCN |
| :-: | :--- | :--- |
| **1** | **Tên mã hàng tự phát & đứt gãy liên kết Google Drive** | Mỗi xưởng gõ tên sản phẩm một kiểu trên Excel (`Win-Win` / `W-W`, `406Dw850` / `406-850`), không khớp tên trong ~1.000 thư mục trên Shared Drive `Hồ sơ kỹ thuật VICO`, khiến việc thống kê lịch sử lỗi của 1 sản phẩm rất tốn công. |
| **2** | **"Ngập lụt" ảnh lỗi rời rạc trên Zalo (100+ ảnh/ngày)** | Riêng `PX Hoàn thiện` có ngày phát sinh tới **126 ảnh chụp cận cảnh vết lỗi** gửi thành nhiều đợt trên Zalo không gắn tên mã. Ảnh trôi mất trên điện thoại, không tự động lưu vào hồ sơ sản phẩm trên Google Drive để tra cứu về sau. |
| **3** | **Khó truy vết nguyên nhân gốc do độ trễ dây chuyền ~5 ngày** | Phôi rót ở `PX Đúc 1` (ca đêm) mất trung bình **~5 ngày** (`2–10 ngày`) mới qua Nhiệt luyện 1, tới `GCCK` tiện/phay lộ vết rỗ và sang `Hoàn thiện`. Hiện việc đối chiếu ngược về thông số áp suất chân không, nhiệt độ rót hay thùng rót chung (`PourGroup`) vẫn phải dò tìm thủ công và cảm tính. |
| **4** | **Họp Công nghệ 15h–17h chưa có hệ thống lưu vết & theo dõi hiệu quả** | Trung bình mỗi buổi họp xử lý **5–10 vấn đề**, truyền đạt qua Zalo/lời nói mà không có biên bản điện tử lưu theo phiên bản (`v1, v2`). Khó kiểm chứng lô hàng 5 ngày sau đã giảm lỗi thật sự chưa, dễ bỏ sót việc cập nhật lại `HDCN`. |
| **5** | **Phân mảnh tri thức & lệch kết luận khi hỏi AI cá nhân** | Báo cáo thí nghiệm cải tiến (`0s–90s`, độ Baume sơn, kết cấu thùng...) đang ghi chép tay hoặc nằm rải rác ở file Word/Excel/PPTX. Khi kỹ sư và lãnh đạo hỏi các tài khoản ChatGPT cá nhân khác nhau (thiếu giới hạn thiết bị VICO, thiếu `HDCN` và số liệu mẻ đúc thật) sẽ nhận được các khuyến nghị mâu thuẫn hoặc lý thuyết chung chung không áp dụng được tại xưởng. |

---

## 2. GIÁ TRỊ MANG LẠI CHO TỪNG ĐỐI TƯỢNG TẠI VICO

Hệ thống được thiết kế theo triết lý **"Xưởng nhẹ thao tác — NCCN sâu chuyên môn — Lãnh đạo sáng số liệu"**:

### 2.1. Đối với Chủ tịch & Ban Giám đốc
- **Giữ nguyên sự tiện lợi trên Zalo nhưng sạch & gọn:** Mỗi ca chỉ nhận **1 ảnh bảng tổng hợp chuẩn mẫu Excel quen thuộc + 1 đường Link xem Album ảnh lỗi phân loại sẵn theo từng mã hàng** trên điện thoại.
- **Dashboard Điều hành minh bạch, không đếm trùng:** Nhìn ngay tỷ lệ thiệt hại thực tế của từng phân xưởng (`Hoàn thiện`, `GCCK`, `Nhiệt luyện 1`) với 2 chỉ số tách bạch: **`% Hỏng` (phế phẩm hủy bỏ)** và **`% Xử lý` (phải hàn đắp/mài sửa)** — tuyệt đối không cộng gộp sai lệch khi cùng 1 phôi đi qua nhiều xưởng.
- **Tích lũy tài sản tri thức bền vững cho Công ty:** Toàn bộ lịch sử thử nghiệm đúng/sai, thông số `HDCN` và kinh nghiệm cá nhân của kỹ sư giỏi được số hóa thành tài sản của VICO, không bị mất đi theo biến động nhân sự.

### 2.2. Đối với Phòng Nghiên cứu Công nghệ (NCCN)
- **Xóa bỏ việc gom ảnh & dò Excel thủ công trước giờ họp:** Chỉ mất **15–30 phút đầu giờ chiều (`13h30–14h45`)** để chuẩn bị trọn vẹn số liệu cho cuộc họp `15h00–17h00`.
- **Tự động khóa chéo mẻ đúc trễ ~5 ngày & đối chiếu `PourGroup`:** Khi xem lỗi ở GCCK/Hoàn thiện ngày `T`, hệ thống tự động kéo ra nhật ký rót ca đêm `PX Đúc 1` trong khoảng `T-10` đến `T-2` ngày và so sánh ngay các mã **rót chung thùng (`PourGroup`)** để phân định tức thì: lỗi do *hệ thống chân không/nước thép chung* hay do *mẫu xốp/lớp sơn/keo dán của riêng mã đó*.
- **Số hóa Dự án Cải tiến (`0s–90s`) & Học chéo hàng nghìn mã:** Vẽ biểu đồ chồng đường cong áp suất chân không `0s → 90s` giữa các mẫu thử (`11S`, `22S`...); khi gặp **mã hàng mới tinh** hoặc **mã cũ quay lại sau 1 năm**, hệ thống tự tìm các mã có cùng *mác thép + công nghệ đúc + chiều dày thành + nút nhiệt* để gợi ý thông số đã thành công và cảnh báo các phương án từng thất bại.

### 2.3. Đối với 4 Phân xưởng Sản xuất (`Đúc 1`, `Nhiệt luyện 1`, `GCCK`, `Hoàn thiện`)
- **Nhập báo cáo trên App nhanh hơn làm Excel cũ:** Tự động điền `Nhà máy`, `Phân xưởng`, `Ngày`, `Ca` (kể cả ca đêm Đúc 1 mở máy lúc 5h–6h sáng tự nhận đúng ca đêm hôm trước), `STT` và nhớ sẵn tên `Người lập`.
- **Không phải tự bấm máy tính hay nhớ ngưỡng công nghệ:**
  - Với `BM.KTCN.04.03`: tự động trừ tổng `SL Hỏng` khi tính `SL Đạt` và `%` cho sản phẩm có nhiều dòng lỗi con; hỗ trợ nhập nhanh lô **Đạt 100%**.
  - Với `BM.KTCN.04.02` (Đúc 1): gõ `22x4` tự nhân `88` chi tiết; gộp nhóm rót chung nhập 1 lần; gõ áp suất dương `0.45` tự hiển thị âm `-0,45 kg/cm²` và **tự động tô đỏ** ô hụt áp/lệch nhiệt độ so với yêu cầu chuẩn của mã hàng.
- **Khay ảnh tạm kéo-thả tốc độ cao:** Kéo cả đợt 50–120 ảnh từ Zalo PC vào Khay ảnh tạm trên màn hình rồi thả vào từng dòng lỗi con (ảnh gắn xong tự rút khỏi khay tránh sót/nhầm); cho phép xưởng **tự sửa báo cáo trong vòng 24h** (có lưu nhật ký kiểm toán `audit_log`).

### 2.4. Đối chiếu Cách làm cũ vs. Cách làm mới khi áp dụng công nghệ

| Hạng mục nghiệp vụ | Cách làm cũ (Thủ công & Rời rạc) | Cách làm mới (VICO QMS & AI-RCA) | Thước đo hiệu quả |
| :--- | :--- | :--- | :---: |
| **1. Báo cáo ca & Ảnh lỗi hiện trường** | Gõ Excel tự phát (`Win-Win` / `W-W`); `100+` ảnh/ngày gửi rời rạc trên Zalo, trôi mất trên điện thoại | Chọn 1 mã chuẩn từ danh mục, kéo ảnh tự cất `Drive/Ảnh lỗi/` & bấm xuất bảng PNG chuẩn gửi Zalo | **1 thao tác khép kín** |
| **2. Truy vết Mẻ đúc (độ trễ ~5 ngày)** | Lật dò thủ công qua nhiều file Excel cũ, mù thông tin các mã rót chung thùng | SQL tự động Join ngược mẻ `T-10 → T-2` & đối chiếu ngay nhóm rót chung `PourGroup` | **`< 1 giây`** |
| **3. Họp Công nghệ `15h00 – 17h00`** | Mất hàng giờ gom ảnh/báo cáo trước họp; ghi sổ rời, khó theo dõi lô sau & dễ quên sửa `HDCN` | Chiếu trực tiếp trên App, bấm duyệt `Phương án v1, v2` & tự gắn cờ nhắc cập nhật `HDCN` | **Chuẩn bị `15–30 phút`** |
| **4. Chẩn đoán chuyên sâu Ca khó** | Hỏi AI cá nhân thiếu giới hạn thiết bị VICO, không đọc được bản vẽ CAD hay cảm biến IoT | `Antigravity Lab` soi pixel ảnh gốc + đọc CAD 2D/3D + kéo IoT `ThingsBoard` + `Debate 3 Agent` | **Khóa trần `≤ 88%`** |
| **5. Lưu giữ & Tái sử dụng Tri thức** | Báo cáo thử nghiệm & mẫu hỏng nằm rải rác, thất thoát kinh nghiệm khi luân chuyển nhân sự | Kiểm chứng lô mới giảm lỗi sau `5–7 ngày` → Tự sinh `LESSON_CARD` nạp Kho tri thức & hạ `OBSOLETE` bản cũ | **`Hit@5 ≥ 85%`** |

---

## 3. HIỆN TRẠNG PHÁT TRIỂN: 8 PHÂN HỆ ĐÃ HOÀN THIỆN SẴN SÀNG TRIỂN KHAI

Khác với các đề xuất phần mềm mới dừng ở bản vẽ ý tưởng, dự án đã hoàn thành xây dựng đầy đủ mã nguồn (`FastAPI + PostgreSQL/pgvector + React TypeScript + Docker Compose`, vượt qua **25/25 kịch bản kiểm thử tự động 100%**) cùng gói chuyên gia `Antigravity Casting Lab`:

| STT | Phân hệ chức năng | Nội dung đã hoàn thiện trong phần mềm | Đối tượng sử dụng chính |
| :-: | :--- | :--- | :--- |
| **1** | **Danh mục Chuẩn NCCN (`NCCN Data Hub`)** | Quản lý 25 nhóm SP, bộ sinh mã tự động (`XX.YYzz` / `XX.YYzz.aa`), 1 ô `Mác thép` xuyên suốt, đặc trưng hình học phôi đúc, cờ `Đang sản xuất`, tự tạo cây 4 thư mục con trên Google Drive & công cụ nạp Excel lịch sử kèm ghép tên `Alias`. | Chuyên trách dữ liệu & Kỹ sư NCCN |
| **2** | **Báo cáo Đánh giá `BM.KTCN.04.03`** | Nhập liệu tối giản cho `Hoàn thiện`, `GCCK`, `Nhiệt luyện 1`; Khay ảnh tạm Zalo đẩy thẳng lên Drive `Ảnh lỗi/`; xuất ảnh PNG giống hệt Excel cũ + Link Album ảnh. | Quản đốc / Thống kê 3 xưởng đánh giá |
| **3** | **Báo cáo Đúc 1 Ca đêm `BM.KTCN.04.02`** | Xử lý ca đêm qua ngày mới, gộp `Nhóm rót chung (PourGroup)`, tự nhân chùm `22x4 → 88`, quy ước áp suất âm `kg/cm²`, tính `kg/s`, tự tô đỏ vượt ngưỡng. | Quản đốc / Thống kê ca đêm PX Đúc 1 |
| **4** | **Sổ Báo cáo & Phân quyền RBAC động** | Tra cứu lịch sử báo cáo toàn nhà máy, khóa sửa sau 24h (mở khóa có `audit_log`), ma trận phân quyền RBAC động theo 6 vai trò (ẩn hoàn toàn phân hệ AI nội bộ đối với tài khoản Phân xưởng). | Toàn bộ các bộ phận theo phân quyền |
| **5** | **Họp Công nghệ 15h–17h** | Bảng gom điểm nóng lỗi, quản lý `Vấn đề công nghệ` 3 lớp (*Triệu chứng → Bản chất khuyết tật → Nguyên nhân gốc*), phê duyệt `Phương án v1/v2`, gắn cờ nhắc ban hành lại `HDCN`, chốt hồ sơ tự sinh `Thẻ bài học`. | Chủ tịch, TP.NCCN, Kỹ sư NCCN, KSCL |
| **6** | **Dashboard Điều hành Chủ tịch** | Giám sát độc lập từng phân xưởng, tách riêng `% Hỏng` và `% Xử lý`, biểu đồ xu hướng và top mã sản phẩm/loại lỗi gây thiệt hại cao nhất. | Chủ tịch & Ban Giám đốc |
| **7** | **Kho Tri Thức v2 & Dự án Cải tiến (`0s–90s`)** | Hồ sơ nền nhà máy (Tầng 1) + Ontology đúc; Vector ngữ nghĩa 1536 chiều + tìm kiếm lai; đọc đa định dạng (`.pdf` scan, Office, ảnh, ghi âm); màn hình **Duyệt đối chiếu song song** báo cáo R&D; biểu đồ đường cong áp suất `0s–90s`; bộ chấm điểm chuẩn `Hit@5`. | Phòng NCCN & Ban Giám đốc |
| **8** | **Hồ sơ Kỹ thuật SP & Antigravity Casting Lab** | Giao diện tra cứu tập trung 4 nhóm dữ liệu SP trên Web + Tổ hợp chuyên gia trên máy trạm NCCN (`qms_dossier.py`, soi ảnh gốc, đọc bản vẽ CAD 2D/3D, nối cảm biến IoT `ThingsBoard`, `Multi-Agent Debate` xuất biên bản RCA đồng bộ thẳng lên Web). | Kỹ sư NCCN (chẩn đoán ca khó) |

### 3.1. Hình ảnh giao diện phần mềm thực chạy tại VICO

#### (1) Trung tâm điều hành chất lượng & Dashboard Chủ tịch
*Hiển thị trực quan 4 thẻ cảnh báo nóng (30 ngày), chế độ vận hành nội bộ `LOCAL_ONLY (0.00 USD / trần 300 USD)` và hiệu suất chất lượng độc lập từng phân xưởng (`Nhiệt luyện 1`, `GCCK`, `Hoàn thiện`) — tách bạch tuyệt đối `% Hỏng (phế hủy)` và `% Xử lý (sửa lại)`, không cộng gộp đếm trùng phôi giữa các công đoạn:*

![Giao diện Dashboard Điều hành VICO QMS](docs/assets/vico-qms/01-dashboard-dieu-hanh.png)

#### (2) Báo cáo Ca sản xuất (`BM.KTCN.04.03`) & Khay Ảnh Tạm Zalo
*Chọn mã chuẩn (`ALKTOP 1130H`) tự động điền khách hàng (`Win-Win`) và mác thép (`SCW480`); kéo-thả 50–120+ ảnh lỗi từ Zalo vào **Khay Ảnh Tạm** bên phải để gắn 1 chạm vào dòng lỗi con (tự cất vào `Drive/Ảnh lỗi/`) và bấm **`[Xuất ảnh báo cáo gửi Zalo]`**:*

![Giao diện Báo cáo Ca sản xuất và Khay Ảnh Tạm Zalo](docs/assets/vico-qms/03-bao-cao-ca-khay-anh-zalo.png)

#### (3) Sổ Báo cáo Chất lượng tập trung (`BM.KTCN.04.03` & `BM.KTCN.04.02`)
*Tổng hợp tức thì số lượng đánh giá, `% Đạt ngay`, `% Xử lý`, `% Hỏng`; tra cứu nhanh theo phân xưởng, khoảng ngày, mã SP/khách hàng; cho phép phân xưởng tự sửa trong vòng 24h (ghi `audit_log`) và in biểu mẫu chuẩn:*

![Giao diện Sổ Báo cáo Chất lượng VICO QMS](docs/assets/vico-qms/02-so-bao-cao-chat-luong.png)

---

## 4. KIẾN TRÚC TỔNG THỂ & CƠ CHẾ AI CHẨN ĐOÁN TRUNG THỰC KỸ THUẬT

### 4.1. Sơ đồ Luồng Dữ liệu Khép kín Toàn Nhà máy

```mermaid
flowchart TD
    subgraph SHOP["1. TẦNG HIỆN TRƯỜNG (4 PHÂN XƯỞNG & ZALO)"]
        W1["PX Hoàn thiện, GCCK, NL1: Nhập BM.KTCN.04.03 + Khay ảnh Zalo"]
        W2["PX Đúc 1 (5h-6h sáng): Nhập BM.KTCN.04.02 (PourGroup, Áp âm, kg/s)"]
        ZALO["Nhóm Zalo Chủ tịch: Nhận 1 Ảnh bảng chuẩn Excel + Link Album ảnh"]
    end

    subgraph WEB_VPS["2. TRỤC VẬN HÀNH & KHO TRI THỨC V2 — WEB APP QMS (VPS VICO)"]
        API["FastAPI + RBAC Động + Audit Log 24h + Cầu chì Ngân sách AI (300 USD)"]
        PG[("PostgreSQL + pgvector (1536d): Danh mục, Báo cáo, Phương án v1/v2, Hồ sơ Nền, Tri thức 5 bậc")]
        UI["Web UI: Dashboard Chủ tịch | Họp 15h-17h | Hồ sơ SP | Duyệt R&D Song song & Kaizen 0s-90s"]
    end

    subgraph GDRIVE["3. GOOGLE SHARED DRIVE — HỒ SƠ KỸ THUẬT VICO"]
        F_ALLOW["Folder KH/SP: 1. HDCN | 2. Ảnh lỗi | 3. Báo cáo chất lượng"]
        F_LOCK["Folder KH/SP: 4. Hợp đồng (KHÓA CỨNG 2 LỚP - CẤM ĐỌC)"]
    end

    subgraph AGY_LAB["4. PHÒNG LAB CHẨN ĐOÁN SÂU — ANTIGRAVITY LAB (MÁY TRẠM NCCN)"]
        RO_DB["qms_dossier.py (SSH/VPN Read-only) + Hook Chặn 'Hợp đồng'"]
        DEEP["Soi Pixel Ảnh gốc + Bản vẽ CAD 2D/3D + IoT ThingsBoard + Multi-Agent Debate"]
    end

    W1 & W2 --> API
    API --> PG
    API -- "Tự cất ảnh vào Ảnh lỗi/" --> F_ALLOW
    API --> ZALO

    PG <--> UI
    F_ALLOW <-- "Đồng bộ HDCN & Báo cáo RCA (Bỏ qua Hợp đồng)" --> API

    PG -- "Chỉ SELECT (vico_readonly)" --> RO_DB
    F_ALLOW <--> RO_DB
    RO_DB --> DEEP
    DEEP -- "Xuất biên bản YYYY-MM-DD_RCA_MaSP.md" --> F_ALLOW
    UI -- "Sau 5-7 ngày giảm lỗi -> Chốt hồ sơ -> Tự sinh Thẻ bài học" --> PG
```

### 4.2. Kiến trúc Hybrid 2 tầng & 4 Vai trò lõi của Database trung tâm (`PostgreSQL 16 + pgvector`)

Hệ thống vận hành theo nguyên tắc **"Đúng việc — Đúng công cụ"**, lấy **Database trung tâm trên VPS VICO** làm trái tim dữ liệu chuẩn:
- **Tầng 1 — `Web App QMS` (VPS nội bộ, chạy 24/7, `0 USD` API):** Phục vụ toàn bộ nghiệp vụ vận hành hàng ngày của 4 Phân xưởng, màn hình Họp `15h–17h`, Dashboard Chủ tịch và thống kê SQL nội bộ (*Chạy độc lập 100%*).
- **Trái tim — `Database Trung tâm` đảm nhiệm 4 vai trò lõi:**
  1. **Chuẩn hóa Danh mục & Hình học SP:** Lưu mã chuẩn, bảng ghép `Alias`, mác thép, chiều dày thành min/max, lõi cát và nút nhiệt chính.
  2. **Lưu vết & Khóa chéo Mẻ đúc:** Lưu báo cáo `BM.04.02` / `04.03`, nhật ký sửa 24h (`audit_log`), tự động Join SQL truy vết trễ ~5 ngày & đối chiếu `PourGroup`.
  3. **Quản trị Cải tiến & Điều hành:** Lưu phiên bản phê duyệt `Phương án v1, v2`, cờ nhắc sửa `HDCN` và dữ liệu đường cong chân không `0s–90s`.
  4. **Kho Vector Ngữ nghĩa 1536d:** Lưu Hồ sơ nền giới hạn máy (Tầng 1), 5 bậc ưu tiên tài liệu kỹ thuật và các thẻ bài học thực chứng (`LESSON_CARD`).
- **Tầng 2 — `Antigravity Casting Lab` (Máy trạm Kỹ sư NCCN, `1–3 ca khó/ngày`):** Truy vấn **chỉ đọc** (`vico_readonly` qua VPN/SSH `< 1s`, cấm tuyệt đối lệnh sửa/xóa DB), kết hợp soi pixel ảnh gốc, đọc bản vẽ CAD 2D/3D, kéo cảm biến `ThingsBoard` (`MCP READ-ONLY`) và xuất biên bản `RCA.md` một chiều qua `Google Shared Drive VICO` để Web App tự động hút về trong `3 giây`.

### 4.3. Năm Chốt chặn Chất lượng giúp AI "Hiểu Đúng Nghề Đúc VICO — Không Phán Bừa"

Để khắc phục triệt để nhược điểm "nói chung chung như sách giáo khoa" của các công cụ chat AI thông thường, hệ thống áp dụng **5 quy tắc kỹ thuật bắt buộc**:

1. **Luôn đính kèm "Biên giới hạn vật lý nhà máy" (Tầng 1):** Mọi câu tư vấn đều tự động nạp kèm năng lực lò nấu, trạm chân không, kích thước hòm khuôn, buồng sấy và thiết bị đo KCS của VICO — AI không đề xuất các giải pháp nằm ngoài khả năng thiết bị hiện có.
2. **Thứ tự ưu tiên 5 bậc nguồn khi có mâu thuẫn:**
   `1. HDCN hiện hành của mã SP` → `2. Quy trình SOP / KSCL` → `3. Báo cáo R&D đã nghiệm thu & Ca lỗi đã chốt hiệu quả` → `4. Kinh nghiệm cá nhân đã duyệt` → `5. Sách/tiêu chuẩn lý thuyết`.
   *(Nếu kinh nghiệm thực tế mâu thuẫn với `HDCN`, AI bắt buộc chỉ rõ mâu thuẫn để đưa ra Họp 15h–17h xem xét sửa `HDCN`, tuyệt đối không tự ý khuyên làm trái `HDCN`).*
3. **Duyệt đối chiếu song song cho Báo cáo R&D/Cải tiến:** Khi nạp các báo cáo thí nghiệm cũ (`.pptx`, `.docx`, `.xlsx`, `.pdf`), màn hình hiển thị song song file gốc và bản tóm tắt để kỹ sư NCCN xác nhận tách biệt **Phương án thử thất bại (`failed_trials`)** và **Thông số chốt thành công (`verified_solution`)** — ngăn chặn rủi ro AI đọc nhầm thông số mẫu hỏng thành thông số chuẩn.
4. **Tách 3 lớp bệnh học khuyết tật đúc:** Phân biệt rõ *(1) Triệu chứng xưởng gọi* (VD: `"Rỗ miệng gia công"`) → *(2) Bản chất luyện kim qua soi ảnh* (*Rỗ khí xâm nhập* lòng nhẵn vs *Rỗ xỉ/cặn nhiệt phân xốp EPS* váng carbon vs *Rỗ co ngót* nhánh cây tại nút nhiệt vs *Cháy cát*) → *(3) Nguyên nhân gốc công nghệ*.
5. **Cam kết Trung thực Kỹ thuật (`Epistemic Honesty`):** Khi chưa có dữ liệu (`N = 0`) thì báo thẳng chưa đủ cơ sở; công khai các biến hiện trường chưa đo (độ dày keo dán mẫu, độ ẩm xốp sấy, độ Baume thực tế, chênh áp mặt thùng – đáy thùng); giữ **trần độ tin cậy `≤ 88%`** trước thực nghiệm và luôn đề xuất **phép thử kiểm chứng nhỏ `2–3 chùm` có đánh dấu nổi** trước khi áp dụng đại trà.

### 4.4. Cơ chế Phản biện Đa Tác tử (`Multi-Agent Debate`) & Vòng lặp Tự học (`Data Flywheel`)

- **Hội đồng 3 Chuyên gia + 1 Trọng tài trải qua 4 vòng phản biện chéo:**
  - **`Agent 01` — Luyện kim & Thiết kế (`Model Pro`):** Soi pixel hình thái vết lỗi trên ảnh gốc, đối chiếu bản vẽ CAD 2D/3D, chiều dày thành và nút nhiệt.
  - **`Agent 02` — Khuôn Trắng & Khuôn Đen (`Process`):** Kiểm tra tỷ trọng xốp EPS, vết keo dán mẫu, độ sánh & độ khô sơn `Baume`, chế độ rung cát 3D và `HDCN`/`SOP`.
  - **`Agent 03` — Dữ liệu Mẻ đúc & IoT (`Telemetry`):** Khóa chéo mẻ đúc trễ ~5 ngày, đối chiếu `PourGroup` và lịch sử áp suất chân không / nhiệt lò trên `ThingsBoard`.
  - **`Trọng tài` — Điều phối & Kiểm chứng độc lập:** Sàng lọc qua 4 vòng (*1. Lập giả thuyết độc lập → 2. Phản biện chéo bằng số liệu → 3. Stress Test chỉ ra biến chưa đo & mẫu thử hỏng → 4. Phán quyết chia `%` xác suất, khóa trần `≤ 88%` & chốt thử nhỏ `2–3 chùm`*).
- **4 vai trò của Agent giúp tư vấn ngày càng chính xác theo thời gian:** *(1) Soi chéo bằng chứng gốc* (khớp ảnh vết lỗi với chữ đúc nổi trên phôi); *(2) Cảnh báo lệch chuẩn `HDCN`* để chuẩn hóa tài liệu gốc tại Họp 15h; *(3) Học chéo hình học sản phẩm* (kế thừa thông số thành công & tránh lặp lại mẫu hỏng của mã tương đồng); *(4) Đóng gói `LESSON_CARD` & tự hạ `OBSOLETE` bản cũ*, kết hợp chấm điểm bộ `20–30 câu hỏi kiểm chuẩn (Golden Test Set)` định kỳ duy trì **`Hit@5 ≥ 85%`**.

---

## 5. NHỊP VẬN HÀNH HÀNG NGÀY SAU KHI TRIỂN KHAI (`05h00 → 17h00`)

Quy trình phối hợp khép kín trong ngày không làm xáo trộn nhịp sản xuất hiện tại của nhà máy:

| Khung giờ | Bộ phận thực hiện | Thao tác thực tế (Nhanh & Gọn) |
| :---: | :--- | :--- |
| **`05h00 – 06h00`** | **PX Đúc 1 (Ca đêm)** | Quản đốc ca đêm nhập `BM.KTCN.04.02` trên PC xưởng (3–5 phút) → Hệ thống tự tô đỏ ô lệch chuẩn áp suất/nhiệt độ → Xuất 1 ảnh bảng gửi nhóm Zalo lúc 6h sáng. |
| **`Trong ca & ~16h00`** | **PX Hoàn thiện, GCCK, Nhiệt luyện 1** | Nhập `BM.KTCN.04.03`, kéo chùm ảnh Zalo thả vào Khay ảnh tạm → Hệ thống tự đẩy 100% ảnh vào đúng folder `Ảnh lỗi/` trên Drive chung & xuất 1 ảnh bảng + Link Album gửi Zalo. |
| **`13h30 – 14h45`** | **Phòng NCCN (Chuẩn bị họp)** | Kỹ sư NCCN mở **Bảng tổng hợp lỗi** lọc 5–10 điểm nóng (gồm báo cáo chiều hôm qua của 3 xưởng + báo cáo Đúc 1 sáng nay). Với 1–2 ca bệnh khó/lặp lại, mở **Antigravity Lab** soi ảnh gốc + cảm biến IoT + phản biện đa AI → Xuất biên bản RCA đồng bộ lên Web trong 3 giây. |
| **`15h00 – 17h00`** | **Họp Công nghệ & Chủ tịch** | Chiếu trực tiếp màn hình **Họp Công nghệ** tại phòng họp (Chủ tịch xem song song trên điện thoại/tablet). Chốt quyết định → Thư ký bấm **`[Phê duyệt Phương án vN]`** ngay trên phần mềm (lưu rõ hướng xử lý lô hiện tại & thay đổi công nghệ lần sau + nhắc sửa `HDCN`). |
| **`Sau 5 – 7 ngày`** | **Phòng NCCN & KSCL** | Khi lô đúc mới đi tới GCCK & Hoàn thiện: hệ thống đối chiếu xu hướng `% lỗi`. Nếu giảm lỗi ổn định → Bấm **`[Chốt hồ sơ]`** → Tự sinh **`Thẻ bài học`** lưu vào Kho tri thức để tái sử dụng lâu dài. |

---

## 6. AN TOÀN BẢO MẬT, DỰ PHÒNG VẬN HÀNH & NGÂN SÁCH ĐẦU TƯ

### 6.1. Bốn Hàng rào An toàn & Bảo mật Dữ liệu Công ty
1. **Bảo vệ tuyệt đối bí mật giá thương mại (`Hợp đồng/`):** Thiết lập khóa cứng **2 lớp độc lập** trên mã nguồn Web App (`RAG_FORBIDDEN_SUBFOLDERS`) và chốt chặn tự động `guard_vico_safety.py` trên máy trạm NCCN — đảm bảo không một tác vụ đồng bộ hay mô hình AI nào được phép đọc vào thư mục `Hợp đồng/`.
2. **Bảo mật tài liệu kỹ thuật (`HDCN`, Báo cáo R&D):** Chỉ kết nối qua **cổng API doanh nghiệp trả phí** (Google Cloud / OpenAI API có cam kết không sử dụng dữ liệu khách hàng để huấn luyện mô hình công cộng), tuyệt đối không dán tài liệu độc quyền lên các bản chat cá nhân miễn phí; khóa API lưu kín trên máy chủ.
3. **An toàn Cơ sở dữ liệu & Sao lưu tự động:** Cổng PostgreSQL trên VPS khóa nội bộ (`127.0.0.1`), không mở ra Internet; máy trạm NCCN chỉ truy vấn qua đường hầm mã hóa (`Tailscale VPN / SSH Tunnel`) bằng tài khoản chỉ đọc `vico_readonly`. Kịch bản vận hành tự động sao lưu nén CSDL hàng ngày.
4. **Không phụ thuộc cá nhân & Không đứt quãng khi mất kết nối AI (`Zero-Downtime`):** Nếu mạng API quốc tế gián đoạn, chạm trần ngân sách tháng, hoặc kỹ sư phụ trách đi vắng, toàn bộ chức năng cốt lõi (**nhập báo cáo 4 xưởng, cất ảnh Drive, xuất ảnh Zalo, Dashboard Chủ tịch, Họp 15h–17h và tìm kiếm từ khóa nội bộ**) vẫn hoạt động bình thường **100% ở chế độ `0 USD`**.

### 6.2. Dự toán Chi phí Triển khai & Duy trì Hàng tháng

| Hạng mục chi phí | Giải pháp sử dụng | Chi phí dự kiến | Ghi chú kiểm soát |
| :--- | :--- | :---: | :--- |
| **1. Chi phí phát triển phần mềm** | Tự chủ phát triển nội bộ cùng AI Agent | **`0 VNĐ`** | Đã hoàn thành toàn bộ mã nguồn, chủ động 100% việc chỉnh sửa/nâng cấp. |
| **2. Máy chủ VPS, Tên miền & Lưu trữ file** | Tận dụng **VPS công ty** & **Google Workspace Pro (Shared Drive)** sẵn có | **`0 VNĐ` phát sinh thêm** | Ảnh nặng lưu trên Google Drive; CSDL PostgreSQL sau 5 năm chỉ chiếm `~2 GB`. |
| **3. Ngân sách API AI trên Web App (OCR, Vector ngữ nghĩa, Trợ lý & Phản biện)** | `Gemini Flash` (mặc định hàng ngày) + Model chuyên sâu khi bấm chọn | Ước tính thực chạy: **`70 – 215 USD/tháng`**<br>*(Trần cứng: **`300 USD/tháng`**)* | Phần mềm đã tích hợp **Cầu chì tự động 3 ngưỡng**: Cảnh báo ở `200 USD` → Chỉ cho chạy model rẻ Flash ở `270 USD` → Tự ngắt gọi ngoài ở `300 USD` (không bao giờ lố ngân sách). |

---

## 7. LỘ TRÌNH TRIỂN KHAI THỰC ĐỊA 8 TUẦN (3 CHẶNG) & TIÊU CHÍ NGHIỆM THU

Nguyên tắc triển khai: **Làm gọn — Thí điểm chắc tại 1 xưởng dễ nhất trước — Nghiệm thu bằng con số thực tế rồi mới nhân rộng.**
*(Tạm thời chưa đưa vào Giai đoạn 1: Nhà máy DISAMATIC, PX Mẫu xốp, PX Khuôn để tập trung nguồn lực dứt điểm cho trục chính).*

| Chặng | Thời gian | Nội dung triển khai trọng tâm | Thước đo nghiệm thu (KPIs đạt mới qua chặng) |
| :--- | :---: | :--- | :--- |
| **Chặng 1:<br>Hạ tầng & Thí điểm gọn** | **Tuần 1 – Tuần 2** | - **Tuần 1:** Đưa hệ thống lên VPS VICO (HTTPS + Backup tự động); kết nối Shared Drive `Hồ sơ kỹ thuật VICO`; nhập chuẩn danh mục **~30 sản phẩm đang sản xuất**.<br>- **Tuần 2:** Thí điểm biểu mẫu `BM.KTCN.04.03` tại **`PX Hoàn thiện`**; kích hoạt **Antigravity Lab** cho NCCN kiểm tra chéo ảnh lỗi. | - `PX Hoàn thiện` lập báo cáo ngày 100% trên App thay Excel trong **5 ngày liên tiếp**.<br>- 100% ảnh lỗi tự vào đúng folder SP trên Drive (không chạm `Hợp đồng/`).<br>- Nhóm Zalo Chủ tịch nhận ảnh bảng chuẩn + Link Album mượt trên điện thoại. |
| **Chặng 2:<br>Phủ kín 4 Xưởng & Họp 15h–17h** | **Tuần 3 – Tuần 5** | - **Tuần 3–4:** Mở rộng `BM.KTCN.04.03` sang **`PX GCCK`**, **`PX Nhiệt luyện 1`** và `BM.KTCN.04.02` cho ca đêm **`PX Đúc 1`**; nạp dữ liệu Excel lịch sử **3 tháng gần nhất** (ghép tên `Alias` về mã chuẩn).<br>- **Tuần 5:** Đưa màn hình **Họp Công nghệ 15h–17h** và **Dashboard Chủ tịch** vào điều hành hàng ngày. | - Đúng `06h00` sáng có báo cáo ca đêm Đúc 1; đúng `16h30` chiều đủ báo cáo 3 xưởng đánh giá.<br>- Điều hành tối thiểu **10 buổi Họp Công nghệ 15h–17h** trực tiếp trên phần mềm (lưu `Phương án v1/v2`, bỏ ghi chép rời).<br>- Dashboard Chủ tịch lên đúng `% Hỏng` & `% Xử lý` từng xưởng. |
| **Chặng 3:<br>Làm giàu Kho Tri Thức & Tự động hóa RCA** | **Tuần 6 – Tuần 8** | - **Tuần 6–7:** Nạp Hồ sơ nền nhà máy, `HDCN` của 30 mã đang chạy & 10–20 báo cáo R&D tiêu biểu (duyệt đối chiếu song song); quản lý **Dự án cải tiến `0s–90s`** + kết nối cảm biến `ThingsBoard`.<br>- **Tuần 8:** Chạy kiểm chuẩn bằng **Bộ 20–30 câu hỏi thực tế (`Golden Test Set`)**, ban hành Sổ tay vận hành 2 trang & bàn giao quy trình chuẩn. | - Tỷ lệ tìm đúng tài liệu nguồn (`Hit@5`) trên Bộ câu hỏi kiểm chuẩn của NCCN đạt **`≥ 85%`**.<br>- Tối thiểu **5 biên bản RCA chuyên sâu** (truy vết mẻ đúc trễ 5 ngày) và **3 hồ sơ cải tiến giảm lỗi thực tế** được chốt thành `Thẻ bài học`. |

---

## 8. PHỐI HỢP CÙNG PHÒNG NCCN (QUY HOẠCH 80/20 — KHÔNG GÂY QUÁ TẢI)

Để hệ thống đi vào thực chất mà **không tạo gánh nặng hành chính cho kỹ sư công nghệ**, việc chuẩn bị dữ liệu với Phòng NCCN được chia nhỏ theo nguyên tắc **80/20 (ưu tiên 30 mã đang sản xuất trước, mã cũ nạp cuốn chiếu khi quay lại)**:

| Hạng mục phối hợp | Vai trò phụ trách đề xuất | Khối lượng công việc thực tế |
| :--- | :--- | :--- |
| **1. Chuẩn hóa Danh mục 30 mã đang chạy & Đặc trưng hình học** *(chiều dày thành min/max, lõi cát, nút nhiệt)* | Nhân viên Chuyên trách dữ liệu NCCN + Kỹ sư phụ trách mã | Khởi tạo 1 lần đầu khoảng **2–3 buổi** cho ~30 mã đang sản xuất; sau đó mỗi mã mới phát sinh chỉ mất **3 phút/mã**. |
| **2. Hoàn thiện "Hồ sơ Nền Nhà máy" (~2 trang)** *(giới hạn lò, chân không, hòm khuôn, thiết bị đo KCS, quy định hàn sửa)* | Trưởng phòng NCCN & Phòng KSCL rà soát | Soạn & duyệt **1 lần duy nhất** ở Chặng 1 (rà soát định kỳ 6 tháng/lần khi thêm máy mới). |
| **3. Đồng bộ `HDCN` & Duyệt đối chiếu Báo cáo R&D cũ** | Kỹ sư chủ trì dự án + Trưởng phòng NCCN | Không nạp ồ ạt hàng nghìn file cũ: chỉ nạp `HDCN` của mã đang chạy và **10–20 báo cáo cải tiến tiêu biểu** trước; kỹ sư kiểm tra song song 2 ô *Thử hỏng / Thông số chốt* (~2 phút/báo cáo). |
| **4. Thư ký Họp Công nghệ 15h–17h & Soạn 20–30 câu hỏi kiểm chuẩn** | Thư ký họp NCCN & Kỹ sư cốt cán | Thực hiện ngay trong nhịp họp hàng ngày (thay cho việc gõ tin nhắn chỉ đạo thủ công sau họp). |
| **5. Cài đặt hạ tầng, đào tạo 4 phân xưởng & hỗ trợ kỹ thuật** | Người phụ trách dự án (Nhóm phát triển) | Trực tiếp xuống từng phân xưởng cài sẵn máy tính, hướng dẫn thao tác 30 phút/xưởng và trực hỗ trợ trong suốt 8 tuần. |

---

## 9. ĐỀ XUẤT & CÁC HẠNG MỤC XIN PHÊ DUYỆT TRIỂN KHAI

Để dự án chính thức bắt đầu **Chặng 1 ngay trong tuần tới**, kính trình **Chủ tịch, Ban Giám đốc và Trưởng phòng NCCN** xem xét phê duyệt **5 nội dung cụ thể** sau:

1. **Phê duyệt chủ trương triển khai lộ trình 8 tuần** hệ thống **VICO QMS & AI-RCA** tại Nhà máy chính, bắt đầu thí điểm thực địa biểu mẫu `BM.KTCN.04.03` tại **Phân xưởng Hoàn thiện** vào Tuần 2 trước khi mở rộng ra `GCCK`, `Nhiệt luyện 1` và `Đúc 1`.
2. **Phê duyệt cấp quyền hạ tầng nội bộ:**
   - Cấp 01 môi trường chạy Docker trên **VPS công ty** kèm tên miền nội bộ HTTPS.
   - Cấp quyền kết nối tài khoản dịch vụ vào **Shared Drive `Hồ sơ kỹ thuật VICO`** (với cơ chế khóa cứng không truy cập thư mục `Hợp đồng/`) và tài khoản email Google chung trên máy tính của 4 phân xưởng.
   - Cho phép kết nối chỉ đọc (Read-only API) tới hệ thống IoT **`ThingsBoard`** (trạm chân không, lò nhiệt luyện) ở Chặng 3.
3. **Phê duyệt hạn mức ngân sách API AI doanh nghiệp:** Trần tối đa **`300 USD/tháng`** (chi trả theo thực tế sử dụng ước tính `70 – 215 USD/tháng`, có bộ chặn trần tự động trên phần mềm) để vận hành OCR tài liệu scan, Vector ngữ nghĩa và Trợ lý chẩn đoán.
4. **Phê duyệt cơ chế phối hợp tại Phòng NCCN:** Cử nhân sự chuyên trách dữ liệu NCCN phối hợp chuẩn hóa danh mục **~30 sản phẩm đang sản xuất** trong Tuần 1, hoàn thiện **Hồ sơ nền giới hạn thiết bị (~2 trang)** và áp dụng màn hình **Họp Công nghệ 15h–17h** làm kênh ghi nhận phương án công nghệ chính thức từ Chặng 2.
5. **Thống nhất kỷ luật báo cáo tại 4 Phân xưởng (theo lộ trình cuốn chiếu):** Khi từng phân xưởng hoàn tất tuần chạy thử nghiệm thu, phân xưởng chuyển hẳn sang lập báo cáo ca trên phần mềm VICO QMS để xuất ảnh chuẩn gửi nhóm Zalo Chủ tịch (không duy trì song song 2 nơi nhập Excel và App).

---

## PHỤ LỤC: GỢI Ý KỊCH BẢN DEMO TRỰC TIẾP TRONG BUỔI BÁO CÁO (15 PHÚT)

*(Dành cho người trình bày mở trực tiếp phần mềm minh họa sau khi điểm qua báo cáo)*

1. **Phút 1–3 (Góc nhìn NCCN Data Hub):** Tạo thử 1 mã sản phẩm theo chuẩn VICO (`IS.WW...`), nhập đặc trưng hình học & ngưỡng chân không → Cho xem phần mềm tự động dựng ngay cây 4 thư mục (`HDCN`, `Hợp đồng`, `Ảnh lỗi`, `Báo cáo chất lượng`).
2. **Phút 4–7 (Góc nhìn Quản đốc Xưởng — Giữ chân các xưởng):** Mở `BM.KTCN.04.03` (PX Hoàn thiện), kéo thử 1 chùm ảnh lỗi thực tế vào **Khay ảnh tạm**, thả vào dòng lỗi → Bấm `[Xuất ảnh báo cáo]` ra ngay tấm ảnh bảng giống hệt Excel cũ + Link Album; lướt nhanh `BM.KTCN.04.02` (Đúc 1) tự tô đỏ ô hụt áp âm.
3. **Phút 8–11 (Góc nhìn Phòng NCCN — Chinh phục kỹ sư công nghệ):** Mở **Kho Tri Thức & Cải tiến** cho xem Hồ sơ nền nhà máy, màn hình **Duyệt đối chiếu song song** báo cáo R&D, biểu đồ đường cong áp suất `0s–90s` (`Ishizue`), và mở **Hồ sơ Kỹ thuật SP** truy vết mẻ đúc trễ 5 ngày + học chéo mã tương đồng.
4. **Phút 12–15 (Góc nhìn Chủ tịch & Phòng họp 15h–17h — Chốt phê duyệt):** Mở **Dashboard Điều hành** (tách bạch `% Hỏng` và `% Xử lý` từng xưởng) + màn hình **Họp Công nghệ 15h–17h** bấm phê duyệt `Phương án v1` và bảng **Cầu chì Ngân sách AI `300 USD`** + chốt chặn khóa cứng thư mục `Hợp đồng/`.
