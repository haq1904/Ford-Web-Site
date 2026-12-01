# Báo cáo triển khai backend luồng chính

Ngày đối chiếu: 01/12/2026. Nhánh `main`, commit nền `ebc1134`; các thay đổi chưa commit. Nguồn nghiệp vụ: `D:/Web/tai_lieu/Cac_luong_chinh.docx`, contract API 0.1 trong `docs/`, kế hoạch backend và `AGENTS.md`. Kế hoạch mới yêu cầu giữ xe lúc chọn xe; contract cũ nói tạo đơn không giữ xe. Luồng mới chưa hoàn thành.

## Contract bổ sung: mã xe nội bộ

`GET /api/v1/vehicles` nhận thêm `internalCode` là chuỗi không rỗng, tìm khớp chính xác (bao gồm chữ hoa/thường và khoảng trắng); phân trang và quyền như endpoint cũ. Vehicle DTO có `internalCode` string hoặc null. `POST /vehicles` và `PATCH /vehicles/{id}` nhận `internalCode` string hoặc null, theo quyền, CSRF và ETag hiện hữu; không tự sinh hoặc chuẩn hóa mã. Giá trị trùng theo index database trả 409 `DUPLICATE_INTERNAL_CODE`; mã rỗng chỉ chứa khoảng trắng hoặc chứa NUL bị từ chối 422. Không coi mã này là VIN. Đây là thay đổi additive, FE cũ có thể bỏ qua trường response; cần deploy sau migration `20261201091047_vehicle_internal_code`.

## Snapshot và migration

Supabase kiểm tra ngày 01/12/2026: có bốn tài khoản thử nghiệm, không có xe, đơn, hold, refund hoặc payment adjustment. Dữ liệu cũ đã được người dùng yêu cầu xóa ở phiên trước; không cần dựng lịch sử duyệt giả. Bốn migration `20261201091047`, `20261201091339`, `20261201091518`, `20261201091553` đã có trên remote. `20261128073000_payment_adjustment_workflow` chưa có trên remote, các cột của migration đó chưa có; không áp độc lập. Initial/auth/profile có version local và remote lệch; không repair history hoặc db push. Không áp migration mới trong đợt này.

Tám bảng workflow mới bật RLS, anon/authenticated không có SELECT và không có policy khi kiểm tra; chưa xác nhận toàn bộ grant hay vai trò kết nối backend. Không diễn giải bảng/column đã tồn tại là luồng hoàn chỉnh.

## Tiến độ và rủi ro

- `BR-VEHICLE-CODE`: đã thêm DTO/create/update/filter cho mã nội bộ và ánh xạ duplicate index; chưa kiểm thử PostgreSQL thực hoặc quyết định chuẩn hóa/import.
- `BR-ORDER-EDIT`: chính sách sửa đơn cũ kiểm tra trạng thái kết thúc và các bước đã duyệt trong transaction khi caller đã khóa đơn. Chưa có approval writer mới; tất cả writer duyệt phải khóa cùng hàng đơn để tránh race. Các đường ghi phân hệ khác chưa được kiểm toán đầy đủ.
- `BR-CLAIM`: policy phân bổ cũ kiểm tra hold/proposal còn mở trong khi xe được khóa; không tự hết hạn hold, không bảo vệ các writer bỏ qua giao thức. Chưa có test race thật.
- `BR-VEHICLE-CLAIM-GUARD`: API sửa xe không cho thay đổi mã nội bộ, cấu hình, nguồn hay trạng thái xe khi có hold/proposal mở; báo cáo stock không đếm xe đó là khả dụng hoặc đang về và tính vào nhóm giữ theo trạng thái. Hold hết hạn nhưng chưa được đóng vẫn chặn để tránh cấp xe sai. Đây chỉ là bảo vệ đường cũ, chưa thay thế worker timeout và giao thức khóa thống nhất.
- `BR-DEPOSIT-ONCE`: API xác nhận thu cọc kiểm tra có khoản cọc đã xác nhận khác trên cùng đơn sau khi khóa đơn và yêu cầu thu; nếu có trả 409 `DEPOSIT_ALREADY_CONFIRMED`. Yêu cầu bị từ chối không chặn lần tiếp theo, có thể tạo yêu cầu chờ rồi từ chối. Dữ liệu lịch sử mâu thuẫn giữa status và confirmation được xử lý theo hướng chặn. Chưa xác minh race trên PostgreSQL; các đường ghi bỏ qua service này chưa được bảo vệ bởi ràng buộc DB.
- `BR-HANDOVER-LOCK`: service bàn giao, sau khi các cổng điều kiện được cấu hình và đạt, ghi trạng thái giao và khóa/hoàn tất đơn trong cùng transaction; nếu đơn đã kết thúc, thao tác trả 409. Chính sách bàn giao mặc định vẫn chặn do các điều kiện tài chính/chứng từ/đăng ký chưa tích hợp; chưa coi đây là luồng bàn giao hoàn chỉnh. Transaction/rollback chưa được thử trên PostgreSQL thật.
- Đã nối API tạo/đọc hold và gắn `holdId` khi tạo đơn; thời hạn lấy từ giờ DB. Có lệnh quét một lần `npm run expire:vehicle-holds` và worker chạy lặp `npm run worker:vehicle-holds` (`HOLD_SWEEP_INTERVAL_MS`, mặc định 30000); cần cấu hình worker riêng trên hosting, hiện chưa thiết lập. Đọc hold đã quá hạn sẽ thử xử lý hết hạn. Kế toán duyệt chuyển hold hợp lệ sang phân bổ; cần test race thật. Quyền Sale xem danh sách xe đã được mở; cần rà field-level trước triển khai.
- Đã nối API hoàn tiền `/orders/:id/refunds`, `/refunds/:id` và các hành động duyệt/từ chối/hoàn. Đối soát chặn khoản pending và adjustment cũ chưa rejected; ghi thông báo cùng transaction, kiểm tra chứng từ do kế toán tải lên. Chưa có test PostgreSQL và chưa tích hợp đủ luồng hủy/xóa đơn.
- Đã nối router duyệt ba bước và đề xuất/ngoại lệ. Duyệt Kế toán kiểm tra thu xác nhận, chuyển hold còn hạn sang phân bổ; từ chối nhả claim và ghi sự kiện. Cần tiếp tục kiểm toán mọi đường ghi cùng giao thức khóa, đặc biệt các luồng cũ; chưa có kiểm thử cạnh tranh thật và chưa tự đề xuất sau import.
- Đã bổ sung thao tác xác nhận kiểm tra xe sau hóa đơn tại `POST /handovers/:id/inspection`; có kiểm tra ảnh do Sale tải lên. Adapter bàn giao kiểm tra thực thu, ba bước duyệt, hóa đơn, đăng ký, xe và biên bản ký; chưa chứng minh mọi writer đồng bộ khóa và cần đối chiếu các quy ước trạng thái. Có thể đính kèm scan hợp đồng/biên bản ký ngoài hệ thống, server chụp snapshot và kiểm tra lại trước submit và duyệt Kế toán; không xác thực chữ ký hay nội dung scan. Helper chọn 4 mẫu chỉ là nền tảng; mẫu chính thức và ánh xạ dữ liệu chưa được duyệt, chưa render hợp đồng.
- Đã bổ sung API yêu cầu xóa mềm cho Sale và quyết định Giám đốc; xe được nhả trong cùng transaction, hoàn tiền là yêu cầu độc lập. Cổng xuất hóa đơn yêu cầu duyệt đủ và kiểm tra khoản thực thu, đối ứng, giải ngân; hồ sơ đăng ký yêu cầu hóa đơn và kiểm tra xe, kết thúc khi có biển số và file kết quả. Các thay đổi này mới kiểm thử mock, chưa deploy.
- Còn thiếu hold 30 phút, worker, gắn draft, duyệt ba bước, xóa mềm, hàng chờ/proposal/ngoại lệ, hoàn tiền, snapshot hợp đồng, kiểm tra bàn giao và thông báo mới. Không coi các nhóm này là PASS.

## Kiểm thử

Node v26.13.1. `npm test` ngoài sandbox đạt 229 pass, 0 fail, 23 skip (252 test). Test opt-in rollback trên Supabase test đã chạy riêng 1/1: gắn hold, chuyển thành phân bổ trước hạn, chặn duyệt sau hạn và hủy/đóng hold khi hết hạn; fixture rollback. Chỉ một kết nối, sự kiện giả, chưa kiểm race hoặc thông báo thực. Không dùng database có tài khoản cho test phá hủy.

Các quy tắc Excel, file hợp đồng chính thức, xử lý tiền chưa xác minh và nhánh ngoại lệ chưa đủ nguồn xác nhận tiếp tục fail-closed hoặc chưa mở. Việc xóa dữ liệu test trước đó không đồng nghĩa tự ý chạy seed cũ hoặc deploy.
