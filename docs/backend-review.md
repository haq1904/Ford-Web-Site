# Rà soát backend và phân quyền

Đối chiếu đặc tả chức năng 5 vai trò, từ điển entity và schema Supabase hiện tại.

## Hiện trạng

- Dự án có Express và PostgreSQL, hiện chưa có API nghiệp vụ hay đăng nhập.
- Schema `public` có 38 bảng; các bảng người dùng, vai trò và quyền chưa có dữ liệu.
- `users` có `username`, `password_hash`, `is_active`; không có liên kết khóa ngoại tới `auth.users`. Đặc tả yêu cầu đăng nhập bằng tên đăng nhập và mật khẩu. Không nên giả định đây đã là tài khoản Supabase Auth.
- Các bảng đã bật RLS, chưa có policy, và migration thu hồi quyền truy cập bảng từ `anon` và `authenticated`. Backend kết nối trực tiếp bằng tài khoản PostgreSQL cần tự thực thi phân quyền; không mặc định RLS sẽ bảo vệ khi tài khoản kết nối có quyền bypass RLS hoặc là chủ bảng.
- Chưa có phiên đăng nhập hoặc cơ chế thu hồi phiên trong schema hiện tại. Chưa có dữ liệu vai trò/quyền nên không thể đăng nhập hoặc kiểm tra quyền thực tế ngay.

## Cách triển khai đề xuất

1. Chốt cơ chế xác thực phù hợp với tên đăng nhập: nếu dùng Supabase Auth, phải thiết kế liên kết danh tính rõ ràng và xử lý yêu cầu username; nếu dùng `password_hash` hiện tại, backend phải quản lý an toàn mật khẩu, phiên, giới hạn thử đăng nhập, thu hồi và đổi mật khẩu. Không duy trì hai nguồn mật khẩu độc lập.
2. Tạo migration và thử trên môi trường phát triển cho phiên đăng nhập, dữ liệu vai trò và quyền đã được duyệt; không tự gán quyền quản trị tài khoản cho toàn bộ Admin nghiệp vụ.
3. Xây middleware xác thực và kiểm tra quyền trên từng API; mỗi nghiệp vụ tiếp tục kiểm tra phạm vi bản ghi và trường dữ liệu. Tài khoản bị khóa phải mất quyền truy cập.
4. Làm danh mục xe và Stock, sau đó khách hàng, giao dịch, đơn hàng theo các quy tắc trong đặc tả. Những quy tắc đang chờ xác minh không được tự suy diễn.

## Ranh giới vai trò trong đặc tả

| Vai trò | Trách nhiệm chính | Giới hạn đáng chú ý |
| --- | --- | --- |
| Admin nghiệp vụ | Xe, Stock, phân bổ VIN, phiếu đặt Ford | Không tự xác nhận tiền; quyền quản trị tài khoản là quyền riêng |
| Sale | Khách, giao dịch, đơn, hợp đồng nháp, bàn giao | Thường chỉ xử lý hồ sơ của mình; không tự xác nhận thực thu hoặc phân bổ VIN |
| Kế toán | Xác nhận thu tiền, công nợ, hóa đơn | Không phân bổ VIN hoặc tự ý sửa giá, xe |
| Quản lý | Giám sát, phê duyệt theo phân công | Không mặc nhiên sửa chứng từ hoặc xác nhận thay bộ phận |
| Đăng ký | Hồ sơ và tiến độ đăng ký được giao | Không xác nhận tiền, phân bổ VIN hay sửa giá bán |

Ma trận trên là phạm vi nghiệp vụ, chưa phải danh sách permission code hoàn chỉnh. Quyền xem từng trường, phạm vi từng bản ghi và một số quy trình ngoại lệ cần được xác minh trước khi áp dụng thực tế.

## Kiểm tra nền hiện có

`GET /api/health` chỉ kiểm tra tiến trình HTTP đang chạy, không kiểm tra kết nối database. Chưa có API đăng nhập, tài khoản thử nghiệm, hay thay đổi nào được áp dụng vào Supabase.
