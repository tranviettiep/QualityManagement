# Nút "Lấy từ phiếu trước" cho báo cáo BM.KTCN.04.03

Trạng thái: ĐÃ DUYỆT và đã làm (22/12/2026)

## Mục đích
Công việc mỗi ngày của xưởng gần giống nhau, nhưng phiếu mới luôn trống nên người lập phải chọn lại từng sản phẩm.
Nút này đưa danh sách sản phẩm của phiếu trước vào phiếu hôm nay để chỉ còn nhập số và sửa chút ít.

## Phạm vi
- Làm: PX Nhiệt luyện 1, GCCK, Hoàn thiện (mọi xưởng dùng BM.KTCN.04.03).
- Không làm: Đúc 1 (BM.KTCN.04.02) vì đã nạp được từ Kế hoạch đúc; tự điền không cần bấm; chép số liệu.
- Điều phải tránh: số hôm trước lọt vào báo cáo hôm nay mà không ai nhập.

## Các phương án đã xem xét
- A. Tự điền khi mở phiếu: nhanh nhất, nhưng ngày đổi mã phải bỏ danh sách cũ.
- **B. Nút bấm: người dùng chọn.** Chủ động, ít rủi ro; đổi lại phải nhớ bấm.
- C. Danh sách mã cố định theo xưởng: phải có người cập nhật liên tục.

## Hành vi
1. Nút "Lấy từ phiếu trước" nằm cạnh "Thêm sản phẩm"; phiếu trống thì nút nổi bật để dễ thấy.
   Chỉ hiện khi phiếu còn sửa được.
2. Chọn phiếu nguồn: cùng xưởng, cùng ca, ngày gần nhất trước ngày đang lập.
   Không có phiếu cùng ca thì lấy phiếu gần nhất của xưởng ở ca khác và ghi rõ ca đó.
   Không có phiếu nào thì báo "Chưa có phiếu trước".
3. Bấm nút mở bảng chọn, tích sẵn tất cả sản phẩm. Sản phẩm ngừng sản xuất bị khóa, không chọn được (giống nút "Thêm sản phẩm");
   sản phẩm đã có trong phiếu hôm nay bị khóa, ghi "Đã có". Một mã lặp nhiều dòng chỉ hiện một lần.
4. Bấm "Thêm N sản phẩm": thêm vào cuối phiếu, không xóa dòng đã nhập.
   Riêng dòng trống mặc định chưa sửa gì thì được thay thế. Chưa lưu vào hệ thống cho tới khi bấm Lưu.

| Dữ liệu | Xử lý |
|---|---|
| Sản phẩm, thứ tự | Mang sang |
| SL đánh giá | Để trống, hiện mờ "trước: 40" |
| Loại lỗi + Xử lý/Hỏng | Thành nút gợi ý, bấm để tạo dòng lỗi rồi gõ số |
| SL lỗi, "Đạt 100%", ghi chú, ảnh | Không mang sang |
| Tên người lập | Không đổi |

5. SL đánh giá trống thì không cho lưu, báo rõ sản phẩm nào và đưa con trỏ tới ô đó.
   Có nút "Bỏ các dòng chưa nhập"; dòng đã có lỗi, ghi chú hoặc ảnh không bị bỏ.
6. Nút "Thêm sản phẩm" cũng để SL đánh giá trống thay cho số 10 mặc định hiện nay.

Giữ nguyên quy tắc đang có: đã nhập SL đánh giá mà không có lỗi thì lưu là Đạt 100%.

## Kỹ thuật
- Backend: thêm `GET /api/reports/bm0403/previous-template` (workshop_unit_id, report_date, shift_code),
  khai báo TRƯỚC route `/bm0403/{report_id}`. Chỉ đọc, dùng `resolve_report_view_workshop_scope`.
  Trả ngày, ca, danh sách sản phẩm, SL trước, các loại lỗi; không trả ảnh.
- Frontend: sửa `BM0403ReportWorkspace.tsx`; bảng chọn và hàm gộp dòng tách sang file riêng để test được.
  Kết quả trả về sau khi đã đổi ngày/ca/xưởng thì bỏ qua.
- Không đổi database, không migration, không đổi API lưu.

## Kiểm thử
- Backend: đúng ca; bỏ qua ngày nghỉ; dùng ca khác khi thiếu; không lấy phiếu cùng ngày hoặc sau đó;
  chưa có phiếu; xưởng khác bị từ chối.
- Frontend: không chép số; không trùng mã; giữ dòng đã nhập; chặn lưu khi trống SL; bỏ dòng chưa nhập.
- Chạy thật trên cả máy tính và điện thoại.
