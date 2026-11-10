# LƯU ĐỒ SỬ DỤNG THEO TỪNG VAI TRÒ & ĐƯỜNG ĐI DỮ LIỆU HỆ THỐNG VICO QMS

Tài liệu này mô phỏng thực tế góc nhìn thao tác của **6 vai trò (Roles)** tại Công ty TNHH Thắng Lợi (VICO) và **đường đi dữ liệu tổng thể** xuyên suốt giữa Phân xưởng – Phòng NCCN – Ban Giám đốc – Google Drive – PostgreSQL/pgvector – Cổng AI đa hãng.

---

## Phần I. Đường Đi Dữ Liệu Chung Toàn Hệ Thống (Master Data Flow)

Sơ đồ dưới đây thể hiện cách mọi nguồn dữ liệu thô đi vào hệ thống, được phân luồng lưu trữ vào **3 trụ cột** (`PostgreSQL SQL`, `PostgreSQL pgvector`, `Google Drive chung`), phục vụ cuộc họp 15h–17h và **tự động quay vòng làm giàu lại Kho tri thức (Self-Learning Loop)**:

```mermaid
flowchart TD
    subgraph INPUT["1. TẦNG THU THẬP DỮ LIỆU ĐẦU VÀO"]
        I1["Chuyên trách NCCN: Tạo Mã KH, Mã SP, Mác thép, Ngưỡng chuẩn"]
        I2["PX Hoàn thiện, GCCK, Nhiệt luyện 1: Nhập BM.KTCN.04.03 + Khay ảnh Zalo"]
        I3["PX Đúc 1 (Ca đêm): Nhập BM.KTCN.04.02 (Áp suất, Nhiệt độ, kg/s)"]
        I4["Kỹ sư NCCN: Dự án cải tiến (Đường cong áp suất 0s-90s, Sơn, Baume)"]
        I5["Dữ liệu lịch sử: Excel báo cáo tháng cũ + Folder HDCN + ChatGPT cũ"]
    end

    subgraph CORE["2. TẦNG XỬ LÝ TRUNG TÂM (PYTHON FASTAPI)"]
        P1["Bộ chuẩn hóa Mã & Alias + Kiểm tra phân quyền RBAC"]
        P2["Bộ tính tự động: Trừ tổng Hỏng, nhân sản lượng chùm, tô đỏ vượt ngưỡng"]
        P3["Bộ điều phối File & Bóc tách tài liệu scan (Gemini Flash Vision OCR)"]
        P4["Bộ truy xuất lai Hybrid Retriever (SQL + Vector + Từ khóa + Rerank)"]
        P5["Cổng Phản biện chéo đa AI (OpenAI GPT + Anthropic Claude + Gemini Pro)"]
    end

    subgraph STORAGE["3. TẦNG LƯU TRỮ 3 TRỤ CỘT"]
        DB_SQL[("PostgreSQL (Bảng SQL): Danh mục, Báo cáo ngày, Vấn đề, Phương án v1/v2")]
        DB_VEC[("PostgreSQL (pgvector): Đoạn HDCN, Bản vẽ, Thẻ bài học đã kiểm chứng")]
        GDRIVE[("Google Drive Chung: Folder KH/SP -> HDCN, Ảnh lỗi, Báo cáo CL (Bỏ qua Hợp đồng)")]
    end

    subgraph OUTPUT["4. TẦNG ĐẦU RA & VÒNG LẶP TỰ HỌC"]
        O1["Ảnh bảng chuẩn mẫu Excel cũ + Link Album ảnh -> Chia sẻ nhóm Zalo"]
        O2["Dashboard Chủ tịch: Tách riêng % Hỏng & % Xử lý từng xưởng"]
        O3["Màn hình Họp Công nghệ 15h-17h: Duyệt Phương án v1, v2 (Thay biên bản họp)"]
        O4["Chốt hồ sơ thành công -> Tự sinh Thẻ bài học + Xuất PDF Báo cáo tổng"]
    end

    I1 --> P1
    I2 --> P2
    I3 --> P2
    I4 --> P2
    I5 --> P3

    P1 --> DB_SQL
    P1 --> GDRIVE
    P2 --> DB_SQL
    P2 --> GDRIVE
    P2 --> O1

    GDRIVE -- "Chỉ quét thư mục HDCN" --> P3
    P3 -- "Embedding 1536 chiều" --> DB_VEC
    P3 -- "Dòng báo cáo Excel cũ" --> DB_SQL

    DB_SQL --> O2
    DB_SQL -- "Lịch sử lỗi + Mẻ đúc trễ ~5 ngày" --> P4
    DB_VEC -- "Thông số HDCN + Bài học cũ" --> P4
    GDRIVE -- "Ảnh chụp khuyết tật thực tế" --> P5
    P4 --> P5
    P5 --> O3
    O3 -- "Lưu Phương án v1/v2 & Nhắc sửa HDCN" --> DB_SQL
    O3 -- "Sau ~5 ngày theo dõi đạt hiệu quả" --> O4
    O4 -- "Nạp ngược Thẻ bài học mới" --> DB_VEC
    O4 -- "Lưu PDF tổng kết" --> GDRIVE
```

> **Nguyên tắc bảo vệ dữ liệu cốt lõi trên đường truyền:**
> 1. **Tách biệt lưu trữ:** Toàn bộ file nặng (100+ ảnh lỗi/ngày, video rót, bản vẽ PDF) đi thẳng lên **Google Drive chung**; CSDL `PostgreSQL` chỉ giữ đường dẫn, con số thống kê và Vector chữ nên sau 5 năm vẫn nhẹ (~2 GB).
> 2. **Hàng rào bảo mật giá thương mại:** Bộ đọc AI (`P3`) bị khóa cứng chỉ đọc thư mục con `HDCN` và `Báo cáo chất lượng`, tuyệt đối không chạm vào thư mục `Hợp đồng`.
> 3. **Khớp độ trễ sản xuất 5 ngày:** Khi truy vấn lỗi ở Hoàn thiện ngày `T`, bộ truy xuất (`P4`) tự động kéo kèm dữ liệu Đúc 1 của đúng `Mã SP` đó trong khoảng `T - 10` đến `T - 2` ngày.

---

## Phần II. Đóng Vai 6 Nhóm Người Dùng Thực Tế & Lưu Đồ Thao Tác

### 1. Vai trò 1 — Nhân viên Chuyên trách Dữ liệu Phòng NCCN (`QT_DU_LIEU_NCCN`)

- **Tôi là ai:** Nhân viên chuyên trách dữ liệu của Phòng NCCN. Mỗi tháng tôi tiếp nhận 20–40 sản phẩm mới, quản lý ~30 mã đang chạy dưới xưởng và kho ~1.000 thư mục sản phẩm trên Drive.
- **Nỗi đau trước đây của tôi:** Mỗi xưởng tự gõ tên một kiểu (`Win-Win`, `W-W`, `406Dw850` vs `406-850`), ảnh lỗi trên Zalo thất lạc không vào được folder sản phẩm trên Drive.
- **Cách tôi dùng App hằng ngày:**

```mermaid
flowchart TD
    A(["Nhận đơn hàng / Bản vẽ mới hoặc Yêu cầu từ xưởng"]) --> B{"Sản phẩm đã có Mã chuẩn?"}
    B -- "Chưa có" --> C["Chọn KH + Nhóm SP (25 nhóm) -> App tự sinh Mã SP (VD: IS.WW01)"]
    C --> D["Nhập 1 ô Mác thép xuyên suốt + Ngưỡng Áp suất, Nhiệt độ, Vận tốc rót"]
    D --> E["Bật cờ 'Đang sản xuất' + Bấm Liên kết Google Drive"]
    E --> F["App tự tạo folder KH/SP gồm 4 mục: HDCN, Hợp đồng, Ảnh lỗi, Báo cáo CL"]
    B -- "Đã có nhưng đổi công nghệ" --> G["Tạo Phiên bản công nghệ mới (Đổi mác thép / LFC sang Alfaset) để giữ lịch sử cũ"]
    F --> H["Thả file HDCN, Bản vẽ vào thư mục HDCN trên Drive"]
    G --> H
    H --> I["Mở tab Kho tri thức (KB) trên App -> Bấm Đồng bộ"]
    I --> J{"Xem trạng thái nạp & Soi chữ AI đọc"}
    J -- "Đúng thông số" --> K(["Hoàn tất: Xưởng thấy ngay SP trong danh sách chọn, AI sẵn sàng tra cứu"])
    J -- "Scan mờ lệch số" --> L["Bấm Sửa tay ngay trên App (5 giây) hoặc Đánh dấu Bản cũ khi ban hành lại HDCN"]
    L --> K
```

---

### 2. Vai trò 2 — Người lập Báo cáo Phân xưởng Đánh giá (`PX Hoàn thiện`, `PX GCCK`, `PX Nhiệt luyện 1`)

- **Tôi là ai:** Quản đốc hoặc người được phân công tại **PX Hoàn thiện** (đơn vị thí điểm đầu tiên), **PX GCCK**, hoặc **PX Nhiệt luyện 1** (kiêm Làm sạch/Bắn bi/Cắt đậu). Tôi ngồi trên máy tính xưởng (đăng nhập sẵn 1 email Google chung của xưởng), lập báo cáo trước khi hết ca khoảng 1 tiếng (~16h chiều).
- **Nỗi đau trước đây của tôi:** Phải gõ tay lại tên hàng/mác thép trên Excel, tự bấm máy tính chia %, rồi đối mặt với **50–126 tấm ảnh lỗi rời rạc** do công nhân gửi lên Zalo không biết cất vào đâu cho nhanh.
- **Cách tôi dùng App hằng ngày (Biểu mẫu `BM.KTCN.04.03`):**

```mermaid
flowchart TD
    S(["16h00 mở BM.KTCN.04.03: Tự điền sẵn Xưởng, Ngày, Ca, STT & nhớ sẵn tên Người lập"]) --> B["Chọn Sản phẩm từ danh sách 'Đang sản xuất' (Nếu thiếu bấm Đề xuất SP mới)"]
    B --> C["App tự điền Khách hàng & Mác thép -> Tôi nhập Số lượng đánh giá (hàng mới đến trong ca)"]
    C --> D{"Kết quả kiểm tra cùng KSCL dưới xưởng?"}

    D -- "Đạt 100% (0 lỗi, 0 hỏng)" --> E["Để trống lỗi -> App tự ghi 100% Đạt (Giữ đúng tổng mẫu số của xưởng)"]
    D -- "Có hàng Xử lý hoặc Hỏng" --> F["Thêm 1 hoặc nhiều dòng lỗi con cho Sản phẩm đó"]

    F --> G["Nhập SL Xử lý + chọn Tình trạng lỗi VÀ/HOẶC nhập SL Hỏng + chọn Tình trạng hỏng"]
    G --> H["App tự tính SL Đạt & % từng dòng (Tự động trừ tổng SL Hỏng của SP đó)"]
    H --> I["Chọn Hình thức (Tự xử lý / Đề nghị NCCN) + Vị trí lỗi + Xác nhận so với lần trước"]
    I --> J["Kéo cả đợt 50-120 ảnh từ Zalo PC thả vào 'Khay ảnh tạm' bên phải màn hình"]
    J --> K["Khoanh chọn từng nhóm ảnh -> Kéo thả vào đúng dòng lỗi con (Ảnh gắn xong tự rút khỏi khay)"]

    E --> L["Bấm Lưu & Xuất ảnh báo cáo"]
    K --> L
    L --> M["App tự cất 100% ảnh vào đúng Folder SP trên Drive + Sinh Ảnh bảng giống hệt Excel cũ & Link Album"]
    M --> N(["Copy Ảnh bảng + Link Album (kèm 1-2 ảnh đại diện) gửi nhóm Zalo Chủ tịch"])
    N -. "Nếu phát hiện gõ nhầm số" .-> O["Tự vào sửa lại trong vòng 24h (App tự lưu lịch sử sửa)"]
```

---

### 3. Vai trò 3 — Người lập Báo cáo Phân xưởng Đúc 1 (`BM.KTCN.04.02` — Ca đêm)

- **Tôi là ai:** Quản đốc / thống kê ca đêm của **PX Đúc 1** (rót cả khuôn xốp LFC lẫn khuôn cát nhựa Alfaset từ 21h tối hôm trước đến 6h sáng hôm sau). Tôi làm báo cáo lúc **5h–6h sáng**.
- **Nỗi đau trước đây của tôi:** Phải nhớ dải yêu cầu của từng mã để tô đỏ thủ công trong Excel, gõ lặp lại thông số của các mã rót chung 1 thùng, dễ nhầm dấu âm/dương của áp suất chân không.
- **Cách tôi dùng App lúc 5h–6h sáng:**

```mermaid
flowchart TD
    S(["05h00 sáng mở BM.KTCN.04.02: Tự nhận 'Ca đêm hôm qua -> sáng nay', STT & nhớ sẵn Người lập"]) --> B["Chọn các Sản phẩm đã rót -> App tự điền KH, Mác thép & các cột Yêu cầu chuẩn"]
    B --> C["Nhập Số lượng đúc dạng 'số chùm * số cái' (VD: 22x4) -> App tự tính tổng = 88 cái"]
    C --> D{"Các mã rót lẻ hay rót chung nhóm thùng?"}
    D -- "Rót chung (VD: 1130M, 1135M, 1335M)" --> E["Bấm 'Gộp nhóm rót' -> Chỉ nhập thông số thực tế 1 lần cho cả nhóm"]
    D -- "Rót riêng từng mã" --> F["Nhập thông số thực tế trên từng dòng"]
    E --> G["Gõ Áp suất số dương (VD: 0.45 - 0.6) -> App tự hiển thị âm (-0,45 ÷ -0,6 kg/cm2)"]
    F --> G
    G --> H["Nhập Nhiệt độ rót + Khối lượng (kg) & Thời gian (s) -> App tự chia ra kg/s"]
    H --> I["App tự động TÔ ĐỎ các ô nằm ngoài khoảng Yêu cầu + Nhập Hiện tượng bất thường & dán ảnh (nếu có)"]
    I --> J["Bấm Lưu & Xuất ảnh báo cáo gửi Zalo lúc 6h sáng"]
    J --> K(["Báo cáo ca đêm tự động chờ sẵn trên Màn hình Họp Công nghệ 15h chiều cùng ngày"])
```

---

### 4. Vai trò 4 — Kỹ sư Công nghệ & Thư ký Họp Công nghệ Phòng NCCN (`KY_SU_NCCN`)

- **Tôi là ai:** Kỹ sư công nghệ theo dõi sự cố dưới xưởng, chuẩn bị nội dung trước giờ họp, làm thư ký chiếu màn hình trong **Họp Công nghệ 15h–17h**, và trực tiếp bám sát **1–3 Dự án Cải tiến (3–10 ngày)**.
- **Nỗi đau trước đây của tôi:** Họp không có biên bản nên khó truy lại lần trước đã thử phương án gì; tra lại lịch sử Excel và `HDCN` rất lâu; khi tôi hỏi ChatGPT cá nhân ra một kiểu, Chủ tịch hỏi ChatGPT ra kiểu khác vì thiếu ngữ cảnh đồng nhất.
- **Cách tôi dùng App hằng ngày:**

```mermaid
flowchart TD
    A(["14h00 chuẩn bị họp: Mở Bảng tổng hợp lỗi"]) --> B["Xem gom: Báo cáo chiều hôm qua (NL1, GCCK, Hoàn thiện) + Báo cáo Đúc 1 sáng nay"]
    B --> C["Lọc các cảnh báo đỏ: Lỗi mới, Xưởng đề nghị NCCN, Lỗi 'Không cải thiện' liên tiếp"]
    C --> D["Mở Vấn đề công nghệ (Theo Mã SP + Loại lỗi) -> Vào Phòng Chat AI nội bộ"]
    D --> E["App tự nạp sẵn: Ảnh vết lỗi + SQL lịch sử lỗi + Mẻ đúc cách 2-10 ngày + HDCN + Bài học cũ"]
    E --> F["Bấm 'Hỏi nhanh' hoặc 'Phản biện chéo đa AI' để chuẩn bị phân tích trước giờ họp"]

    F --> G(["15h00 - 17h00: Chiếu Màn hình Họp Công nghệ (5-10 vấn đề)"])
    G --> H{"Có nhiều giả thuyết trái chiều trong phòng họp?"}
    H -- "Có" --> I["Gõ 2 giả thuyết -> Bấm 'AI đối chiếu giả thuyết' ngay trên màn hình chung"]
    H -- "Không / Đã rõ" --> J["Chủ tịch hoặc TP.KTCN kết luận phương án"]
    I --> J

    J --> K["Thư ký bấm 'Ghi nhận phê duyệt Phương án vN' (Thay biên bản họp)"]
    K --> L["Lưu tách 2 phần: (1) Xử lý hàng hiện tại + (2) Thay đổi công nghệ lần sau & Cờ 'Ban hành lại HDCN'"]
    L --> M["Xuất phiếu chỉ đạo gửi Zalo xuống xưởng + Chờ theo dõi các đợt hàng sau (~5 ngày)"]

    M --> N{"Xu hướng % lỗi các ngày sau?"}
    N -- "Không cải thiện" --> O["Đưa lại vào Họp 15h -> Lập tiếp Phương án v(N+1) (Giữ nguyên lịch sử vN thất bại)"]
    O --> G
    N -- "Cải thiện ổn định" --> P(["Bấm 'Chốt hồ sơ': AI tự đúc kết Thẻ bài học nạp vào KB + Xuất PDF lưu Drive"])
```

*(Với **Dự án Cải tiến** kéo dài 3–10 ngày như `Ishizue 457-1150`: tôi mở tab **Dự án cải tiến**, nhập thông số sơn/Baume/kết cấu thùng và bảng áp suất `0s → 90s` của từng mẫu `11S`, `22S` để App tự vẽ biểu đồ chồng đường cong áp suất và so sánh hiệu quả trước/sau).*

---

### 5. Vai trò 5 — Chủ tịch & Ban Giám đốc (`BAN_GIAM_DOC`)

- **Tôi là ai:** Chủ tịch công ty. Tôi cần nhận thông tin mọi lỗi qua Zalo gọn gàng, nhìn ngay tỷ lệ thiệt hại theo từng phân xưởng khi mở App, và có công cụ AI phản biện khách quan dựa trên đúng số liệu gốc của nhà máy trong cuộc họp 15h.
- **Cách tôi dùng App:**

```mermaid
flowchart LR
    A(["Trên Zalo điện thoại"]) --> B["Xem Ảnh bảng báo cáo gọn + Bấm Link xem ngay Album ảnh lỗi nét từng mã"]
    B --> C["Mở App -> Vào thẳng Dashboard Chủ tịch"]
    C --> D["Xem tách riêng từng xưởng (Hoàn thiện, GCCK, NL1): % Hỏng (phế phẩm) và % Xử lý (sửa lại)"]
    D --> E["Bấm vào mã hàng nóng nhất -> Mở chung Phòng Chat AI với phòng NCCN"]
    E --> F["Cùng nhìn 1 bộ số liệu chuẩn -> Bấm 'Phản biện chéo đa AI' chất vấn trực tiếp"]
    F --> G(["Ra quyết định phê duyệt Phương án tại cuộc họp 15h-17h"])
```

---

### 6. Cận cảnh Phòng Chat AI sử dụng dữ liệu App để Tư vấn & Phản biện chéo như thế nào?

#### 6A. Phễu Phỏng vấn Chẩn đoán 3 Tầng & Tự tra dữ liệu App (Từ "Triệu chứng xưởng" -> "Nguyên nhân đúc thật sự")

Phân xưởng chỉ báo **triệu chứng bề mặt** (VD: *"Rỗ miệng gia công"*). Để không đoán mò chung chung kiểu sách giáo khoa, AI đóng vai **Chuyên gia Luyện kim "hỏi bệnh" qua 2 vòng phỏng vấn ngắn** (có thẻ bấm chọn nhanh cho Kỹ sư NCCN) kết hợp tự tra cứu CSDL:

```mermaid
flowchart TD
    S["Triệu chứng từ Xưởng: 'Rỗ miệng gia công' (Chưa rõ là rỗ gì trong đúc)"] --> B1["Bước 1 (Tự động): AI đọc Ảnh + SQL 30 ngày + Mẻ Đúc 1 (trễ ~5 ngày) + So sánh các mã rót chung thùng + HDCN"]
    B1 --> B2["Bước 2 - Phỏng vấn Tầng 1 (Xác định BẢN CHẤT KHUYẾT TẬT ĐÚC): AI hỏi ngược 2-3 câu về hình thái & vị trí trên phôi thật"]

    B2 --> C1["Nhánh A: Lòng lỗ nhẵn bóng, nằm sát dưới lớp vỏ 1-3mm -> Chốt: RỖ KHÍ"]
    B2 --> C2["Nhánh B: Hốc méo mó, có cặn đen / váng xỉ ở mặt trên lúc rót -> Chốt: RỖ XỈ / CẶN NHIỆT PHÂN XỐP LFC"]
    B2 --> C3["Nhánh C: Lỗ lởm chởm sắc cạnh hình nhánh cây ở chỗ thành dày / góc lượn -> Chốt: RỖ NGÓT (CO RÚT)"]

    C1 --> D1["Bước 3 - Phỏng vấn Tầng 2 (Hỏi xoáy thông số ẩn chưa có trên báo cáo ngày): Kiểm tra độ khô sơn, đường keo dán mẫu, tỷ trọng xốp, tụt áp đáy thùng"]
    C2 --> D1
    C3 --> D2["Bước 3 - Phỏng vấn Tầng 2 (Nhánh Co ngót): Kiểm tra kích thước cổ đậu ngót, mô-đun nhiệt nút dày, nhiệt độ rót quá cao"]

    D1 --> E["Bước 4: Lưu dữ kiện vào Hồ sơ Vấn đề -> Xếp hạng Nguyên nhân gốc & Đề xuất Phép thử nhỏ 2-3 chùm"]
    D2 --> E
```

Luồng tương tác kỹ thuật bên dưới khi Kỹ sư NCCN vừa trả lời phỏng vấn vừa hỏi xoáy mở rộng dữ liệu trong App:

```mermaid
sequenceDiagram
    actor User as Kỹ sư NCCN / Chủ tịch
    participant App as Backend FastAPI
    participant PG as PostgreSQL (SQL + pgvector)
    participant Drive as Google Drive Chung
    participant AI as Model Tư Vấn Chính (GPT / Claude)

    User->>App: 1. Bấm mở Phòng Chat của ca lỗi (VD: ALKTOP 1130H - Rỗ miệng)
    App->>PG: Tự rút SQL (Chuỗi % lỗi 30 ngày + Mẻ Đúc 1 cách 2-10 ngày + Phương án cũ) & RAG (HDCN + Bài học)
    App->>Drive: Tự lấy ảnh chụp cận cảnh vết rỗ thực tế của ca lỗi
    App-->>User: Hiển thị tóm tắt 'Hồ sơ Bệnh án' đã nạp sẵn (Dùng chung cho mọi người vào phòng)

    User->>App: 2. Hỏi ngắn: 'Phân tích nguyên nhân ca này và cách xử lý?'
    App->>AI: Gửi câu hỏi + Toàn bộ Hồ sơ Bệnh án + Ảnh vết lỗi
    AI-->>User: Tư vấn nguyên nhân, soi hình thái ảnh & đề xuất thông số (Kèm link trích dẫn HDCN & ngày đúc)

    User->>App: 3. Hỏi mở rộng: 'Mã 1135M rót chung thùng hôm 18/10 có bị rỗ miệng thế này không?'
    App->>AI: Chuyển câu hỏi nối tiếp
    AI->>App: Tự gọi Tool chỉ đọc: query_report_stats(product='1135M', from='18/10')
    App->>PG: Chạy SQL lấy tỷ lệ lỗi thật của 1135M ở GCCK & Hoàn thiện
    PG-->>AI: Trả kết quả: 1135M chỉ rỗ 10% (trong khi 1130H rỗ 78%)
    AI-->>User: Trả lời bằng số thật: Loại trừ lỗi máy chân không chung -> Khoanh vùng vào hệ thống rót riêng của 1130H
```

#### 6B. Bước Phản biện chéo đa AI (`[⚔️ Phản biện chéo đa AI]` — Khi ca khó hoặc ý kiến trái chiều)

Khi ca lỗi phức tạp hoặc sau vài lượt hỏi tư vấn vẫn còn 2 luồng quan điểm khác nhau, người dùng bấm **`[⚔️ Phản biện chéo đa AI]`** (diễn ra trong khoảng **12–20 giây**):

```mermaid
sequenceDiagram
    actor User as Chủ tịch / Kỹ sư NCCN
    participant App as Backend FastAPI
    participant PG as PostgreSQL (SQL + pgvector)
    participant Drive as Google Drive Chung
    participant GPT as OpenAI (GPT)
    participant Claude as Anthropic Claude / Gemini Pro

    User->>App: Bấm [Phản biện chéo đa AI] tại Vấn đề (VD: ALKTOP 1130H - Rỗ miệng)
    par Thu thập Hồ sơ chuẩn 100% tự động
        App->>PG: 1. SQL: Lấy chuỗi % lỗi 30 ngày + Mẻ Đúc 1 cách đó 2-10 ngày + Phương án v1 đã thử
        App->>PG: 2. Hybrid RAG + Rerank: Lấy đúng thông số HDCN 1130H + Thẻ bài học nhóm AL
        App->>Drive: 3. Tải ảnh chụp cận cảnh vết rỗ thực tế của ca lỗi
    end
    par Vòng 1: Chẩn đoán độc lập song song (Không mớm lời nhau)
        App->>GPT: Gửi Hồ sơ chuẩn + Ảnh vết lỗi -> Yêu cầu chẩn đoán độc lập
        App->>Claude: Gửi cùng Hồ sơ chuẩn + Ảnh vết lỗi -> Yêu cầu chẩn đoán độc lập
        GPT-->>App: Kết luận A (Nguyên nhân + Bằng chứng trích dẫn)
        Claude-->>App: Kết luận B (Nguyên nhân + Bằng chứng trích dẫn)
    end
    App->>Claude: Vòng 2: Đối chiếu Kết luận A & B trên dữ liệu gốc VICO
    Claude-->>App: Bản tổng hợp phản biện 3 phần
    App->>PG: Lưu toàn bộ luồng tranh luận vào Phòng Chat chung của Vấn đề
    App-->>User: Hiển thị: (1) Điểm đồng thuận · (2) Điểm bất đồng & Lý lẽ · (3) Phép thử kiểm chứng dưới xưởng
```

---

### 7. Vai trò 6 — Quản trị viên Hệ thống (`ADMIN` — Chính là Bạn)

- **Tôi là ai:** Người làm chủ hệ thống, kiểm thử trên máy cá nhân trước rồi vận hành, phân quyền và cập nhật tính năng trên VPS công ty.
- **Cách tôi quản trị hệ thống:**

```mermaid
flowchart LR
    A(["Màn hình Quản trị Admin"]) --> B["Quản lý Tài khoản: Gắn 1 Email Google chung cho mỗi xưởng + Email riêng cho NCCN/BGĐ"]
    A --> C["Ma trận Phân quyền (RBAC): Ẩn Phòng Chat AI với xưởng, mở khóa báo cáo quá 24h khi cần"]
    A --> D["Cấu hình Cổng AI: Nhập API Key OpenAI, Gemini, Claude + Chọn model từng tác vụ & xem chi phí tháng"]
    A --> E["Vận hành & Nâng cấp: Test trên localhost -> Đẩy Git -> Chạy 1 lệnh ./update.sh tự backup DB & lên bản mới"]
```

---

## Phần III. Bảng Tóm Tắt Quyền Truy Cập Mặc Định Giữa Các Vai Trò

*(Toàn bộ bảng này đều có thể bật/tắt linh hoạt trên màn hình **Cài đặt Phân quyền RBAC** mà không cần sửa code)*

| Phân hệ / Chức năng | Phân xưởng (`Đúc 1`, `NL1`, `GCCK`, `Hoàn thiện`) | Chuyên trách Dữ liệu NCCN | Kỹ sư NCCN / Thư ký họp | Chủ tịch / BGĐ | Admin (Bạn) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Xem báo cáo ngày của xưởng mình & xưởng khác | ✅ Xem | ✅ Xem | ✅ Xem | ✅ Xem | ✅ Toàn quyền |
| Lập & sửa báo cáo ngày xưởng mình (**trong 24h**) | ✅ Nhập/Sửa | 🔒 Chỉ xem *(hoặc mở khóa)* | 🔒 Chỉ xem | 🔒 Chỉ xem | ✅ Toàn quyền |
| Đề xuất Sản phẩm mới (khi gặp mã chưa có) | ✅ Gửi đề xuất | ✅ Duyệt & Tạo mã | ✅ Xem | ✅ Xem | ✅ Toàn quyền |
| Quản trị Danh mục chuẩn, Mã SP, Folder Drive, Nạp KB | ❌ Ẩn | ✅ Quản trị | 👁️ Xem tra cứu | 👁️ Xem tra cứu | ✅ Toàn quyền |
| Bảng tổng hợp lỗi, Vấn đề, Phương án `v1/v2`, Họp 15h | 👁️ Xem phương án | ✅ Xem | ✅ Điều hành & Ghi nhận | ✅ Chỉ đạo & Duyệt | ✅ Toàn quyền |
| Dự án Cải tiến (`0s–90s` chân không, thực nghiệm) | ❌ Ẩn | ✅ Xem | ✅ Tạo & Theo dõi | ✅ Xem & Duyệt | ✅ Toàn quyền |
| **Phòng Chat AI nội bộ & Phản biện chéo đa AI** | ❌ **Ẩn hoàn toàn** | ✅ Sử dụng | ✅ Sử dụng | ✅ Sử dụng | ✅ Toàn quyền |
| Dashboard Chủ tịch (`% Hỏng` & `% Xử lý` theo xưởng) | 👁️ Xem xưởng mình | ✅ Xem toàn công ty | ✅ Xem toàn công ty | ✅ Xem toàn công ty | ✅ Toàn quyền |
| Cài đặt Phân quyền RBAC, API Key AI, Hệ thống | ❌ Ẩn | ❌ Ẩn | ❌ Ẩn | 👁️ Xem chi phí | ✅ Quản trị |
