# KẾ HOẠCH TRIỂN KHAI HỆ THỐNG VICO QMS & AI-RCA — VERSION 2 (KIẾN TRÚC HYBRID)

- **Đơn vị áp dụng:** Công ty TNHH Thắng Lợi — VICO (`Lost Foam LFC`, `Alfaset`, `DISAMATIC`).
- **Phiên bản:** **Version 2.0 (Hybrid: Web QMS Data Hub + Antigravity Casting Lab)** — Cập nhật ngày `2026-10-26`.
- **Kế thừa & Thay thế:** Kế thừa toàn bộ quy ước nghiệp vụ thực tế từ 64 câu phỏng vấn tại [CAU_HOI_PHONG_VAN_VICO_QMS.md](CAU_HOI_PHONG_VAN_VICO_QMS.md) và [KE_HOACH_TRIEN_KHAI_MVP_VICO_QMS.md](KE_HOACH_TRIEN_KHAI_MVP_VICO_QMS.md) (v1), đồng thời tái cấu trúc toàn diện phân hệ AI & lộ trình triển khai sang mô hình **Hybrid**.

---

## 1. Vì sao chuyển từ Version 1 sang Version 2 (Hybrid)?

Thực tế xây dựng và kiểm thử trực tiếp trên dữ liệu thật của VICO (`AL.WW01`, `AL.WW02`, `IS.WW01`, chùm ảnh xưởng `Auger 165-500`) đã chứng minh: việc cố lập trình một "Phòng Chat AI đa năng" bên trong Web App vừa tốn công bảo trì (~5.300 dòng code riêng cho UI/RAG/API), vừa tốn phí API hàng tháng, nhưng vẫn thua xa **Antigravity** ở khả năng nhìn ảnh vết lỗi độ phân giải gốc, đọc bản vẽ CAD/video rót, gọi cảm biến IoT `ThingsBoard` và suy luận nhiều bước. Ngược lại, Antigravity là công cụ chuyên gia trên máy trạm nên không thể thay thế Web App trong việc thu thập báo cáo hàng ngày ở 4 xưởng, chiếu màn hình Họp 15h–17h và hiển thị Dashboard cho Chủ tịch trên điện thoại.

**Version 2 tách bạch triệt để theo nguyên tắc "Đúng việc – Đúng công cụ":**

| Hạng mục | Kế hoạch v1 (Tất cả nhồi vào Web App) | Kế hoạch v2 (Hybrid: Web QMS + Antigravity Lab) | Lợi ích thực tế mang lại |
| :--- | :--- | :--- | :--- |
| **Vai trò của Web App QMS** | Vừa làm QMS vận hành, vừa tự gồng gánh OCR, `pgvector` OpenAI, Chat đa hãng AI. | Tập trung 100% làm **Trục Dữ liệu Chuẩn, Báo cáo 4 Xưởng, Họp 15h–17h, Dashboard Chủ tịch & Trình xem Hồ sơ SP**. | Web App gọn, siêu ổn định, không lo đứt API hãng thứ 3 hay đội chi phí token. |
| **Vai trò của Antigravity** | Chỉ dùng để viết code phần mềm. | Trở thành **"Phòng Lab Chẩn đoán Sâu của NCCN"**: mở trực tiếp Folder Drive đồng bộ + đọc DB QMS (`vico_readonly`) để mổ xẻ ca khó. | Có ngay Vision soi pixel ảnh lỗi, đọc video `.mp4`, đọc CAD 2D/3D, MCP `ThingsBoard` và `Multi-Agent Debate` nhiều vòng. |
| **Thời điểm có AI đọc Ảnh thật, Video, CAD & IoT ThingsBoard** | Phải chờ **Tuần 11–12** và giai đoạn **"Sau 12 tuần"**. | **Dùng được ngay từ Tuần 1** (đã cài xong Skill, Hook an toàn, `vico_readonly` và MCP `thingsboard`). | Rút ngắn thời gian đem lại giá trị chẩn đoán kỹ thuật cho phòng NCCN sớm hơn **3 tháng**. |
| **Chi phí API AI hàng tháng trên VPS** | Phải nạp & duy trì 3 API Key trả phí (`OpenAI` + `Claude` + `Gemini`). | **`0 USD/tháng` trên VPS** (Web dùng bộ tính xác suất thống kê SQL nội bộ; chẩn đoán sâu dùng gói Antigravity sẵn có). | Tiết kiệm chi phí vận hành dài hạn, không phát sinh hóa đơn API bất ngờ. |
| **Tổng lộ trình triển khai toàn nhà máy** | **12 tuần** (+ các hạng mục treo sau 12 tuần). | **Rút gọn còn 8 tuần** — dồn trọng tâm sang thí điểm thực địa dưới 4 xưởng, nạp lịch sử Excel và rèn quy trình Họp 15h–17h. | Nhanh đi vào vận hành thực chất tại xưởng, giảm rủi ro dự án kéo dài. |

---

## 2. Mục tiêu 3 Chặng (Rút gọn 8 Tuần) & Nguyên tắc Bất Di Bất Dịch

### 2.1. Mục tiêu theo chặng

| Chặng | Thời gian | Mục tiêu cốt lõi | Thước đo nghiệm thu thực tế |
| :--- | :---: | :--- | :--- |
| **Chặng 1** | **Tuần 1–2** | Đưa hệ thống lên **VPS VICO + Google Drive chung**; thí điểm **`BM.KTCN.04.03` tại PX Hoàn thiện**; vận hành **Antigravity Lab** cho NCCN ngay trên dữ liệu thật. | PX Hoàn thiện bỏ nhập Excel rời, 100% ảnh lỗi tự vào đúng folder Drive; NCCN dùng Antigravity soi ảnh & xuất biên bản RCA đầu tiên lên Web. |
| **Chặng 2** | **Tuần 3–5** | Mở rộng đủ **4 phân xưởng Nhà máy chính** (`Hoàn thiện`, `GCCK`, `Nhiệt luyện 1`, `Đúc 1` ca đêm `BM.KTCN.04.02`); nạp **Excel lịch sử 3–6 tháng**; đưa **Màn hình Họp 15h–17h & Dashboard Chủ tịch** vào sử dụng hàng ngày. | Tối thiểu 10 buổi Họp Công nghệ 15h–17h điều hành trực tiếp trên Web App (thay biên bản giấy/lời nói); Chủ tịch xem được `% Hỏng` & `% Xử lý` tách riêng từng xưởng. |
| **Chặng 3** | **Tuần 6–8** | Chuẩn hóa ~30 hồ sơ `HDCN` sản phẩm đang chạy; vận hành khép kín vòng lặp **Dự án Cải tiến (`0s–90s`) ↔ Antigravity RCA/IoT/CAD ↔ Chốt Phương án `vN` ↔ Tự sinh Thẻ bài học**. | 20 ca sự cố thực tế được truy vết mẻ đúc trễ ~5 ngày, chốt nguyên nhân gốc và lưu biên bản chuẩn vào `Báo cáo chất lượng/` để tái sử dụng. |

### 2.2. 7 Quy luật Nghiệp vụ VICO giữ nguyên 100% từ Version 1

1. **Tối giản 100% thao tác ở xưởng:** Tự điền `Nhà máy`, `Phân xưởng`, `Ngày`, `Ca` (ca đêm Đúc 1 mở lúc 5h–6h sáng tự nhận *Ca đêm hôm qua → sáng nay*), `STT`; tên `Người lập` nhập 1 lần tự nhớ trên PC xưởng; cho phép xưởng tự sửa trong **24h** (lưu `audit_log`).
2. **Một nguồn mã chuẩn duy nhất (NCCN Data Hub):** 25 mã nhóm SP dài `1–2` ký tự (`L`, `O` có 1 ký tự); mã SP tự sinh `XX.YYzz` / `XX.YYzz.aa`; **1 trường `Mác thép` duy nhất** xuyên suốt; dropdown xưởng chỉ hiện ~30 SP có cờ `Đang sản xuất`. `1130M` và `1130H` là 2 SP độc lập.
3. **Phạm vi báo cáo ngày:** Chỉ số hóa 2 biểu mẫu tại Nhà máy chính: `BM.KTCN.04.03` (`Hoàn thiện`, `GCCK`, `Nhiệt luyện 1`) và `BM.KTCN.04.02` (`Đúc 1` — không có cột Hỏng). Tạm tắt báo cáo ngày cho Mẫu xốp, Khuôn, KSCL và toàn bộ Nhà máy DISA (`Đúc 2`, `Nhiệt luyện 2`).
4. **Quy tắc tính toán `BM.KTCN.04.03` & Thống kê Chủ tịch:** Nhập cả lô **Đạt 100%** (`0 Xử lý, 0 Hỏng`). Hai cột `Tình trạng lỗi` (Xử lý) và `Tình trạng hỏng` (Hỏng) dùng chung 1 `Danh mục Loại lỗi`. Tự tính `SL Đạt dòng i = SL Đánh giá - Tổng SL Hỏng của SP - SL Xử lý dòng i`. **Không cộng gộp lỗi giữa các xưởng**; Dashboard Chủ tịch tách bạch `% Hỏng` và `% Xử lý` từng xưởng. Ảnh xuất Zalo giữ y hệt cột Excel cũ kèm Link Album ảnh.
5. **Quy ước Áp suất chân không & Sản lượng đúc (`BM.KTCN.04.02`):** Đơn vị `kg/cm²`, nhập & lưu độ lớn dương (`0.45`), hiển thị âm (`-0,45 kg/cm²`), so sánh theo độ lớn tuyệt đối (yêu cầu `-0,55`, thực tế `-0,48` → tô đỏ hụt áp). `Số lượng đúc` dạng `22x4` tự nhân tổng `88` cái; hỗ trợ `Nhóm rót chung (PourGroup)`.
6. **Cấu trúc 4 thư mục con trên Google Drive & Khóa cứng `Hợp đồng`:** Mỗi folder SP gồm `HDCN`, `Hợp đồng`, `Ảnh lỗi`, `Báo cáo chất lượng`. Cả bộ đồng bộ Web App lẫn Antigravity đều **chỉ được đọc `HDCN`, `Ảnh lỗi`, `Báo cáo chất lượng` và bị chặn cứng không bao giờ đụng vào `Hợp đồng`**.
7. **Con người quyết định, AI tham vấn trung thực:** AI bắt buộc trích dẫn số liệu thật, công khai biến hiện trường chưa đo, giữ trần độ tin cậy `≤ 88%` trước khi đúc thử đối chứng; quyết định cuối cùng thuộc cuộc họp Công nghệ 15h–17h và KSCL.

---

## 3. Kiến trúc Tổng thể Version 2 (Mô hình Hybrid 2 Tầng)

### 3.1. Sơ đồ Đường đi Dữ liệu Khép kín (Master Hybrid Data Flow)

```mermaid
flowchart TD
    subgraph SHOP["1. TẦNG HIỆN TRƯỜNG (4 PHÂN XƯỞNG & ZALO)"]
        W1["PX Hoàn thiện, GCCK, NL1: Nhập BM.KTCN.04.03 + Khay ảnh Zalo"]
        W2["PX Đúc 1 (5h-6h sáng): Nhập BM.KTCN.04.02 (Nhóm rót chung, Áp âm, kg/s)"]
        ZALO["Nhóm Zalo Chủ tịch: Nhận 1 Ảnh bảng chuẩn Excel + Link Album ảnh"]
    end

    subgraph WEB_VPS["2. TẦNG TRỤC VẬN HÀNH — WEB APP QMS (TRÊN VPS CÔNG TY)"]
        API["Backend FastAPI + RBAC + Audit Log 24h"]
        PG[("PostgreSQL: Danh mục, Báo cáo 04.02/04.03, Vấn đề, Phương án v1/v2, Kaizen, Thẻ bài học")]
        STATS["Bộ Thống kê Định lượng Nội bộ (0 USD API): Wilson 95%, Trễ đúc 5 ngày, Đối chiếu PourGroup"]
        MEET["Web UI: Dashboard Chủ tịch + Màn hình Họp 15h-17h + Xem Hồ sơ SP 3 Panel"]
    end

    subgraph GDRIVE["3. KHO LƯU TRỮ ĐÁM MÂY — GOOGLE DRIVE CHUNG VICO"]
        F_ALLOW["Folder KH/SP: 1. HDCN | 2. Ảnh lỗi | 3. Báo cáo chất lượng"]
        F_LOCK["Folder KH/SP: 4. Hợp đồng (BỊ KHÓA CỨNG)"]
    end

    subgraph AGY_LAB["4. TẦNG CHẨN ĐOÁN CHUYÊN SÂU — ANTIGRAVITY LAB (MÁY TRẠM NCCN)"]
        SYNC_PC["Google Drive for Desktop + Hook Chặn cứng 'Hợp đồng'"]
        RO_SQL["Script qms_dossier.py (Đọc PostgreSQL qua SSH Tunnel user vico_readonly)"]
        TOOLS["Vision Soi Ảnh Gốc + Video .mp4 + Bản vẽ CAD 2D/3D + MCP ThingsBoard + Multi-Agent Debate"]
    end

    W1 & W2 --> API
    API --> PG
    API -- "Đẩy ảnh tự động vào Ảnh lỗi/" --> F_ALLOW
    API --> ZALO

    PG --> STATS --> MEET
    F_ALLOW <-- "Đồng bộ 2 chiều (trừ Hợp đồng)" --> SYNC_PC
    PG -- "Chỉ SELECT (SSH Tunnel + vico_readonly)" --> RO_SQL

    SYNC_PC & RO_SQL --> TOOLS
    TOOLS -- "1. Xuất biên bản YYYY-MM-DD_RCA_MaSP.md vào Báo cáo chất lượng/" --> SYNC_PC
    F_ALLOW -- "2. API /api/kb/sync-drive hút biên bản RCA lên Web" --> PG
    MEET -- "3. Chiếu Họp 15h-17h -> Duyệt Phương án v1/v2 -> Đạt hiệu quả sinh Thẻ bài học" --> PG
```

### 3.2. Phân định rõ Trách nhiệm Kỹ thuật của từng Tầng

| Thành phần | Chạy ở đâu | Làm nhiệm vụ gì trong Version 2 | Những gì KHÔNG làm (để tránh phình to) |
| :--- | :--- | :--- | :--- |
| **Web App QMS (`FastAPI + PostgreSQL + React`)** | Docker trên **VPS công ty** (có HTTPS & backup hàng ngày). | - Quản lý Danh mục chuẩn NCCN & RBAC động.<br>- Nhập báo cáo ngày `BM.04.02`/`04.03`, Khay ảnh tạm, xuất ảnh Zalo.<br>- Tự động truy vết mẻ đúc trễ `2–10 ngày`, đối chiếu `PourGroup`, tính xác suất thống kê nội bộ (`Local Grounded Engine` — không tốn phí API).<br>- Quản lý `Vấn đề công nghệ`, `Phương án v1/v2` (Họp 15h–17h), `Dự án cải tiến (0s–90s)`, `Dashboard Chủ tịch`.<br>- Đồng bộ thư mục `HDCN/` & `Báo cáo chất lượng/` từ Drive lên màn hình xem 3 Panel cho Chủ tịch & NCCN đọc trên trình duyệt. | - **Không** duy trì API Key trả phí của 3 hãng AI trên VPS.<br>- **Không** viết thêm bộ đọc video, đọc CAD hay nối ThingsBoard phức tạp trên Web.<br>- **Không** dùng OpenAI Embedding trả phí (dùng tìm kiếm từ khóa + vector băm cục bộ sẵn có). |
| **Antigravity Casting Lab** | Máy tính của **Bạn / Kỹ sư NCCN nòng cốt** (cài Google Drive for Desktop). | - Mở trực tiếp thư mục sản phẩm để chẩn đoán các **ca lỗi mới, ca khó (`REQUEST_NCCN`), lỗi lặp lại không giảm hoặc Dự án cải tiến**.<br>- Dùng `qms_dossier.py` kéo số liệu SQL mới nhất sáng nay + dùng Vision soi thẳng pixel ảnh lỗi thật (tránh bẫy xưởng ghi sai tên lỗi hoặc gắn nhầm ảnh).<br>- Đọc trực tiếp PDF scan `HDCN`, bản vẽ 2D/3D (`FreeCAD`/`SolidWorks`), video rót `.mp4` và kéo lịch sử cảm biến từ MCP `thingsboard`.<br>- Tổ chức `multi-agent-debate` nhiều vòng và xuất biên bản `.md` chuẩn vào `Báo cáo chất lượng/`. | - **Không** nhập báo cáo ngày thay xưởng.<br>- **Không** sửa/xóa trực tiếp dữ liệu trong PostgreSQL.<br>- **Không** đọc thư mục `Hợp đồng/` hay sửa đè file gốc trong `HDCN/`, `Ảnh lỗi/`. |

---

## 4. Nhịp Vận hành Thực tế Hàng ngày tại VICO (Daily Operating Rhythm)

Quy trình khép kín trong 1 ngày làm việc giữa 4 Phân xưởng — Kỹ sư NCCN — Chủ tịch không bị "đứt mạch" dù kết hợp 2 công cụ:

1. **`05h00 – 06h00` (PX Đúc 1 chốt ca đêm):** Quản đốc ca đêm nhập `BM.KTCN.04.02` trên PC xưởng → App tự tô đỏ ô hụt áp chân không / lệch nhiệt rót, xuất ảnh bảng gửi Zalo.
2. **`Trong ngày & 16h00 chiều hôm trước` (PX Hoàn thiện, GCCK, NL1):** Nhập `BM.KTCN.04.03`, kéo ảnh Zalo vào Khay ảnh tạm → App tự đẩy ảnh vào `.../Tên SP/Ảnh lỗi/[Ngày]_[Ca]_[Xưởng]/` trên Google Drive chung.
3. **`13h30 – 14h45` (Phòng NCCN chuẩn bị trước giờ họp — Chỉ tốn 15–30 phút):**
   - Kỹ sư NCCN mở **Bảng tổng hợp lỗi** trên Web App, lọc ra `5–10` vấn đề cần họp lúc 15h:
     - *Với các ca thông thường (đã rõ nguyên nhân):* Xem ngay bảng thống kê tự động & thông số mẻ đúc trễ 5 ngày sẵn có trên Web App.
     - *Với `1–3` ca phức tạp / tỷ lệ hỏng cao / cần soi kỹ ảnh vết rỗ – bản vẽ – cảm biến:* Mở folder sản phẩm trên **Antigravity Lab**, yêu cầu chẩn đoán (kèm `/debate` nếu cần phản biện sâu) → Antigravity xuất file `YYYY-MM-DD_RCA_<Ma_SP>.md` vào thư mục `Báo cáo chất lượng/` → Bấm `[🔄 Đồng bộ Drive]` trên Web App (mất 3 giây).
4. **`15h00 – 17h00` (Họp Công nghệ trên Màn hình Web App chung):**
   - Thư ký chiếu **Web App QMS** trên màn hình lớn (Chủ tịch có thể mở song song trên máy tính bảng/điện thoại): cùng xem ảnh lỗi nét, số liệu các xưởng, đường cong áp suất và **Biên bản phân tích RCA** vừa đồng bộ lên.
   - Chủ tịch / TP.KTCN chốt quyết định → Thư ký bấm `[✅ Ghi nhận phê duyệt Phương án vN]` ngay trên Web (lưu rõ *Xử lý hàng hiện tại* + *Thay đổi công nghệ lần sau* + cờ *Cần ban hành lại HDCN*).
5. **`Sau 5 – 7 ngày` (Đánh giá hiệu quả & Làm giàu Tri thức):**
   - Khi lô đúc thử theo `Phương án vN` đi qua GCCK & Hoàn thiện: nếu `% lỗi` giảm đạt mục tiêu, NCCN bấm `[Chốt hồ sơ]` trên Web → Hệ thống tự tạo **Thẻ bài học chuẩn (`LESSON_CARD`)** trong PostgreSQL. Ở các ca tương lai, cả giao diện Web lẫn script `qms_dossier.py` trên Antigravity đều tự động lôi Thẻ bài học này ra nhắc lại.

---

## 5. Hàng rào Bảo mật & An toàn Vận hành cho Mô hình Hybrid (Bắt buộc tuân thủ)

Khi chuyển từ máy chạy thử (`localhost`) lên **VPS công ty + Google Drive chung**, phải khóa chặt 4 chốt chặn sau:

1. **Chốt chặn 1 — Bảo mật tuyệt đối thư mục `Hợp đồng/` (2 tầng độc lập):**
   - Trên Backend Web: Giữ nguyên khóa cứng `RAG_FORBIDDEN_SUBFOLDERS = {"Hợp đồng"}`.
   - Trên máy chạy Antigravity: Bắt buộc đặt cặp file `.gitignore` + `.agents/hooks.json` (`guard_vico_safety.py` chặn ở sự kiện `PreToolUse`) ngay tại thư mục gốc `Hồ sơ kỹ thuật VICO` trên Google Drive chung để mọi máy NCCN đồng bộ về đều tự động kế thừa chốt chặn này.
2. **Chốt chặn 2 — Kết nối CSDL từ máy NCCN lên VPS qua đường hầm mã hóa (Cấm mở Port DB công khai):**
   - Trên Docker Compose của VPS: Chỉ bind cổng PostgreSQL vào localhost nội bộ của VPS (`127.0.0.1:5433:5432`), **tuyệt đối không mở cổng `5432/5433` ra ngoài Internet**.
   - Máy Kỹ sư NCCN kết nối `qms_dossier.py` vào DB qua **Tailscale VPN nội bộ** hoặc **SSH Tunnel chỉ đọc**, đăng nhập bằng tài khoản `vico_readonly` (`default_transaction_read_only = on`, đã `REVOKE` quyền đọc bảng cấu hình hệ thống).
3. **Chốt chặn 3 — Quyền ghi một chiều trên Folder Sản phẩm:**
   - Antigravity chỉ được phép tạo file báo cáo mới trong thư mục con `Báo cáo chất lượng/` theo chuẩn tên `YYYY-MM-DD_RCA_<Ma_SP>.md`; không chỉnh sửa hoặc xóa file gốc trong `HDCN/` và `Ảnh lỗi/`.
4. **Chốt chặn 4 — Vận hành độc lập không phụ thuộc cá nhân (Zero Bus-Factor):**
   - Nếu máy trạm Antigravity nghỉ hoặc bạn đi công tác, toàn bộ hoạt động nhập báo cáo 4 xưởng, xuất ảnh Zalo, Dashboard Chủ tịch, tra cứu Hồ sơ sản phẩm 3 Panel (dùng bộ tính xác suất nội bộ) và phê duyệt `Phương án v1/v2` trong Họp 15h–17h trên Web App **vẫn chạy độc lập 100% không gián đoạn**.

---

## 6. Xử lý Mã nguồn Hiện tại (Tận dụng Tối đa — Không Đập đi Xây lại)

Nhờ toàn bộ 6 lát cắt nền tảng của Web App và gói cấu hình Antigravity vừa được xây dựng và kiểm thử xanh 100%, bạn **không phải viết lại phần mềm từ đầu**, chỉ điều chỉnh gọn theo hướng sau:

- **Giữ nguyên 100% & Đưa thẳng vào sử dụng:**
  - Phân hệ Danh mục chuẩn NCCN, bộ sinh mã SP, RBAC động, khóa 24h & `audit_log`.
  - Biểu mẫu `BM.KTCN.04.03` (Khay ảnh tạm, lô Đạt 100%, trừ tổng Hỏng, xuất ảnh Excel + Link Album) và `BM.KTCN.04.02` (ca đêm, `PourGroup`, áp âm, tô đỏ).
  - Công cụ nạp Excel lịch sử + ghép tên `Alias`.
  - Bảng tổng hợp lỗi, Vấn đề công nghệ 3 lớp, Họp 15h–17h (`Phương án v1/v2`), Dự án Kaizen (`0s–90s`), Dashboard Chủ tịch.
  - Giao diện **3 Panel theo Hạng mục Sản phẩm** (`AiChatPreviewPage.tsx`) + Bộ tính xác suất trung thực nội bộ (`Local Grounded Engine`) để làm **Trung tâm Tra cứu Hồ sơ & Đọc Báo cáo RCA trên Web** (hoạt động mượt ở chế độ `0 USD API` mà không cần điền API Key hãng ngoài).
  - Gói cấu hình Antigravity (`.agents/hooks.json`, `guard_vico_safety.py`, `qms_dossier.py`, `SKILL.md`, `GEMINI.md`).
- **Tinh giản / Đóng băng (Không đầu tư thêm thời gian lập trình trên Web):**
  - Đóng băng việc mở rộng thêm tính năng gọi LLM trả phí phức tạp trên Backend Web (OCR scan nặng, đọc bản vẽ, xem video, nối ThingsBoard trực tiếp vào khung chat Web) — chuyển toàn bộ nhu cầu phân tích chuyên sâu này sang **Antigravity Lab**.

---

## 7. Lộ trình Triển khai & Nghiệm thu Thực tế Version 2 (8 Tuần)

| Tuần | Hạng mục triển khai trọng tâm | Đầu ra & Tiêu chí nghiệm thu tại VICO |
| :---: | :--- | :--- |
| **Tuần 1** | **Hạ tầng VPS, Google Drive chung & Chuẩn hóa 30 Mã SP đang chạy:**<br>- Đưa Docker Web App QMS lên VPS VICO (HTTPS + backup tự động mỗi đêm ra ngoài VPS; khóa port DB nội bộ).<br>- Liên kết **Shared Drive `Hồ sơ kỹ thuật VICO`** thật; đặt `.gitignore` + `GEMINI.md` + `.agents/` lên gốc Drive chung; nối `vico_readonly` qua Tailscale/SSH Tunnel.<br>- Nhân viên `QT_DU_LIEU_NCCN` nhập chuẩn danh mục **~30 sản phẩm đang sản xuất** + gắn folder Drive tương ứng. | - Truy cập Web App qua tên miền nội bộ HTTPS.<br>- Mở bất kỳ folder nào trong 30 SP trên máy NCCN bằng Antigravity: chặn cứng `Hợp đồng/`, kéo được hồ sơ DB trong `< 1s`. |
| **Tuần 2** | **Thí điểm thực địa tại PX Hoàn thiện (`BM.KTCN.04.03`):**<br>- Cài sẵn PC xưởng Hoàn thiện, hướng dẫn kéo-thả chùm ảnh Zalo vào Khay ảnh tạm & xuất ảnh báo cáo gửi Zalo.<br>- Rà soát & huấn luyện phân biệt đúng tên lỗi/gắn đúng ảnh mã hàng bằng Antigravity Lab (tránh lỗi gắn nhầm ảnh như ca thử nghiệm `165-500`). | - PX Hoàn thiện nộp báo cáo hàng ngày 100% trên App thay Excel trong 5 ngày liên tiếp.<br>- Nhóm Zalo Chủ tịch chỉ nhận 1 ảnh bảng gọn + Link Album ảnh nét. |
| **Tuần 3–4** | **Mở rộng đủ 4 Phân xưởng (`GCCK`, `Nhiệt luyện 1`, `Đúc 1` ca đêm) & Nạp Excel Lịch sử:**<br>- Đưa `BM.KTCN.04.03` xuống `PX GCCK` và `PX Nhiệt luyện 1`.<br>- Đưa `BM.KTCN.04.02` xuống ca đêm `PX Đúc 1` (5h–6h sáng).<br>- Dùng bộ nạp Excel + bảng `Alias` nạp báo cáo 3 tháng gần nhất của 4 xưởng vào PostgreSQL để có nền dữ liệu đối chiếu ngay. | - Đúng 6h00 sáng có báo cáo ca đêm Đúc 1 trên hệ thống; đúng 16h30 chiều đủ mặt báo cáo 3 xưởng đánh giá.<br>- Dữ liệu lịch sử 3 tháng (`Win-Win`/`W-W`, `406Dw850`/`406-850`) quy về đúng 1 mã chuẩn. |
| **Tuần 5–6** | **Vận hành chính thức Họp Công nghệ 15h–17h, Dashboard Chủ tịch & Luồng Hybrid RCA:**<br>- Áp dụng nhịp vận hành hàng ngày: `13h30` NCCN soi các ca nóng bằng Antigravity Lab → lưu biên bản `.md` vào `Báo cáo chất lượng/` → bấm đồng bộ lên Web → `15h00` chiếu màn hình Họp Công nghệ & chốt `Phương án v1/v2`.<br>- Chủ tịch theo dõi Dashboard tách riêng `% Hỏng` và `% Xử lý` của 3 xưởng đánh giá. | - Điều hành trọn vẹn ít nhất **10 buổi họp 15h–17h** không cần sổ biên bản rời.<br>- Ít nhất **5 biên bản RCA chuyên sâu** (có soi ảnh thật + khóa chéo mẻ đúc trễ 5 ngày) được đồng bộ từ Antigravity lên Web. |
| **Tuần 7–8** | **Khép kín Dự án Cải tiến (`0s–90s`), Kết nối MCP `ThingsBoard` & Chuyển giao Vận hành:**<br>- Nạp đầy đủ `HDCN` của 30 SP đang chạy + 15–20 ca bệnh kinh điển cũ thành `Thẻ bài học`.<br>- Chạy ít nhất 1 **Dự án Cải tiến thực tế** trên App + phân tích chuyên sâu trên Antigravity (kết hợp đọc bản vẽ công nghệ PDF/CAD + kéo dữ liệu chân không/nhiệt lò từ MCP `thingsboard` theo giờ rót).<br>- Viết sổ tay vận hành 2 trang cho Xưởng & NCCN, bàn giao quy trình backup/update. | - Chốt thành công tối thiểu **3 hồ sơ cải tiến giảm lỗi thực tế**, tự sinh `Thẻ bài học` tái sử dụng.<br>- Nhân viên chuyên trách NCCN và Thư ký họp tự vận hành trơn tru không cần người lập trình kè sát. |

---

## 8. Quản trị Rủi ro trong Mô hình Hybrid (Version 2)

| Rủi ro thực tế | Biện pháp khóa chặt trong Version 2 |
| :--- | :--- |
| **Xưởng gắn nhầm ảnh của mã SP này vào dòng của mã SP khác** *(đã gặp thực tế ở ảnh `165-500`)* | Khay ảnh tạm rút ảnh đã gắn khỏi khay; đồng thời khi NCCN mở folder bằng Antigravity trước giờ họp, AI nhìn trực tiếp hình dáng phôi/mã đúc nổi để phát hiện lệch mã ngay trước khi đưa vào họp. |
| **Nguy cơ lộ báo giá trong thư mục `Hợp đồng/` khi mở Folder trên máy NCCN** | Chốt chặn kép bằng cả `.gitignore` lẫn Lifecycle Hook `guard_vico_safety.py` (`PreToolUse -> deny`) đặt cố định ngay gốc thư mục chung; kèm phân quyền trên Google Shared Drive nếu cần tách quyền xem. |
| **Rủi ro an toàn CSDL khi nối từ máy cá nhân lên VPS** | Không mở cổng PostgreSQL ra Internet; bắt buộc đi qua Tailscale/SSH Tunnel nội bộ + tài khoản `vico_readonly` bị khóa cứng `default_transaction_read_only = on`. |
| **Đứt quãng công việc nếu bạn (người giữ Antigravity) vắng mặt** | Web App QMS có sẵn giao diện Hồ sơ 3 Panel và bộ tính thống kê định lượng nội bộ (`Local Grounded Engine`) chạy độc lập 24/7 trên VPS; phòng họp vẫn xem đủ lịch sử lỗi, mẻ đúc trễ 5 ngày và chốt `Phương án v1/v2` bình thường. |
| **Google Drive for Desktop đồng bộ chậm khi mạng xưởng nghẽn** | Đặt chế độ *Available offline* (luôn lưu bản cục bộ trên SSD) chỉ riêng cho ~30 folder sản phẩm đang sản xuất thường xuyên; các folder cũ để chế độ *Stream files* cho nhẹ ổ cứng. |
| **Quản đốc dưới xưởng ngại thay đổi thói quen Excel + Zalo** | Giữ nguyên giao diện bảng nhập tối giản (tự điền 100% trường phụ) và nút `[📸 Xuất ảnh báo cáo]` giống hệt mẫu Excel cũ để quản đốc chỉ làm 1 lần trên App là có ngay ảnh đẹp gửi Zalo. |
