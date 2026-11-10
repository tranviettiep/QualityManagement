# Báo Cáo Lỗi Phát Hiện Từ Bộ Kiểm Thử Ma Trận RBAC, IDOR & FSM (Ngày 1)

> Bản sao đồng bộ của [`BUGS.md`](file:///f:/Projects/QualityManagement/BUGS.md) ở thư mục gốc. Xem chi tiết đầy đủ tại [`/BUGS.md`](file:///f:/Projects/QualityManagement/BUGS.md).

- **Tổng số test đã chạy:** `1.315` (1.302 ca ma trận 7 Role × 186 Endpoint xác thực + 1 ca kiểm toán đầy đủ OpenAPI Default-DENY + 6 ca leo thang đặc quyền `/api/rbac/matrix` + 5 ca IDOR chéo xưởng + 1 kịch bản 12 bước FSM `PieceworkClaimSheet`).
- **Kết quả:** `1.255 PASSED`, `60 FAILED` (gom thành 7 nhóm lỗi gốc `BUG-01` .. `BUG-07` trong [`BUGS.md`](file:///f:/Projects/QualityManagement/BUGS.md)).
