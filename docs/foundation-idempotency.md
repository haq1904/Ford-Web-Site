# Transaction, ETag và idempotency

Các hàm này chưa được gắn vào endpoint. Migration `20261128030000_idempotency.sql` chưa áp dụng; phải đối chiếu lịch sử migration hiện tại trước khi triển khai, không reset Supabase.

## Transaction và ETag

`createDatabase(...).transaction(fn)` truyền PostgreSQL client cho `fn`, commit sau thành công, rollback khi lỗi. Khi nhiều module cùng thao tác, chuyển client qua API service/store công khai; không mở transaction riêng bên trong transaction.

`makeETag({resource,id,revision,representation})` trả chuỗi ETag opaque mạnh. `assertIfMatch(header,currentTag)` trả 428 nếu thiếu, 412 `VERSION_CONFLICT` nếu khác. API phải khóa record trong transaction rồi tính ETag từ revision và representation hiện tại; chỉ ghi khi đã kiểm tra. Revision phải thay đổi với mọi thay đổi của representation, kể cả dữ liệu liên quan; representation phải phân biệt biến thể trả các trường theo quyền. Một ETag không có các điều kiện này không đủ đảm bảo chống ghi đè. Helper không thêm cột revision. Không dùng `updated_at` đã mất độ chính xác hoặc giả định `xmin` bao phủ dữ liệu bảng liên kết. Account và catalog đang có ETag riêng; cần tích hợp nhất quán và test đồng thời trước sử dụng.

## Idempotency

`createIdempotency({db,secret})` nhận database có `transaction(fn)` và secret riêng ít nhất 32 byte. Nó trả `execute({actorId,key,method,path,body}, operation)`. `operation(client)` phải dùng chính client này cho tất cả ghi nghiệp vụ và trả `{status,body,headers}`; chỉ `location` và `etag` được lưu. Kết quả `{status,body,headers,replayed}` trả sau commit; không gửi response hay thực hiện Storage/email/sự kiện ngoài transaction trong callback.

- Key UUID được giới hạn theo actor, nội dung hash bao gồm method, path và JSON body chuẩn hóa; cùng key khác request trả 409 `IDEMPOTENCY_CONFLICT`.
- Hash dùng HMAC để tránh lưu body hoặc hash dễ dò mật khẩu. Secret phải ổn định giữa các instance và trong thời gian key còn hiệu lực; đổi secret làm request cũ không khớp. Không dùng secret công khai.
- Các request cùng actor/key được PostgreSQL tuần tự hóa bởi unique constraint và row lock. Callback lỗi rollback cả nghiệp vụ lẫn bản ghi key; retry mới có thể chạy lại.
- Phải kiểm tra lại phiên, CSRF, quyền hành động và quyền trên bản ghi/trường **trước mỗi lần gọi**, kể cả replay. Không dùng cơ chế này với response chứa mật khẩu, cookie, token hay nội dung nhạy cảm; cần thiết kế riêng nếu response có trường phụ thuộc quyền vì replay lưu nguyên response. File/binary cần cách lưu riêng, chưa hỗ trợ ở đây.
- Chưa có chính sách hết hạn/xóa record, do đó hiện lưu không thời hạn; cần quyết định thời gian retry và việc lưu dữ liệu trước khi đưa lên môi trường thật. Tài liệu contract yêu cầu response `201 + Location` khi tạo, action `200`; callback chịu trách nhiệm chọn status.

Chưa có migration version chung cho mọi resource, middleware HTTP, idempotency cho binary, audit/outbox hay bộ quyền đã duyệt. Không dùng helper để tự cho rằng các API đã đáp ứng contract.

`node --test tests/foundation-core.test.js` chạy test độc lập với database. Test PostgreSQL cần database test riêng đã áp migration và actor thử: đặt `RUN_FOUNDATION_DB_TEST=1`, `FOUNDATION_TEST_DATABASE_URL` và `FOUNDATION_TEST_ACTOR_ID`, rồi chạy `node --test tests/foundation-postgres.integration.test.js`. Test chỉ xóa hai key ngẫu nhiên chính nó tạo; không chạy trên database dùng chung/production. Test PostgreSQL chưa được chạy trong lần bàn giao này.
