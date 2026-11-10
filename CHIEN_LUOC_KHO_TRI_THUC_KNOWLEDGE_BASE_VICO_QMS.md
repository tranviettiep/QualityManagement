# CHIẾN LƯỢC & QUY HOẠCH XÂY DỰNG KHO TRI THỨC (KNOWLEDGE BASE) — VICO QMS

- **Đơn vị áp dụng:** Công ty TNHH Thắng Lợi — VICO (`Lost Foam LFC`, `Alfaset`, `DISAMATIC`).
- **Phiên bản:** 2.0 — cập nhật `2026-10-27` (đã tiếp thu phản biện chéo và các quyết định của Ban lãnh đạo).
- **Tài liệu liên kết:** Bổ sung cho phân hệ Kho Tri Thức trong [KE_HOACH_TRIEN_KHAI_V2_HYBRID_VICO_QMS.md](KE_HOACH_TRIEN_KHAI_V2_HYBRID_VICO_QMS.md).
- **Mục tiêu:** Quy hoạch toàn bộ tri thức kỹ thuật của VICO (năng lực thiết bị, quy trình KSCL, `HDCN`, báo cáo cải tiến/thí nghiệm không thống nhất biểu mẫu, kinh nghiệm cá nhân, sách/tài liệu độc quyền) thành kho tri thức phục vụ chẩn đoán lỗi và điều hành chất lượng.

---

## 0. Bối cảnh & Các quyết định đã chốt

| # | Hạng mục | Quyết định / Thực tế | Hệ quả thiết kế |
| :-: | :--- | :--- | :--- |
| 1 | **Quy mô mã hàng** | Hàng nghìn mã/năm, hàng trăm mã/tháng, khoảng 30 mã chạy đồng thời tại một thời điểm. | Bắt buộc lọc tri thức theo sản phẩm, mác thép, nhóm SP, công nghệ đúc; phải hỗ trợ **mã cũ quay lại** và **mã mới học chéo từ mã tương tự**. |
| 2 | **Ngân sách AI** | Trần **`300 USD/tháng`**. | Được dùng OCR/Vision, vector ngữ nghĩa và LLM trên Web App. Phải có **đo chi phí từng lượt gọi** và **chặn trần**. |
| 3 | **Chính sách dữ liệu** | **Cho phép** gửi `HDCN` và tài liệu độc quyền ra API của Google/OpenAI. | Chỉ dùng **API trả phí (gói doanh nghiệp/API)**, không dùng app chat cá nhân miễn phí. Thư mục `Hợp đồng/` **vẫn cấm tuyệt đối**. |
| 4 | **Đảo chiều quyết định của Kế hoạch V2** | V2 đã bỏ AI khỏi Web App để giữ `0 USD/tháng`. Nay đưa AI trở lại Web App nhờ ngân sách mới. | Web App phải **chạy bình thường khi API lỗi**: chỉ tắt phần gợi ý AI, mọi chức năng báo cáo/họp/dashboard không phụ thuộc AI. |

---

## 1. Định vị Công cụ: Kiến trúc VICO QMS vs Google NotebookLM

> Thông tin về NotebookLM được tra cứu tại thời điểm `10/2026`; Google có thể thay đổi giới hạn và API. Cần kiểm tra lại trước khi ra quyết định mua sắm.

| Tiêu chí | Kiến trúc VICO QMS (`PostgreSQL pgvector` + `Antigravity Lab`) | Google NotebookLM | Đánh giá |
| :--- | :--- | :--- | :--- |
| **Tích hợp vào Web App** (Hồ sơ SP, Họp 15h–17h) | Gọi trực tiếp qua API nội bộ, có phân quyền RBAC. | Chưa có API truy vấn (chỉ có API quản trị sổ). | **VICO QMS thắng** |
| **Kết hợp số liệu sản xuất** (trễ mẻ ~5 ngày, `PourGroup`, IoT) | Join SQL trực tiếp với tri thức. | Chỉ đọc văn bản tĩnh. | **VICO QMS thắng** |
| **Vòng lặp tự học & quản lý phiên bản** | Chốt Ticket tự sinh `LESSON_CARD`; tự loại `OBSOLETE`. | Thêm/xóa nguồn thủ công; giới hạn số nguồn mỗi sổ, không tìm chéo giữa các sổ. | **VICO QMS thắng** (rất quan trọng với hàng nghìn mã) |
| **Chất lượng tìm kiếm theo ý nghĩa** | **Hiện tại yếu**: vector đang là băm từ khóa (`_deterministic_ngram_embedding`), chỉ khớp mặt chữ. | Mạnh (Gemini hiểu ngữ nghĩa). | **NotebookLM thắng — cần nâng cấp (Mục 6)** |
| **Đọc PDF scan, bảng biểu** | **Hiện tại yếu**: `pypdf` chỉ đọc 15 trang đầu, không đọc được bản scan. | Rất mạnh, trích dẫn đúng trang. | **NotebookLM thắng — cần nâng cấp (Mục 6)** |
| **Bảo mật `Hợp đồng/`** | Chặn cứng bằng code 2 lớp. | Phụ thuộc người chọn file. | **VICO QMS an toàn hơn** |

**Kết luận:** Giữ kiến trúc VICO QMS làm lõi, nhưng **phải nâng cấp 2 điểm yếu thật** (tìm kiếm theo ngữ nghĩa và đọc tài liệu scan). NotebookLM chỉ nên dùng làm công cụ phụ cho phòng NCCN: đọc tiêu chuẩn/giáo trình tĩnh và đào tạo kỹ sư mới.

---

## 2. Danh mục Tri thức: Cái gì CẦN đưa, cái gì KHÔNG

| Nhóm tri thức | Mức độ | Vai trò thực tế |
| :--- | :-: | :--- |
| **1. Máy móc & giới hạn thông số thiết bị** (lò, trạm chân không, hòm khuôn, buồng sấy, lò nhiệt luyện) | **Bắt buộc** | "Biên giới hạn vật lý": AI không được đề xuất việc máy của VICO không làm được. |
| **2. Thiết bị đo kiểm KCS/Phòng thí nghiệm** (quang phổ đọc được nguyên tố nào, cơ tính, `UT`/`MT`/`PT`, Baume, độ ẩm) | **Bắt buộc** | AI chỉ đề xuất phép kiểm tra khả thi tại xưởng. |
| **3. Quy trình KSCL** (Control Plan, SOP kiểm tra, quy định hàn sửa) | **Bắt buộc** | Phát hiện lỗi lọt cổng kiểm soát và biến số chưa có chốt đo. |
| **4. Quy mô & tổ chức sản xuất** (sơ đồ xưởng, luồng phôi, thời gian trễ) | **Cần (~1 trang)** | Hiểu đúng dây chuyền. |
| **5. `HDCN` & bản vẽ theo mã SP** | **Bắt buộc** | Chuẩn đối chiếu trực tiếp cho từng mã. |
| **6. Báo cáo cải tiến / nghiên cứu / thí nghiệm** | **Bắt buộc** | Không lặp lại phép thử đã thất bại; tái dùng thông số thành công. |
| **7. Kinh nghiệm cá nhân** | **Rất cần** | Mẹo thực chiến sách vở không có. |
| **8. Sách chuyên ngành, sổ tay hãng, tài liệu độc quyền** | **Cần** | Giải thích bản chất luyện kim, đào tạo. Lưu ý **bản quyền** với sách mua ngoài. |
| **9. Hồ sơ thương mại/hành chính** | **Không đưa** | Gây nhiễu tìm kiếm. |
| **10. Hợp đồng, báo giá (`Hợp đồng/`)** | **Cấm tuyệt đối** | Quy luật an toàn số 6 — giữ nguyên dù đã cho phép gửi `HDCN` ra API. |

---

## 3. Kiến trúc Lưu trữ 2 Tầng + Liên kết Danh mục Sản phẩm

```mermaid
flowchart TD
    subgraph T1["TẦNG 1: HỒ SƠ NỀN NHÀ MÁY — LUÔN ĐÍNH KÈM (~2 trang)"]
        P1["Sơ đồ xưởng & luồng phôi (trễ ~5 ngày)"]
        P2["Giới hạn thiết bị chính"]
        P3["Thiết bị đo KCS & Ma trận cổng KSCL"]
    end

    subgraph CAT["DANH MỤC SẢN PHẨM (bảng Product — hàng nghìn mã)"]
        C1["Có sẵn: steel_grade, casting_process, weight_per_piece_kg, product_group"]
        C2["CẦN BỔ SUNG: đặc trưng hình học (chiều dày thành max/min, lõi, kích thước bao, nút nhiệt)"]
    end

    subgraph T2["TẦNG 2: KHO TRI THỨC TRA CỨU ĐỘNG (pgvector + từ khóa)"]
        K1["HDCN theo mã SP"]
        K2["SOP / quy trình KSCL chi tiết"]
        K3["Báo cáo R&D / cải tiến"]
        K4["Thẻ bài học & kinh nghiệm cá nhân"]
        K5["Đoạn trích sách theo chương/trang"]
    end

    CAT -- "product_id" --> T2
    T1 --> ENGINE["Trợ lý AI Web QMS & Antigravity Lab"]
    T2 --> ENGINE
```

### 3.1. Vì sao Tầng 1 phải luôn đính kèm?
Mọi câu tư vấn đều cần biết giới hạn thiết bị. Nếu để trong kho tìm kiếm, câu hỏi *"Xử lý rỗ co cổ biên mã IS.001"* chỉ kéo ra `HDCN` của `IS.001` mà bỏ sót giới hạn lò/hòm khuôn.

### 3.2. Học chéo giữa hàng nghìn mã: dựa vào Danh mục SP, không gắn thêm nhãn
- Mỗi mục tri thức chỉ cần gắn `product_id` (hoặc để trống nếu dùng chung). Mác thép, công nghệ đúc, nhóm SP, khối lượng **lấy từ bảng `Product` khi tìm kiếm**, không nhập lặp lại.
- **Mã cũ quay lại sau 6–12 tháng:** lọc đúng `product_id` → toàn bộ lịch sử lỗi, `HDCN` các phiên bản, bài học.
- **Mã mới chưa có lịch sử:** tìm các mã tương tự theo `steel_grade` + `casting_process` + `product_group` + khoảng khối lượng, rồi lấy tri thức của các mã đó.
- **Điểm còn thiếu quan trọng nhất:** bảng `Product` chưa có **đặc trưng hình học**. Với đúc, hai mã cùng mác thép nhưng khác chiều dày thành sẽ có cơ chế lỗi khác hẳn. Cần bổ sung tối thiểu: chiều dày thành max/min, có lõi hay không, kích thước bao, số nút nhiệt chính.

---

## 4. Phân loại Tri thức (Rút gọn)

### 4.1. Loại nguồn (`source_type`)
Giữ các loại **đã có trong code**, chỉ thêm 2 loại mới:

| `source_type` | Trạng thái | Nội dung |
| :--- | :-: | :--- |
| `HDCN_DOC` | Đã có | Hướng dẫn công nghệ theo mã SP |
| `SOP` | Đã có (trong `ALLOWED_KB_SOURCE_TYPES`) | Hồ sơ nền nhà máy, quy trình KSCL, hướng dẫn thiết bị |
| `LESSON_CARD` | Đã có | Thẻ bài học từ Ticket **và** kinh nghiệm cá nhân (phân biệt bằng trường `origin` trong `structured_json`) |
| `HISTORICAL_SUMMARY` / `EXCEL_MONTHLY_SUMMARY` | Đã có | Tổng hợp lịch sử từ Excel |
| `RD_EXPERIMENT` | **Thêm mới** | Báo cáo cải tiến / nghiên cứu / thí nghiệm |
| `REFERENCE_BOOK` | **Thêm mới** | Sách, tiêu chuẩn, tài liệu độc quyền |

### 4.2. Nhãn bổ sung (tùy chọn)
- `process_scope`: công đoạn liên quan (`MOLDING_LFC`, `MOLDING_ALFASET`, `MELTING_POURING`, `HEAT_TREAT`, `MACHINING`, `FINISHING_QC`, `ALL`). AI gợi ý, người duyệt xác nhận.
- `sync_status`: `NEEDS_REVIEW` → `READY` → `OBSOLETE` (đã có).
- Quyền xem `REFERENCE_BOOK` độc quyền: thêm quyền `kb.view_restricted` (**chưa có**, cần bổ sung vào `security.py`).

---

## 5. Thứ tự Ưu tiên Nguồn khi Mâu thuẫn

Khi các nguồn nói khác nhau, AI **bắt buộc** theo thứ tự sau và **phải nêu rõ mâu thuẫn** trong câu trả lời:

1. **`HDCN` hiện hành** (phiên bản đang hiệu lực của đúng mã SP)
2. **SOP / Quy trình KSCL** đang hiệu lực
3. **Báo cáo R&D đã nghiệm thu** và **thẻ bài học từ Ticket đã chốt hiệu quả** (`CLOSED_EFFECTIVE`)
4. **Kinh nghiệm cá nhân** đã duyệt
5. **Sách / tiêu chuẩn lý thuyết chung**

> Nếu kinh nghiệm thực tế (mức 3–4) mâu thuẫn với `HDCN` (mức 1) nhiều lần, đó là **tín hiệu cần xem xét sửa `HDCN`**, đưa vào Họp 15h–17h. AI không được tự ý khuyên làm trái `HDCN`.

---

## 6. Quy trình Xử lý Tài liệu Đa Định dạng

Nguyên tắc: **Đầu vào tự do mọi định dạng — AI chuẩn hóa — con người duyệt có đối chiếu — mới đưa vào sử dụng.**

### 6.1. Báo cáo cải tiến / nghiên cứu / thí nghiệm (`.pptx`, `.docx`, `.xlsx`, `.pdf`)
- **Rủi ro chính:** AI đọc nhầm thông số của mẫu thử hỏng thành thông số chốt.
- **Cách làm:**
  1. Lưu link file gốc.
  2. AI (Gemini Flash) đọc toàn bộ kể cả ảnh/bảng, tóm tắt về 5 trường: `problem_and_goal`, `scope`, `failed_trials`, `verified_solution`, `boundary_conditions`.
  3. **Duyệt có đối chiếu:** màn hình duyệt hiển thị **file gốc và bản tóm tắt song song**; người duyệt phải xác nhận riêng hai trường `failed_trials` và `verified_solution`. Người duyệt là kỹ sư hiểu dự án đó, không phải duyệt hàng loạt.

### 6.2. Kinh nghiệm cá nhân
- Thu thập qua **ghi âm 2–3 phút**, **ảnh sổ tay**, hoặc biên bản Họp 15h–17h.
- AI gỡ băng/OCR, biên tập thành thẻ 4 ý: `Hiện tượng (kèm từ lóng xưởng)`, `Dấu hiệu nhận biết`, `Cách xử lý`, `Giải thích nguyên lý`.
- Người chia sẻ đọc lại và xác nhận (thẻ ngắn nên duyệt nhanh được, khác với báo cáo R&D).

### 6.3. Sách & tài liệu độc quyền dài
- OCR giữ nguyên bảng biểu, chia đoạn theo chương/mục (`400–800 từ`), đầu mỗi đoạn gắn `[Tên tài liệu | Chương | Mục | Trang]`.
- **Chỉ làm khi thực sự có sách cần nạp.** Không xây trước.
- Kiểm tra bản quyền trước khi số hóa sách mua ngoài.

---

## 7. Công nghệ AI & Ngân sách (Trần `300 USD/tháng`)

> Giá dưới đây là **ước tính tham khảo**, phải kiểm tra lại bảng giá hiện hành của nhà cung cấp và đo thực tế trong tháng đầu.

| Khâu | Công nghệ đề xuất | Chi phí ước tính/tháng |
| :--- | :--- | :-: |
| OCR/Vision đọc PDF scan, Office, ảnh, ghi âm; tóm tắt báo cáo R&D | `Gemini Flash` | `5 – 20 USD` |
| Tạo vector ngữ nghĩa | `gemini-embedding` hoặc `text-embedding-3-small` (cấu hình **1536 chiều** cho khớp cột hiện có) | `1 – 5 USD` |
| Trợ lý AI tra cứu thường ngày | `Gemini Flash` làm **mặc định** | `10 – 40 USD` |
| Chẩn đoán RCA sâu, tranh luận nhiều model | Model mạnh (Gemini Pro / Claude Sonnet / GPT) — **chỉ khi người dùng chủ động bấm** | `50 – 150 USD` |
| **Tổng vận hành đều đặn** | | **khoảng `70 – 215 USD`** |

### 7.1. Những rủi ro chi phí cần kiểm soát
1. **Đợt nạp dữ liệu lịch sử lần đầu** (nhiều năm `HDCN`, báo cáo của hàng nghìn mã) sẽ tạo đột biến chi phí. Phải **nạp theo lô** với trần riêng (ví dụ `≤ 100 USD/tháng` cho việc nạp), ưu tiên mã đang chạy và mã chạy trong 12 tháng gần nhất.
2. **Mỗi lượt chẩn đoán sâu tốn khoảng 30–50 nghìn token** (hồ sơ SP + tri thức + số liệu SQL), khoảng `0.1 – 0.2 USD/lượt` với model mạnh. Tranh luận nhiều model nhân chi phí lên 3–4 lần.
3. **Cơ chế chặn trần hiện CHƯA có trong code.** Trường `monthly_cost_usd` trong `AiProviderConfig` mới chỉ được khai báo, chưa được dùng. Cần xây:
   - Ghi chi phí mọi lượt gọi API (đã có cột `cost_usd` trong `AiChatMessage`, cần mở rộng cho cả OCR/embedding).
   - Cảnh báo ở `200 USD`, chặn model mạnh ở `270 USD` (chỉ còn Flash), chặn toàn bộ ở `300 USD`.

---

## 8. Bảo mật & Dự phòng

1. **Chỉ dùng API trả phí** (Google Cloud / Gemini API trả phí, OpenAI API), không dùng app chat miễn phí. Kiểm tra điều khoản *không dùng dữ liệu để huấn luyện* của gói đang dùng.
2. **`Hợp đồng/` vẫn chặn cứng** ở cả bộ đồng bộ Web App lẫn Hook Antigravity.
3. **Khóa API lưu trên server**, không đưa xuống trình duyệt.
4. **Dự phòng khi API lỗi hoặc hết ngân sách:** Web App vẫn chạy bình thường (báo cáo, họp, dashboard); tìm kiếm tri thức tự chuyển về **tìm theo từ khóa** (giữ lại bộ băm hiện tại làm phương án dự phòng); chỉ tắt phần gợi ý AI.

---

## 9. Chuyển đổi Vector (Migration)

1. **Phải tạo lại vector cho toàn bộ dữ liệu cũ.** Không được trộn vector băm từ khóa cũ với vector ngữ nghĩa mới trong cùng một lần tìm.
2. Ghi tên model tạo vector vào từng bản ghi để sau này đổi model không bị lẫn.
3. Model mới mặc định có thể là 3072 chiều; phải cấu hình đầu ra **1536 chiều** để khớp cột `Vector(1536)` hiện có (hoặc chạy migration đổi cột).
4. **Tìm kiếm lai:** kết hợp vector ngữ nghĩa với tìm kiếm theo từ khóa (Full-Text Search của PostgreSQL), vì mã hàng (`IS.WW01`) và mác thép (`SCW480`) khớp theo mặt chữ chính xác hơn tìm theo ý nghĩa.

---

## 10. Đo lường Hiệu quả & Trách nhiệm Quản lý

### 10.1. Bộ câu hỏi kiểm chuẩn (Golden Test Set)
- Phòng NCCN soạn **20–30 câu hỏi thật** (ví dụ: *"Mã X bị rỗ khí cổ biên, HDCN quy định áp chân không bao nhiêu, trước đây đã thử gì?"*) kèm **đáp án đúng và tài liệu nguồn đúng**.
- Chạy bộ câu hỏi **trước và sau mỗi lần nâng cấp** (đổi model, đổi cách chia đoạn, nạp thêm dữ liệu). Chỉ số theo dõi: tỷ lệ tìm đúng tài liệu nguồn trong top 5, tỷ lệ câu trả lời đúng thông số.

### 10.2. Người chịu trách nhiệm
| Hạng mục | Người chịu trách nhiệm | Chu kỳ |
| :--- | :--- | :--- |
| Hồ sơ nền nhà máy (Tầng 1) | Trưởng phòng NCCN | Rà soát mỗi 6 tháng hoặc khi thay/thêm thiết bị |
| `HDCN` & đánh dấu `OBSOLETE` | Kỹ sư công nghệ phụ trách mã | Mỗi lần ban hành phiên bản mới |
| Duyệt báo cáo R&D | Kỹ sư chủ trì dự án + Trưởng phòng NCCN | Khi nạp |
| Duyệt kinh nghiệm cá nhân | Người chia sẻ + Trưởng phòng NCCN | Khi nạp |
| Theo dõi chi phí AI & bộ câu hỏi kiểm chuẩn | Quản trị hệ thống QMS | Hàng tháng |

---

## 11. Kế hoạch Thực hiện

### 11.1. Thứ tự gom tài liệu (80/20)
- [ ] **Đợt 1 — Hồ sơ nền nhà máy & KSCL:** bảng thiết bị kèm giới hạn làm việc; danh sách thiết bị đo KCS; Control Plan; quy định hàn sửa.
- [ ] **Đợt 2 — Dữ liệu theo mã hàng:** `HDCN` của các mã đang chạy và mã chạy trong 12 tháng gần nhất; bổ sung **đặc trưng hình học** cho các mã này.
- [ ] **Đợt 3 — Báo cáo R&D/cải tiến 1–2 năm gần nhất:** 10–20 báo cáo tiêu biểu trước.
- [ ] **Đợt 4 — Kinh nghiệm cá nhân:** 3–5 thẻ mỗi tuần từ các kỹ sư/quản đốc cốt cán.
- [ ] **Đợt 5 — Sách/tài liệu độc quyền:** chỉ những cuốn cốt lõi, đã kiểm tra bản quyền.

### 11.2. Lộ trình nâng cấp phần mềm

| Bước | Nội dung | Trạng thái |
| :-: | :--- | :-: |
| 0 | Sửa lỗi thông báo đồng bộ Drive hiển thị `undefined` (`KaizenAndKbPage.tsx`) | **Đã xong** |
| 1 | **Đo & chặn chi phí AI** (ghi `cost_usd` mọi lượt gọi vào `ai_usage_logs`, quản lý `monthly_cost_usd`, ngưỡng 200/270/300 USD, tự dự phòng nội bộ 0 USD) | **Đã xong** |
| 2 | Hồ sơ nền nhà máy (Tầng 1 — `plant_profiles`) + Từ điển đồng nghĩa & Ma trận Ontology nhẹ (`foundry_ontology_rules`) đính kèm Web App & `vico-casting-consultant` | **Đã xong** |
| 3 | Vector ngữ nghĩa 1536 chiều + chống trộn không gian vector (`embedding_model`) + tìm kiếm lai từ khóa + tái tạo đồng bộ (`/api/kb/reindex`) | **Đã xong** |
| 4 | Bộ đọc đa định dạng (`.docx`, `.xlsx`, `.pptx`, toàn bộ trang `.pdf`, ảnh scan/ghi âm qua Gemini Flash) + chặn cứng tệp `Hợp đồng` | **Đã xong** |
| 5 | Phân cấp 5 bậc nguồn (`HDCN` > `SOP` > `RD_EXPERIMENT` > `LESSON_CARD` > `REFERENCE_BOOK`), màn hình Duyệt đối chiếu song song 2 tích chọn, quyền `kb.view_restricted` & `kb.curate` | **Đã xong** |
| 6 | Đặc trưng hình học trong bảng `Product` (`wall_thickness_min/max`, `has_sand_core`, `bounding_box_mm`, `thermal_hotspot_count`) + Học chéo mã tương đồng | **Đã xong** |
| 7 | Chia đoạn tự động theo chương/mục/trang cho sách dài (`REFERENCE_BOOK` > 450 từ, giữ nguyên bảng Markdown) | **Đã xong** |
| 8 | Bộ câu hỏi kiểm chuẩn (`kb_eval_cases`) chấm tỷ lệ tìm trúng `Hit@5` tự động (`/api/kb/eval-run`) | **Đã xong** |
