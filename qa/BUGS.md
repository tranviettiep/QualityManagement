# Báo Cáo Lỗi Phát Hiện Từ Bộ Kiểm Thử Ma Trận RBAC, IDOR & FSM (Ngày 1)

- **Ngày thực hiện:** `2026-11-10`
- **Nhánh kiểm thử:** `qa/ai-fix` (Baseline tag: `qa-baseline`)
- **Môi trường đích:** Stack QA cô lập (`http://localhost:8001` / DB `localhost:5434/qms_test`)
- **Bộ sinh kiểm thử:** [`qa/rbac/gen_tests.py`](file:///f:/Projects/QualityManagement/qa/rbac/gen_tests.py) → [`qa/rbac/test_matrix_generated.py`](file:///f:/Projects/QualityManagement/qa/rbac/test_matrix_generated.py)
- **Nguồn Policy Oracle:** [`qa/policy/role_permissions.yaml`](file:///f:/Projects/QualityManagement/qa/policy/role_permissions.yaml), [`qa/policy/endpoints.yaml`](file:///f:/Projects/QualityManagement/qa/policy/endpoints.yaml), [`qa/policy/fsm.yaml`](file:///f:/Projects/QualityManagement/qa/policy/fsm.yaml)
- **Tổng kết chạy toàn bộ Suite (`1.315` tests RBAC/IDOR/FSM + `9` tests Smoke/E2E 7 Role):**
  - **Trước khi vá (Ngày 1 & D2A):** `1.255` passed, `60` failed (RBAC/IDOR/FSM) + `6` passed, `3` failed (Smoke/E2E) — gom thành **7 nhóm lỗi gốc `BUG-01` .. `BUG-07`** dưới đây.
  - **Sau khi vá & nghiệm thu Gate (`F:\qa-gate\gate.ps1`):** **`1.315 / 1.315` PASSED (`0` failed)** + **`9 / 9` Smoke/E2E PASSED × 3 lần chạy liên tiếp sau `reset_db.py`** + **`F:\qa-gate\audit.py` PASS**.
  - **Trạng thái toàn bộ 7 ticket (`BUG-01` .. `BUG-07`):** **`CLOSED (VERIFIED BY INDEPENDENT GATE)`**.

---

## Danh Sách Lỗi Gốc (Root-Cause Bug Tickets)

### `BUG-01` [HIGH / IDOR] — Lộ dữ liệu xu hướng lỗi chéo xưởng qua `GET /api/reports/bm0403/previous-trend`
- **Mức độ:** Cao (Broken Object-Level / Workshop-Scope Authorization — IDOR)
- **Vị trí code:** [`backend/app/routers/reports_bm0403.py`](file:///f:/Projects/QualityManagement/backend/app/routers/reports_bm0403.py#L267-L287) (`get_previous_defect_trend_endpoint`)
- **Mô tả:** Endpoint `GET /api/reports/bm0403/previous-trend` chỉ khai báo `_: Annotated[User, Depends(get_current_user)]` mà **bỏ sót lời gọi `resolve_report_view_workshop_scope(db, viewer=..., requested_workshop_unit_id=workshop_unit_id)`**.
- **Hệ quả thực tế:** Tài khoản Phân xưởng A (`hoanthien@vico.vn` — `PX_HOAN_THIEN`) truyền `workshop_unit_id` của Phân xưởng B (`PX_GCCK`) nhận được `HTTP 200 OK` kèm tỷ lệ lỗi kỳ trước (`{"previous_rate_pct": 20.0, "previous_report_date": "2026-11-10", "suggested_trend": "IMPROVED"}`) thay vì bị chặn `HTTP 403 Forbidden`.
- **Test tái hiện (1 test đỏ):**
  - `qa/rbac/test_matrix_generated.py::test_cross_workshop_idor_workshop_a_cannot_read_workshop_b_previous_trend`

---

### `BUG-02` [HIGH / PRIVILEGE ESCALATION] — `QT_DU_LIEU_NCCN` ghi đè được API Key AI & ngân sách hệ thống; 4 role thừa quyền xem chi phí AI (`GET/PUT /api/kb/ai-config`)
- **Mức độ:** Cao (Privilege Escalation / Misconfigured Permission)
- **Vị trí code:** [`backend/app/routers/kb_and_kaizen.py`](file:///f:/Projects/QualityManagement/backend/app/routers/kb_and_kaizen.py#L276-L320) (`get_ai_system_config_endpoint`, `update_ai_system_config_endpoint`)
- **Đối chiếu tài liệu:** Theo [`LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md`](file:///f:/Projects/QualityManagement/LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md) Mục III Dòng 9 (*"Cài đặt Phân quyền RBAC, API Key AI, Hệ thống"*):
  - `PHAN_XUONG`, `QT_DU_LIEU_NCCN`, `KY_SU_NCCN`: `❌ Ẩn`
  - `BAN_GIAM_DOC`: `👁️ Xem chi phí`
  - `ADMIN`: `✅ Toàn quyền`
- **Thực tế trong code:**
  1. `PUT /api/kb/ai-config` dùng `require_any_permission("system_settings.manage_rbac", "catalog.manage")`, cho phép `QT_DU_LIEU_NCCN` (vốn chỉ quản trị danh mục) **sửa trực tiếp OpenAI/Gemini API Key và hạn mức ngân sách USD hệ thống (`HTTP 200 OK`)**.
  2. `GET /api/kb/ai-config` dùng `require_permission("catalog.view")`, làm lộ cấu hình AI & chi phí API cho `PHONG_KSCL`, `QT_DU_LIEU_NCCN`, `KY_SU_NCCN`, `GIAM_DOC_KY_THUAT` (`HTTP 200 OK` thay vì `403`).
- **Tests tái hiện (5 tests đỏ):**
  - `test_rbac_matrix_policy_oracle[QT_DU_LIEU_NCCN-PUT-/api/kb/ai-config-DENY]`
  - `test_rbac_matrix_policy_oracle[PHONG_KSCL-GET-/api/kb/ai-config-DENY]`
  - `test_rbac_matrix_policy_oracle[QT_DU_LIEU_NCCN-GET-/api/kb/ai-config-DENY]`
  - `test_rbac_matrix_policy_oracle[KY_SU_NCCN-GET-/api/kb/ai-config-DENY]`
  - `test_rbac_matrix_policy_oracle[GIAM_DOC_KY_THUAT-GET-/api/kb/ai-config-DENY]`

---

### `BUG-03` [MEDIUM-HIGH / POLICY VIOLATION] — `QT_DU_LIEU_NCCN` tự tạo và tự sửa được nội dung Báo cáo ngày của mọi phân xưởng (kể cả trong 24h)
- **Mức độ:** Trung bình – Cao (Vi phạm phân tách nhiệm vụ SoD giữa người nhập báo cáo xưởng và người mở khóa 24h)
- **Vị trí code:**
  - [`backend/app/services/bm0403_service.py`](file:///f:/Projects/QualityManagement/backend/app/services/bm0403_service.py#L278-L283) (`enforce_report_edit_permission`)
  - [`backend/app/routers/reports_bm0403.py`](file:///f:/Projects/QualityManagement/backend/app/routers/reports_bm0403.py#L367-L375) (`create_bm0403_report`)
  - [`backend/app/routers/reports_bm0402.py`](file:///f:/Projects/QualityManagement/backend/app/routers/reports_bm0402.py#L360-L368) (`create_bm0402_report`, `change_daily_report_shift`)
  - [`frontend/src/components/Layout.tsx`](file:///f:/Projects/QualityManagement/frontend/src/components/Layout.tsx#L339-L341) (`canEditReports` dùng `perms['reports.unlock_override_24h']` làm hiển thị menu `Báo cáo Ca sản xuất` cho `QT_DU_LIEU_NCCN`)
- **Đối chiếu tài liệu:** Theo [`LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md`](file:///f:/Projects/QualityManagement/LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md) Mục III Dòng 2 và `PERMISSION_DEFINITIONS` trong `security.py`:
  - `QT_DU_LIEU_NCCN` có `reports.create_edit_own_24h = False` (*"❌ Không tự sửa"*) và chỉ có `reports.unlock_override_24h = True` (*"✅ Mở khóa ngoại lệ"* để phân xưởng sửa).
- **Thực tế trong code:** Hàm `enforce_report_edit_permission` và `create_bm0403_report` / `create_bm0402_report` đánh đồng `reports.unlock_override_24h` với quyền tạo mới và sửa trực tiếp mọi báo cáo ngày (`if can_override_24h and user.workshop_unit_id is None: return ...`). Hệ quả là `QT_DU_LIEU_NCCN` tạo mới, sửa nội dung, đổi ca và tải ảnh báo cáo ngày của bất kỳ phân xưởng nào mà không bị chặn `403`.
- **Tests tái hiện (7 tests đỏ):**
  - `test_rbac_matrix_policy_oracle[QT_DU_LIEU_NCCN-POST-/api/reports/bm0403-DENY]`
  - `test_rbac_matrix_policy_oracle[QT_DU_LIEU_NCCN-PUT-/api/reports/bm0403/{report_id}-DENY]`
  - `test_rbac_matrix_policy_oracle[QT_DU_LIEU_NCCN-POST-/api/reports/bm0403/defect-rows/{defect_row_id}/photos-DENY]`
  - `test_rbac_matrix_policy_oracle[QT_DU_LIEU_NCCN-POST-/api/reports/bm0402-DENY]`
  - `test_rbac_matrix_policy_oracle[QT_DU_LIEU_NCCN-PUT-/api/reports/bm0402/{report_id}-DENY]`
  - `test_rbac_matrix_policy_oracle[QT_DU_LIEU_NCCN-POST-/api/reports/bm0402/lines/{line_id}/photos-DENY]`
  - `test_rbac_matrix_policy_oracle[QT_DU_LIEU_NCCN-PATCH-/api/reports/daily/{report_id}/shift-DENY]`

---

### `BUG-04` [MEDIUM / MISSING ROUTE GUARD] — 5 endpoint Tra cứu & So khớp Quang phổ Vật liệu (`/api/materials/*`) không kiểm tra quyền `catalog.view`, để `PHAN_XUONG` truy cập
- **Mức độ:** Trung bình (Missing Function-Level Access Control)
- **Vị trí code:** [`backend/app/routers/materials.py`](file:///f:/Projects/QualityManagement/backend/app/routers/materials.py#L430-L575) (`get_materials_metadata`, `list_materials`, `compare_materials`, `match_spectrometer_composition`, `get_material_detail`)
- **Đối chiếu tài liệu:** Theo [`LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md`](file:///f:/Projects/QualityManagement/LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md) Mục III Dòng 4, toàn bộ phân hệ Danh mục chuẩn & Mác vật liệu phải ẩn (`❌ Ẩn`, `catalog.view = False`) đối với `PHAN_XUONG`.
- **Thực tế trong code:** Trong khi `GET /api/materials/export.xlsx` có dùng `Depends(require_permission("catalog.view"))`, thì 5 endpoint còn lại (`GET /api/materials`, `GET /api/materials/meta`, `GET /api/materials/compare`, `GET /api/materials/{vk_key}`, `POST /api/materials/spectrometer-match`) chỉ dùng `Depends(get_current_user)`. Do đó `PHAN_XUONG` gọi API nhận `200 OK` (hoặc `404` khi tìm mã không tồn tại) thay vì `403`.
- **Tests tái hiện (5 tests đỏ):**
  - `test_rbac_matrix_policy_oracle[PHAN_XUONG-GET-/api/materials-DENY]`
  - `test_rbac_matrix_policy_oracle[PHAN_XUONG-GET-/api/materials/meta-DENY]`
  - `test_rbac_matrix_policy_oracle[PHAN_XUONG-GET-/api/materials/compare-DENY]`
  - `test_rbac_matrix_policy_oracle[PHAN_XUONG-POST-/api/materials/spectrometer-match-DENY]`
  - `test_rbac_matrix_policy_oracle[PHAN_XUONG-GET-/api/materials/{vk_key}-DENY]`

---

### `BUG-05` [MEDIUM / MISSING ROUTE GUARD] — `GET /api/drive/policy` và `GET /api/tech-meeting/chairman-dashboard` thiếu guard chặn `PHAN_XUONG`
- **Mức độ:** Trung bình (Missing Function-Level Access Control)
- **Vị trí code:**
  - [`backend/app/routers/drive.py`](file:///f:/Projects/QualityManagement/backend/app/routers/drive.py#L22-L35) (`get_drive_integration_policy`)
  - [`backend/app/routers/tech_meeting.py`](file:///f:/Projects/QualityManagement/backend/app/routers/tech_meeting.py#L1497-L1520) (`get_chairman_dashboard`)
  - [`frontend/src/components/Layout.tsx`](file:///f:/Projects/QualityManagement/frontend/src/components/Layout.tsx#L363-L368) (`chairman_dashboard` kiểm tra `canViewReports` thay vì `perms['dashboard.view_all_workshops']`, làm hiển thị menu `Dashboard Điều hành` cho `PHAN_XUONG`)
- **Đối chiếu tài liệu:** Theo [`LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md`](file:///f:/Projects/QualityManagement/LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md) Mục III Dòng 4 & Dòng 8, cấu hình Drive và Dashboard Chủ tịch bị khóa (`❌ Ẩn`) đối với `PHAN_XUONG`.
- **Thực tế trong code:** Cả hai endpoint chỉ dùng `Depends(get_current_user)` và trả về `200 OK` cho `PHAN_XUONG` thay vì `403 Forbidden`.
- **Tests tái hiện (2 tests đỏ):**
  - `test_rbac_matrix_policy_oracle[PHAN_XUONG-GET-/api/drive/policy-DENY]`
  - `test_rbac_matrix_policy_oracle[PHAN_XUONG-GET-/api/tech-meeting/chairman-dashboard-DENY]`

---

### `BUG-06` [MEDIUM / POLICY DISCREPANCY] — `QT_DU_LIEU_NCCN` và `BAN_GIAM_DOC` được cấp thừa quyền Tạo/Sửa/Xóa Dự án Cải tiến (`kaizen.manage`)
- **Mức độ:** Trung bình (Sai lệch giữa `security.py` và `LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md`)
- **Vị trí code:**
  - [`backend/app/security.py`](file:///f:/Projects/QualityManagement/backend/app/security.py#L294-L306) (`PERMISSION_DEFINITIONS` -> `kaizen.manage`)
  - [`backend/app/routers/kb_and_kaizen.py`](file:///f:/Projects/QualityManagement/backend/app/routers/kb_and_kaizen.py#L1734-L2015) (`vectorize_kaizen_report_endpoint`, `vectorize_kaizen_project_endpoint` dùng `require_any_permission("kaizen.manage", "kb.curate", "catalog.manage")`)
- **Đối chiếu tài liệu:** Theo [`LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md`](file:///f:/Projects/QualityManagement/LUU_DO_ROLE_VA_DUONG_DU_LIEU_VICO_QMS.md) Mục III Dòng 6 (*"Dự án Cải tiến"*):
  - `QT_DU_LIEU_NCCN`: `✅ Xem` (chỉ xem, không tạo/sửa/xóa dự án Kaizen).
  - `KY_SU_NCCN`: `✅ Tạo & Theo dõi`.
  - `BAN_GIAM_DOC`: `✅ Xem & Duyệt` (xem và phê duyệt nghiệm thu `kaizen.approve`, không phải người tạo/xóa dự án hoặc vector hóa KB).
- **Thực tế trong code:** `security.py` đặt `kaizen.manage = True` cho cả `QT_DU_LIEU_NCCN` và `BAN_GIAM_DOC` (30 ca test trên 14 endpoint tạo/sửa/xóa प्रोजेक्ट, task, trial, report và vectorize). Ngoài ra `POST /api/kb/eval-run` chỉ kiểm tra `catalog.view` thay vì `kb.curate` (2 ca test).
- **Tests tái hiện (32 tests đỏ):**
  - 28 ca `test_rbac_matrix_policy_oracle[(QT_DU_LIEU_NCCN|BAN_GIAM_DOC)-(POST|PATCH|PUT|DELETE)-/api/kaizen/...-DENY]`
  - 2 ca `test_rbac_matrix_policy_oracle[BAN_GIAM_DOC-POST-/api/kaizen/(projects/{project_id}|reports/{report_id})/vectorize-DENY]`
  - 2 ca `test_rbac_matrix_policy_oracle[(PHONG_KSCL|BAN_GIAM_DOC)-POST-/api/kb/eval-run-DENY]`

---

### `BUG-07` [LOW-MEDIUM / MISSING ROUTE-LEVEL PERMISSION GUARD] — `DELETE /api/reports/bm0403/attachments/{id}` và `PATCH /api/reports/daily/{id}/shift` kiểm tra tồn tại bản ghi (`404`) hoặc logic (`409`) trước khi kiểm tra quyền RBAC (`403`)
- **Mức độ:** Thấp – Trung bình (Information Disclosure / Existence Oracle & sai thứ tự kiểm tra quyền)
- **Vị trí code:**
  - [`backend/app/routers/reports_bm0403.py`](file:///f:/Projects/QualityManagement/backend/app/routers/reports_bm0403.py#L648-L673) (`delete_defect_photo_attachment`)
  - [`backend/app/routers/reports_bm0402.py`](file:///f:/Projects/QualityManagement/backend/app/routers/reports_bm0402.py#L475-L515) (`change_daily_report_shift`)
- **Mô tả:** Hai endpoint này chỉ dùng `Depends(get_current_user)` ở chữ ký hàm. Khi các role không có quyền sửa báo cáo (`PHONG_KSCL`, `KY_SU_NCCN`, `GIAM_DOC_KY_THUAT`, `BAN_GIAM_DOC`) gọi `DELETE /api/reports/bm0403/attachments/999999`, hệ thống truy vấn DB và trả về `404 Not Found` thay vì chặn `403 Forbidden` ngay từ tầng RBAC dependency.
- **Tests tái hiện (8 tests đỏ):**
  - 5 ca `test_rbac_matrix_policy_oracle[(PHONG_KSCL|QT_DU_LIEU_NCCN|KY_SU_NCCN|GIAM_DOC_KY_THUAT|BAN_GIAM_DOC)-DELETE-/api/reports/bm0403/attachments/{attachment_id}-DENY]`
  - 4 ca `test_rbac_matrix_policy_oracle[(PHONG_KSCL|KY_SU_NCCN|GIAM_DOC_KY_THUAT|BAN_GIAM_DOC)-PATCH-/api/reports/daily/{report_id}/shift-DENY]` *(cùng 1 ca của `QT_DU_LIEU_NCCN` đã tính ở `BUG-03`)*


---

## Lỗi Giao Diện Thực Tế Phát Hiện Qua Kiểm Thử Điền Form Trình Duyệt (Ngày 2 — Playwright UI Workflows)

### `BUG-08` [HIGH / UI RBAC REGRESSION] — Trang `Kho Tri Thức Công Nghệ` gọi `GET /api/kb/ai-config` và `GET /api/products` không kiểm tra quyền trong `Promise.all`, làm trắng danh sách Tri thức & bật `alert(403)` cho 5 vai trò
- **Mức độ:** Cao (Làm tê liệt hiển thị dữ liệu Kho Tri Thức & Ontology trên giao diện cho `QT_DU_LIEU_NCCN`, `KY_SU_NCCN`, `GIAM_DOC_KY_THUAT`, `PHONG_KSCL`, `BAN_GIAM_DOC`)
- **Vị trí code:** [`frontend/src/components/KaizenAndKbPage.tsx`](file:///f:/Projects/QualityManagement/frontend/src/components/KaizenAndKbPage.tsx#L81-L238) (`loadAll`, `canViewAiGovernance`, `canManageAiConfig`)
- **Mô tả:** Hàm `loadAll()` gộp chung `apiFetch('/api/kb/ai-config')`, `apiFetch('/api/products')` và `apiFetch('/api/kb/eval-cases')` trong một khối `Promise.all(...)`. Với các vai trò kỹ thuật không có quyền xem cấu hình AI (`403 Forbidden`), hoặc `BAN_GIAM_DOC` không có `catalog.view`, lời gọi bị từ chối khiến toàn bộ `Promise.all` hủy bỏ trước khi cập nhật state `kbEntries` và `ontologyRules` (hiển thị `0` mục tri thức), đồng thời bật hộp thoại lỗi `alert("Chỉ Ban Giám đốc hoặc Quản trị hệ thống mới có quyền xem cấu hình & chi phí AI.")` mỗi khi lưu Thẻ bài học / Tài liệu / Luật Ontology.
- **Khắc phục:** Tách cờ quyền `canViewCatalog`, `canViewAiGovernance` (`BAN_GIAM_DOC` / `ADMIN`), `canManageAiConfig` (`system_settings.manage_rbac`); chỉ gọi endpoint tương ứng khi tài khoản có quyền và ẩn tab `Ngân Sách AI` đối với vai trò không được phép.
- **Tests kiểm chứng:** `qa/e2e/test_ui_forms_workflows.py::test_tc_ui_09_kb_lesson_card_upload_doc_and_hybrid_search`, `test_tc_ui_10_ontology_rule_ai_advisor_and_budget_governance`.

### `BUG-09` [MEDIUM / SCHEMA MISMATCH] — Sổ & Biểu mẫu Đúc `BM.KTCN.04.02` đọc sai trường `violation_line_count` thay vì `violation_count`, hiển thị `NaN dòng` / `NaN%` và `undefined dòng cảnh báo đỏ`
- **Mức độ:** Trung bình (Lỗi hiển thị số liệu KPI `NaN` và mất cảnh báo dòng vượt ngưỡng công nghệ trên bảng tổng hợp)
- **Vị trí code:**
  - [`frontend/src/types.ts`](file:///f:/Projects/QualityManagement/frontend/src/types.ts#L380-L384) (`BM0402SummaryStats`)
  - [`frontend/src/components/QualityReportBookPage.tsx`](file:///f:/Projects/QualityManagement/frontend/src/components/QualityReportBookPage.tsx#L454-L460) (`stats0402` & cột `violations`)
  - [`frontend/src/components/BM0402CastingWorkspace.tsx`](file:///f:/Projects/QualityManagement/frontend/src/components/BM0402CastingWorkspace.tsx#L405-L409) (banner lưu báo cáo)
- **Mô tả:** Backend `BM0402SummaryStats` (`backend/app/schemas.py:743`) trả về trường JSON `violation_count`, nhưng Frontend khai báo và cộng dồn `summary_stats.violation_line_count` (`undefined`), dẫn tới thẻ KPI trên trang `Tổng hợp báo cáo công nghệ đúc` hiển thị `Vượt ngưỡng CN: NaN dòng — Chiếm NaN% tổng dòng rót` và banner lưu ca hiển thị `undefined dòng cảnh báo đỏ`.
- **Khắc phục:** Đồng bộ tên trường `violation_count` trên `types.ts`, `BM0402CastingWorkspace.tsx` và `QualityReportBookPage.tsx`.
- **Test kiểm chứng:** `qa/e2e/test_ui_forms_workflows.py::test_tc_ui_02_bm0402_casting_pour_group_and_cluster_calc`.
