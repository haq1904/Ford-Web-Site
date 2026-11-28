# Module tài khoản

Module chưa được gắn vào ứng dụng. Tích hợp tại điểm khởi tạo ứng dụng sau khi nền phân quyền chốt quyền quản trị tài khoản riêng:

- `createAccountStore(db)` nhận `db.query` và `db.transaction(fn)`, trong đó transaction cấp client có `query` và commit hoặc rollback theo kết quả callback.
- `createAccountService({ store })` dùng cơ chế băm mật khẩu của auth. `createAccountCatalogStore(db)` và `createAccountCatalogService(store)` cung cấp danh mục.
- `createAccountRouter({ service, catalog, authenticate, authorize, verifyCsrf })` gắn dưới `/api/v1`. `authenticate` phải kiểm tra phiên hợp lệ và đặt `req.auth.user.id`; `authorize` phải kiểm tra quyền quản trị tài khoản riêng, bao gồm chính sách đổi mật khẩu bắt buộc; `verifyCsrf` phải kiểm tra origin và CSRF. Cả ba phải kết thúc request khi từ chối. Không suy ra quyền này từ vai trò admin. Cần dùng error handler chuẩn của ứng dụng.
- GET chi tiết và POST tạo trả ETag. PATCH và POST reset-password cần `If-Match` lấy từ GET chi tiết; thiếu trả 428, phiên bản cũ trả 412. ETag dùng PostgreSQL `users.xmin`. Mọi đường ghi vai trò của user phải khóa và cập nhật hàng users tương ứng trong cùng transaction để kiểm tra xung đột có hiệu lực. Các đường ghi khác có thể làm ETag thay đổi và yêu cầu tải lại. PostgreSQL là bắt buộc.
- Tạo user đặt `is_active=true` và dựa vào default `must_change_password=true`; reset cũng đặt trường này. Khóa và reset thu hồi mọi phiên trong cùng transaction. Role được gán dùng `assigned_by` lấy từ phiên, không lấy từ body. Cập nhật giữ metadata các vai trò đã có.
- Lọc users theo `q` (username/họ tên), trạng thái và mã role; hỗ trợ sort `createdAt`, `username`, `fullName` (thêm `-` để giảm dần). Các danh mục hiện chỉ sắp theo code.
- Tạo user cần tích hợp `Idempotency-Key` dùng chung trước khi công bố hoàn tất contract. `xmin` phải được agent tích hợp đánh giá với version bền vững và các cập nhật vai trò ngoài module; nó không phải revision toàn cục, có nguy cơ thay đổi do freeze/wraparound và không bao quát thay đổi mã role.

## Migration đề xuất

Không cần migration bổ sung cho phần hiện thực dựa trên hai migration hiện có `20261128000000_initial_entities.sql` và `20261128010000_auth_sessions.sql`. Chưa áp dụng hoặc kiểm tra trên Supabase. Cần xác minh chúng đã được áp dụng và schema thực tế khớp trước khi tích hợp; không tự thêm hoặc gán mã quyền/role. Chỉ cân nhắc index tìm kiếm sau khi đo truy vấn và xác định nhu cầu dữ liệu thực.

## Kiểm thử

`node --test tests/accounts*.test.js` chạy test module; test PostgreSQL chỉ chạy khi `RUN_DB_INTEGRATION=1` và `DATABASE_URL` trỏ tới database thử nghiệm đã có hai migration. Test ghi dữ liệu giả và rollback, không chạy trên production. Test đơn vị không thay thế kiểm thử PostgreSQL hoặc kiểm thử phân quyền khi tích hợp.
