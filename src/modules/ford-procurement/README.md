# Duyệt phiếu tổng hợp đặt xe

Module `createFordProcurementService` thực hiện duyệt phiếu `ford_order_requests` riêng biệt với duyệt từng đơn khách. Admin gửi phiếu nháp có ít nhất một dòng, Giám đốc duyệt hoặc từ chối có lý do; lần gửi lại sau từ chối tạo `approval_requests` mới để giữ lịch sử, cập nhật liên kết `approval_request_id`. Phiếu được duyệt chưa có nghĩa đã gửi Ford, nhận xe hay thanh toán.

Router có ba hành động `POST /ford-order-requests/:id/submit`, `/approve` và `/reject`. Tất cả cần CSRF, `Idempotency-Key`, `If-Match` theo ETag biểu diễn hiện tại của phiếu Ford; submit/approve nhận `{}`, reject nhận `{reason}`. Kết quả có `approvalRequestId` và ETag mới. Đang dùng representation của quyền xem giá bán sỉ và chi tiết ngân hàng vì policy hiện cấp cả hai cho admin/manager; nếu thay field policy, phải thay cách kiểm ETag cho phù hợp.

Tích hợp `createFordProcurementStore(db)`, `createFordProcurementService({store,authorize,executeIdempotent,recordEvents})`, `createFordProcurementRouter({service,authenticate,verifyCsrf})`. `authorize(actor,action,row)` phải kiểm role còn hiệu lực: submit admin, decide manager, read admin/manager; kiểm lại khi replay. Event `ford_procurement.submitted`, `.approved`, `.rejected` cần audit và notification bền vững trong cùng transaction.

**Điều kiện trước khi mở:** API Ford cũ phải từ chối PATCH phiếu khi status không phải `draft` hoặc `rejected`, để tránh sửa nội dung đang chờ hoặc đã duyệt; endpoint duyệt generic không được xử lý loại `ford_procurement`. Điều này chưa được module tự thực hiện. Không tự đánh dấu đã gửi/đã thanh toán. Kiểm thử unit `node --test tests/ford-procurement.test.js` dùng mock; cần kiểm thử transaction và cạnh tranh PostgreSQL thật.
