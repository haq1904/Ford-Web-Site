# Quy tắc phát triển Phú Mỹ Ford

Áp dụng cho toàn bộ dự án. Mục tiêu là bản demo hoạt động đúng đặc tả, có cấu trúc để mở rộng mà không thêm công nghệ khi chưa cần. Giữ Node.js, Express, EJS và PostgreSQL/Supabase hiện có, trừ khi yêu cầu mới thực sự cần thay đổi. Không tự động sửa hoặc xóa thay đổi đang có của người khác.

## 1. Trước khi triển khai

- Đọc đặc tả, tài liệu API và mã hiện có liên quan; xác định vai trò, dữ liệu, luồng chính, ngoại lệ và điều kiện hoàn tất.
- Phân biệt yêu cầu đã chốt với thiết kế đề xuất và điểm chưa xác minh. Không tự suy diễn OK/OK XE/OK2S, quy tắc tranh chấp deal, hoa hồng hay điều kiện ký hợp đồng.
- Chia công việc thành lát cắt chạy được từ API, dữ liệu đến giao diện khi có; xác định tác động đến quyền, dữ liệu cũ và các chức năng liên quan.

## 2. Cấu trúc backend

- Tổ chức theo nghiệp vụ trong `src/modules/<ten-module>/`; đặt phần dùng chung đã có nhiều nơi sử dụng trong `src/shared/`. Tôn trọng cấu trúc và cách khởi tạo hiện tại của dự án.
- Router nhận yêu cầu, kiểm tra dữ liệu đầu vào và trả kết quả HTTP; nghiệp vụ đặt trong service/hàm nghiệp vụ; truy cập PostgreSQL đặt trong store/repository. Không đưa SQL hoặc logic phân quyền phức tạp vào EJS.
- Các module giao tiếp qua giao diện/hàm rõ ràng; không truy cập và sửa trạng thái nội bộ của module khác. Chỉ tách file hoặc lớp khi làm rõ trách nhiệm, không tạo tầng trừu tượng chưa cần.
- Dùng dependency injection bằng hàm tạo hoặc tham số: router nhận service, service nhận store và các phụ thuộc cần thiết; tập trung nối phụ thuộc tại điểm khởi tạo ứng dụng. Không tạo kết nối database hoặc cấu hình bí mật bên trong logic nghiệp vụ.
- Quy định contract rõ cho các phụ thuộc và điểm giao tiếp giữa module: tên hàm, đầu vào, kết quả và lỗi dự kiến. Với JavaScript hiện tại, dùng JSDoc hoặc tài liệu gần mã và kiểm thử hành vi; chỉ chuyển sang TypeScript hoặc thêm DI container khi có yêu cầu và lý do rõ ràng. Ưu tiên contract theo nhu cầu của module sử dụng, tránh generic repository hoặc interface một phương thức không có giá trị thực tế.
- Không import store nội bộ của module khác để cập nhật dữ liệu trực tiếp. Cung cấp hàm công khai của module sở hữu nghiệp vụ; khi một luồng cần transaction xuyên module, truyền transaction qua ranh giới rõ ràng và giữ các ràng buộc ở database.
- Kiểm thử service bằng phụ thuộc thay thế khi phù hợp, đồng thời kiểm thử tích hợp với PostgreSQL cho transaction, ràng buộc dữ liệu và các trường hợp đồng thời; mock không thay thế được kiểm thử database.
- Cấu hình đọc từ biến môi trường qua `src/config`; không ghi cứng URL, mật khẩu, khóa hay cấu hình riêng của máy. Giữ `.env` ngoài Git và cập nhật `.env.example` khi thêm biến.

## 3. API và dữ liệu

- Tham chiếu tài liệu API của dự án; đặt tên tài nguyên nhất quán, dùng mã HTTP phù hợp và thông báo lỗi rõ ràng. Không trả stack trace, SQL, mật khẩu hoặc dữ liệu nhạy cảm cho client.
- Kiểm tra kiểu, định dạng, kích thước, phạm vi và quyền trước khi xử lý; dùng truy vấn có tham số. Phân trang và lọc tại database cho danh sách có thể tăng lớn; giới hạn kích thước trang.
- PostgreSQL là nguồn dữ liệu chính. Thay đổi schema bằng migration mới trong `supabase/migrations/`; không sửa migration đã áp dụng, không xóa dữ liệu nếu chưa có yêu cầu. Thiết kế migration có thứ tự, kiểm tra trên môi trường phù hợp và nêu tác động với dữ liệu cũ.
- Dùng khóa ngoại, unique, check và index phù hợp truy vấn thực tế; dùng transaction cho thao tác liên quan nhiều bản ghi. Lưu thời gian có múi giờ, tiền bằng numeric; không dùng số thực để tính tiền.
- Không lưu file upload trên filesystem Render để dùng lâu dài. Dùng Supabase Storage riêng tư và lưu metadata/khóa tệp trong database; kiểm tra quyền khi tải lên hoặc tải xuống.

## 4. Quyền và bảo mật

- Kiểm tra xác thực và phân quyền ở server cho từng hành động và bản ghi, không chỉ ẩn nút. Sale theo phạm vi được giao; Kế toán và Đăng ký chỉ truy cập dữ liệu cần thiết; quyền quản trị tài khoản là quyền riêng.
- Mật khẩu chỉ lưu hash bằng cơ chế phù hợp; quản lý phiên và cookie an toàn theo cấu hình dự án. Không log token, mật khẩu, CCCD, chuỗi kết nối hoặc nội dung giấy tờ. Dùng dữ liệu giả cho demo.
- Giới hạn dữ liệu nhạy cảm trong API, thông báo, nhật ký và tệp; không công khai bucket hồ sơ khách. Không tự cấp quyền vượt vai trò cho tiện demo.

## 5. Ràng buộc nghiệp vụ quan trọng

- VIN đã nhập phải duy nhất. Một VIN chỉ có một phân bổ hiệu lực; kiểm tra bằng ràng buộc database và transaction khi các yêu cầu đồng thời. Không tạo VIN giả; không tính trùng xe chưa VIN với xe đã ghi nhận cụ thể.
- Stock tính từ dữ liệu xe và phân bổ hợp lệ. Tạo đơn không tự giữ xe; hết xe vẫn có thể tạo đơn chờ xe. Không hứa ngày giao khi chưa có cơ sở.
- Sale gửi yêu cầu thu; chỉ Kế toán được xác nhận thực thu. Không tính yêu cầu chưa xác nhận thành tiền đã nhận; giữ lịch sử khi từ chối, hoàn hoặc điều chỉnh.
- Thông báo cho vay không phải giải ngân. Chỉ xác nhận giao xe sau khi kiểm tra đủ tiền thực nhận, hồ sơ và điều kiện bàn giao theo quy trình được duyệt.
- Hợp đồng đã ký và khoản tiền đã xác nhận không bị ghi đè/xóa cứng; sửa sai thông qua bản mới hoặc điều chỉnh có lý do và dấu vết. Không tự đánh dấu đồng ý hoặc ký thay khách.
- Lưu trạng thái giao dịch, đơn, phân bổ, thanh toán, vay, hợp đồng, đăng ký và bàn giao độc lập; kiểm tra điều kiện chuyển trạng thái ở backend.

## 6. Giao diện, thông báo và khả năng mở rộng

- Ưu tiên bảng, biểu mẫu, khả năng đọc và thao tác phù hợp từng vai trò; có trạng thái tải, rỗng, lỗi và thành công. Kiểm tra responsive, bàn phím và dữ liệu dài; không thêm thư viện hoặc animation khi không cần.
- Thông báo lưu theo người nhận để xem lại khi offline; nội dung không lộ dữ liệu nhạy cảm và liên kết phải kiểm tra quyền. Tránh gửi trùng cùng sự kiện. Chọn kỹ thuật realtime phù hợp khi thực sự triển khai.
- Bắt đầu bằng ứng dụng module hóa và một database; chỉ thêm cache, hàng đợi, Redis hoặc tách dịch vụ khi có nhu cầu đo được. Dùng giới hạn kết nối database và tránh truy vấn lặp không cần thiết.

### 6.1. Quy chuẩn UX/UI Mobile & Responsive (Bắt buộc)
- **Vùng chạm (Touch Targets)**: Mọi phần tử có thể tương tác (nút bấm, icon, chip, liên kết) trên thiết bị cảm ứng phải đạt kích thước tối thiểu 44×44px (bao gồm cả padding) để bấm chuẩn xác, không bị bấm nhầm.
- **Chống lỗi tự động Zoom trên iOS**: Tất cả ô nhập liệu (`input`, `select`, `textarea`) trên thiết bị di động phải có `font-size: 16px` trở lên để Safari/iOS không tự động phóng to màn hình gây vỡ khung nhìn.
- **Chống Sticky Hover & Tap Flash**: 
  - Toàn bộ trạng thái `:hover` phải được bọc trong `@media (hover: hover) and (pointer: fine)` để tránh hiện tượng hiệu ứng hover bị "dính" lại sau khi ngón tay rời khỏi màn hình cảm ứng.
  - Sử dụng `-webkit-tap-highlight-color: transparent;` để loại bỏ vệt nháy xám mặc định khi chạm trên trình duyệt di động.
- **Chiều cao màn hình & Safe Area**:
  - Dùng `100dvh` (Dynamic Viewport Height) thay cho `100vh` để tránh layout bị che khuất hoặc co giật khi thanh địa chỉ trình duyệt mobile xuất hiện/ẩn đi.
  - Hỗ trợ vùng tai thỏ / notch thông qua `env(safe-area-inset-*)` và thẻ `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">`.
- **Bàn phím ảo & Nhập liệu thông minh**:
  - Khai báo đúng `inputmode` (`inputmode="tel"` cho SĐT, `inputmode="numeric"` cho mã số/tiền tệ, `inputmode="email"`) để mở đúng bàn phím phù hợp trên điện thoại.
  - Không để bàn phím ảo che mất nút bấm xác nhận hoặc form lỗi.
- **Hiển thị Bảng & Dữ liệu dài**:
  - Bảng dữ liệu nghiệp vụ (danh sách xe, tồn kho, đơn hàng) khi hiển thị trên màn hình nhỏ (<768px) phải tự động chuyển đổi sang dạng thẻ danh sách (Card list view) hoặc có thanh cuộn ngang mượt mà (`overflow-x: auto; -webkit-overflow-scrolling: touch;`), không làm vỡ chiều rộng trang.
- **Trải nghiệm thao tác (Feel & Performance)**:
  - Phản hồi tương tác tức thì khi chạm (`active` state phản hồi trong <100ms).
  - Tối ưu tải trang: hình ảnh xe và tài nguyên trên mobile phải được nén tối ưu, không giật lag 60fps.

## 7. Kiểm tra và bàn giao

- Chạy kiểm tra phù hợp phần thay đổi; viết kiểm thử có ý nghĩa cho quy tắc quan trọng, đặc biệt phân quyền, giữ VIN đồng thời, xác nhận tiền và điều kiện giao xe. Kiểm tra cả trường hợp lỗi và dữ liệu biên.
- Trước khi chạy lệnh test hoặc build, kiểm tra scripts và điều kiện môi trường thực tế; không khẳng định đã kiểm thử khi chưa chạy hoặc môi trường thiếu điều kiện.
- Khi hoàn tất, nêu thay đổi, cách kiểm tra, kết quả và những giới hạn/chỗ chưa xác minh. Không đưa `.env`, dữ liệu khách thật hoặc file nhạy cảm vào Git.
