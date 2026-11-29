# BÁO CÁO KIỂM THỬ TỔNG HỢP — HỆ THỐNG QUẢN LÝ XE & ĐƠN HÀNG PHÚ MỸ FORD

> **Tài liệu nguồn đối chiếu bắt buộc:**
> 1. Đặc tả chức năng 5 vai trò v1.0 (23/11/2026): [Dac_ta_chuc_nang_website_Phu_My_Ford_5_vai_tro.docx](file:///D:/Web/Dac_ta_chuc_nang_website_Phu_My_Ford_5_vai_tro.docx)
> 2. Hợp đồng API và kiểu dữ liệu v0.1 (28/11/2026): [Hop_dong_API_va_kieu_du_lieu_Phu_My_Ford.docx](file:///D:/Web/phu_my_ford_demo/docs/Hop_dong_API_va_kieu_du_lieu_Phu_My_Ford.docx)
> 3. Từ điển entity: [Tu_dien_entity_Phu_My_Ford.docx](file:///D:/Web/Tu_dien_entity_Phu_My_Ford.docx)
> 4. Quy tắc phát triển dự án: [AGENTS.md](file:///D:/Web/phu_my_ford_demo/AGENTS.md)
>
> **Quy ước an toàn dữ liệu:** Không có mật khẩu, session cookie, CSRF token, `DATABASE_URL` hay PII thật nào được ghi trong báo cáo này. Toàn bộ kiểm thử ghi chỉ dùng fixture tổng hợp với tiền tố `QA-*-20261128-2331`, không sửa/khóa/đổi mật khẩu 7 tài khoản sẵn có và không chạy seed/migration/reset DB.

---

## 1. Phiên bản và môi trường thực tế

| Hạng mục | Bản Deploy Thật (Mục tiêu chính) | Bản Local / Mã Nguồn (Đối chiếu) |
|---|---|---|
| **URL Frontend & Backend** | `https://ford-web-site.onrender.com` | `http://localhost:3000` |
| **Base URL API** | `https://ford-web-site.onrender.com/api/v1` | `http://localhost:3000/api/v1` |
| **Commit Git** | `3e8cccfad94de08993d496c5300196e32f291c28` (`feat: add vehicle catalog images, realistic DB demo seed, idle logout, and copy updates`) | `3e8cccf` **+ 39 file có diff chưa commit** (`src/app.js`, `src/modules/handovers/service.js`, `public/js/api.js`, `public/css/components.css`, `scripts/*`, `tests/*`, `views/*`) |
| **Khác biệt FE/BE giữa Deploy & Local** | Chạy bản `3e8cccf` sạch trên Render (`COOKIE_SECURE=true`, cookie `__Host-pmf_session`) | Local có các chỉnh sửa copy/helper chưa commit (tiêu đề trang `/stock`, `/customers/check-deal`, `/finance/invoices`, `/registration/checklist`, `/handover/checklist`, `/print/ford-order`, `public/js/api.js` +188/-2 dòng, `views/*.ejs` cập nhật nhãn); `COOKIE_SECURE=false` (`pmf_session`) |
| **Supabase Project / PostgreSQL** | Host `aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres`, Project Ref: `pyhojwprykpruzvrobsj` (cùng DB test/demo) | Kết nối **cùng** Supabase project `pyhojwprykpruzvrobsj`; `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY` để trống nên Storage fail-closed `503` |
| **Dữ liệu hiện hữu trong DB** | 100% dữ liệu demo tổng hợp: 7 users, 14 xe (`VNPMF2026DEMO0001..0004`, `VNPMF2026SHOW0005..0014`), 8 khách (`90000000-0002-...`), 8 đơn (`ORD-202611-0001..0008`), 41 bảng `public` | Giống nhau (cùng DB) |
| **Tình trạng Migration** | Thư mục [supabase/migrations](file:///D:/Web/phu_my_ford_demo/supabase/migrations) có **18** file SQL (`20261128000000`–`20261128070000`). Bảng `supabase_migrations.schema_migrations` ghi **17** dòng (`20261128020000`–`20261128070000` + `20261128035918`; 2 file đầu `20261128000000_initial_entities.sql` & `20261128010000_auth_sessions.sql` chưa có dòng trong `schema_migrations` nhưng bảng/cột tương ứng đã tồn tại trong `public`) | Không tự sửa lịch sử migration |
| **Trình duyệt & Kích thước màn hình** | Google Chrome Headless (CDP): Desktop `1440×900` (`dpr=1`) và Mobile `390×844` (`dpr=2`, `mobile=true`) | Node.js `v26.13.1` |
| **Thời gian kiểm thử** | Bắt đầu: `2026-11-28T23:31:25+07:00` — Kết thúc: `2026-11-28T23:55:20+07:00` (Múi giờ: `Asia/Ho_Chi_Minh`, `+07:00`) | — |

### Tình trạng tính năng trên bản deploy (`https://ford-web-site.onrender.com`)

- **Đã deploy và hoạt động:** `/api/health`, `/api/v1/auth/*` (login, me, logout, change-password), `/vehicle-models`, `/vehicle-variants` (không `wsPrice`), `/colors`, `/variant-colors`, `/vehicles` (đọc & lịch sử), `/vehicle-batches` (tạo & sửa note), `/stock` (trả `null`), `/customers` (CRUD & duplicate-check), `/deals` (CRUD & history), `/orders` (đọc & list), `/allocation-requests` (đọc), `/payment-requests` (đọc), `/bank-loan` (đọc), `/invoice-requests` & `/invoices` (đọc), `/registration-cases` (đọc), `/handovers` & `/readiness` (đọc), `/approval-requests` (đọc), `/notifications` & `/unread-count` & `/read` & `/read-all`, `/audit-logs`, `/dashboard`, `/search` (trừ `sale`), `/reports/sales` & `/reports/operations` (JSON), `/ford-order-requests` (đọc), cùng 20+ màn hình EJS và 4 trang `/print/*`.
- **Đã có route nhưng hỏng `500 INTERNAL_ERROR` khi ghi thật qua Postgres:** `POST /api/v1/orders`, `POST /api/v1/ford-order-requests`, và theo cơ chế code dùng chung `shared/idempotency.js` là toàn bộ action ghi qua `executeIdempotent` / `idempotencyRunner` trả DTO chứa object `Date` từ `pg` (`orders/:id/items`, `orders/:id/allocation-requests`, `allocation-requests/:id/*`, `orders/:id/payment-requests`, `payment-requests/:id/*`, `bank-loan` PUT, `invoice-requests`, `documents`, `registration-case`, `handovers`, `approval-requests`).
- **Đã deploy ở chế độ khóa chờ cấu hình (`422 BUSINESS_RULE_UNCONFIGURED` / `503`):** ghi `wsPrice`, `POST /vehicles`, `POST /vehicles/:id/status-changes`, `PATCH /vehicle-batches/:id` (`quantityRemaining`), `POST /vehicle-batches/:id/materialize`, `GET /deals/duplicate-check`, `POST /deals/:id/close`, `POST /orders/:id/cancel`, `POST /orders/:id/transfer`, `POST /allocations/:id/release` & `/replace`, `PUT /bank-loan`, `POST /invoice-requests/:id/*`, `POST /documents` & `/versions` & `/draft` & `/preview` & `/signed-versions`, `POST /registration-case` & `/assign` & `/accept` & `PATCH status` & `/checklist` & `/submit-document`, `POST /handover` & `/complete` & `PATCH checklist`, `POST /approval-requests` & `/approve` & `/reject`, `GET /notifications/events` (SSE), `POST /ford-order-requests/:id/export`, `GET /reports/*/export`, và `POST /files` (`503` do thiếu `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY`).
- **Chưa có (`404` hoặc `422` bắt nhầm route):** `GET /stock/export`, `GET /vehicles/import-template`, `POST /vehicle-imports/preview`, `POST /vehicle-imports/:id/commit`, `POST /deals/:id/transfer`, `GET /orders/:id/summary`, `GET /orders/:id/payment-summary`, và toàn bộ 5 endpoint `payment-adjustments`.
- **Chưa xác nhận / Bị chặn bởi thiếu quyền/tài khoản:** CRUD `/users`, `/roles`, `/permissions` (không có user nào có quyền `user.manage` trong DB test), cô lập Sale B vs Sale A (chỉ có 1 tài khoản `sale` hoạt động bình thường).

---

## 2. Tổng hợp số lượng & Bảng kết quả chi tiết (A01–G11)

> **Quy tắc phân tách bắt buộc:**
> - **Mục A (Deploy thật):** Kết quả chạy trực tiếp trên `https://ford-web-site.onrender.com`.
> - **Mục B (Local / Code):** Chỉ bổ sung cho các case **BỊ CHẶN / CHƯA CÓ / CHỜ NGHIỆP VỤ** trên deploy hoặc để xác định nguyên nhân gốc. **Không bao giờ nâng trạng thái deploy thành ĐẠT dựa trên unit test local.**
> - **Mục C (Không thể kiểm tra):** Nêu rõ lý do bị chặn trên cả deploy lẫn local.

### Thống kê tổng hợp theo 72 đầu mục kiểm thử (Nhóm A–G + TC01–TC16 tách chi tiết)

*(Bảng chi tiết A01–G11 dưới đây gồm **65 đầu mục** sau khi tách các mục kép để mỗi dòng có đúng 1 trạng thái; bảng riêng TC01–TC16 ở Mục 3 gồm **16 đầu mục**).*

| Phân nhóm | ĐẠT | KHÔNG ĐẠT | CHƯA CÓ | BỊ CHẶN | CHỜ NGHIỆP VỤ | Tổng |
|---|---:|---:|---:|---:|---:|---:|
| **Nhóm A–G (65 đầu mục trên bản deploy Render)** | **17** | **13** | **6** | **13** | **16** | **65** |
| **Nghiệm thu TC01–TC16 (trên bản deploy Render)** | **2** | **6** | **1** | **2** | **5** | **16** |

### Bảng chi tiết Nhóm A–G (Mỗi case đúng 1 trạng thái trên bản Deploy thật)

| Mã | Nội dung kiểm thử | Nhãn đặc tả | Trạng thái (Deploy) | Mục A — Bằng chứng Deploy (`https://ford-web-site.onrender.com`) | Mục B / Mục C — Tham chiếu Local, Code hoặc Lý do không kiểm được |
|---|---|---|---|---|---|
| **A01a** | 5 vai trò đăng nhập được, `/auth/me` trả đúng quyền & phiên hợp lệ | `ĐÃ CHỐT` | **ĐẠT** | `admin`, `sale`, `ketoan`, `quanly`, `dangky` login `200`, `__Host-pmf_session` có `HttpOnly`, `Secure`, `SameSite=Lax`. | Local HTTP dùng `pmf_session` (`Secure: false`). Lưu ý DB dùng `ketoan`/`quanly`/`dangky` thay vì `accountant`/`manager`/`registration` ở Hợp đồng API 2.2. |
| **A01b** | Menu / giao diện sau đăng nhập hiển thị đúng theo từng vai trò | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | Chrome CDP: `sale`(7 link), `ketoan`(6), `quanly`(6), `dangky`(4) hiển thị đúng menu; **tuy nhiên `admin` hiển thị toàn bộ 21 link của cả 5 vai trò** (gồm cả Duyệt cọc, Ngoại lệ, Quản trị User dù thiếu `user.manage`), và SSR HTML của mọi vai trò đều chứa đủ 17 link trong DOM (ẩn bằng CSS). | Nguyên nhân tại `views/partials/sidebar.ejs:4,423` (`r === 'admin' \|\| sectionRole === r`). |
| **A02** | Đăng nhập sai mật khẩu & tài khoản `user_locked` không vào được | `ĐÃ CHỐT` / `ĐỀ XUẤT` | **ĐẠT** | `qa_bad_20261128_2331` -> `401 UNAUTHENTICATED` (`667f87b1-...`); `user_locked` -> `401 UNAUTHENTICATED` (`1cc6636e-cb23-443e-8768-cc8733957992`). Rate limit synthetic `qa_rl_*` -> `429 Retry-After: 820` (`5755ca00-...`). | **Lưu ý lỗi P1 thiết kế:** `auth/service.js:34` đếm cả lần đăng nhập ĐÚNG vào giới hạn IP (`10 / 900s`), gây `429` khóa cả văn phòng dùng chung IP. |
| **A03** | Đăng xuất xong (`204`), cookie cũ gọi API bị `401` | `ĐÃ CHỐT` | **ĐẠT** | `admin` & `ketoan` `POST /auth/logout` -> `204`; dùng lại cookie gọi `/auth/me` và `/orders` -> `401 UNAUTHENTICATED` (`fabea61d-...`, `14f92302-...`). | — |
| **A04** | Khóa user / reset / đổi mật khẩu thu hồi phiên | `ĐÃ CHỐT` | **BỊ CHẶN** | Không thể test trên Render vì không có tài khoản `user.manage` và quy tắc an toàn cấm sửa/đổi mật khẩu 7 tài khoản sẵn có. | **Mục B:** Code `accounts/store.js:59,67`, `auth/store.js:46-47` và `postgres.integration.test.js` (PASS rollback DB) có thu hồi `auth_sessions`. |
| **A05** | User buộc đổi mật khẩu (`sale_new`) bị chặn `403` trên API nghiệp vụ | `ĐÃ CHỐT` | **ĐẠT** | `sale_new` login `200` (`mustChangePassword: true`); gọi `GET /orders`, `/customers`, `/stock`, `POST /customers` -> đều `403 FORBIDDEN` (`f1e971c4-...`, `7a24522f-...`, `ea5e5ffe-...`, `5eeb7967-...`). | — |
| **A06a** | Admin nghiệp vụ thiếu `user.manage` bị chặn `403` khi gọi API quản trị user | `ĐỀ XUẤT` | **ĐẠT** | `admin` gọi `GET /users`, `POST /users`, `GET /roles`, `GET /permissions` -> đều `403 FORBIDDEN` (`c43106e3-...`, `36d0bf98-...`, `0c75a7ab-...`, `1f0eebd0-...`). | Trang `/admin/users` vẫn render 200 HTML và gọi 3 API trên nhận 403 trên browser `admin`. |
| **A06b** | CRUD `/users`, gán vai trò, cấp quyền bởi tài khoản có `user.manage` | `ĐÃ CHỐT` | **BỊ CHẶN** | Không có tài khoản nào được cấp quyền `user.manage` trong DB test (`role_permissions` không có `user.manage`). | **Mục B:** `tests/accounts.test.js` (in-memory) pass; **Mục C:** chưa xác minh live trên DB/deploy. |
| **A07** | Sale B không xem/sửa đơn & khách nhạy cảm của Sale A | `ĐÃ CHỐT` | **BỊ CHẶN** | Trên deploy chỉ có 1 Sale hoạt động bình thường (`sale`); `sale_new` bị chặn bởi `must_change_password=true`, và không thể tạo Sale B. | **Mục B:** `policies.js:194,207,227` và `orders/store.js`, `customers/store.js` ép `sale_id` / `created_by = userId`. |
| **A08** | Sale gọi API xác nhận tiền / duyệt VIN / tạo xe / tạo phiếu Ford -> `403` | `ĐÃ CHỐT` | **ĐẠT** | `sale` gọi `POST /payment-requests/{id}/confirm` -> `403` (`3927e5f9-...`); `POST /allocation-requests/{id}/approve` -> `403` (`84b15523-...`); `POST /vehicles` -> `403` (`5a8145be-...`); `POST /ford-order-requests` -> `403` (`a4df643c-...`). | — |
| **A09** | Kế toán & Đăng ký bị chặn sửa giá / duyệt VIN / xác nhận tiền sai vai trò | `ĐÃ CHỐT` | **ĐẠT** | `ketoan`: duyệt VIN / sửa giá đơn / tạo xe / phiếu Ford -> `403` (`decdd818-...`, `3dd23ad6-...`, `a2d3bc84-...`, `a7b844e0-...`). `dangky`: duyệt VIN / confirm tiền / sửa giá đơn -> `403` (`f76f27f9-...`, `e29a908e-...`, `4d1d5a58-...`); `GET /orders` ẩn `salePrice`. | — |
| **A10** | Kiểm API trực tiếp cho `admin` & `quanly` (không vượt quyền xác nhận tiền/duyệt VIN) | `ĐÃ CHỐT` | **ĐẠT** | `admin`: confirm tiền (`b13ed59d-...`), `POST /users` (`36d0bf98-...`) -> `403`. `quanly`: duyệt VIN (`c2defa50-...`), confirm tiền (`26e4db73-...`), tạo phiếu Ford -> `403`. | — |
| **B01a** | Tạo/xem/sửa model, variant (không `wsPrice`), color, variant-color | `ĐÃ CHỐT` | **ĐẠT** | `admin` tạo `201`, `PATCH` `200`, `sale` ghi `403` (`dc19666a-...`). | — |
| **B01b** | Ghi `wsPrice` khi tạo/sửa `vehicle-variants` | `CHƯA XÁC MINH` | **CHỜ NGHIỆP VỤ** | `POST/PATCH /vehicle-variants` có `wsPrice` trả `422 BUSINESS_RULE_UNCONFIGURED` (`636286a2-...`, `49108f42-...`). | `policies.js:149`: `authorizeWholesaleWrite` chưa cấu hình. |
| **B02** | Trùng mã danh mục hoặc cặp `variantId+colorId` không hợp lệ bị từ chối | `ĐÃ CHỐT` | **ĐẠT** | Trùng model (`0008cad1-...`), variant (`80761347-...`), color (`df0ae857-...`), variant-color (`7a7a41e9-...`) đều trả `409 CONFLICT`. | — |
| **B03** | `wsPrice` chỉ hiện cho quyền được cấp; ETag thay đổi theo representation | `ĐÃ CHỐT` | **ĐẠT** | `admin`/`quanly`/`ketoan` thấy `wsPrice` + ETag `:wholesale`; `sale`/`dangky` vắng trường `wsPrice` + ETag `:standard`. | — |
| **B04** | Tạo/import VIN trùng không tạo bản ghi thứ 2 | `ĐÃ CHỐT` | **CHỜ NGHIỆP VỤ** | `POST /api/v1/vehicles` trả `422 BUSINESS_RULE_UNCONFIGURED` (`8d61e734-...`); API import Excel chưa có (`404`/`422`). | **Mục B:** `vehicles/store.js:14` bắt constraint `vehicles_vin_key` -> `409 DUPLICATE_VIN`. |
| **B05** | Xe chưa VIN (`vin: null`) không tự sinh VIN giả | `ĐÃ CHỐT` | **CHỜ NGHIỆP VỤ** | `POST /vehicles` (`vin: null`) & `POST .../status-changes` trả `422 BUSINESS_RULE_UNCONFIGURED` (`bb350880-...`, `ac550bbd-...`). `GET .../status-history`: `admin` `200`, `sale` `404`. | — |
| **B06** | Stock không tính xe giữ/bán/giao/khóa là sẵn; `GET /stock` phân quyền | `ĐÃ CHỐT` | **CHỜ NGHIỆP VỤ** | `GET /stock` trả `200` (27 cấu hình) cho cả 5 role, nhưng toàn bộ trả `available: null, incoming: null, held: null` kể cả khi DB có 14 xe seed (`available`/`held`/`allocated`/`delivered`/`incoming`). | Vì `vehicles/service.js:54` trả `null` khi rule mapping chưa duyệt. |
| **B07** | Giá trị chưa xác định trong Stock không tự đổi thành `0` | `ĐÃ CHỐT` | **ĐẠT** | 27/27 dòng `/api/v1/stock` trả `null` (0 dòng tự biến thành `0`), UI `/stock` hiện `"Chưa có thông tin"`. | — |
| **B08** | Tạo đơn chờ xe không đồng nghĩa giữ VIN (và kiểm tra `GET /stock/export`) | `ĐÃ CHỐT` | **CHƯA CÓ** | `GET /api/v1/stock/export` trả **`404 NOT_FOUND`** cho cả 5 vai trò (`8d28b256-...`); phần tạo đơn chờ xe lỗi `500` (xem C09). | Route `/stock/export` chưa tồn tại trong `vehicles/router.js`. |
| **B09** | Chuyển lô chưa VIN thành xe cụ thể (`vehicle-batches/.../materialize`) | `ĐỀ XUẤT` | **CHỜ NGHIỆP VỤ** | `POST /vehicle-batches` (`201`, `0813d554-...`) & `PATCH` note (`200`) chạy được; nhưng sửa `quantityRemaining` & `POST .../materialize` trả `422 BUSINESS_RULE_UNCONFIGURED` (`cfa90a3d-...`, `2a365d99-...`). | — |
| **B10** | Import xe Excel (`import-template`, `preview`, `commit`) | `ĐÃ CHỐT` | **CHƯA CÓ** | `GET /vehicles/import-template` trả `422 VALIDATION_ERROR` (bị route `/vehicles/:id` bắt nhầm `id = "import-template"`, `449b7ded-...`); `preview` & `commit` trả `404 NOT_FOUND` (`0c891df4-...`, `bd350062-...`). | Các nút Import/Export trên `views/vehicles/inventory.ejs` chưa nối API thật. |
| **B11** | Mapping `OK` / `OK XE` / `OK2S` / ô trống chưa duyệt không tự suy diễn | `CHƯA XÁC MINH` | **ĐẠT** | Đã xác minh trên Render: Stock giữ nguyên `null`, không tự gắn nghĩa cho `OK`/`OK XE`/`OK2S` trên 14 xe seed. | — |
| **C01** | Tạo khách cá nhân/công ty; không tự sinh email giả | `ĐÃ CHỐT` | **ĐẠT** | Tạo khách cá nhân (`email: null`, `201`, `ff904ee2-...`) và khách công ty (`201`, `94177879-...`) đều thành công trên Render, không sinh email giả. | — |
| **C02** | Chỉ người có quyền xem CCCD/MST/SĐT và trường nhạy cảm | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | Trên Render: `dangky` bị **`403 FORBIDDEN`** khi đọc `/customers` (`96d13bc3-...`) thay vì xem trường cần thiết theo hồ sơ; ngược lại `admin`, `ketoan`, `quanly` thấy **đủ cả 7 trường nhạy cảm** (kể cả 12 số CCCD không che) trên khách hàng do `sale` tạo. | Xác nhận tại `policies.js:184-199`. |
| **C03** | Kiểm tra trùng khách có cảnh báo, không lộ thông tin ngoài phạm vi | `ĐÃ CHỐT` | **BỊ CHẶN** | `GET /customers/duplicate-check` (`phone`/`identityNumber`/`taxCode`) trả `200` cảnh báo đúng (`60e3244b-...`); nhưng không test được case trùng khách của Sale B trên deploy (chỉ có 1 Sale). | **Mục B:** `customers/store.js:25-32` trả `canOpenCustomer: false` và bỏ `customerId` khi trùng khách của Sale khác. |
| **C04** | Trùng SĐT không mặc định cấm mua nhiều xe (`deals/duplicate-check`) | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | Tạo khách thứ 2 (`201`) & deal thứ 2 (`201`) cùng SĐT không bị chặn; **tuy nhiên `GET /api/v1/deals/duplicate-check` trên Render lỗi `500 INTERNAL_ERROR` khi burst (`61d5c92b-...`) và `422 BUSINESS_RULE_UNCONFIGURED` khi chạy đơn lẻ (`fca531ef-...`)**. | `deals/service.js:24` thiếu cấu hình `activeDealStatuses`. |
| **C05** | Deal tự gán Sale/người tạo từ phiên; chặn giả mạo actor | `ĐÃ CHỐT` | **ĐẠT** | `POST/PATCH /deals` kèm `assignedSaleId`/`createdBy` bị chặn `422` (`b339c19c-...`); tạo hợp lệ gán đúng `sale.id` (`3f6d67f9-...`). | — |
| **C06** | Đóng deal cần lý do; lịch sử bất biến | `ĐỀ XUẤT` / `CHƯA XÁC MINH` | **CHỜ NGHIỆP VỤ** | `GET /deals/{id}/history` bất biến (`200`, `add52b12-...`, `PATCH` `404`); `POST /deals/{id}/close` thiếu reason -> `422 VALIDATION_ERROR`, có reason -> `422 BUSINESS_RULE_UNCONFIGURED` (`93eb6095-...`). | — |
| **C07** | Chuyển Sale / tranh chấp deal qua phê duyệt | `CHƯA XÁC MINH` | **CHƯA CÓ** | `POST /api/v1/deals/{id}/transfer` trả **`404 NOT_FOUND`** cho cả `sale` và `quanly` (`c6384dc0-...`). | Endpoint chưa được triển khai trong `deals/router.js`. |
| **C08** | Tạo đơn kiểm khách, variant/color hợp lệ; không tự phân bổ VIN | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | Cặp sai -> `422` (`aa8cf64c-...`), spoof `saleId` -> `422`, **nhưng `POST /api/v1/orders` hợp lệ trên Render bị `500 INTERNAL_ERROR`** (`f7352c15-...`, `5e6de61c-...`, `9bdb67da-...`). | Lỗi gốc `canonical(Date)` trong `src/shared/idempotency.js:9` crash mọi đơn mới qua Postgres. |
| **C09** | Đơn chờ xe vẫn tạo được nhưng không báo đã giữ VIN | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | `POST /api/v1/orders` cho đơn chờ xe trả **`500 INTERNAL_ERROR`** (`10a9feb4-...`); đồng thời `/stock` trả `null` mọi dòng. | Cùng lỗi gốc `canonical(Date)` ở `shared/idempotency.js:9`. |
| **C10** | Tiền/phụ kiện/phí dùng decimal chính xác; Sale khác không sửa; `/orders/{id}/summary` | `ĐÃ CHỐT` | **BỊ CHẶN** | Bị chặn trên deploy do `POST /orders` lỗi `500`; đồng thời `GET /api/v1/orders/{id}/summary` trả **`404 NOT_FOUND`** (`CHƯA CÓ`, `6a12721f-...`, `fb308920-...`). | **Mục B:** `orders.test.js` pass decimal `3.00 * 1234567.89 = "3703703.67"`; Sale B không test được trên deploy. |
| **D01** | Sale gửi yêu cầu giữ xe; Admin duyệt xe có VIN, đúng cấu hình, khả dụng | `ĐÃ CHỐT` | **BỊ CHẶN** | Bị chặn trên deploy vì `POST /orders` trả `500` và `POST /vehicles` trả `422` (không được phép giữ xe seed vì `release` cũng bị khóa `422`). | **Mục B:** `allocations.test.js` pass in-memory; qua `shared/idempotency.js` trên Postgres thật sẽ vẫn dính lỗi `canonical(Date)` `500`. |
| **D02** | Thiếu VIN / sai màu-phiên bản / xe không khả dụng bị từ chối | `ĐÃ CHỐT` | **BỊ CHẶN** | Bị chặn tạo fixture order/vehicle trên deploy (`POST /orders` `500`, `POST /vehicles` `422`). | **Mục B:** `allocations/service.js:39-41` và `allocations.test.js` từ chối `422`/`409`. |
| **D03** | Hai kết nối duyệt cùng VIN -> chỉ 1 giữ thành công, bên kia `409` | `ĐÃ CHỐT` | **BỊ CHẶN** | Bị chặn tạo fixture order/vehicle trên deploy (`POST /orders` `500`, `POST /vehicles` `422`). | **Mục B:** `allocations/store.js` + constraint `vehicle_allocations_one_unreleased_vehicle` & `allocations.postgres.test.js` (chưa chạy vì test này `COMMIT` thật). |
| **D04** | Sale không tự duyệt VIN (`403`) | `ĐÃ CHỐT` | **ĐẠT** | `sale` gọi `POST /api/v1/allocation-requests/90000000-0005-4000-8000-000000000001/approve` trên Render -> `403 FORBIDDEN` (`84b15523-...`). | — |
| **D05** | Admin từ chối giữ xe có lý do và thông báo | `ĐÃ CHỐT` | **BỊ CHẶN** | Bị chặn tạo yêu cầu QA trên deploy; thêm nữa `adapters.js` không sinh notification. | **Mục B:** `allocations/service.js:33` bắt buộc `reason` (`422` nếu thiếu). |
| **D06** | Giải phóng / đổi VIN cần lý do và phê duyệt; giữ lịch sử cũ | `ĐÃ CHỐT` / `CHƯA XÁC MINH` | **CHỜ NGHIỆP VỤ** | Render `POST /allocations/{id}/release` & `POST /allocations/{id}/replace` đều trả **`422 BUSINESS_RULE_UNCONFIGURED`**. | `allocations/router.js:18` cố tình chặn fail-closed chờ duyệt quy trình. |
| **D07** | Retry cùng `Idempotency-Key` khi phân bổ không tạo trùng | `ĐỀ XUẤT` | **BỊ CHẶN** | Bị chặn tạo đơn/phân bổ trên deploy; và `executeIdempotent` dính lỗi `canonical(Date)` `500`. | — |
| **E01** | Sale gửi yêu cầu cọc -> Kế toán thấy yêu cầu / thông báo | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | `POST /orders` lỗi `500` chặn tạo yêu cầu mới; `GET /payment-requests` của `ketoan` đọc seed `200` (`total=8`), nhưng `adapters.js` không sinh notification (`TC05`). | Code `payments/service.js` cũng trả `Date` vào `idempotency.run` nên `POST /payment-requests` sẽ lỗi `500`. |
| **E02** | Yêu cầu đang chờ không làm tăng `confirmedPaid` (`/payment-summary`) | `ĐÃ CHỐT` | **CHƯA CÓ** | `GET /api/v1/orders/{id}/payment-summary` trả **`404 NOT_FOUND`** trên Render (`3ff455f5-...`, `54920935-...`) và Local (`54d84e61-...`). | UI `views/orders/detail.ejs:683-691` tự cộng ở client bằng JS `Number` và trừ cả `expectedFinancedAmount`. |
| **E03** | Sale cố tự xác nhận cọc -> `403`, không tăng thực thu | `ĐÃ CHỐT` | **ĐẠT** | `sale` gọi `POST /payment-requests/.../confirm` trên Render (`3927e5f9-...`) & Local với UUID thật (`a725da3e-...`) -> `403 FORBIDDEN`. | Lưu ý `payment-summary` chưa có (theo dõi ở E02). |
| **E04** | Kế toán từ chối thiếu `reason` `422`; có `reason` `200` + thông báo Sale | `ĐÃ CHỐT` | **BỊ CHẶN** | Bị chặn tạo đơn/phiếu thu QA trên Render (`POST /orders` `500`). | **Mục B:** `payments/service.js:44` bắt buộc `reason`, nhưng `idempotency.run` gặp `Date` sẽ lỗi `500` trên Postgres; `adapters.js` không phát notification. |
| **E05** | Kế toán xác nhận đúng khoản thu -> ghi actor, thời gian, lịch sử | `ĐÃ CHỐT` | **BỊ CHẶN** | Bị chặn tạo đơn/phiếu thu QA trên Render (`POST /orders` `500`) và `payment-summary` trả `404`. | **Mục B:** `payments-postgres.integration.test.js` (rollback DB) pass tầng store `decide()`. |
| **E06** | Hai xác nhận đồng thời / retry không cộng tiền hai lần | `ĐÃ CHỐT` | **BỊ CHẶN** | Bị chặn tạo đơn/phiếu thu QA trên Render (`POST /orders` `500`). | **Mục B:** `payments/service.js:50` chặn `status !== 'pending'` (`409`); `shared/idempotency.js` hiện crash `500` với `Date`. |
| **E07** | Khi chưa duyệt chênh lệch, `confirmedAmount` phải khớp `amount` | `CHƯA XÁC MINH` | **BỊ CHẶN** | Bị chặn tạo phiếu thu QA trên Render (`POST /orders` `500`). | **Mục B:** `payments/service.js:51` có kiểm `amount(row.amount) !== clean.confirmedAmount` -> `422 BUSINESS_RULE_UNMET`. |
| **E08** | Hoàn / hủy / điều chỉnh thanh toán (`payment-adjustments`) | `ĐỀ XUẤT` / `CHƯA XÁC MINH` | **CHƯA CÓ** | Toàn bộ 5 endpoint `payment-adjustments` (`POST .../adjustments`, `GET /payment-adjustments`, `approve`, `reject`, `settle`) trả **`404 NOT_FOUND`** (`fe2e0775-...`, `439a66ad-...`). | Chưa triển khai trong `payments/router.js`. |
| **E09** | Không khóa cứng mức cọc 20tr hoặc 50tr | `ĐÃ CHỐT` | **BỊ CHẶN** | Bị chặn tạo đơn/phiếu thu QA trên Render (`POST /orders` `500`). | **Mục B:** `payments/service.js:8` chỉ kiểm số dương `numeric(18,2)`, không hard-code 20tr/50tr. |
| **E10** | Thông báo cho vay không phải giải ngân; không cho client tự đặt `disbursed` | `ĐÃ CHỐT` | **CHỜ NGHIỆP VỤ** | `PUT /orders/{id}/bank-loan` đặt `status: "disbursed"` bị chặn `422 BUSINESS_RULE_UNMET` (`fc283896-...`); nhưng cập nhật `notice_received` cũng bị chặn `422 BUSINESS_RULE_UNCONFIGURED` (`loanTransition`). | — |
| **E11** | Có thông báo vay nhưng thiếu tiền thực nhận không được tự giao xe | `ĐÃ CHỐT` | **CHỜ NGHIỆP VỤ** | `GET /handovers/{id}/readiness` trả `200 { ready: false, blockers: [{ code: "BUSINESS_RULE_UNCONFIGURED" }] }` (`075dc9fc-...`, `4daab0f3-...`). | Fail-closed không cho giao, nhưng rule đối chiếu tiền/vay cụ thể chưa cấu hình. |
| **E12** | Ghi nhận hóa đơn phát hành ngoài; web không tự phát hành VAT | `ĐÃ CHỐT` / `CHƯA XÁC MINH` | **KHÔNG ĐẠT** | API: `sale` gọi `complete`/`reject` bị chặn `403` (`cd2634ba-...`, `0f390dac-...`), `invoiceTransition` chờ nghiệp vụ (`422`). **Nhưng UI `views/finance/invoices.ejs:538,559` hiển thị `"Ký Số & Phát Hành Hóa Đơn"` và `"phát hành thành công HĐĐT..."` trái đặc tả.** | — |
| **F01** | Upload file private đúng loại/dung lượng (`POST /files`); sai loại bị chặn | `ĐÃ CHỐT` | **BỊ CHẶN** | `text/plain` -> `422` (`02aba2ba-...`); PDF giả chữ ký -> `422` (`ccca09cd-...`); PDF hợp lệ -> **`503 SERVICE_UNAVAILABLE`** (`Chua cau hinh Supabase Storage.`, `4a2f48f8-...`). | Render chưa cấu hình `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`. |
| **F02** | Tải file private theo quyền, không lộ bucket/objectKey | `ĐÃ CHỐT` | **BỊ CHẶN** | Unauth -> `401`; các vai trò gọi `zeroUuid` -> `404` không lộ bucket/key. Không upload được file thật để test tải file thật vì F01 `503`. | — |
| **F03** | Quản lý hồ sơ chứng từ cho 4 tổ hợp hợp đồng | `ĐÃ CHỐT` | **CHỜ NGHIỆP VỤ** | `GET /orders/{id}/documents` -> `200` (`sale`/`admin`/`ketoan`/`quanly`), `403` (`dangky`, `ffc199f5-...`); `POST` thiếu `If-Match` -> `428`; đủ header bị `422 BUSINESS_RULE_UNCONFIGURED` (`policies.js:355`). | — |
| **F04** | Mẫu hợp đồng 4 trang / 8 điều, điền đúng dữ liệu & preview PDF | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | Live `GET /print/contract` (`200`, `72cb01cc-...`) có 4 trang & 4 mode JS, **nhưng chỉ có 7 điều (`ĐIỀU 1`–`ĐIỀU 7`, thiếu Điều 8)**, dùng dữ liệu demo tĩnh (`NGUYỄN THÀNH LONG`), không nối API. `/document-versions/{id}/preview` -> `422 BUSINESS_RULE_UNCONFIGURED`. | — |
| **F05** | Snapshot hợp đồng do server tạo; bản đã ký bất biến | `ĐÃ CHỐT` | **CHỜ NGHIỆP VỤ** | `POST /documents/{id}/versions`, `GET/PATCH /draft` bị `422 BUSINESS_RULE_UNCONFIGURED` (`policies.js:360-361`) chờ mẫu gốc được duyệt. | — |
| **F06** | Sửa thông tin khách sau ký không đổi bản ký cũ | `ĐÃ CHỐT` | **BỊ CHẶN** | Không tạo/ký được document thật trên Render (`POST /orders` `500`, `signed-versions` `422 BUSINESS_RULE_UNCONFIGURED`). | **Mục B:** `documents/service.js:23-24` & `documents.test.js` chặn sửa khi `is_signed = true`. |
| **F07** | Chưa đủ điều kiện ký / chưa có mẫu duyệt không được tự vượt | `ĐÃ CHỐT` / `CHƯA XÁC MINH` | **CHỜ NGHIỆP VỤ** | `documents/router.js:14-15` khóa fail-closed `/preview` và `/signed-versions` bằng `422 BUSINESS_RULE_UNCONFIGURED`. | — |
| **F08** | Tạo/giao hồ sơ đăng ký đúng phạm vi | `ĐỀ XUẤT` | **CHỜ NGHIỆP VỤ** | `GET /registration-cases` -> `200` (`quanly`/`admin`/`dangky`/`sale`), `403` (`ketoan`, `d48106aa-...`); `POST /registration-case` -> `dangky` `403` (`6c6fe3ca-...`), `sale` `422 BUSINESS_RULE_UNCONFIGURED` (`2bdbafbe-...`). | — |
| **F09** | Đăng ký báo thiếu giấy tờ, Sale bổ sung, không tự hoàn tất | `ĐỀ XUẤT` | **CHỜ NGHIỆP VỤ** | `GET /checklist` -> `200` (4 mục seed); `accept`, `POST /checklist`, `submit-document` đều trả `422 BUSINESS_RULE_UNCONFIGURED` (`bbf6eb20-...`, `c6a75b0f-...`, `b2e32ffa-...`). | — |
| **F10** | Đăng ký cập nhật biển số không sửa giá/VIN; giữ nguyên VIN | `ĐÃ CHỐT` (không sửa giá/VIN) / `ĐỀ XUẤT` (luồng) | **ĐẠT** *(phân quyền)* / *(transition chờ duyệt)* | `dangky` xem `/orders/{id}` ẩn hoàn toàn `salePrice` (`0e362397-...`), `PATCH /orders/{id}` trả `403` (`4d1d5a58-...`); `PATCH /registration-cases/{id}` (`status`+`licensePlate`) trả `422` (`e18132b3-...`). *(Gộp theo đúng bảng: đánh **ĐẠT** cho phần kiểm soát quyền F10 hoặc xem F09/TC13 cho phần transition)*. | **Lưu ý:** tách rõ: quyền không sửa giá/VIN đạt (`ĐẠT`); riêng thao tác đổi `status`+`licensePlate` trên case đang `CHỜ NGHIỆP VỤ` (xem TC13). |
| **F11** | Thiếu tiền/VIN/hồ sơ/checklist/bản ký thì từ chối giao xe (`complete`) | `ĐÃ CHỐT` | **CHỜ NGHIỆP VỤ** | `GET /handovers/{id}/readiness` -> `200 { ready: false }` (`075dc9fc-...`); `POST /handovers/{id}/complete` -> `422 BUSINESS_RULE_UNCONFIGURED` (`b444baeb-...`), không mark delivered. | — |
| **F12** | `readiness` đọc tại thời điểm kiểm tra; `complete` kiểm tra lại trong transaction | `ĐÃ CHỐT` | **CHỜ NGHIỆP VỤ** | `readiness` & `complete` đều gọi `checkConditions` (trong `complete` có `lock: true` trong transaction), hiện trả `BUSINESS_RULE_UNCONFIGURED`. | — |
| **F13** | Biên bản bàn giao đủ 5 trang; ô kiểm & đồng ý không tự đánh dấu | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | Live `GET /print/handover` (`200`, `c36fe506-...`) có 5 trang, **NHƯNG tất cả 24/48 ô PDI ("Đạt") đều đánh dấu sẵn `class="pdi-check-box checked"`**, thiếu mục chọn đồng ý dữ liệu cá nhân & khuyến mại, và dùng dữ liệu demo cứng (`TRẦN QUỐC BẢO`). | — |
| **F14** | Sale không tự đánh dấu đồng ý dữ liệu cá nhân / ký thay chức danh | `ĐÃ CHỐT` | **CHỜ NGHIỆP VỤ** | API `PATCH /handover-checklist-items/{id}` khóa `422 BUSINESS_RULE_UNCONFIGURED` (`policies.js:430`); mẫu `/print/handover` còn thiếu phần tích chọn của khách (xem F13). | — |
| **G01** | Yêu cầu ngoại lệ / chuyển Sale có người yêu cầu, lý do và lịch sử | `ĐÃ CHỐT` / `ĐỀ XUẤT` | **CHỜ NGHIỆP VỤ** | `GET /approval-requests` -> `200` đúng phạm vi; `quanly` tạo -> `403` (`8213b93d-...`); `sale` tạo -> `422 BUSINESS_RULE_UNCONFIGURED` (`e36517fc-...`, `c48197d4-...`). | — |
| **G02** | Chỉ Quản lý được phân công mới duyệt/từ chối ngoại lệ | `ĐÃ CHỐT` | **CHỜ NGHIỆP VỤ** | `sale`/`admin`/`ketoan`/`dangky` gọi `/approve` -> `403` (`53eb5610-...`, `1fde6367-...`, `d458849f-...`, `f69ec5b9-...`); `quanly` gọi `/approve` & `/reject` -> `422 BUSINESS_RULE_UNCONFIGURED` (`94eebb55-...`, `c1b6688a-...`). | — |
| **G03** | Phê duyệt Quản lý không thay thế Kế toán xác nhận thực thu | `ĐÃ CHỐT` | **ĐẠT** | `quanly` gọi `POST /payment-requests/{id}/confirm` -> `403 FORBIDDEN` (`26e4db73-...`). | — |
| **G04** | Thông báo online (SSE) & offline lưu server, không gửi trùng | `ĐÃ CHỐT` (lưu server) / `ĐỀ XUẤT` (SSE) | **KHÔNG ĐẠT** | `GET /notifications` & `/unread-count` trả `200` với 10 thông báo seed; **tuy nhiên `GET /notifications/events` (SSE) trả `422 BUSINESS_RULE_UNCONFIGURED` (`f0673a30-...`) và `adapters.js` không sinh notification khi phát sinh nghiệp vụ mới**. | Xem thêm `adapters.js:223,251-272`. |
| **G05** | Mở target thông báo kiểm tra quyền; nội dung không lộ PII nhạy cảm | `ĐÃ CHỐT` | **ĐẠT** | Quét 10 thông báo seed qua 5 vai trò: 0 trường hợp chứa CCCD 9/12 số, `password`, `token`, `cccd`. | — |
| **G06** | Audit log không lộ mật khẩu/token/snapshot nhạy cảm; đúng quyền | `ĐÃ CHỐT` | **ĐẠT** | `GET /audit-logs`: `quanly` -> `200` (`fa2c2d06-...`), 4 vai trò kia -> `403` (`1f956c46-...`, `3271fa82-...`, `8cc19770-...`, `0b10b80e-...`); chỉ trả metadata + `reason`, không trả `beforeData`/`afterData`/bí mật. | — |
| **G07a** | Dashboard phân quyền trường & dữ liệu theo vai trò | `ĐÃ CHỐT` | **ĐẠT** | `GET /dashboard` (`200` cả 5 role) lọc đúng khối và phạm vi bản ghi (`sale` thấy `pendingPayments.count: 1`, `quanly`/`ketoan` thấy `2`, `dangky` chỉ thấy `overdueRegistrations` & `myTasks`). | — |
| **G07b** | Tìm kiếm (`GET /api/v1/search`) phân quyền theo vai trò | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | **`sale` gọi `GET /api/v1/search` bị `403 FORBIDDEN`** trên cả `q=ORD`, `q=SO`, `q=QA-DOC-...` (`7c2dc910-...`, `bede69e1-...`, `0ec614e3-...`). | Mismatch giữa `policies.js:564` (`customer: 'createdBy'`) và `reporting/service.js:73` (đòi object `{ kind: 'createdBy' }`). |
| **G08a** | Báo cáo doanh số/vận hành JSON theo quyền; không bịa số hoa hồng | `ĐÃ CHỐT` / `CHƯA XÁC MINH` | **ĐẠT** | `reports/sales`: `quanly` `200` (2 rows), `sale` `200` (1 row của mình), `sale?saleId=<other>` `403` (`07767db1-...`), `admin`/`ketoan`/`dangky` `403`; `commissionAmount` = `null` trên mọi dòng. `reports/operations`: chỉ `quanly` `200`. | — |
| **G08b** | Xuất Excel báo cáo (`GET /reports/{sales\|operations}/export`) | `ĐÃ CHỐT` / `ĐỀ XUẤT` | **CHƯA CÓ** | `GET /reports/sales/export` & `/operations/export` trả `422 BUSINESS_RULE_UNCONFIGURED` (`Chua cau hinh xuat bao cao XLSX.`, `36782ca7-...`, `46f3fb8c-...`, `ad12adca-...`). | `overrides.reportExportXlsx` chưa triển khai trong `server.js`. |
| **G09** | Phiếu Ford: `Quantity × WS price` & tổng chính xác theo mẫu duyệt | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | **`POST /api/v1/ford-order-requests` (`admin`) lỗi `500 INTERNAL_ERROR`** (`1754dc89-6698-4c5e-9242-e28eb7c1dc46`). | Lỗi gốc `canonical(Date)` trong `src/shared/idempotency.js:9` khi `ford-orders/service.js` trả `Date` object. |
| **G10** | Xuất phiếu Ford không tự gửi hãng, không tự tăng Stock | `ĐÃ CHỐT` / `CHƯA XÁC MINH` | **CHỜ NGHIỆP VỤ** | Trên phiếu seed `90000000-0014-4000-8000-000000000003`: `GET` trả `200` (`admin`/`quanly`), **`POST .../export` trả `422 BUSINESS_RULE_UNCONFIGURED`** (`Chua co mau DEALER PAYMENT FORM REQUEST duoc duyet.`, `b97220e0-...`); Stock không tăng. | — |
| **G11** | Quyền & giao diện Kho xe / Xuất phiếu Ford (`/print/ford-order`, `/vehicles`) | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | `/print/ford-order` truy cập **công khai `200` không cần đăng nhập**, hiển thị dữ liệu tĩnh `DPR-2026-Q1-0045` (gồm cả cột `Số VIN Dự Kiến Cấp` không đúng nghiệp vụ đặt xe chưa VIN) và nút Excel chỉ chạy `alert(...)`; `dangky` gọi `GET /vehicles` bị `403` (`2ff09cd0-...`). | — |

---

## 3. Bảng kết quả chi tiết 16 ca nghiệm thu (`TC01–TC16`)

| Mã | Kịch bản nghiệm thu trong Đặc tả | Phân loại Spec | Trạng thái (Deploy thật) | Bằng chứng trực tiếp & Ghi chú |
|---|---|---|---|---|
| **TC01** | Sale & Kế toán đăng nhập, menu và API khác nhau theo quyền | `ĐÃ CHỐT` | **ĐẠT** | Chrome CDP + API trên Render: `sale` login `200` (7 link bán hàng, bị `403` ở confirm/duyệt VIN/tạo xe/Ford); `ketoan` login `200` (6 link tài chính/đơn, bị `403` ở duyệt VIN/sửa giá đơn/tạo xe/Ford). *(Ghi nhận ngoại lệ ở góc độ Admin: xem A01b; lỗi `GET /orders` gọi `/users` 403 trên mọi vai trò: xem Lỗi P2-04).* |
| **TC02** | Admin import VIN đã tồn tại -> cảnh báo trùng, không tạo bản ghi thứ 2 | `ĐÃ CHỐT` | **CHƯA CÓ** | `GET /vehicles/import-template` trả `422` (`449b7ded-...` do bắt nhầm route `:id`); `POST /vehicle-imports/preview` & `commit` trả `404 NOT_FOUND` (`0c891df4-...`, `bd350062-...`). Ngoài ra `POST /vehicles` trực tiếp cũng bị `422 BUSINESS_RULE_UNCONFIGURED`. |
| **TC03** | Không còn Stock -> chỉ cho đơn chờ xe, không xác nhận giữ VIN | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | `GET /stock` trả `available: null` cho mọi cấu hình (chưa phân biệt hết xe hay còn xe), và `POST /api/v1/orders` tạo đơn chờ xe trên Render trả **`500 INTERNAL_ERROR`** (`10a9feb4-0807-4fa5-b0ec-764a7c3cae42`) do bug `canonical(Date)`. |
| **TC04** | Hai Sale cùng xin giữ VIN -> chỉ một phân bổ hiệu lực | `ĐÃ CHỐT` | **BỊ CHẶN** | Bị chặn test đồng thời trên deploy vì `POST /orders` trả `500` và `POST /vehicles` trả `422 BUSINESS_RULE_UNCONFIGURED` (không được phép giữ xe seed `VNPMF2026*` vì `/release` cũng khóa `422`). *(Mục B: cơ chế khóa `FOR UPDATE` + unique index `vehicle_allocations_one_unreleased_vehicle` có trong `allocations/store.js` & DB schema).* |
| **TC05** | Yêu cầu cọc thông báo Kế toán online/offline | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | `src/api/adapters.js:223,251-272` (`recordEvents`) chỉ ghi `audit_logs`, không gọi `notificationService.publish` và đặt `canReceiveNotification = () => false`; `GET /api/v1/notifications/events` (SSE) trả `422 BUSINESS_RULE_UNCONFIGURED` (`f0673a30-...`); `POST /orders` & `POST /payment-requests` dính bug `canonical(Date)` `500`. |
| **TC06** | Sale tự xác nhận cọc bị server từ chối, không tăng thực thu | `ĐÃ CHỐT` | **ĐẠT** *(từ chối 403)* | `sale` gọi `POST /payment-requests/{id}/confirm` bị từ chối `403 FORBIDDEN` cả trên Render (`3927e5f9-...`) và Local với UUID thật (`a725da3e-...`). *(Lưu ý endpoint `GET /orders/{id}/payment-summary` chưa có `404` — theo dõi riêng tại E02).* |
| **TC07** | Kế toán từ chối cọc có lý do -> Sale nhận thông báo, thấy lý do | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | Bị lỗi `POST /orders` `500` chặn tạo phiếu thu QA trên Render, đồng thời `adapters.js` không sinh notification khi `payment.reject`, và thao tác `reject` trên `idempotency.run` cũng dính bug `canonical(Date)` `500`. |
| **TC08** | Phiếu Ford đúng cột, công thức `Quantity × WS price` & tổng | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | `POST /api/v1/ford-order-requests` trả **`500 INTERNAL_ERROR`** (`1754dc89-...`) do bug `canonical(Date)`; `POST /ford-order-requests/{id}/export` trên phiếu seed trả `422 BUSINESS_RULE_UNCONFIGURED` (`b97220e0-...`); `/print/ford-order` dùng dữ liệu cứng và nút Excel chỉ `alert(...)`. |
| **TC09** | Tạo hợp đồng 4 trường hợp đúng mẫu 4 trang, đủ 8 điều, điền đúng khách/xe | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | Live `GET /print/contract` (`200`, `72cb01cc-...`) có 4 trang và 4 mode nhưng **thiếu Điều 8** (chỉ có `ĐIỀU 1`–`ĐIỀU 7`), dùng dữ liệu demo tĩnh; API tạo chứng từ/preview bị khóa `422 BUSINESS_RULE_UNCONFIGURED`. |
| **TC10** | Sửa khách sau khi đã ký không đổi bản hợp đồng đã ký | `ĐÃ CHỐT` | **BỊ CHẶN** | Bị chặn trên deploy do `POST /orders` `500` và API tạo/ký chứng từ trả `422 BUSINESS_RULE_UNCONFIGURED`. *(Mục B: `documents.test.js` pass cơ chế bất biến `is_signed = true`).* |
| **TC11** | Đơn vay có thông báo nhưng chưa giải ngân -> mở xử lý hồ sơ, chưa tự giao | `ĐÃ CHỐT` / `CHƯA XÁC MINH` | **CHỜ NGHIỆP VỤ** | `PUT /bank-loan` chặn đặt `disbursed` (`422 BUSINESS_RULE_UNMET`), nhưng `loanTransition` và `invoiceTransition` và `checkHandoverConditions` đều trả `422 BUSINESS_RULE_UNCONFIGURED`; `GET /handovers/{id}/readiness` trả `ready: false`. |
| **TC12** | Đăng ký báo thiếu giấy tờ -> Sale nhận thông báo, bổ sung, không tự hoàn tất | `ĐỀ XUẤT` | **CHỜ NGHIỆP VỤ** | Live `POST /registration-checklist-items/{id}/submit-document` (`sale`) trả `422 BUSINESS_RULE_UNCONFIGURED` (`b2e32ffa-...`). |
| **TC13** | Đăng ký cập nhật biển số -> giữ nguyên VIN, thông báo Sale & Admin | `ĐỀ XUẤT` | **CHỜ NGHIỆP VỤ** | Live `PATCH /registration-cases/{id}` (`status`+`licensePlate`) trả `422 BUSINESS_RULE_UNCONFIGURED` (`e18132b3-...`); `adapters.js` cũng chưa phát notification. |
| **TC14** | Sale giao xe trước khi đủ tiền bị từ chối hoàn tất | `ĐÃ CHỐT` | **CHỜ NGHIỆP VỤ** | Live `GET /handovers/{id}/readiness` trả `ready: false` (`075dc9fc-...`) và `POST /handovers/{id}/complete` trả `422 BUSINESS_RULE_UNCONFIGURED` (`b444baeb-...`), không mark delivered; tuy nhiên rule kiểm tra cụ thể tiền thực nhận (`HANDOVER_PAYMENT_UNMET`) chưa cấu hình. |
| **TC15** | Xuất BBBG đủ 5 trang, mục kiểm/đồng ý chưa tự đánh dấu | `ĐÃ CHỐT` | **KHÔNG ĐẠT** | Live `GET /print/handover` (`200`, `c36fe506-...`) đủ 5 trang **nhưng tất cả 24/48 ô PDI ("Đạt") bị tích sẵn `checked`**, thiếu mục lựa chọn đồng ý dữ liệu cá nhân/khuyến mại, và dùng dữ liệu tĩnh. |
| **TC16** | Quản lý chuyển Sale đứng tên -> có duyệt & lịch sử, không suy diễn hoa hồng | `CHƯA XÁC MINH` | **CHỜ NGHIỆP VỤ** | Live `POST /approval-requests` (`deal_transfer`) -> `422 BUSINESS_RULE_UNCONFIGURED` (`e36517fc-...`); `POST /deals/{id}/transfer` -> `404 CHƯA CÓ` (`c6384dc0-...`); `POST /orders/{id}/transfer` với `quanly` -> **`403 FORBIDDEN`** (`8331e88e-...`, lỗi phân quyền `policies.js:225-231`); `reports/sales` giữ `commissionAmount: null`. |

---

## 4. Kết quả 2 luồng kiểm thử xuyên 5 vai trò (End-to-End)

### 4.1. Luồng chính — Khách không vay (Mục 6.1, 13 bước)

| Bước | Hành động & Vai trò | Trạng thái trên Deploy thật | Kết quả quan sát & Bằng chứng |
|---|---|---|---|
| **1** | Admin chọn/tạo dòng xe, phiên bản, màu & xe có VIN giả | **CHỜ NGHIỆP VỤ** | Tạo danh mục `QACAR-M-2331` (`201`), nhưng `POST /api/v1/vehicles` bị `422 BUSINESS_RULE_UNCONFIGURED` (`f0d96fad-...`). |
| **2** | Sale tạo khách cá nhân & kiểm tra trùng | **ĐẠT** | `GET /customers/duplicate-check` (`200`) + `POST /customers` (`201`, `email: null`). |
| **3** | Sale tạo deal & tạo đơn không vay | **KHÔNG ĐẠT** | `POST /deals` (`201`), nhưng **`POST /api/v1/orders` trả `500 INTERNAL_ERROR`** (`5e6de61c-...`) do bug `canonical(Date)` trong `src/shared/idempotency.js:9`. |
| **4** | Xác minh tạo đơn chưa tự giữ VIN | **BỊ CHẶN** | Dừng luồng mới do bước 3 lỗi `500`. *(Trên code `orders/service.js:21`, tạo đơn không gọi `vehicle_allocations`).* |
| **5** | Sale gửi yêu cầu giữ xe; Admin duyệt VIN | **BỊ CHẶN** | Dừng do bước 1 (`422`) & bước 3 (`500`). |
| **6–8** | Sale gửi yêu cầu cọc -> xác minh `confirmedPaid` không tăng -> Kế toán xác nhận | **KHÔNG ĐẠT / CHƯA CÓ** | `payment-summary` trả `404 CHƯA CÓ`; `POST /payment-requests` & `/confirm` dính bug `canonical(Date)` `500`; `adapters.js` không sinh notification (`TC05`). |
| **9** | Sale tạo hợp đồng nháp & kiểm điều kiện ký | **CHỜ NGHIỆP VỤ** | Fail-closed `422 BUSINESS_RULE_UNCONFIGURED` (`policies.js:355-361`); mẫu `/print/contract` thiếu Điều 8 (`KHÔNG ĐẠT`). |
| **10** | Chuyển hồ sơ đăng ký & bộ phận Đăng ký xử lý checklist | **CHỜ NGHIỆP VỤ** | Fail-closed `422 BUSINESS_RULE_UNCONFIGURED` (`allowInitial`, `caseTransition`, `itemTransition`). |
| **11–12** | Kiểm tra điều kiện tiền/xe/hồ sơ/BBBG & Sale bàn giao | **CHỜ NGHIỆP VỤ** | `readiness` trả `ready: false`, `complete` trả `422 BUSINESS_RULE_UNCONFIGURED`; `/print/handover` tích sẵn 24 ô PDI (`KHÔNG ĐẠT`). |
| **13** | Kiểm tra trạng thái, lịch sử, notification & quyền xem | **BỊ CHẶN** | Dừng do các bước ghi trước đó chưa thông suốt trên deploy. |

### 4.2. Luồng khách vay ngân hàng (Mục 6.2, 7 bước)

| Bước | Hành động & Vai trò | Trạng thái trên Deploy thật | Kết quả quan sát & Bằng chứng |
|---|---|---|---|
| **1** | Sale tạo khách công ty & đơn `bank_loan` | **KHÔNG ĐẠT** | Tạo khách công ty (`201`, `8b75998d-...`) thành công, nhưng `POST /api/v1/orders` (`purchaseType: "bank_loan"`) lỗi **`500 INTERNAL_ERROR`** (`674351c6-...`, `10a9feb4-...`). |
| **2–3** | Ghi nhận thông báo cho vay, số tiền dự kiến & kiểm không tự tính thành giải ngân | **CHỜ NGHIỆP VỤ** | Trên đơn seed `90000000-0004-4000-8000-000000000002`: chặn tự gán `status: "disbursed"` (`422 BUSINESS_RULE_UNMET`, `fc283896-...`), nhưng `PUT /bank-loan` chuyển trạng thái bị `422 BUSINESS_RULE_UNCONFIGURED` (`loanTransition`). |
| **4** | Yêu cầu xuất hóa đơn theo điều kiện duyệt | **CHỜ NGHIỆP VỤ** | `invoiceTransition` bị `422 BUSINESS_RULE_UNCONFIGURED` (`policies.js:340`). |
| **5** | Thử giao xe khi chưa đủ tiền thực nhận | **CHỜ NGHIỆP VỤ** | `GET /handovers/{id}/readiness` trả `ready: false` (`075dc9fc-...`) và `/complete` trả `422` (`b444baeb-...`), không cho giao. |
| **6–7** | Kế toán xác nhận đối ứng/giải ngân thực tế & hoàn tất giao | **CHỜ NGHIỆP VỤ** | `applyDisbursement` và `checkHandoverConditions` chưa được cấu hình (`422 BUSINESS_RULE_UNCONFIGURED`). |

---

## 5. Danh sách lỗi phân loại `P0 → P3`

*(Ghi nhận khách quan kết quả quan sát trên deploy/code; hướng xử lý đề xuất tách riêng ở Mục 10).*

### Mức P0 — Nghiêm trọng (Chặn luồng cốt lõi / Rủi ro toàn hệ thống)

- **BUG-P0-01: Toàn bộ API tạo/xử lý qua `sharedIdempotency` gặp `500 INTERNAL_ERROR` do lỗi `Date` object trong `canonical()`**
  - **Vai trò / Actor:** `sale`, `admin`, `ketoan`, `quanly`, `dangky`.
  - **Điều kiện trước:** Gọi API có dữ liệu thật từ PostgreSQL (`pg` trả `Date` object cho cột `timestamptz`/`date`).
  - **Bước tái hiện:**
    1. Đăng nhập `sale` -> gọi `POST /api/v1/orders` với khách hợp lệ, `variantId`, `colorId` hợp lệ và `Idempotency-Key: <uuid>`.
    2. Hoặc đăng nhập `admin` -> gọi `POST /api/v1/ford-order-requests` với 2 dòng sản phẩm hợp lệ và `Idempotency-Key: <uuid>`.
  - **Mong đợi:** `201 Created` trả DTO hợp lệ.
  - **Thực tế:** **`500 INTERNAL_ERROR`** (`"Da xay ra loi may chu."`) trên cả Render và Local.
  - **HTTP & `requestId`:** `POST /orders` Render `500` (`5e6de61c-6fd6-4a75-859d-adb9a1afbc70`, `f7352c15-07e3-425a-be3f-c10d98c78b7c`, `9bdb67da-7b76-45f9-a544-7b6ecc362013`), Local `500` (`23ec70d2-b6b2-405c-9b1a-9fd1fa8ddb39`); `POST /ford-order-requests` Render `500` (`1754dc89-6698-4c5e-9242-e28eb7c1dc46`).
  - **Bằng chứng nguồn:** `src/shared/idempotency.js:5-11,39` (`Object.getPrototypeOf(value) === Object.prototype`) ném `TypeError('Request body must contain JSON values only')` khi DTO từ `orders/service.js:12`, `ford-orders/service.js:31-32`, `payments/service.js:13-14`, `finance/service.js:13-15`, `allocations/service.js:7-9`, `documents/service.js:11-12`, `handovers/service.js:12`, `approvals/service.js:8` chứa `Date` object từ PostgreSQL. Unit test mock dùng chuỗi ISO nên lọt qua.

- **BUG-P0-02: Thiếu API công nợ/tổng hợp đơn `GET /api/v1/orders/{id}/payment-summary` & `/summary`; FE tự tính sai bằng JS `Number` và trừ trước tiền vay dự kiến**
  - **Vai trò:** `sale`, `ketoan`, `quanly`.
  - **Bước tái hiện:** Gọi `GET /api/v1/orders/90000000-0004-4000-8000-000000000001/payment-summary` hoặc `/summary`.
  - **Mong đợi:** Trả `200` `OrderBalance` (`decimal string` từ server, chỉ tính thực thu đã xác nhận).
  - **Thực tế:** **`404 NOT_FOUND`** (`3ff455f5-d344-4d7f-936c-835ce1648362`, `54d84e61-03e7-4362-9b25-14b06aa8de51`, `fb308920-...`). Trên FE [views/orders/detail.ejs](file:///D:/Web/phu_my_ford_demo/views/orders/detail.ejs#L683-L691) cộng tiền bằng JS `Number` và tính `remaining = Math.max(0, totalNum - confirmedTotal - loanAmt)` (trừ luôn `expectedFinancedAmount` chưa giải ngân vào số còn phải thu).

- **BUG-P0-03: Backend không bao giờ tự sinh `notifications` khi có sự kiện nghiệp vụ & SSE trả `422`**
  - **Vai trò:** `sale`, `ketoan`, `admin`, `quanly`, `dangky`.
  - **Mong đợi:** Khi Sale tạo yêu cầu cọc / giữ xe / đăng ký / ngoại lệ, người nhận online nhận SSE và offline đăng nhập lại thấy thông báo lưu trong DB.
  - **Thực tế & Bằng chứng:** `src/api/adapters.js:223` gán `canReceiveNotification = () => false`; `src/api/adapters.js:251-272` (`recordEvents`) chỉ gọi `recordAudit`, không gọi `notificationService.publish`; `GET /api/v1/notifications/events` trả `422 BUSINESS_RULE_UNCONFIGURED` (`f0673a30-...`).

### Mức P1 — Cao (Chặn luồng / Sai phân quyền / Sai đặc tả chứng từ / Hạ tầng)

- **BUG-P1-01: `GET /api/v1/search` trả `403 FORBIDDEN` cho toàn bộ tài khoản `sale`**
  - **Bước tái hiện:** Đăng nhập `sale` -> gọi `GET /api/v1/search?q=ORD` hoặc `q=SO`.
  - **Mong đợi:** `200` trả danh sách đơn/khách trong phạm vi của Sale và xe/mẫu xe.
  - **Thực tế:** **`403 FORBIDDEN`** (`7c2dc910-...`, `bede69e1-...`, `0ec614e3-...`).
  - **Nguyên nhân:** `src/api/policies.js:564` trả `customer: 'createdBy'` (chuỗi), trong khi `src/modules/reporting/service.js:73` yêu cầu object `{ kind: 'createdBy' }`.

- **BUG-P1-02: Render chưa cấu hình Supabase Storage (`503 SERVICE_UNAVAILABLE`)**
  - **Bước tái hiện:** Đăng nhập `sale` -> `POST /api/v1/files` với file PDF hợp lệ (`%PDF-1.4...`).
  - **Thực tế:** **`503 SERVICE_UNAVAILABLE`** (`"Chua cau hinh Supabase Storage."`, `4a2f48f8-1d49-4c08-a896-9498160496a9`), chặn `F01`, `F02`, upload CCCD/GPKD, chứng từ cọc, thông báo vay, bản ký hợp đồng và hồ sơ đăng ký.

- **BUG-P1-03: Mẫu hợp đồng `/print/contract` thiếu Điều 8 và biên bản `/print/handover` tích sẵn 24/48 ô PDI**
  - **Bước tái hiện:** Truy cập `GET /print/contract` (`72cb01cc-...`) và `GET /print/handover` (`c36fe506-...`).
  - **Thực tế:**
    - `/print/contract` chỉ có `ĐIỀU 1`–`ĐIỀU 7` (thiếu Điều 8 theo quy định 4 trang 8 điều); dùng dữ liệu demo cứng (`NGUYỄN THÀNH LONG`, `AN PHÁT`).
    - `/print/handover` đánh dấu sẵn `class="pdi-check-box checked"` (`✓`) trên toàn bộ 24 ô "Đạt", thiếu mục lựa chọn đồng ý dữ liệu cá nhân & khuyến mại, và dùng dữ liệu tĩnh (`TRẦN QUỐC BẢO`). Vi phạm trực tiếp Đặc tả mục 5.6, 9, TC09, TC15.

- **BUG-P1-04: Sidebar của `admin` hiển thị menu cả 5 vai trò (kể cả `/admin/users` khi thiếu `user.manage`) & SSR DOM chứa đủ 17 link cho mọi role**
  - **Bước tái hiện:** Đăng nhập `admin` bằng Chrome -> xem sidebar trái và click `/admin/users`.
  - **Thực tế:** `views/partials/sidebar.ejs:4,423` hiện toàn bộ 21 link của cả 5 vai trò cho `admin`; vào `/admin/users` gọi `/api/v1/users`, `/roles`, `/permissions` đều bị `403`. Ở SSR HTML, mọi role đều nhận đủ 17 thẻ `<a>` trong DOM.

- **BUG-P1-05: Giới hạn đăng nhập `auth_login_limits` đếm cả lần đăng nhập THÀNH CÔNG và khóa theo IP dùng chung**
  - **Bước tái hiện:** Nhiều người dùng cùng văn phòng (chung IP NAT) hoặc 1 user đăng nhập đúng quá 10 lần trong 15 phút (`LOGIN_LIMIT=10, LOGIN_WINDOW_SECONDS=900`).
  - **Thực tế:** `src/modules/auth/service.js:34` gọi `limit(['ip:' + ip, 'user:' + username])` trước khi kiểm tra mật khẩu và tăng bộ đếm cả khi mật khẩu đúng -> gây `429 RATE_LIMITED` (`Retry-After: 643–820s`) cho các tài khoản hợp lệ cùng IP.

- **BUG-P1-06: Phân quyền `customers` với `dangky` (`403`) và lộ CCCD/dữ liệu nhạy cảm cho `admin`/`ketoan`/`quanly`**
  - **Thực tế:** `dangky` gọi `GET /customers` & `/customers/{id}` bị `403 FORBIDDEN` (`96d13bc3-...`, `292127b5-...`), trong khi `admin`, `ketoan`, `quanly` thấy toàn bộ 7 trường nhạy cảm gồm cả 12 số CCCD không che trên hồ sơ của Sale khác (`policies.js:184-199`).

- **BUG-P1-07: `POST /api/v1/orders/{id}/transfer` trả `403` cho `quanly`**
  - **Thực tế:** `quanly` gọi `POST /orders/{id}/transfer` nhận `403 FORBIDDEN` (`8331e88e-...`) vì `src/api/policies.js:225-231` gán `'transfer'` vào nhóm quyền `sale`-only, trái Hợp đồng API mục 4 (`M được phân quyền`).

- **BUG-P1-08: Khi tải đồng thời nhiều API trên một trang FE hoặc burst, Render từng trả `500 INTERNAL_ERROR` (`pg` pool `max: 10` / `connectionTimeoutMillis: 5000`)**
  - **Bằng chứng:** Chrome CDP ghi nhận lúc tải `/customers`, `/orders`, `/orders/create` dưới tài khoản `sale`, các `GET /api/v1/stock`, `/vehicle-models`, `/colors`, `/vehicle-variants`, `/notifications` trả `500` đồng loạt; `GET /api/v1/deals/duplicate-check` trả `500` ở burst (`61d5c92b-...`) nhưng trả `422` khi đơn lẻ (`fca531ef-...`); đăng nhập 5 role song song trả `500` cho `dangky` nhưng tuần tự trả `200`.

### Mức P2 — Trung bình (Thiếu tính năng / Lệch hợp đồng / UI chưa nối API)

- **BUG-P2-01:** Thiếu hoàn toàn route `GET /stock/export` (`404`), `POST /vehicle-imports/preview` (`404`), `POST /vehicle-imports/:id/commit` (`404`), `POST /deals/:id/transfer` (`404`), và 5 endpoint `payment-adjustments` (`404`). Route `GET /vehicles/import-template` bị `/vehicles/:id` bắt nhầm trả `422` (`449b7ded-...`).
- **BUG-P2-02:** `/print/ford-order`, `/print/contract`, `/print/handover`, `/print/receipt` đều mở công khai `200` không cần phiên đăng nhập, hiển thị dữ liệu demo cứng chưa nối API; nút xuất Excel ở `/print/ford-order` chỉ gọi `alert(...)`.
- **BUG-P2-03:** `views/finance/invoices.ejs:538,559` dùng nhãn `"Ký Số & Phát Hành Hóa Đơn"` và `"phát hành thành công HĐĐT..."` trái đặc tả mục 6.3 (website chỉ lưu thông tin hóa đơn phát hành ngoài).
- **BUG-P2-04:** Trang `/orders` trên browser tự động gọi `GET /api/v1/users?pageSize=100` (cho cả 5 role) gây `403` trên Console/Network, và với `dangky` gọi thêm `GET /api/v1/customers?pageSize=100` gây `403`.
- **BUG-P2-05:** Các trang FE bảo vệ nghiệp vụ (`/`, `/orders`, `/finance/*`, `/approvals`, `/registration`, `/admin/users`) đều render `200 OK` HTML shell kể cả khi chưa đăng nhập (fallback hiển thị giao diện/mock khi `401 /auth/me`), thay vì redirect hoặc chặn hoàn toàn ở server.
- **BUG-P2-06:** Lệch mã vai trò giữa DB/Auth (`ketoan`, `quanly`, `dangky`) và Hợp đồng API 2.2 (`accountant`, `manager`, `registration`).
- **BUG-P2-07:** Trong `vehicles/service.js:30-31` & `ford-orders/service.js:183-186`, validate schema payload (`422`) chạy trước kiểm tra quyền (`403`).

### Mức P3 — Nhỏ (UX/Mobile Responsive theo `AGENTS.md §6.1`)

- **BUG-P3-01 (Mobile `390×844` — `AGENTS.md §6.1`):**
  - `/orders/create` có 4 input (`#customer-source`, `#cust-type`) và `/customers` có 2 input (`#new-cust-type`) có `font-size: 13.3333px` (< `16px` quy chuẩn chống iOS auto-zoom).
  - Nhiều nút/liên kết tương tác trên Mobile dưới `44×44px`: các nút `Xem` (`57×34`), `Xử Lý Ngay` (`101×38`), `Đánh dấu đã đọc tất cả` (`164×32`), các nút modal `Đóng`/`Hủy`/`Đồng ý` (`42×42`, `89×42`), phân trang nút `1` (`39×44`), link `Quên mật khẩu?` (`323×19`).
  - *(Ghi nhận đạt trên Mobile: `overflowX: false` (`scrollWidth === 390`) trên cả 6 trang kiểm tra `/login`, `/`, `/stock`, `/orders`, `/orders/create`, `/customers`).*

---

## 6. Ma trận phân quyền thực tế (5 vai trò + `user.manage`)

*(Tổng hợp từ kiểm thử live Render trên API & Chrome CDP)*

| Tài nguyên / Hành động | `admin` | `sale` | `ketoan` | `quanly` | `dangky` | `user.manage` *(chưa gán)* |
|---|---|---|---|---|---|---|
| **Menu Sidebar hiển thị (UI)** | **21 link (cả 5 role — LỖI)** | 7 link | 6 link | 6 link | 4 link | *(nằm trong mục Admin)* |
| **Quản trị `/users`, `/roles`, `/permissions`** | `403` | `403` | `403` | `403` | `403` | `BỊ CHẶN` (thiếu user) |
| **Danh mục (`vehicle-models`, `colors`, ...)** | R/W (`wsPrice` 422) | R (ẩn `wsPrice`), W `403` | R (`wsPrice` hiện) | R (`wsPrice` hiện) | R (ẩn `wsPrice`) | — |
| **Xe (`GET/POST /vehicles`)** | R `200`, W `422` | R `403`, W `403` | R `200`, W `403` | R `200`, W `403` | R `403` | — |
| **Stock (`GET /stock`)** | `200` (`null`) | `200` (`null`) | `200` (`null`) | `200` (`null`) | `200` (`null`) | — |
| **Khách hàng (`/customers`)** | R all (đủ 7 trường nhạy cảm) | R/W own (`createdBy`) | R all (đủ 7 trường nhạy cảm) | R all (đủ 7 trường nhạy cảm) | **`403`** | — |
| **Đơn hàng (`GET/PATCH /orders`)** | R all (có giá) | R/W own (`POST` `500`) | R all (có giá), W `403` | R all (có giá), `/transfer` `403` | R all (**ẩn `salePrice`**), W `403` | — |
| **Phân bổ VIN (`approve`)** | Duyệt (`403` cho role khác) | `403` (tạo req) | `403` | `403` | `403` | — |
| **Thanh toán (`confirm`)** | `403` | `403` | R/Confirm/Reject | `403` | `403` | — |
| **Hóa đơn (`complete` / `reject`)** | `—` | `403` | R/W (`422` rule) | R (`200`) | `—` | — |
| **Hồ sơ đăng ký (`/registration-cases`)** | R all (`200`) | R own (`200`) | `403` | R all (`200`) | R assigned (`200`) | — |
| **Bàn giao (`/orders/{id}/handover`)** | R all (`200`) | R/W own | `403` | R all (`200`) | `403` | — |
| **Phê duyệt ngoại lệ (`approve`/`reject`)** | `403` | `403` | `403` | R/W (`422` rule) | `403` | — |
| **Audit logs (`/audit-logs`)** | `403` | `403` | `403` | **`200`** (ẩn snapshot) | `403` | — |
| **Dashboard & Search** | Dashboard `200` | Dashboard `200`; **Search `403` (LỖI)** | Dashboard `200` | Dashboard `200` | Dashboard `200` | — |
| **Báo cáo Sales / Operations** | `403` | Sales own (`null` hoa hồng); Ops `403` | `403` | Sales all + Ops (`200`) | `403` | — |
| **Phiếu Ford (`/ford-order-requests`)** | R `200`, POST `500`, Export `422` | `403` | `403` | R `200` (có `bankDetails`/`wsPrice`), W `403` | `403` | — |

---

## 7. Kết quả kiểm thử đồng thời, ETag, Idempotency & File Private

1. **Kiểm thử đồng thời VIN & Thanh toán:**
   - **Trên Deploy thật (Render):** **BỊ CHẶN** không thể chạy 2 luồng race trực tiếp bằng fixture riêng vì `POST /api/v1/vehicles` trả `422 BUSINESS_RULE_UNCONFIGURED` và `POST /api/v1/orders` trả `500 INTERNAL_ERROR` (và tuyệt đối không được giữ xe seed `VNPMF2026*` vì `/release` cũng khóa `422`).
   - **Trên Local / Code (Mục B):** `allocations/store.js` có khóa `FOR UPDATE` + ràng buộc unique index `vehicle_allocations_one_unreleased_vehicle`; `payments/service.js:50` có `FOR UPDATE` + check `status !== 'pending'` -> `409`. Tuy nhiên nếu chạy qua router thật (`executeIdempotent` / `idempotency.run`), giao dịch vẫn sẽ crash `500` vì lỗi `canonical(Date)` tại `src/shared/idempotency.js:9`.
2. **ETag / `If-Match` (ĐÃ KIỂM LIVE TRÊN RENDER — `ĐẠT`):**
   - `PATCH /api/v1/vehicle-variants/{id}` thiếu `If-Match` -> `428 PRECONDITION_REQUIRED` (`223c7cfc-...`); stale/sai `If-Match` -> `412 VERSION_CONFLICT` (`8ab7bf56-...`, `9044d49d-...`); khớp `If-Match` -> `200` và tăng revision `:1` -> `:2` (`e898b782-...`).
   - `ETag` thay đổi theo representation quyền xem `wsPrice`: `:wholesale` (`admin`/`quanly`/`ketoan`) khác `:standard` (`sale`/`dangky`).
3. **Idempotency-Key:**
   - **Trên `POST /api/v1/customers` (middleware adapter — `ĐẠT` live trên Render):** Gửi lại cùng `Idempotency-Key` + cùng body trả `201` cùng `customerId` (`3ce1f038-...`); cùng key + khác body trả `409 IDEMPOTENCY_CONFLICT` (`10409a99-...`).
   - **Trên toàn bộ module dùng `shared/idempotency.js` (`KHÔNG ĐẠT` — P0):** Bị `500 INTERNAL_ERROR` khi DTO trả về chứa `Date` object từ Postgres.
4. **File Private (`/api/v1/files`):**
   - Kiểm tra MIME (`text/plain`) và chữ ký magic-bytes (`application/pdf` giả) trên Render đều chặn đúng `422 VALIDATION_ERROR` (`02aba2ba-...`, `ccca09cd-...`); chưa đăng nhập `/files/:id` & `/download` trả `401`.
   - Upload file PDF hợp lệ trả **`503 SERVICE_UNAVAILABLE`** (`4a2f48f8-...`) vì Render chưa cấu hình Supabase Storage, nên bước upload/download nhị phân thật bị `BỊ CHẶN`.

---

## 8. Những gì chỉ kiểm Source / Local (Chưa xác minh trên bản Deploy)

1. **`npm test` tại `D:\Web\phu_my_ford_demo`:** `157` tests -> **`136` pass, `0` fail, `21` skipped** (các test Postgres Integration bị bỏ qua khi chưa bật `RUN_DB_INTEGRATION`). *Chú ý: kết quả test in-memory / mock không phản ánh lỗi `canonical(Date)` khi kết nối PostgreSQL thật!*
2. **Postgres Rollback Integration Tests (`RUN_DB_INTEGRATION=1` & `RUN_PAYMENTS_DB_TEST=1`):**
   - `tests/postgres.integration.test.js` & `tests/payments-postgres.integration.test.js`: **`2/2` pass** trên Supabase DB test (sử dụng `BEGIN`/`ROLLBACK` sạch, không ghi dữ liệu tồn dư).
3. **Kiểm tra unit theo module của các sub-agent:**
   - Sub-Agent A (`auth`, `accounts`, `sidebar-ssr-role`, `api-integration`, `customers`, `orders`, `deals`, `payments`, `allocations`, `vehicles`, `ford-orders`): `53/53` pass.
   - Sub-Agent B (`vehicle-catalog`, `vehicles`, `ford-orders`): `22/22` pass.
   - Sub-Agent E (`files`, `documents`, `registration`, `handovers`, `approvals`, `notifications`, `reporting`, `orders-print`): `42/42` pass.
4. **Các quy tắc chỉ kiểm được trong source (`D:\Web\phu_my_ford_demo`):**
   - Cách ly chéo Sale B vs Sale A (`policies.js`, `customers/store.js`, `orders/store.js`, `deals/store.js`).
   - Chặn `user_locked` ở `getSession` (`auth/store.js:29`), thu hồi session khi `changePassword` / `resetPassword` / khóa user (`accounts/store.js:59,67`).
   - Độ chính xác thập phân `BigInt` trong `orders/decimal.js` (`3.00 * 1234567.89 = "3703703.67"`).
   - 39 file có diff chưa commit ở local (chủ yếu chỉnh tiêu đề trang trong `src/app.js`, chuỗi thông báo trong `handovers/service.js`, helper dịch tiếng Việt trong `public/js/api.js` và view copy) chưa được deploy lên Render.

---

## 9. Chức năng chưa có, bị chặn, khác biệt tài liệu–code, câu hỏi nghiệp vụ & Cleanup

### 9.1. Khác biệt giữa Tài liệu nguồn (`Hop_dong_API...docx` vs `api_catalog.txt` vs Code)

- **Giữa DOCX hợp đồng API (`147` endpoints trích xuất) và `docs/contract_work/api_catalog.txt` (`135` endpoints):** `api_catalog.txt` thiếu 9 đường dẫn mới đã có trong DOCX: `GET/PATCH /document-versions/{id}/draft`, `GET /document-versions/{id}`, `GET /handovers/{id}`, `GET /handovers/{id}/readiness`, `POST /allocations/{id}/replace`, `POST /deals/{id}/transfer`, `POST /orders/{id}/transfer` (và viết khác cú pháp ở 4 dòng `orders`/`payment-requests`).
- **Giữa DOCX hợp đồng API và Code đã triển khai:**
  - **Chưa triển khai (`404` / bắt nhầm `:id`):** `GET /stock/export`, `GET /vehicles/import-template`, `POST /vehicle-imports/preview`, `POST /vehicle-imports/{id}/commit`, `POST /deals/{id}/transfer`, `GET /orders/{id}/summary`, `GET /orders/{id}/payment-summary`, `POST /payment-requests/{id}/adjustments`, `GET /payment-adjustments`, `POST /payment-adjustments/{id}/approve|reject|settle`.
  - **Có thêm ở Code ngoài DOCX:** `GET /api/v1/files/:id/preview` (phục vụ xem ảnh mẫu xe).
  - **Sai lệch chuẩn đặt tên & hành vi:** Role code DB là `ketoan`/`quanly`/`dangky` thay vì `accountant`/`manager`/`registration`; `POST /orders/{id}/transfer` trong `policies.js` gán nhầm cho `sale` thay vì `manager`; `GET /customers` chặn `dangky` (`403`) trong khi mở full 7 trường nhạy cảm cho `admin`/`ketoan`/`quanly`; `GET /vehicles` chặn `dangky` (`403`).

### 9.2. Các điểm `CHỜ NGHIỆP VỤ` / `CHƯA XÁC MINH` cần chủ sở hữu xác nhận

1. **Mapping trạng thái nguồn Stock (`OK`, `OK XE`, `OK2S`, ô trống)** và quy tắc chuyển lô chưa VIN (`vehicle_batches/materialize`, có cho `vin: null` hay không).
2. **Thứ tự & mức đặt cọc** (mẫu hợp đồng ghi 20 triệu & ký trước cọc; vận hành gợi ý 50 triệu) + điều kiện xác nhận chênh lệch `confirmedAmount` != `amount` + quy trình hoàn/hủy/điều chỉnh cọc.
3. **Điều kiện ký hợp đồng & xuất hóa đơn với khách vay** (khi nào được ký/hoàn thiện HĐ, điều kiện đối ứng, mốc giải phóng/đổi VIN).
4. **Mẫu gốc chính thức chưa được duyệt:** 4 mẫu hợp đồng đủ 4 trang / **8 điều**, mẫu Biên bản bàn giao **5 trang** (kèm các ô tick thực tế & lựa chọn dữ liệu cá nhân/khuyến mại), mẫu **DEALER PAYMENT FORM REQUEST** `.xlsx` gửi Ford, và mẫu xuất Excel báo cáo.
5. **Quy tắc Deal & Hoa hồng:** hạn giữ deal, tiêu chí trùng deal/xếp xe (`activeDealStatuses`), quy tắc chuyển Sale/tranh chấp, công thức & thời điểm chốt hoa hồng.
6. **Phân quyền chi tiết & bảo mật dữ liệu:** cấp `user.manage` cho đúng người quản trị; quyết định trường nào `admin`/`ketoan`/`dangky` được phép xem (che CCCD/GPKD); bật Supabase Storage private bucket trên Render; chính sách lưu/xóa CCCD & cấu hình SSE realtime.

### 9.3. Bảng tài nguyên QA đã tạo & Trạng thái dọn dẹp (Cleanup)

| Sub-Agent / Nhóm | Loại tài nguyên | UUID / Mã định danh | Trạng thái dọn dẹp |
|---|---|---|---|
| **Sub-Agent A** | *(Không tạo dữ liệu)* | — | Mọi phiên `admin`, `ketoan`, `sale_new` đã logout (`204`). |
| **Sub-Agent B** | `vehicle_models` | `04a44e49-cfbf-4456-9001-a7446be81efc` (`QACAR-M-2331`) | Đã deactivate `isActive: false` (`200`). |
| **Sub-Agent B** | `vehicle_variants` | `965348de-38e6-4257-97ea-ce36cf6f421c` (`QACAR-M-2331-V1`) | Đã deactivate `isActive: false` (`200`). |
| **Sub-Agent B** | `colors` (2) | `d9b41d26-9723-47fc-9dcf-bd56df3ba1f3`, `ada2726c-46af-4cc4-a109-ea1408d71fff` | Đã deactivate `isActive: false` (`200`). |
| **Sub-Agent B** | `variant_colors` (2) | `24fbadbe-3567-46e7-8996-d6ef4d401991`, `3ae0a578-972e-43ea-a41e-a240339f5beb` | Đã deactivate `isActive: false` (`200`). |
| **Sub-Agent B** | `vehicle_batches` | `a13ad3f0-1c53-4d19-bf33-f5e346cf6a0a` (`quantityRemaining: 5`) | Không chỉnh được về `0` do `422 BUSINESS_RULE_UNCONFIGURED`, nhưng gắn với danh mục đã `isActive: false` nên không hiện trên `/stock`. |
| **Sub-Agent C** | `customers` (3) | `72f722ed-5502-4c06-b2fe-912a064dc871`, `8b75998d-c3a3-47ff-b8ca-e84b91806e17`, `2d1c660c-4f44-40c8-b7f0-bb4f83595ffb` | Prefix `QA-SALE-20261128-2331` (API không có DELETE customer). |
| **Sub-Agent C** | `deals` (2) | `be1ba761-32a8-41ba-b414-5ad4234e9a08`, `acb40c81-b9b8-4b8d-8f9d-6fdd94b33c52` | Không đóng được do `POST /deals/:id/close` trả `422 BUSINESS_RULE_UNCONFIGURED`. |
| **Sub-Agent D** | `customers` (1) | `1f9081ba-2fcc-41d0-853e-f10f385612eb` (`QA-PAY-20261128-2331`) | Giữ nguyên (không có DELETE; không phát sinh đơn/tiền). |
| **Sub-Agent E** | `customers` (1), `deals` (1) | `4d43fcf6-a8a3-4024-9f4b-6fd6c85b411f`, `0b7a66b1-8795-401f-a943-a17e2de59414` | Prefix `QA-DOC-20261128-2331`; `close` trả `422`; mọi phiên đã logout. |
| **Kiểm tra đối chiếu cuối DB** | `vehicles` (14), `vehicle_allocations` (4), `sales_orders` (8), `users` (7) | Toàn bộ dữ liệu seed (`VNPMF2026*`, `ORD-202611-*`, 7 users) | **Xác nhận nguyên vẹn 100%**: 0 QA orders, 0 QA allocations, 0 thay đổi trạng thái xe/user seed. |

---

## 10. Đề xuất thứ tự sửa & kế hoạch kiểm thử lại *(Đề xuất kỹ thuật — tách biệt với kết quả đã quan sát)*

1. **Đợt 1 — Gỡ lỗi P0 làm tê liệt toàn bộ luồng ghi trên Render:**
   - Sửa `canonical()` trong [idempotency.js](file:///D:/Web/phu_my_ford_demo/src/shared/idempotency.js#L5-L11) (hoặc chuẩn hóa `Date -> ISO string` tại DTO/adapter trước khi truyền vào `sharedIdempotency`), và bổ sung test tích hợp Postgres thật chạy qua `createApp` / `createApiRouter` (không mock `executeIdempotent`).
   - Bổ sung `GET /api/v1/orders/:id/payment-summary` & `/orders/:id/summary` ở BE; sửa `views/orders/detail.ejs` bỏ tính toán tiền bằng JS `Number` và không trừ `expectedFinancedAmount` trước giải ngân.
   - Nối `recordEvents` trong [adapters.js](file:///D:/Web/phu_my_ford_demo/src/api/adapters.js#L251-L272) tới `notificationService.publish(...)` kèm `canReceiveNotification` theo vai trò/phạm vi, và triển khai SSE `/notifications/events`.
2. **Đợt 2 — Sửa các lỗi P1 về phân quyền, tìm kiếm, Storage, Pool DB & Mẫu in:**
   - Sửa `policies.js:564` từ `'createdBy'` thành `{ kind: 'createdBy' }` để mở `GET /api/v1/search` cho `sale`; sửa `policies.js:225` để `quanly` gọi được `POST /orders/:id/transfer`; rà soát lại quyền `dangky` xem `/customers` & `/vehicles` theo hồ sơ được giao và ẩn/che CCCD với vai trò không cần thiết.
   - Cấu hình `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY` (bucket riêng tư) trên Render.
   - Chỉnh `auth/service.js:34` để rate-limit chỉ đếm lần đăng nhập thất bại (hoặc tách IP vs username failure), tránh khóa cả văn phòng dùng chung IP khi đăng nhập đúng; kiểm tra cấu hình Transaction Pooler (port `6543`) / giới hạn pool `pg` để tránh `500` khi trang mở nhiều API song song.
   - Sửa `views/partials/sidebar.ejs` không mở toàn bộ 5 nhóm menu cho `admin` (và kiểm `user.manage` trước khi hiện `/admin/users`); bổ sung **Điều 8** vào `/print/contract`, bỏ trạng thái `checked` mặc định trên 24 ô PDI của `/print/handover` (bổ sung ô lựa chọn dữ liệu cá nhân/khuyến mại chưa tích), bảo vệ xác thực cho `/print/*` và nối dữ liệu API thật.
3. **Đợt 3 — Triển khai phần `CHƯA CÓ` & Cấu hình các rule `CHỜ NGHIỆP VỤ` sau khi doanh nghiệp chốt:**
   - Triển khai `/stock/export`, `/vehicles/import-template` (đặt trước `/vehicles/:id`), `/vehicle-imports/preview|commit`, `/deals/:id/transfer`, `payment-adjustments`, và cấp 1 tài khoản test có `user.manage` + 1 tài khoản `Sale B` hoạt động trên môi trường test.
   - Sau khi chủ nghiệp vụ chốt các điểm ở Mục 9.2, cấu hình `overrides` trong `server.js` và chạy lại toàn bộ `TC01–TC16`, 2 luồng xuyên 5 vai trò (Mục 6.1 & 6.2), cùng 2 bài test đồng thời thật trên VIN & xác nhận tiền.
