# BỘ CÂU HỎI PHỎNG VẤN — VICO QMS & AI-RCA

- **Ngày lập:** 2026-10-24
- **Mục đích:** Hiểu kỹ cách VICO vận hành trước khi xây dựng phần mềm.
- **Cách trả lời:** Ghi câu trả lời ngay dưới mỗi câu (dòng `→`). Không cần trả lời hết một lần; câu nào chưa rõ cứ để trống.
- **Mức ưu tiên:** ⭐ = cần trả lời **trước khi bắt đầu Giai đoạn 1**. Các câu còn lại cần trước GĐ2–GĐ3.

---

## A. Con người & Cách nhập liệu

1. ⭐ Ở mỗi phân xưởng, **ai là người lập báo cáo ngày** hiện nay (quản đốc, tổ trưởng, thống kê xưởng…)? Mỗi xưởng khoảng mấy người sẽ dùng App?
   → Người được quản đốc phân công hoặc quản đốc
2. ⭐ Người lập báo cáo dùng **điện thoại cá nhân, điện thoại/tablet công ty, hay máy tính** tại xưởng? Có ai không dùng được smartphone không?
   → Công nhân phân xưởng báo vấn đề trên Zalo, người báo cáo tổng hợp lại và báo cáo trên máy tính của phân xưởng
3. ⭐ Báo cáo hiện được lập **bằng Excel trên máy tính rồi chụp ảnh gửi Zalo**, hay viết tay rồi người khác nhập lại?
   → Bằng Excel trên máy tính rồi chụp ảnh gửi Zalo
4. ⭐ Mỗi xưởng làm **mấy ca**? Báo cáo theo **ca** hay theo **ngày**? Ca đêm (VD: "đúc đêm qua") thì tính vào ngày nào?
   → GCCK làm 3 ca. Đúc 2 thuộc nhà máy DISA làm 2 ca, Nhiệt luyện 2 thuộc nhà máy DISA làm 3 ca, Các phân xưởng khác làm 1 ca ban ngày từ 7h đến 17h, Đúc 1 thường sẽ làm ca đêm từ 21h tối đến 6h sáng
5. Báo cáo ngày thường được gửi **lúc mấy giờ**? Họp Công nghệ hàng ngày diễn ra **lúc mấy giờ, kéo dài bao lâu, những ai tham dự**?
   → Báo cáo ngày thường làm trước 1 h trước khi hết ca làm. Họp công nghệ thường bắt đầu từ 15h đến 17h
6. Phòng KSCL có **bao nhiêu người**, đứng ở những công đoạn nào? KSCL có **báo cáo riêng** không, hay chỉ xác nhận trên báo cáo của phân xưởng?
   → Phòng KSCL có 10 người ở tất cả các công đoạn trừ đúc, phòng KSCL chỉ quyết định xem sản phẩm có chuyển công đoạn hay không, sản phẩm sửa hay hủy, không có báo cáo riêng. không xác nhận báo cáo của phân xưởng
7. Khi phân xưởng và KSCL **đánh giá khác nhau** (VD: xưởng ghi "Xử lý", KSCL cho là "Hỏng"), ai là người quyết định cuối cùng và ghi nhận ở đâu?
   → Xưởng hỏi ý kiến KSCL KSCL là người quyết định cuối.
8. Phân xưởng có được **xem báo cáo của phân xưởng khác** không? Có thông tin nào cần giới hạn người xem (VD: chỉ Ban Giám đốc)?
   → Có

## B. Sản phẩm, Mã & Danh mục

9. ⭐ Hiện có khoảng **bao nhiêu mã sản phẩm đang sản xuất**, bao nhiêu khách hàng? Mỗi tháng có khoảng bao nhiêu **sản phẩm mới**?
   → Khoảng 30, mỗi tháng có khoảng 20 - 40 sản phẩm mới
10. ⭐ Phòng NCCN hiện **đặt mã sản phẩm theo quy tắc nào**? Ví dụ `1031M` (bản vẽ `KTCN/BVCN/1031M`), `Z179-04` (HDCN `KTCN/HDCN/Z179-04`) — đây có phải là mã sản phẩm không?
    → STT	Nhóm	Quy ước	Ví dụ		
	khách hàng				
1	Khách hàng lẻ	0+ Các chữ cái viết tắt trong tên khách hàng	Khách hàng lẻ: Nguyễn Văn Anh		
		Trong đó: 0 ký tự để phân biệt khách hàng lẻ	Mã KH: 0NVA		
		*Lưu ý: Trường hợp khách hàng tên giống nhau thì bổ sung 1, 2 sau số 0	Trường hợp khách hàng giống nhau:		
			0NVA		
			01NVA		
2	Khách hàng là doanh nghiệp	1. Sử dụng tên viết tắt của công ty	1. Công ty cổ phần Cân Hà		
		2. Sử dụng tên rút gọn	Mã KH: CH		
		3. Sử dụng ký tự thương hiệu công ty	2. Công ty TNHH MTV cơ khí chính xác Đại Phú Mã KH: ĐPHU		
			3.Công ty TNHH Thắng Lợi		
			Mã KH: VICO		
					
II. CÁCH ĐẶT MÃ BẢN VẼ VÀ HDCN					
					
STT	Nhóm	Mô tả	Quy ước	Ví dụ	
1	Bản vẽ	Bản vẽ kỹ thuật	CN-BVKT-YY-Mã KHxx-Vzz	CN-BVKT-IS-WW01-V01	
			CN: Công nghệ	Bản vẽ kỹ thuật ISHIZUE của khách hàng Win Win theo bản vẽ số 01 Version 01	
			BVKT: Bản vẽ kỹ thuật		
			YY: là mã nhóm sản phẩm*		
			Mã KH: Theo quy ước 6.1		
			XX: Số thực tự bản vẽ nhận từ KH bắt đầu từ 01.		
			Vzz là phiên bản bản vẽ		
2		Bản vẽ công nghệ	CN-BVCN-YY-Mã KHxx-Vzz	CN-BVKT-IS-WW01-V01	
			BVCN: Bản vẽ kỹ thuật	Bản vẽ công nghệ ISHIZUE của khách hàng Win Win theo bản vẽ số 01	
					
3		Bản vẽ khuôn	CN-BVK-YY-Mã KHxx-Vzz	CN-BVK-IS-WW01-V01	
			BVK: Bản vẽ khuôn	Bản vẽ khuôn ISHIZUE của khách hàng Win Win theo bản vẽ số 01	
					
4		Bản vẽ mẫu	CN-BVM-YY-Mã KHxx-Vzz	CN-BVM-IS-WW01-V01	
			BVM: Bản vẽ mẫu	Bản vẽ mẫu ISHIZUE của khách hàng Win Win theo bản vẽ số 01	
					
5	Hướng dẫn công nghệ	Hướng dẫn công nghệ	HDCN-YY-Mã KHxx	HDCN-IS-WW01	
			HDCN: Hướng dẫn công nghệ	Hướng dẫn công nghệ sản phẩm ISHIZUE của khách hàng Win Win theo bản vẽ số 01	
					
6			Đối với HDCN dùng chung:	HDCN-WW(01,02,03)	
			HDCN-Mã KH (xx,yy,zz,…)	Hướng dẫn công nghệ cho các sản phẩm winwin theo các bản vẽ 01,02,03	
			Trong đó xx, yy, zz là số thứ tự các bản vẽ tương ứng với sản phẩm trong HDCN		
7		Hướng dẫn nhiệt luyện	HDNL-YY-Mã KH-XX	HDNL-IS-WW-01	
			HDNL: Hướng dẫn nhiệt luyện	Hướng dẫn nhiệt luyện sản phẩm ISHIZUE của khách hàng Win Win theo bản vẽ số 01	
(*) Mã nhóm sản phẩm được tuân theo Quy định tại 6.3					
					
III. CÁCH ĐẶT MÃ SẢN PHẨM					
					
STT	Phân loại	Mã sản phẩm	Ví dụ		
1	Bản vẽ chỉ có 1 sản phẩm	XX.YYzz	IS.WW01		
		XX là mã nhóm sản phẩm quy định tại 6.3.1	Sản phẩm Ishizue của Win win theo bản vẽ 01		
		YY là mã khách hàng quy định tại 6.1			
		zz là số thứ tự bản vẽ(*)			
					
2	Bản vẽ có nhiều hơn 1 sản phẩm	XX.YYzz.aa	BU.CH01.01		
		Trường hợp đặc tính sản phẩm là cùng 1 nhóm: XX= mã nhóm	Sản phẩm búa của cân hà theo bản vẽ 01 chi tiết số 1		
		Trường hợp đặc tính các sản phẩm thuộc nhiều nhóm:	BU.CH01.02		
		Mặc định XX = PT (phụ tùng)	Sản phẩm búa của cân hà theo bản vẽ 01 chi tiết số 1		
		aa số thì thứ tự chi tiết sản phẩm			
3	(*) Trong trường hợp bản vẽ không thay đổi hoặc chỉ thay đổi 1 số thông số nhỏ mà không làm thay đổi bản chất hay đặc tính hình học của sản phẩm thì số thứ tự bản vẽ không thay đổi.				
	Các trường hợp thay đổi phải phân loại sang sản phẩm khác do Bộ phận công nghệ chỉ định và cập nhật vào BM01				
11. ⭐ Phòng KH, kho hoặc kế toán có đang dùng **phần mềm nào** (ERP, MISA, Excel…) có sẵn mã sản phẩm không? Nếu có, nên lấy mã ở đó làm gốc?
    → Odoo community, công ty tự custom, hiện tại phần mã sản phẩm chưa làm tới, theo quy định thì khi có sản phẩm mới phòng NCCN sẽ đặt tên và mã, tên và mã này sẽ thống nhất trong toàn công ty
12. Trong tên sản phẩm, các ký hiệu như `Dw`, `M`, `H` (VD: `ISHIZUE 406Dw850`, `ALKTOP 1130M`, `ALKTOP 1130H`) có nghĩa gì? `1130M` và `1130H` là **2 sản phẩm khác nhau** hay cùng sản phẩm ở 2 trạng thái?
    → Mỗi ký hiệu có 1 ý nghĩa khác nhau, tôi cũng chưa rõ nếu cần thiết tôi sẽ bổ sung sau
13. ⭐ Mỗi sản phẩm đều **đã có folder** trên Google Drive `Hồ sơ kỹ thuật VICO / Tên KH / Tên SP` chưa? Tên folder có khớp tên sản phẩm trong báo cáo không? Khoảng bao nhiêu folder?
    → Có gần đủ, tên folder hiện không khớp với tên sản phẩm, có khoảng 1000 folder
14. Một sản phẩm có thể **đổi mác thép** hoặc đổi công nghệ đúc (LFC ↔ Alfaset) theo thời gian không?
    → có

## C. Quy trình sản xuất & Dòng chảy

15. ⭐ **Nhà máy DISA** dùng công nghệ khuôn gì (khuôn cát tươi DISA, hay công nghệ khác)? Sản phẩm của DISA có đi qua GCCK và Hoàn thiện chung với Nhà máy chính không?
    → Đúc cát sử dụng dây chuyền đồng bộ DISAMACTIC
16. ⭐ Dòng chảy của **sản phẩm Alfaset**: PX Mẫu xốp → PX Khuôn → đúc ở **Đúc 1** hay nơi khác? Đúc 1 có rót cả khuôn LFC lẫn khuôn Alfaset không?
    → Đúc 1 rót cả LFC và alphaset
17. PX Khuôn và PX Mẫu xốp có cần **báo cáo ngày** trên App không? Nếu có, họ cần ghi những thông tin gì (số lượng, lỗi mẫu/khuôn, sơn, sấy…)?
    → Tạm thời chưa
18. PX Nhiệt luyện 2 hiện không có báo cáo — có muốn **áp dụng mẫu `BM.KTCN.04.03`** cho Nhiệt luyện 2 không?
    →Tạm thời chưa
19. ⭐ Trong `BM.KTCN.04.03`, **"Số lượng đánh giá"** là số sản phẩm **mới đến xưởng trong ngày**, hay có cả sản phẩm **đánh giá lại** sau khi sửa? Một sản phẩm có thể bị đếm ở nhiều ngày không?
    → mới đến xưởng trong ngày. Một sản phẩm có thể bị đếm ở nhiều ngày không: Không
20. Sản phẩm **sau khi sửa** (hàn, mài) đi đâu: quay lại công đoạn trước, nhiệt luyện lại, hay đi tiếp? Việc này được ghi nhận ở báo cáo nào?
    → đi tiếp
21. Có công đoạn nào **thuê ngoài** (gia công cơ khí, nhiệt luyện…) không?
    → Có nếu công ty làm không kịp, chủ yếu là gia công cơ khí.
22. Có **kiểm tra cuối trước khi giao hàng** và **khiếu nại/trả hàng của khách** không? Có muốn đưa khiếu nại khách hàng vào App (để AI học từ lỗi khách phát hiện)?
    → Có kiểm tra cuối trước khi giao hàng và **khiếu nại/trả hàng của khách**. Không cần đưa vào App
23. Kết quả **phân tích hóa học** (máy quang phổ) và **cơ tính/độ cứng** được đo ở đâu, theo mẻ nấu hay theo sản phẩm, lưu dạng gì (giấy, Excel, PDF)?
    → Đo tại phòng thí nghiệm, lưu dạng giấy, 
	Máy quang phổ đo ngay lúc nấu nước thép để có mác thép chuẩn, các phép đo khác đo theo sản phẩm

## D. Báo cáo hiện có & Dữ liệu lịch sử

24. ⭐ Mã biểu mẫu `BM.KTCN.04.02` và `04.03` gợi ý còn có **`BM.KTCN.04.01`, `04.04`…** — bạn gửi giúp **danh sách đầy đủ các biểu mẫu** đang dùng (kể cả của KSCL, NCCN).
    → Hiện không có
25. Ngoài báo cáo ngày, có **báo cáo tuần/tháng** gửi Ban Giám đốc không? Mẫu như thế nào?
    → Hiện không có, nhưng cũng nên xây dựng dashboard và báo cáo tuần tháng ...
26. ⭐ **Dữ liệu lịch sử** đang nằm ở đâu: file Excel gốc trên máy/Drive, hay chỉ còn **ảnh trên Zalo**? Lưu được bao lâu? Muốn nhập lại khoảng **bao nhiêu tháng** lịch sử vào App?
    → File excel, trên drive. tôi muốn chuyển các dữ liệu hiện có thành knowledge cho AI, Những dữ liệu này có RAG được không
27. Hiện có **danh sách loại lỗi chuẩn** nào không (trong HDCN, sổ tay chất lượng…), hay mỗi xưởng tự gọi tên?
    → Hiện mỗi xưởng tự gọi tên, nhưng đưa lên phần mềm cần quản lý thống nhất, có mã, tên thống nhất

## E. Xử lý lỗi, Họp Công nghệ & Cải tiến

28. Trung bình mỗi ngày có khoảng **bao nhiêu sản phẩm/loại lỗi** được đưa ra họp Công nghệ?
    → khoảng 5 - 10
29. Sau khi cuộc họp phê duyệt phương án, phương án được **truyền xuống xưởng bằng cách nào** (Zalo, văn bản, sửa HDCN)? Có **biên bản họp** không, ai ghi?
    → Zalo + văn bản + sửa HDCN nếu cần, không có biên bản họp
30. Khi một phương án thay đổi công nghệ thành công, **HDCN có được ban hành lại** (tăng "Lần ban hành") không? Ai làm, mất bao lâu?
    → Có ban hành lại, NV chuyên trách từ sản phẩm phòng NCCN làm, làm mất khoảng 1h
31. Phòng NCCN thường chạy **cùng lúc bao nhiêu dự án cải tiến**, mỗi dự án kéo dài bao lâu? Kết luận dự án hiện được lưu ở đâu?
    → khoảng 1 - 3 dự án, mỗi dự án thường khoảng 3 - 10 ngày
32. Trong dự án cải tiến, ngoài **áp suất** còn thay đổi/theo dõi **thông số nào khác** (loại sơn, độ Baume, số lớp sơn, kết cấu thùng, hệ thống rót, nhiệt độ rót, tốc độ rót, cỡ hạt cát…)?
    → Loại sơn, độ Baume, số lớp sơn, kết cấu thùng, hệ thống rót, nhiệt độ rót, tốc độ rót, cỡ hạt cát… Các thông số này đều có nhưng ghi chép tay.
33. Các cuộc hội thoại **ChatGPT Project** cũ của phòng NCCN có giá trị không? Có muốn **xuất ra và nạp vào Knowledge Base** của App không?
    → Có
34. Bạn có thể cho **1–2 ví dụ cụ thể** về lần ChatGPT của Chủ tịch và của nhân viên **đưa ra kết luận khác nhau**? (để thiết kế tính năng đối chiếu giả thuyết cho đúng)
    → Tạm để lại

## F. Chủ tịch & Ban Giám đốc

35. Chủ tịch muốn **nhận thông báo gì** trên điện thoại (mọi lỗi, chỉ lỗi Hỏng, chỉ lỗi mới, tóm tắt cuối ngày)? Qua App hay vẫn qua Zalo?
    → mọi lỗi, Zalo
36. Chủ tịch muốn xem **những con số nào** đầu tiên khi mở App (tỷ lệ hỏng theo xưởng, top lỗi, xu hướng…)?
    → tỷ lệ hỏng theo xưởng

## G. Hạ tầng, IT & Ngân sách

37. ⭐ **Ai sẽ lập trình và bảo trì** phần mềm: lập trình viên nội bộ, thuê ngoài, hay bạn làm cùng AI agent? Sau khi bàn giao, ai sửa lỗi/thêm tính năng?
    → tôi àm cùng AI agent, tôi sẽ chạy thử trên tài khoản google drive của tôi, sau khi ổn sẽ bàn giao
38. ⭐ Công ty đã có **VPS / tên miền** chưa? Có giới hạn ngân sách hàng tháng cho VPS và API AI không?
    → Đã có, không giới hạn ngân sách
39. ⭐ Google Workspace của công ty là **gói nào**? Bạn có quyền **quản trị (admin)** không? Folder `Hồ sơ kỹ thuật VICO` đang nằm trong **My Drive của ai** hay trong Shared Drive?
    → Gói Pro. Tôi không có quyền admin, nhưng nếu cầu có thể có. Hồ sơ kỹ thuật VICO đang nằm trong drive chung
40. ThingsBoard đang chạy **trên máy chủ nội bộ hay cloud**? Có cấp được **tài khoản/API** cho App không? Những thiết bị nào đang gửi dữ liệu?
    → Cloud, có nhé, hiện tại đang có hệ thống lò nhiệt luyện, máy chân không,...
41. **Wi-Fi** có phủ đến khu rót, nhiệt luyện, GCCK, Hoàn thiện không, hay phải dùng 4G?
    → có nhé
42. Đăng nhập App: dùng **tài khoản + mật khẩu riêng**, **số điện thoại**, hay **tài khoản Google công ty**? Công nhân có email công ty không?
    → tài khoản Google công ty. Có nhé

## H. Mục tiêu & Ưu tiên

43. ⭐ Nếu chỉ được giải quyết **1 việc** trong 2 tháng đầu, việc gì gây đau đầu nhất hiện nay?
    → Thông suốt báo cáo phân xưởng đến Google drive,
44. ⭐ Sau 3 tháng, **điều gì xảy ra** thì bạn và Chủ tịch coi dự án là thành công?
    → Có thể áp dụng AI để hỏi các vấn đề sự cố dưới xưởng, kiểm thử tự động lưu knowledge và database
45. Có **mốc thời gian** nào bắt buộc (VD: kịp trước một đợt đánh giá khách hàng, ISO…)?
    → Ko nhé
46. Nên **thí điểm ở phân xưởng nào** trước? Phân xưởng nào sẵn sàng nhất?
    → Hoàn thiện

---

# PHẦN II — PHỎNG VẤN VÒNG 2 (CHI TIẾT NGHIỆP VỤ & THAO TÁC TRƯỚC KHI CODE)

> **Cập nhật ngày 2026-10-25:** Bộ câu hỏi này được rút ra sau khi soi chi tiết từng ô số liệu trong 4 bảng báo cáo ngày `23/10/2026` (`Đúc 1`, `Nhiệt luyện 1`, `GCCK`, `Hoàn thiện`) và hơn 140 ảnh chụp lỗi thực tế trong `du_lieu_vico/`.
> **Ký hiệu:** ⭐ = Cần chốt trước khi code Giai đoạn 1 (Tuần 1–4: Danh mục chuẩn + Báo cáo `BM.KTCN.04.03` cho PX Hoàn thiện).

## I. Dòng chảy sản phẩm thực tế & Tránh trùng lặp số liệu giữa các xưởng

47. ⭐ **Thứ tự đi qua các phân xưởng tại Nhà máy chính:**
    Đối chiếu báo cáo ngày `23/10/2026`, cùng mã `ALKTOP 1950H` (18 cái) xuất hiện lỗi `"Rỗ miệng gia công"` ở **cả PX GCCK** (Xử lý: 9/18) **lẫn PX Hoàn thiện** (Xử lý: 14/18); còn PX Nhiệt luyện 1 ghi ở cột Ghi chú là `"Công đoạn sau đúc"`.
    Vậy thứ tự đường đi chuẩn của phôi ở Nhà máy chính là gì (VD: *Đúc 1 → Làm sạch/Bắn bi/Cắt đậu (thuộc xưởng nào?) → Nhiệt luyện 1 → GCCK → Hoàn thiện → Bao gói*)? Có dòng sản phẩm nào đi khác thứ tự này (VD bỏ qua GCCK hoặc Hoàn thiện làm 2 lần trước & sau GCCK) không?
    → 

48. ⭐ **Ai thực sự sửa lỗi `"Rỗ miệng gia công"` và đường đi sau khi hàn:**
    Khi PX GCCK tiện/phay làm lộ vết rỗ và ghi nhận `Xử lý: Rỗ miệng gia công`, PX GCCK chỉ đánh dấu chuyển sang **PX Hoàn thiện hàn đắp**, hay GCCK tự xử lý? Sau khi PX Hoàn thiện hàn đắp lên **bề mặt đã gia công**, sản phẩm có phải **quay lại GCCK tiện lại mặt đó** không (nếu có quay lại, GCCK có đếm lại vào `Số lượng đánh giá` không)?
    → Đúc 1 → Làm sạch/Bắn bi/Cắt đậu ( thuộc Nhiệt luyện 1) → Nhiệt luyện 1 → GCCK → Hoàn thiện → Bao gói (thuộc Hoàn thiện)*
	PX GCCK chỉ đánh dấu chuyển sang **PX Hoàn thiện hàn đắp**, sau khi đắt lên sẽ mài phẳng mà không gia công

49. ⭐ **Cách tính "Tỷ lệ hỏng theo xưởng" cho Chủ tịch (làm rõ Câu 36):**
    Vì cùng 1 lô hàng đi qua nhiều xưởng có thể vừa bị báo lỗi ở GCCK, vừa bị báo lỗi ở Hoàn thiện:
    - (a) Trên Dashboard Chủ tịch, tỷ lệ lỗi/hỏng được tính **tách riêng theo từng phân xưởng** (không cộng gộp số lỗi của GCCK + Hoàn thiện), đúng không?
    - (b) Chủ tịch muốn nhìn tách biệt cả **2 tỷ lệ**: `% Hỏng (phế phẩm hủy bỏ)` và `% Xử lý (phải hàn/mài sửa lại)`, hay gộp chung?
    → a/ Đúng
	b/ tách riêng

## J. Công thức tính toán & Chi tiết biểu mẫu `BM.KTCN.04.03` (Thí điểm PX Hoàn thiện)

50. ⭐ **Công thức tự động tính `SL Đạt` khi 1 sản phẩm có nhiều dòng lỗi (phát hiện từ mã `ALKTOP 1342M` của PX Hoàn thiện):**
    Trong báo cáo PX Hoàn thiện ngày `23/10/2026`, mã `ALKTOP 1342M` có `SL Đánh giá = 15` và 3 dòng lỗi:
    - Dòng 1 (`Rỗ miệng gia công`): Đạt `6` (`41%`) | Xử lý `8` (`53%`) | Hỏng `1` (`6%` - `Rỗ xuyên cánh`) → `6 + 8 + 1 = 15`.
    - Dòng 2 (`Bề mặt rỗ...`): Đạt `8` (`54%`) | Xử lý `6` (`40%`) | Hỏng trống → **`8 + 6 = 14`** (đã trừ đi `1` cái Hỏng ở dòng 1, và `% Đạt = 100% - 40% - 6% = 54%`).
    - Dòng 3 (`Đùn thép...`): Đạt `5` (`34%`) | Xử lý `9` (`60%`) | Hỏng trống → **`5 + 9 = 14`** (cũng trừ đi `1` cái Hỏng ở dòng 1).
    Khi nhập trên App: người lập chỉ cần nhập **`SL Đánh giá`**, **`SL Xử lý`**, **`SL Hỏng`**, rồi App **tự tính `SL Đạt` và `%` theo đúng quy tắc trừ tổng SL Hỏng như trên** (cho phép sửa tay nếu cần), hay công thức chuẩn của NCCN khác?
    → App **tự tính `SL Đạt` và `%` theo đúng quy tắc trừ tổng SL Hỏng như trên** (cho phép sửa tay nếu cần)

51. ⭐ **Hai cột tên lỗi (`Tình trạng lỗi` ở mục Xử lý vs `Tình trạng hỏng` ở mục Hỏng) trên cùng 1 dòng:**
    Thực tế có dòng vừa có hàng sửa, vừa có hàng hủy với **2 tên lỗi khác nhau** (VD: GCCK dòng 7 `ALKTOP 1130 H`: Xử lý 5 cái `"Rỗ miệng gia công"`, Hỏng 3 cái `"Rỗ khí"`; Hoàn thiện dòng 2: Xử lý `"Rỗ miệng gia công"`, Hỏng `"Rỗ xuyên cánh"`).
    Trên App, cả 2 ô này cùng chọn từ **1 Danh mục Loại lỗi chuẩn dùng chung**, hay tách danh mục riêng?
    → Lấy từ 1 danh mục chung

52. ⭐ **Các trường bổ sung (`Hình thức xử lý`, `Vị trí lỗi`) và bố cục ảnh xuất gửi Zalo:**
    Trong ảnh mẫu Excel `BM.KTCN.04.03` hiện tại chỉ có 1 cột **`Ghi chú`** ở cuối, chưa có cột riêng cho `Hình thức xử lý` (*Xưởng tự xử lý / Đề nghị NCCN*) và `Vị trí lỗi`.
    - (a) Trên màn hình nhập App, ta vẫn có ô chọn `Hình thức xử lý` và `Vị trí lỗi` để lọc đưa vào Họp Công nghệ chứ?
    - (b) Khi bấm **`[📸 Xuất ảnh báo cáo]`** để gửi Zalo, bạn muốn bảng ảnh xuất ra **giữ y hệt số cột của mẫu Excel cũ** (gộp thông tin cần thiết vào cột `Ghi chú`), hay thêm cột mới lên ảnh?
    → a Đồng ý
	b giữ y hệt số cột của mẫu Excel cũ

53. ⭐ **Sản phẩm Đạt 100% (không có lỗi, không có hỏng) có đưa vào báo cáo ngày không?**
    Nếu trong ca PX Hoàn thiện hoặc GCCK làm xong 1 mã sản phẩm (VD 20 cái) và **Đạt cả 20 cái (0 Xử lý, 0 Hỏng)**, xưởng **có nhập dòng sản phẩm đó vào `BM.KTCN.04.03` không**, hay chỉ những mã có lỗi mới báo cáo? *(Lưu ý: câu này quyết định mẫu số `Tổng SL Đánh giá` khi tính % hỏng toàn phân xưởng!)*
    → Đạt cả 20 cái (0 Xử lý, 0 Hỏng)

## K. Xử lý chùm ảnh lỗi từ Zalo (Thực tế 126 ảnh/ngày ở PX Hoàn thiện)

54. ⭐ **Cách ghép hàng chục ảnh Zalo vào sản phẩm trên App sao cho nhanh nhất:**
    Trong thư mục mẫu `06_PX_Hoan_Thien`, chỉ 1 ngày báo cáo có tới **126 ảnh chụp cận cảnh vết lỗi** gửi thành 7 đợt liên tiếp sau bảng Excel, không có tên mã trên file ảnh.
    - (a) Hiện tại khi công nhân/quản đốc gửi ảnh trên Zalo, họ phân biệt **chùm ảnh nào của mã sản phẩm nào** bằng cách nào (nhắn tên SP xen giữa từng chùm ảnh, hay gửi gộp)?
    - (b) Khi dán (`Ctrl+V` / kéo-thả nhiều ảnh cùng lúc) vào App để đẩy lên Drive `Tên KH / Tên SP / Ảnh lỗi`: chỉ cần gắn chùm ảnh theo **từng Sản phẩm** trong báo cáo là đủ, hay bắt buộc người nhập phải phân loại từng ảnh vào đúng **từng dòng lỗi con** (`Rỗ miệng` riêng, `Đùn thép` riêng, `Cong cánh` riêng)?
    → a Hiện gửi gộp, NV nhìn ảnh biết sản phẩm nào theo thói quen và đối chiếu với báo cáo, có thể đưa ra cách làm phù hợp đơn giản tiện dụng cho người báo cáo nhưng cũng đầy đủ thông tin cho app
	b từng dòng lỗi con

55. ⭐ **Cách gửi ảnh lên nhóm Zalo Chủ tịch sau khi có App:**
    Khi App đã xuất ra **1 ảnh bảng báo cáo tổng hợp** + lưu toàn bộ 126 ảnh gốc vào đúng folder Drive (kèm link bấm vào xem ngay album từng mã trên điện thoại), khi chia sẻ thủ công vào nhóm Zalo có Chủ tịch, xưởng chỉ gửi **Ảnh bảng báo cáo + Link xem ảnh** (hoặc vài ảnh đại diện), hay Chủ tịch vẫn muốn xổ toàn bộ hàng chục ảnh trực tiếp vào luồng chat Zalo như hiện nay?
    → Ảnh bảng báo cáo + Link xem ảnh** (hoặc vài ảnh đại diện)

## L. Chi tiết biểu mẫu Đúc `BM.KTCN.04.02` (Đúc 1 & Đúc 2 DISA)

56. **Quy ước cột `Số lượng đúc` (`22x4`, `7x12`, `4hx1`, `1hx1`):**
    - Ký hiệu này có phải là **`[Số hòm/thùng] x [Số vật đúc/hòm]`** (chữ `h` trong `4hx1` = hòm; tổng `22x4 = 88` chi tiết) không?
    - Có cần App tự nhân ra **tổng số chi tiết đúc** (VD `88`) để thống kê sản lượng đúc theo mã SP không?
    → số chùm * số cái(1 chùm)
	App tự nhân ra **tổng số chi tiết đúc**

57. **Cột `Mác Thép` trên báo cáo Đúc (`04.02`) khác với các xưởng sau (`04.03`):**
    Trên báo cáo Đúc 1, cột `Mác Thép` hiện cả dải thành phần hóa học dài (`C0.14÷0.16 Si0.55÷0.7... (%C trước khi rót 0.08-0.12)`), còn sang Nhiệt luyện/GCCK/Hoàn thiện thì hiện tên gọn (`SCW410`, `SCW480`).
    Trong Danh mục Sản phẩm chuẩn, ta lưu **cả 2 ô**: `Mác thép danh định` (hiện ở `04.03`) và `Yêu cầu thành phần hóa học khi nấu/rót` (tự điền vào `04.02`), đúng không?
    → Chỉ lưu 1 ô mác thép, ô này sẽ xuyên suốt từ lúc nhập đơn hàng, tạo mã, mác thép yêu cầu, khách hàng, sau này trong các báo cáo của phân xưởng chỉ cần chọn sản phẩm (Chỉ hiện những sản phẩm đang sản xuất) các dữ liệu liên quan sẽ tự điền vào
58. **Điểm khác biệt trên báo cáo `BM.KTCN.04.02` của PX Đúc 2 (Nhà máy DISA):**
    Dây chuyền DISAMATIC đúc khuôn cát tươi không hút chân không thùng như LFC. Vậy báo cáo Đúc 2 bỏ trống cột `Áp suất` hay thay bằng thông số nào khác (VD độ ẩm cát, độ bền nén, tốc độ dây chuyền)? *(Nếu tiện, bạn bỏ giúp 1 ảnh báo cáo mẫu của Đúc 2 vào `du_lieu_vico/01_Bao_Cao_Mau_Cac_Don_Vi/03_PX_Duc/`).*
    → DISAMACTIC hiện tại chưa có báo cáo nên tạm thời bỏ báo cáo chất lượng của đơn vị này

## M. Họp Công nghệ 15h–17h, Khóa số liệu & Đánh giá hiệu quả Cải tiến

59. **Lệch giờ giữa Họp Công nghệ (15h–17h) và Giờ lập báo cáo ca ngày (~16h):**
    Ca ngày làm 7h–17h, lập báo cáo trước khi hết ca 1 tiếng (~16h), trong khi cuộc họp bắt đầu lúc 15h. Vậy cuộc họp 15h–17h hôm nay chủ yếu duyệt **báo cáo chiều hôm qua + báo cáo ca đêm Đúc 1 sáng nay**, hay các xưởng phải nhập tạm/chốt số liệu trước **14h30–15h00** để kịp họp ngay trong ngày?
    → báo cáo chiều hôm qua + báo cáo ca đêm Đúc 1 sáng nay, và các lỗi cần được nghiên cứu cùng AI để tăng cường chất lượng cuộc họp

60. ⭐ **Quyền sửa báo cáo sau khi đã gửi:**
    Sau khi xưởng đã bấm Lưu/Xuất báo cáo ngày, nếu phát hiện gõ nhầm số lượng thì **người lập của xưởng được tự sửa trong vòng 24h** (App ghi lại lịch sử sửa `audit_log`), hay sau khi gửi / sau khi họp 15h là khóa cứng phải nhờ NCCN mở khóa?
    → người lập của xưởng được tự sửa trong vòng 24h

61. **Cách nhận biết phôi đúc "Trước cải tiến" và "Sau cải tiến" khi chưa quản lý theo lô:**
    Trung bình từ lúc Đúc 1 rót đến lúc hàng tới PX Hoàn thiện mất khoảng **mấy ngày**? Khi NCCN áp dụng thay đổi công nghệ đúc từ ngày `D`, làm sao xưởng sau và NCCN phân biệt được sản phẩm đang mài ở Hoàn thiện là hàng đúc **trước ngày `D`** hay **sau ngày `D`** (nhìn ký hiệu đúc nổi trên phôi như `S`, `S8`, `11S`, đánh dấu sơn, hay ước tính theo độ trễ ngày sản xuất)?
    → khoảng 5 ngày, Hiện tại việc phân biệt vẫn diễn ra cảm tính theo mỗi đợt sản phẩm gửi sang, chỉ những sản phẩm theo dự án cải tiến thì phòng NCCN sẽ cử nhân viên để theo và đánh giá sản phẩm

## N. Google Drive, Dữ liệu lịch sử & Phân quyền tài khoản

62. ⭐ **Cấu trúc thư mục con bên trong 1 folder Sản phẩm trên Google Drive `Hồ sơ kỹ thuật VICO`:**
    Hiện tại bên trong 1 folder sản phẩm (`Hồ sơ kỹ thuật VICO / Tên KH / Tên SP`), phòng NCCN đã có quy ước chia thư mục con cố định nào chưa (VD: `01_Ban_Ve`, `02_HDCN`, `03_Anh_Loi`...), hay để chung các file ở ngoài? Khi App tự động đẩy ảnh lỗi lên, tạo thư mục con `Ảnh lỗi / YYYY-MM-DD_TenXuong` bên trong folder SP đó có hợp lý với cách làm hiện tại của NCCN không?
    → Có quy ước HDCN (Chứa những file thiết kế công nghệ, HDCN, ảnh công nghệ), Hợp đồng ()

63. **Cách lưu file Excel báo cáo ngày cũ trên Drive:**
    Các file Excel báo cáo cũ trên Drive đang lưu theo cấu trúc nào: **mỗi ngày 1 file rời**, **mỗi tháng 1 file (nhiều sheet ngày)**, hay **1 file nối dài cả năm**? Bạn dự kiến nạp khoảng bao nhiêu tháng dữ liệu cũ vào App?
    → mỗi tháng 1 file (nhiều sheet ngày) Hiện tại dữ liệu của tôi cũng chưa thống nhất, có nhiều dữ liệu lẻ, tôi cũng cần tư vấn những dữ liệu cần thiết để làm knowledge base hiệu quả

64. ⭐ **Làm rõ Câu 8 (Phân quyền xem) & Cách dùng tài khoản tại máy tính xưởng:**
    - (a) Các phân xưởng **được xem** báo cáo ngày của các phân xưởng khác để nắm tình hình chung, đúng không?
    - (b) Có phần nào trên App **cần ẩn đối với tài khoản Phân xưởng** (chỉ NCCN và Ban Giám đốc được xem, VD: Phòng Chat AI nội bộ, tài liệu bản vẽ/HDCN gốc, hay cho xem hết)?
    - (c) Trên máy tính chung của mỗi phân xưởng, xưởng đăng nhập bằng **1 email Google chung của phân xưởng** (VD `hoanthien@vico...`) hay mỗi quản đốc/nhân viên đăng nhập bằng email cá nhân của mình?
    → a, đúng, phân quyền nên có phần cài đặt quản lý riêng
	b Phòng Chat AI nội bộ
	c 1 email Google chung của phân xưởng
	

