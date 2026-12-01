# Kế hoạch tích hợp Frontend theo các luồng chính Phú Mỹ Ford (Đối chiếu BE hiện tại)

Ngày cập nhật: 01/12/2026.  
Nguồn nghiệp vụ: `D:/Web/tai_lieu/Cac_luong_chinh.docx` (Mục 1.1–1.3, 2.1–2.5, 3.1–3.10).  
Nguồn contract BE thực tế: `src/api/index.js`, `src/api/policies.js`, `src/api/adapters.js`, `src/modules/**`, `tests/main-flows-be.e2e.test.js` và `docs/bao-cao-trienkhai` (`docs/bao-cao-trien-khai-be-luong-chinh.md`).

> **Nguyên tắc khóa phạm vi**: Tài liệu này là bản thiết kế tích hợp FE nối trực tiếp vào BE hiện hữu. Mọi thay đổi chỉ tác động phần FE (`public/js/api.js`, `public/css/*.css`, `views/**/*.ejs`), phần SSR print loader (`src/app.js`) và bộ test FE/E2E (`tests/*`); **không chỉnh sửa code BE đang phát triển**. Stack giữ nguyên Node.js, Express, EJS, Vanilla JS và CSS hiện có.

---

## 1. Quy ước tích hợp FE–BE bắt buộc

### 1.1 Bảo mật, Phiên, CSRF & Role Alias
- **Session**: Cookie `pmf_session` (`credentials: 'include'`). API trả `401 UNAUTHENTICATED` nếu chưa đăng nhập; `403 FORBIDDEN` nếu thiếu quyền hoặc `must_change_password = true`.
- **CSRF**: Mọi request ghi (`POST`, `PUT`, `PATCH`, `DELETE`) qua `pmfApi.requestRaw` đều tự đính kèm `X-CSRF-Token` và `Origin`.
- **Chuẩn hóa vai trò (`src/api/policies.js`, `src/app.js`)**:
  - `sale` ↔ `sale` (Bán hàng)
  - `accountant` ↔ `ketoan` (Kế toán)
  - `admin` ↔ `admin` (Quản trị vận hành)
  - `manager` ↔ `quanly` (Giám đốc / Quản lý)
  - `registration` ↔ `dangky` (Đăng ký xe)
  - FE dùng helper `pmfApi.normalizeRole` / `pmfApi.hasRole` để kiểm tra quyền hiển thị UI đồng nhất cả hai hệ tên; kiểm soát cuối cùng luôn thuộc về server.

### 1.2 Ma trận ETag / `If-Match` theo từng module BE
BE sử dụng định dạng ETag khác nhau theo từng module. FE **bắt buộc** đọc nguyên giá trị `ETag` từ response header (hoặc field tương ứng nếu contract trả sẵn) và truyền nguyên vẹn vào `If-Match`:

| Tài nguyên / Thao tác | Định dạng `ETag` / `If-Match` | Ghi chú bắt buộc |
|---|---|---|
| Orders (`PATCH /orders/:id`, `POST /orders/:id/items`) | `"<orderId>:<version>:price"` (hoặc `:basic`) | Khớp chính xác chuỗi ETag từ `GET /orders/:id`. |
| Order Workflow (`submit`, `approval-steps/:step/:decision`, `deletion-requests`, `documents`, `handover`) | `"<orderId>:<version>"` hoặc `"<orderId>:<version>:price"` | `orderVersionCheck` chấp nhận cả 2 dạng từ `GET /orders/:id`. |
| Order Items (`PATCH /order-items/:id`) | `"<itemId>:<version>:price"` | Đọc từ `GET /order-items/:id` hoặc response tạo item. |
| Documents (`versions`, `signed-versions`), Payments (`confirm`, `reject`), Invoices (`request-more`, `reject`, `complete`), Handovers (`PATCH`, `inspection`, `complete`), Order Deletion Requests (`approve`, `reject`), Vehicles (`PATCH`) | `"<id>:<version>"` | Thiếu `If-Match` trả `428`; lệch version trả `412`. |
| **Refunds** (`approve`, `reject`, `complete`) | `"<id>:<status>"` | Dùng trạng thái (`pending`, `approved`), không dùng số version. |
| **Bank Loan** (`PUT /orders/:id/bank-loan`) | `"<loanId>:<version>"` hoặc `"loan-<lowercaseOrderId>-absent"` | Khi chưa có hồ sơ vay, `GET` trả `{ data: null }` kèm `ETag: "loan-<orderId>-absent"`. Phải gửi tag này ở lần `PUT` đầu tiên. |
| **Vehicle Proposals** (`approve`, `reject`, `exceptions`, `exceptions/:excId/approved\|rejected`) | `"<proposalId>:<updated_at ISO>"` | Có sẵn trong `item.etag` của `GET /vehicle-proposals` hoặc header `ETag`. |
| **Ford Order Requests** (`PATCH`, `submit`, `approve`, `reject`, `export`) | `"<43-char sha256>"` | Đọc từ `GET /ford-order-requests/:id`. |
| **Registration Cases & Checklist Items** | `"<43-char sha256>"` | Đọc từ `GET /registration-cases/:id` hoặc item tương ứng. |

### 1.3 Quy tắc Upload File (`POST /api/v1/files`) & `accessScope`
Upload duy nhất qua `multipart/form-data` gồm đúng 2 part: `accessScope` (text) và `file` (binary `application/pdf`, `image/png`, `image/jpeg`, tối đa 10MB). Sau đó gắn `fileId` vào endpoint nghiệp vụ:

| Mục đích | `accessScope` | MIME hợp lệ | Người tải lên | Endpoint gắn `fileId` |
|---|---|---|---|---|
| Bản cứng hợp đồng đã ký | `"contract"` | PDF, PNG, JPG | Sale chủ đơn | `POST /api/v1/documents/:docId/signed-versions` |
| Ảnh kiểm tra xe sau hóa đơn | `"handover-inspection"` (hoặc scope hợp lệ trừ `profile-avatar`) | **Chỉ PNG, JPG** | Sale chủ đơn | `POST /api/v1/handovers/:id/inspection` |
| Biên bản bàn giao đã ký | `"handover"` | PDF, PNG, JPG | Sale chủ đơn | `POST /api/v1/documents/:docId/signed-versions` → `signedDocumentId` trong `POST /handovers/:id/complete` |
| Hồ sơ checklist đăng ký | `"registration-checklist"` | PDF, PNG, JPG | Sale / Đăng ký (chưa gắn nơi khác) | `POST /registration-checklist-items/:id/submit-document` hoặc `PATCH /registration-checklist-items/:id` |
| Giấy hẹn / kết quả đăng ký | `"registration-result"` | PDF, PNG, JPG | Đăng ký / Admin (chưa gắn nơi khác) | `PATCH /api/v1/registration-cases/:id` (`resultFileId`) |
| Chứng từ hoàn tiền thực tế | `"refund-evidence"` | PDF, PNG, JPG | Kế toán | `POST /api/v1/refunds/:id/complete` (`evidenceFileId`) |
| Chứng từ thu tiền / Thông báo vay / Hóa đơn | `"payment"` / `"loan"` / `"invoice"` | PDF, PNG, JPG | Sale / Kế toán | `payment-requests` / `bank-loan` / `invoice-requests/:id/complete` |

### 1.4 Quy ước kỹ thuật đặc thù của BE hiện tại
1. **Body `{}` bắt buộc**: Các endpoint `POST` không nhận tham số (`vehicles/:id/holds`, `orders/:id/submit`, `order-deletion-requests/:id/approve`, `refunds/:id/approve`, `vehicles/:id/proposals`, `vehicle-proposals/:id/approve`, `ford-order-requests/:id/{submit,approve}`, `registration-cases/:id/accept`, `notifications/read-all`, `notifications/:id/read`) bắt buộc gửi JSON `{}` kèm `Content-Type: application/json`.
2. **Định dạng Casing không đồng nhất**:
   - `GET /api/v1/vehicle-proposals` trả **camelCase** (`id, vehicleId, orderId, orderCode, vehicleInternalCode, etag, exceptionId, targetOrderId, ...`).
   - `GET /api/v1/vehicle-proposal-queue`, `GET /api/v1/vehicle-proposals/:id`, `POST /vehicles/:id/proposals`, các mutation proposal và `autoProposals` từ import Excel trả **snake_case** (`order_id, vehicle_id, priority_at, target_order_id`).
   - `GET /api/v1/document-versions/:id/preview` trả `data.snapshot` có `order.*` và `items[]` dạng **snake_case**.
   - FE dùng helper đọc an toàn cả `camelCase` và `snake_case`.
3. **Path quá khứ ở ngoại lệ phân bổ**: `POST /api/v1/vehicle-proposals/:id/exceptions/:exceptionId/approved` và `/rejected`.
4. **Endpoint Fail-Closed (`422 BUSINESS_RULE_UNCONFIGURED`) ở cấu hình mặc định**:
   - `POST /api/v1/vehicles`, `POST /api/v1/vehicles/:id/status-changes`, `PATCH /api/v1/vehicles/:id` khi kèm `availabilityStatus`/`sourceStatus` (nhập xe mới đi qua `vehicle-imports/preview` → `commit`).
   - `POST /api/v1/orders/:id/cancel`, `POST /api/v1/orders/:id/transfer`.
   - `POST/PATCH /api/v1/payment-adjustments*` (hoàn tiền đi qua `/api/v1/refunds`).
   - `POST /api/v1/approval-requests*` (duyệt đi qua 5 queue chuyên biệt: `order-approval-queue`, `vehicle-proposals`, `order-deletion-requests`, `refunds`, `ford-order-requests/:id/{submit,approve,reject}`).
   - `PATCH /api/v1/handover-checklist-items/:id` (kiểm tra xe đi qua `POST /api/v1/handovers/:id/inspection`).
   - `POST /api/v1/ford-order-requests/:id/export`, `GET /api/v1/stock/export`, `POST/PATCH /api/v1/vehicle-batches*`.
5. **Tiền tệ & Idempotency**: Toàn bộ tiền gửi lên và tính toán ở FE dùng chuỗi `numeric(18,2)` + `BigInt` cents (`pmfApi.addMoney`, `subMoney`, `mulMoneyQty`). Idempotency-Key được tạo ổn định theo ý định + payload (`pmfApi.createIntentKey`) để retry an toàn khi mất mạng.

---

## 2. Ma trận truy vết đầy đủ `Cac_luong_chinh.docx` ↔ BE ↔ FE ↔ Kiểm thử

| Mục Word | Nghiệp vụ chốt | Endpoint BE thực tế | Màn hình / File FE | Kịch bản kiểm thử |
|---|---|---|---|---|
| **1.1** | Chọn xe theo mã nội bộ, hold 30p, khóa xe, nháp, hợp đồng mềm, ảnh bản cứng ký, 1 cọc, gửi duyệt & sửa trước bước 1 | `GET /vehicles`, `POST /vehicles/:id/holds`, `GET /vehicle-holds/{active,:id}`, `POST /orders`, `PATCH /orders/:id`, `POST /orders/:id/items`, `POST /orders/:id/documents`, `POST /documents/:id/versions`, `GET /document-versions/:id/preview`, `POST /files`, `POST /documents/:id/signed-versions`, `POST /orders/:id/payment-requests`, `POST /orders/:id/submit` | `views/vehicles/inventory.ejs`, `views/vehicles/stock.ejs`, `views/orders/create.ejs`, `views/orders/detail.ejs`, `views/print/contract.ejs` | `UI-01, 02, 04, 05, 08, 24, 27, 31, 32`, `E2E-01` |
| **1.2** | Kế toán xác nhận cọc/full + duyệt bước 1 trong 30p; từ chối/hết hạn hủy đơn & mở xe; tiền chưa xác minh chờ đối soát/hoàn | `POST /payment-requests/:id/{confirm,reject}`, `POST /orders/:id/approval-steps/1/{approve,reject}`, `GET /vehicle-holds/:id` | `views/finance/receipts.ejs`, `views/orders/detail.ejs`, `views/management/approvals.ejs` | `UI-02, 06, 08, 09, 28, 30`, `E2E-01, 02` |
| **1.3** | Khóa sửa sau >=1 bước duyệt; Sale yêu cầu xóa mềm (có lý do), Giám đốc duyệt độc lập hoàn tiền | `POST /orders/:id/deletion-requests`, `GET /order-deletion-requests`, `POST /order-deletion-requests/:id/{approve,reject}` | `views/orders/detail.ejs`, `views/management/approvals.ejs` | `UI-05, 07, 09`, `E2E-06` |
| **2.1** | Đơn không xe theo variant/màu, không hold 30p, cọc 1 lần, vào chờ sau khi Kế toán xác nhận | `GET /variant-colors`, `POST /orders` (không `holdId`), `POST /orders/:id/payment-requests`, `POST /orders/:id/approval-steps/1/approve` | `views/orders/create.ejs`, `views/vehicles/stock.ejs`, `views/orders/detail.ejs` | `UI-03, 08`, `E2E-03` |
| **2.2** | Admin tổng hợp đặt xe + dự trữ trình Giám đốc; Import Excel preview từng dòng → confirm | `POST /ford-order-requests`, `POST /ford-order-requests/:id/{submit,approve,reject}`, `GET /vehicles/import-template`, `POST /vehicle-imports/preview`, `POST /vehicle-imports/:id/commit` | `views/vehicles/ford-orders.ejs`, `views/vehicles/inventory.ejs`, `views/management/approvals.ejs`, `views/print/ford-export.ejs` | `UI-10`, `E2E-03` |
| **2.3** | Auto FIFO theo thời gian Kế toán xác nhận cọc/full đầu tiên; xe đề xuất bị khóa; Admin duyệt đồng thời duyệt bước 2 hoặc từ chối mở xe giữ thứ tự | `GET /vehicle-proposal-queue`, `GET /vehicle-proposals`, `POST /vehicles/:id/proposals`, `POST /vehicle-proposals/:id/{approve,reject}` | `views/management/approvals.ejs`, `views/vehicles/inventory.ejs` | `UI-11`, `E2E-03` |
| **2.4** | Ngoại lệ phân bổ bắt buộc lý do; Giám đốc duyệt/từ chối; duyệt KHÔNG tự phân bổ mà Admin bấm phân bổ lại; Giám đốc vẫn duyệt bước 3 | `POST /vehicle-proposals/:id/exceptions`, `POST /vehicle-proposals/:id/exceptions/:excId/{approved,rejected}`, `POST /vehicle-proposals/:id/approve` | `views/management/approvals.ejs` | `UI-12`, `E2E-04` |
| **2.5** | Hủy / đổi phiên bản-màu lúc chờ xe → xóa mềm + hoàn tiền + tạo đơn mới | `POST /orders/:id/deletion-requests`, `POST /order-deletion-requests/:id/approve`, `POST /orders/:id/refunds` | `views/orders/detail.ejs`, `views/orders/create.ejs` | `UI-07`, `E2E-06` |
| **3.1** | Giám đốc duyệt/từ chối bước 3; từ chối hủy đơn, mở xe/rời queue, chuyển hoàn tiền | `GET /order-approval-queue?step=3`, `POST /orders/:id/approval-steps/3/{approve,reject}` | `views/management/approvals.ejs`, `views/orders/detail.ejs` | `UI-05, 06, 09`, `E2E-01, 02` |
| **3.2** | Hồ sơ vay trước bước 3 Giám đốc; ngân hàng từ chối hủy đơn + mở xe + hoàn cọc; duyệt vay != giải ngân | `GET /orders/:id/bank-loan` (`loan-<id>-absent`), `PUT /orders/:id/bank-loan`, `POST /orders/:id/payment-requests` (`bank_disbursement`) | `views/finance/loans.ejs`, `views/orders/detail.ejs` | `UI-13, 21`, `E2E-05` |
| **3.3** | Đủ thực thu tiền xe + phát sinh (và đối ứng + giải ngân nếu vay) mới xuất hóa đơn VAT | `GET /orders/:id/payment-summary`, `POST /orders/:id/invoice-requests`, `POST /invoice-requests/:id/{complete,reject,request-more}` | `views/finance/invoices.ejs`, `views/orders/detail.ejs`, `views/finance/receipts.ejs` | `UI-13, 22`, `E2E-01, 05` |
| **3.4** | Hóa đơn → Sale tải ảnh & xác nhận kiểm xe đạt → chuyển Đăng ký → biển số + file giấy hẹn/kết quả | `POST /orders/:id/handover`, `POST /handovers/:id/inspection`, `POST /orders/:id/registration-case`, `POST /registration-cases/:id/{assign,accept}`, `PATCH /registration-cases/:id`, `POST /registration-checklist-items/:id/submit-document`, `PATCH /registration-checklist-items/:id` | `views/orders/detail.ejs`, `views/registration/index.ejs`, `views/registration/checklist.ejs`, `views/handover/index.ejs`, `views/handover/checklist.ejs` | `UI-14, 15, 32`, `E2E-01` |
| **3.5** | In biên bản, tải bản ký (`accessScope: 'handover'`), Sale bấm xác nhận bàn giao → hoàn tất & khóa vĩnh viễn | `GET /handovers/:id/readiness`, `POST /orders/:id/documents` (`handover`), `POST /documents/:id/signed-versions`, `POST /handovers/:id/complete` | `views/print/handover.ejs`, `views/handover/index.ejs`, `views/handover/checklist.ejs`, `views/orders/detail.ejs` | `UI-15, 23`, `E2E-01` |
| **3.6–3.7** | 2 lựa chọn (`customerType` × `purchaseType`) khóa 1 trong 4 mẫu hợp đồng cố định; tạo bản mềm, không sửa điều khoản | `POST /orders/:id/documents`, `POST /documents/:id/versions`, `GET /document-versions/:id/preview`, `/print/contract/:id` | `views/orders/detail.ejs`, `views/print/contract.ejs`, `src/app.js` | `UI-04, 24`, `E2E-01` |
| **3.8** | Cả 3 bước duyệt từ chối bắt buộc lý do không rỗng cho Sale xem | `POST /orders/:id/approval-steps/:step/reject` | `views/management/approvals.ejs`, `views/finance/receipts.ejs`, `views/orders/detail.ejs` | `UI-06, 30`, `E2E-02` |
| **3.9** | Sale gửi hoàn toàn bộ (kể cả giải ngân), pending không tự sửa/hủy, bị từ chối được gửi lại; Giám đốc duyệt riêng; Kế toán tải chứng từ & xác nhận hoàn thực tế | `POST /orders/:id/refunds`, `GET /refunds`, `POST /refunds/:id/{approve,reject,complete}` | `views/orders/detail.ejs`, `views/management/approvals.ejs`, `views/finance/receipts.ejs` | `UI-09, 25`, `E2E-02, 06` |
| **3.10** | Chuỗi thông báo đúng người nhận, lý do từ chối, nhắc hoàn tiền, SSE realtime & reconnect an toàn | `GET /notifications`, `GET /notifications/unread-count`, `GET /notifications/events`, `POST /notifications/:id/read`, `POST /notifications/read-all` | `views/partials/notifications.ejs`, `views/partials/header.ejs`, `views/partials/sidebar.ejs` | `UI-16, 18, 26`, `E2E-02` |

---

## 3. Phân chia Wave triển khai & Kiểm thử

- **Wave 0 (Nền tảng)**: Cập nhật `docs/ke-hoach-fe-luong-chinh.md`, `public/js/api.js` (idempotency intent key, role alias, BigInt money helpers, toàn bộ wrappers mới), `views/partials/modal.ejs` (async confirm không tự đóng khi lỗi), `views/partials/toast.ejs` (chống XSS + nút 44px), `public/css/components.css` & `style.css` (mobile `>=44px`, responsive grids), và `src/app.js` (SSR print loader cho items, `internalCode`, contract template lock, registration/handover).
- **Wave 1 (5 Subagents song song, file tách rời)**:
  - **Subagent A**: `views/vehicles/inventory.ejs`, `views/vehicles/stock.ejs`, `views/vehicles/ford-orders.ejs`, `views/print/ford-export.ejs`.
  - **Subagent B**: `views/orders/create.ejs`, `views/orders/index.ejs`, `views/print/contract.ejs`, `views/print/receipt.ejs`, `views/print/handover.ejs`.
  - **Subagent C**: `views/orders/detail.ejs` (Trung tâm điều hành đơn hàng 5 khối đầy đủ).
  - **Subagent D**: `views/management/approvals.ejs`, `views/finance/receipts.ejs`, `views/finance/loans.ejs`, `views/finance/invoices.ejs`.
  - **Subagent E**: `views/registration/index.ejs`, `views/registration/checklist.ejs`, `views/handover/index.ejs`, `views/handover/checklist.ejs`, `views/partials/notifications.ejs`, `views/partials/sidebar.ejs`, `views/partials/header.ejs`.
- **Wave 2 (2 Test Subagents song song + Xác minh thực tế)**:
  - **Subagent T1**: Mở rộng `tests/api-client.test.js`, `tests/loading-no-mock-flash.test.js`, `tests/orders-print.test.js`, và thêm test kiểm tra cú pháp JS của mọi `<script>` trong toàn bộ `views/**/*.ejs`.
  - **Subagent T2**: Tạo `tests/fe-main-flows.e2e.test.js` kiểm thử toàn diện 6 luồng E2E thông qua `pmfApi.*` thật nối tới `createApp` + `createApiRouter` + kiểm tra bảo mật, race/concurrency, idempotency, và quy chuẩn CSS mobile.
  - **Coordinator**: Chạy toàn bộ test suite + kiểm tra trình duyệt thật (Edge headless 1440×900 & 390×844) + rà `git diff` xác nhận không chạm file BE.
