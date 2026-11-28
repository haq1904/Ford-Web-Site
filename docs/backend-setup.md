# Chạy backend và kiểm thử đăng nhập

## Phạm vi hiện tại

Backend có nền Express và các API `POST /api/v1/auth/login`, `GET /api/v1/auth/me`, `POST /api/v1/auth/logout`, `POST /api/v1/auth/change-password`. Chưa có API quản trị người dùng hoặc các API nghiệp vụ. Middleware kiểm quyền chỉ là nền để các module tiếp theo sử dụng; phải kiểm thêm phạm vi bản ghi và trường khi xây từng API.

Schema mới nằm trong `supabase/migrations/20261128010000_auth_sessions.sql`. Migration thêm cờ đổi mật khẩu, phiên và bộ đếm giới hạn đăng nhập; trigger thu hồi phiên khi khóa tài khoản. Các đối tượng này đã có trên Supabase test hiện tại, nhưng chưa được ghi nhận trong lịch sử migration tương ứng; cần đối chiếu và đồng bộ lịch sử trước khi chạy lệnh áp dụng migration tự động. Migration không tạo tài khoản hoặc cấp quyền.

## Cấu hình

Sao chép các biến mới từ `.env.example` vào `.env`, giữ nguyên `DATABASE_URL` của môi trường phù hợp:

- `CSRF_SECRET`: ít nhất 32 byte ngẫu nhiên, giữ bí mật và giống nhau giữa các tiến trình phục vụ cùng hệ thống. Thay khóa sẽ làm CSRF token và khóa giới hạn đăng nhập hiện tại thay đổi.
- `ALLOWED_ORIGINS`: danh sách origin chính xác, cách nhau bằng dấu phẩy, ví dụ `http://localhost:3000`; origin không có đường dẫn hoặc dấu gạch cuối.
- `COOKIE_SECURE=true` khi chạy HTTPS. Chỉ đặt `false` khi phát triển qua HTTP local; production không cho phép `false`.
- `SESSION_TTL_SECONDS`, `LOGIN_LIMIT`, `LOGIN_WINDOW_SECONDS`: giá trị thử nghiệm có trong `.env.example`, cần vận hành duyệt trước khi dùng thực tế. Bộ đếm đăng nhập lưu chung trong PostgreSQL; cấu hình proxy/IP cần được thiết kế trước khi đặt nhiều người dùng sau proxy.

Chạy `npm test`, rồi `npm start`. Ứng dụng kiểm tra cấu hình khi khởi động; `GET /api/health` chỉ cho biết tiến trình HTTP hoạt động, không kiểm tra database.

## Tích hợp FE

1. Gửi `POST /api/v1/auth/login` với JSON `{ "username": "...", "password": "..." }`, Origin được cho phép và `credentials: "include"`.
2. Đọc `data.csrfToken`, `data.roles`, `data.permissions`, `data.mustChangePassword`; không lưu cookie phiên vào localStorage. `GET /auth/me` lấy lại phiên và quyền mới nhất.
3. Với đăng xuất và đổi mật khẩu, gửi cookie cùng `X-CSRF-Token` và Origin được cho phép. Logout dùng body `{}` và trả `204`; đổi mật khẩu thu hồi mọi phiên và yêu cầu đăng nhập lại.
4. Khi `mustChangePassword` là true, giao diện phải đưa người dùng tới đổi mật khẩu. Các API nghiệp vụ trong tương lai phải dùng middleware kiểm quyền để chặn truy cập cho tới khi đổi.

Mật khẩu tạo mới phải được băm bằng hàm `hashPassword` ở `src/modules/auth/password.js` (scrypt); code chưa hỗ trợ các định dạng hash khác. Không thêm hash tùy ý trực tiếp hoặc tạo tài khoản demo với mật khẩu chung. Cần quy trình tạo tài khoản đầu tiên và seed role/permission đã được duyệt trước khi đăng nhập thực tế.

## Giới hạn kiểm thử

`npm test` chạy Express bằng request/response mô phỏng và store trong bộ nhớ. Kiểm thử PostgreSQL riêng trong `tests/postgres.integration.test.js` có thể chạy với `RUN_DB_INTEGRATION=1`; nó ghi dữ liệu giả trong transaction và rollback. Các kiểm thử này chưa thay thế kiểm thử cookie HTTPS thật hoặc cạnh tranh giao dịch. Các bộ đếm giới hạn và phiên hết hạn cần được dọn định kỳ theo chính sách vận hành khi triển khai thực tế.
