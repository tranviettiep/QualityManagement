# Kế hoạch Ngày 1: Dựng nền móng QA cho VICO QMS

Repo: `F:\Projects\QualityManagement`. Mình đã đọc nhanh (chỉ đọc, chưa sửa gì) các file `docker-compose.yml`, `entrypoint.sh`, các Dockerfile, `security.py`, `config.py`, `tests/conftest.py`, `routers/auth.py` và thống kê các router.

## A. Phát hiện khi đọc code (ảnh hưởng tới thiết kế)

| # | Phát hiện | Hệ quả |
| :--- | :--- | :--- |
| 1 | Phân quyền dùng **ma trận role × permission lưu trong DB** (`RolePermission`). Giá trị mặc định nằm ở `PERMISSION_DEFINITIONS` trong [security.py](file:///F:/Projects/QualityManagement/backend/app/security.py), kiểm tra qua `require_permission(...)`. ADMIN sửa được ma trận này ngay trên giao diện. | Oracle chia làm 2 lớp: **(a) role → permission** đối chiếu với tài liệu `LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md` (nguồn do người viết, độc lập với code); **(b) endpoint → permission (+ phạm vi phân xưởng)**, AI soạn nháp, bạn duyệt. Test luôn chạy trên ma trận mặc định vừa seed. |
| 2 | Có `POST /api/auth/dev-login` chỉ cần email, bật bằng `enable_dev_auth` (mặc định `True`). `app_secret_key` cũng có giá trị mặc định ghi cứng trong code. | Thuận tiện cho QA: đăng nhập 7 role không cần mật khẩu. ⚠️ **Nghi vấn Critical:** nếu môi trường thật không đặt lại hai biến này trong `.env`, bất kỳ ai cũng đăng nhập được thành ADMIN chỉ bằng email. Cần bạn kiểm tra `.env` của bản triển khai thật. |
| 3 | Một số router dùng `get_current_user` nhiều hơn `require_permission`: `reports_bm0403` (12 route, 2 dùng permission), `reports_bm0402` (11/5), `materials` (11/7). | Đây là **các điểm nghi IDOR / thiếu kiểm quyền cần soi đầu tiên**. Mới là nghi vấn, chưa kết luận là lỗi. |
| 4 | Frontend container chạy `npm run dev` (có hot reload); backend chạy `uvicorn` không `--reload`. | Stack QA chạy frontend bằng `vite build` + `vite preview`. |
| 5 | `ai_gateway_service` gọi thẳng OpenAI/Gemini qua `httpx`, lấy key từ settings hoặc biến môi trường. | Stack QA **không cấp API key**. Các chức năng AI phải báo lỗi êm, không crash; trường hợp này sẽ được thêm vào kịch bản test. |
| 6 | `conftest.py` hiện có dùng `create_all`, không chạy Alembic, và dùng chung container DB dev (5433). | Bộ pytest cũ không phát hiện được lệch giữa migration và model. Stack QA sẽ chạy `alembic upgrade head` thật. |

## B. Các bước Ngày 1 (mỗi bước có tiêu chí kiểm tra)

**Bước 0. Baseline Git** *(sửa 1 file đang có)*
- Thêm `Năm 2026/` vào `.gitignore`. Rà danh sách file sắp commit để chắc không lọt `.env`, credentials hay dữ liệu thật.
- Commit đầu tiên và gắn tag `qa-baseline`. Tạo nhánh `qa/ai-fix`.
- → Kiểm tra: `git status` sạch; `git ls-files | Select-String "\.env$|Năm 2026|du_lieu_vico"` không ra kết quả nào.

**Bước 1. Stack QA cô lập: `docker-compose.qa.yml`** *(file mới, không chạm compose dev)*
- Project `qms-qa`, khai báo độc lập, **không kế thừa** `.env` hay `container_name` của bản dev.
  - `db-qa`: pgvector:pg16, cổng **5434**, volume `qms_qa_pgdata`.
  - `backend-qa`: build như bản dev, cổng **8001**, `DATABASE_URL=.../qms_test`, `ENABLE_DEV_AUTH=true`, không có API key AI, sandbox `drive_sandbox_qa/`.
  - `frontend-qa`: chạy lệnh `npm run build && vite preview --port 4173`, `VITE_API_BASE_URL=http://localhost:8001`.
- → Kiểm tra: `http://localhost:4173` đăng nhập được; stack dev ở 5173/8000/5433 vẫn chạy bình thường, dữ liệu không đổi.

**Bước 2. Reset DB an toàn: `qa/scripts/build_template.py` và `qa/scripts/reset_db.py`** *(file mới)*
- `build_template`: tạo DB `qms_test_tpl`, bật `CREATE EXTENSION vector`, chạy `alembic upgrade head`, gọi `seed_master_data` (sẵn 7 tài khoản persona), tạo bảng `_qa_sentinel(env='TEST')`.
- `reset_db`: **từ chối chạy** nếu URL không phải cổng 5434 hoặc tên DB không chứa `qms_test`, hoặc template thiếu sentinel. Nếu hợp lệ: ngắt các kết nối, drop rồi tạo lại `qms_test` từ template, xóa sạch `drive_sandbox_qa/`.
- → Kiểm tra (G3):
  - Trỏ sang `localhost:5433/vico_qms` thì script thoát với mã ≠ 0.
  - Reset 3 lần, hash bản `pg_dump` giống hệt nhau.
  - Mỗi lần reset dưới 5 giây.

**Bước 3. Chống chạy trên build cũ: `qa/scripts/qa_up.ps1`** *(file mới, không sửa code app)*
- Từ chối chạy nếu `git status --porcelain` còn thay đổi chưa commit.
- Ép build lại (`--build`), ghi `git rev-parse HEAD` vào `qa/.last_build_sha`.
- Gate sẽ so file này với HEAD trước mỗi lượt test.
- → Kiểm tra: sửa 1 file mà không commit thì `qa_up` từ chối chạy.

**Bước 4. Nháp oracle: `qa/policy/`** *(file mới, cần bạn duyệt)*
- `role_permissions.yaml`: AI trích **từ tài liệu `LUU_DO_ROLE...md` (Phần III)**, không trích từ code, rồi tự sinh bảng chênh lệch so với `PERMISSION_DEFINITIONS`. Mỗi chỗ lệch là một nghi vấn để bạn phán.
- `endpoints.yaml`: lấy từ `/openapi.json` (khoảng 190 route). Mỗi route ghi permission yêu cầu và phạm vi (`all` / `own_workshop`). AI soạn nháp; bạn chỉ cần duyệt các nhóm nhạy cảm (duyệt, xóa, sửa, phân quyền).
- `fsm.yaml`: luồng trạng thái các phiếu. **Riêng Phiếu bổ sung lương khoán có cạnh trả về**; không luồng nào có ủy quyền.
- → Kiểm tra: bạn ký duyệt; Gate ghi lại sha256 của các file này.

**Bước 5. Sinh test ma trận phân quyền: `qa/rbac/gen_tests.py` → `qa/rbac/test_matrix_generated.py`** *(file mới)*
- Dùng pytest + httpx gọi `localhost:8001`. Mỗi role đăng nhập qua `dev-login`, kỳ vọng 2xx hoặc 403 theo policy, **mặc định là DENY**.
- Thêm các ca đặc thù: role không phải ADMIN sửa ma trận RBAC; phân xưởng A đọc/sửa báo cáo của phân xưởng B; thao tác sai trạng thái trong luồng lương khoán.
- → Kiểm tra: chạy được toàn bộ; mỗi test đỏ là **một nghi vấn đưa vào `BUGS.md`**. Ngày 1 **chưa sửa bất kỳ lỗi nào**.

## C. Phạm vi KHÔNG làm trong Ngày 1
- Không sửa code app (`backend/app`, `frontend/src`).
- Không chạm compose, dữ liệu và container dev.
- Chưa dựng Playwright, script audit và Fixer; các phần này để Ngày 2.

## D. Cần bạn quyết
1. Đồng ý **commit baseline toàn bộ thư mục hiện tại** (bao gồm `docs/`, các file `.md` kế hoạch, `.agents/`) sau khi đã ignore `Năm 2026/`?
2. Đặt thư mục QA tại `F:\Projects\QualityManagement\qa\` (nằm trong repo) và script audit tại `F:\qa-gate\` (ngoài repo, dùng cho Ngày 2)?
