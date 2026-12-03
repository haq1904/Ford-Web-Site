# Playwright kiểm thử giao diện production

Bộ này dùng trình duyệt thật và API thật của hệ thống, không mock. Các kịch bản phụ thuộc dữ liệu được chuẩn bị riêng; `skip`/`BLOCKED` không phải kết quả đạt. Chưa chạy bộ này trên production và không coi việc kiểm tra cú pháp hoặc liệt kê test là nghiệm thu.

## Chuẩn bị

Tại thư mục dự án, cài các phụ thuộc của dự án và trình duyệt Chromium của Playwright theo hướng dẫn chung, ví dụ `npm ci` rồi `npx playwright install chromium`. Cấu hình URL gốc HTTPS bằng `PMF_BASE_URL` (chỉ origin, không có path, query hoặc thông tin đăng nhập). Đặt tài khoản kiểm thử qua biến môi trường, không ghi mật khẩu vào repository:

```powershell
$env:PMF_BASE_URL = 'https://example.com' # thay bằng origin production thật
$env:PMF_SALE_USERNAME = '<sale-test>'
$env:PMF_SALE_PASSWORD = '<password>'
$env:PMF_ACCOUNTANT_USERNAME = '<ke-toan-test>'
$env:PMF_ACCOUNTANT_PASSWORD = '<password>'
$env:PMF_ADMIN_USERNAME = '<admin-test>'
$env:PMF_ADMIN_PASSWORD = '<password>'
$env:PMF_MANAGER_USERNAME = '<giam-doc-test>'
$env:PMF_MANAGER_PASSWORD = '<password>'
```

Các vai trò bổ sung dùng `PMF_SALE_B_USERNAME`, `PMF_SALE_B_PASSWORD`, `PMF_REGISTRATION_USERNAME`, `PMF_REGISTRATION_PASSWORD`. Sale B phải là tài khoản khác Sale. Những test nhiều vai trò yêu cầu tài khoản riêng cho từng vai trò. Thiếu tài khoản hoặc fixture thì test tương ứng bị bỏ qua.

Mỗi lượt chạy dùng một `PMF_RUN_ID` riêng, ví dụ `$env:PMF_RUN_ID = 'TEST-20261201-ui01'` (cũng chấp nhận tiền tố `MANUAL-`; sau tiền tố gồm 4–40 chữ cái, chữ số, `_` hoặc `-`). Chuẩn bị bản ghi test trên production, đảm bảo trường ghi chú `note` của từng xe/đơn chứa nguyên run ID; nhập UUID của bản ghi qua các biến dưới đây. Suite đọc lại `note` từ API trước khi thao tác; không sử dụng bản ghi khách hàng thật. API suite cũng dùng được tiền tố `TEST-` này.

```powershell
npm run test:production:ui:list # liệt kê, không tương tác production
npm run test:production:ui      # chạy các ca có đủ cấu hình
```

Mặc định các ca làm thay đổi dữ liệu bị bỏ qua. Chỉ sau khi đã chuẩn bị và kiểm tra dữ liệu test, bật `$env:PMF_UI_ALLOW_WRITES = '1'`. Test bàn giao cuối còn yêu cầu `$env:PMF_UI_ALLOW_FINALIZE = '1'`. Các kịch bản sẽ tạo giữ xe, gửi duyệt, duyệt, xóa mềm hoặc tạo và duyệt yêu cầu hoàn trên production tùy fixture đã khai báo; không tự dọn dữ liệu, cần theo dõi và xử lý dữ liệu test sau lượt chạy theo quy trình của hệ thống. Ca hoàn tiền dừng ở trạng thái duyệt yêu cầu, không thực hiện chuyển tiền hay xác nhận đã hoàn.

## Fixture theo kịch bản

| Biến UUID | Chuẩn bị và phạm vi |
| --- | --- |
| `PMF_UI_VEHICLE_ID` | Xe có mã nội bộ và ghi chú chứa run ID; kiểm tra tìm kiếm. |
| `PMF_UI_HOLD_VEHICLE_ID` | Xe test đang sẵn sàng, chưa bị giữ; Sale A và B khác nhau. Ca ghi tạo giữ xe và kiểm tra thời hạn 30 phút, không chờ hết hạn thật. |
| `PMF_UI_APPROVAL_ORDER_ID` | Đơn test riêng của Sale, loại thanh toán tiền mặt, hợp đồng test đã ký, khoản cọc/toàn bộ được Kế toán xác nhận, xe được giữ hoặc phân bổ, chưa gửi duyệt. Ca ghi gửi duyệt và duyệt ba bước. |
| `PMF_UI_APPROVAL_MATRIX_STEP1_ORDER_ID`, `PMF_UI_APPROVAL_MATRIX_STEP2_ORDER_ID`, `PMF_UI_APPROVAL_MATRIX_STEP3_ORDER_ID` | Ba đơn TEST của Sale riêng, note chứa RUN_ID; mỗi đơn đang chờ bước tương ứng và các bước trước đã duyệt. Spec chỉ đọc action Duyệt/Từ chối của Sale, Kế toán, Admin, Giám đốc ở desktop/mobile, không tự quyết định. |
| `PMF_UI_DELETION_ORDER_ID` | Đơn test riêng, khác đơn duyệt ở trên, có ít nhất một bước đã duyệt, không có yêu cầu xóa đang chờ. Ca ghi yêu cầu và duyệt xóa mềm. |
| `PMF_UI_REFUND_ORDER_ID` | Đơn test riêng đã hủy, có phiếu thu test đã xác nhận, không có phiếu thu đang chờ hoặc yêu cầu hoàn đang mở; khác đơn xóa. Ca ghi yêu cầu và duyệt hoàn. |
| `PMF_UI_UNPAID_ORDER_ID` | Đơn test còn số dư phải thu dương; chỉ kiểm tra giao diện chặn bàn giao. |
| `PMF_UI_HANDOVER_ORDER_ID` | Đơn test riêng với bàn giao đầy đủ điều kiện theo API readiness; ca ghi xác nhận bàn giao cuối. |
| `PMF_UI_REGISTRATION_CASE_ID`, `PMF_UI_REGISTRATION_ORDER_ID` | Hồ sơ `accepted` được giao cho `PMF_REGISTRATION`, thuộc đơn của Sale với note chứa RUN_ID. Ca đọc giao diện cần thêm tài khoản `PMF_REGISTRATION_B` khác người được giao; không sửa dữ liệu. |
| `PMF_UI_REJECT_PROPOSAL_ID`, `PMF_UI_REJECT_ORDER_ID`, `PMF_UI_REJECT_VEHICLE_ID` | Đề xuất test đang `pending` không có ngoại lệ đang chờ/đã duyệt, cùng đơn và xe test liên quan. Admin từ chối đề xuất. |
| `PMF_UI_ACCEPT_PROPOSAL_ID`, `PMF_UI_ACCEPT_ORDER_ID`, `PMF_UI_ACCEPT_VEHICLE_ID` | Đề xuất FIFO TEST riêng đang `pending`, không có ngoại lệ, thuộc đơn Sale đang chờ và xe test gắn RUN_ID. Admin chấp nhận phân bổ trên UI. |
| `PMF_UI_EXCEPTION_PROPOSAL_ID`, `PMF_UI_EXCEPTION_ORDER_ID`, `PMF_UI_EXCEPTION_VEHICLE_ID`, `PMF_UI_EXCEPTION_TARGET_ORDER_ID` | Đề xuất test khác đang `exception_pending`, có ngoại lệ chờ duyệt cho đơn đích test khác đơn FIFO. Giám đốc từ chối ngoại lệ. |
| `PMF_UI_EXCEPTION_APPROVE_PROPOSAL_ID`, `PMF_UI_EXCEPTION_APPROVE_ORDER_ID`, `PMF_UI_EXCEPTION_APPROVE_VEHICLE_ID`, `PMF_UI_EXCEPTION_APPROVE_TARGET_ORDER_ID` | Fixture riêng cho nhánh Giám đốc duyệt ngoại lệ rồi Admin phân bổ; proposal `exception_pending`, đơn nguồn/đích và xe được gắn RUN_ID, đơn đích thuộc Sale và chưa có phân bổ. Case ghi yêu cầu `PMF_UI_ALLOW_WRITES=1`. |
| `PMF_UI_PRIVATE_ORDER_ID` | Đơn test thuộc Sale A, Sale B không có quyền đọc. |
| `PMF_UI_CONTRACT_INDIVIDUAL_CASH_ORDER_ID`, `PMF_UI_CONTRACT_INDIVIDUAL_LOAN_ORDER_ID`, `PMF_UI_CONTRACT_COMPANY_CASH_ORDER_ID`, `PMF_UI_CONTRACT_COMPANY_LOAN_ORDER_ID` | Các đơn test tương ứng bốn tổ hợp mẫu. Ca chỉ đọc nhãn và nội dung chỉ dẫn trên giao diện. |
| `PMF_UI_PREAPPROVAL_EDIT_ORDER_ID` | Đơn TEST Sale đã gửi, ba bước đang pending; case A05 chỉnh ghi chú nhưng giữ nguyên RUN_ID. |
| `PMF_UI_REGISTRATION_WRITE_CASE_ID`, `PMF_UI_REGISTRATION_WRITE_ORDER_ID` | Hồ sơ riêng ở trạng thái accepted được giao REGISTRATION, chưa có biển hoặc file kết quả; đơn thuộc Sale có note chứa RUN_ID. D03/D04 tải file PNG test và hoàn tất hồ sơ. Không dùng lại fixture đọc trong khi case ghi đang chạy. |
| `PMF_UI_INSPECTION_ORDER_ID`, `PMF_UI_INSPECTION_HANDOVER_ID` | Đơn TEST của Sale đã xuất hóa đơn, có xe phân bổ và handover chưa kiểm ảnh/xác nhận, chưa có registration case. D01 tải ảnh test, xác nhận xe đạt và tạo hồ sơ đăng ký; yêu cầu UI writes. |
| `PMF_UI_BLOCK_PAYMENT_ORDER_ID`, `PMF_UI_BLOCK_INSPECTION_ORDER_ID`, `PMF_UI_BLOCK_PLATE_ORDER_ID`, `PMF_UI_BLOCK_REGFILE_ORDER_ID`, `PMF_UI_BLOCK_SIGNED_ORDER_ID` | Năm đơn TEST riêng có handover thuộc Sale; lần lượt thiếu tiền, xác nhận kiểm xe/ảnh, biển số, file đăng ký, biên bản bàn giao đã ký. Đối chiếu `readiness` và UI chặn; spec chỉ đọc. Các fixture thiếu biển/file có registration case. |
| `PMF_UI_INVOICE_UNPAID_ORDER_ID`, `PMF_UI_INVOICE_UNPAID_REQUEST_ID`, `PMF_UI_INVOICE_PAID_ORDER_ID`, `PMF_UI_INVOICE_PAID_REQUEST_ID` | Hai đơn tiền mặt riêng đã duyệt ba bước với yêu cầu hóa đơn pending tương ứng; một đơn còn nợ, một đơn đủ tiền. C02 thử ghi nhận qua UI; case đủ tiền ghi nhận hóa đơn mô phỏng. |
| `PMF_UI_LOAN_REFUSAL_ORDER_ID`, `PMF_UI_LOAN_REFUSAL_VEHICLE_ID` | Đơn vay TEST thuộc Sale, mở và loan đang reviewing, kèm xe TEST đang được giữ/phân bổ đúng đơn. C04 sẽ từ chối khoản vay mô phỏng, hủy đơn và nhả xe. |
| `PMF_UI_LOAN_DISBURSE_ORDER_ID`, `PMF_UI_LOAN_DISBURSE_PAYMENT_ID`, `PMF_UI_LOAN_DISBURSE_INVOICE_ID` | Đơn vay TEST của Sale đã duyệt đủ ba bước, hồ sơ vay approved và các khoản đối ứng/phát sinh khác đã xác nhận đủ; duy nhất khoản giải ngân pending có note RUN_ID, yêu cầu hóa đơn pending. C03 thử xuất bị chặn, xác nhận giải ngân mô phỏng qua UI và xuất hóa đơn. |
| `PMF_UI_NOTIFICATION_REJECT_ORDER_ID` | Đơn TEST của Sale đã bị từ chối/hủy; trong 20 thông báo mới nhất của Sale có `order.approval.reject` trỏ vào đơn và nội dung lý do chứa RUN_ID. E02/E03 đọc lý do, click link và có thể đánh dấu thông báo đã đọc. |
| `PMF_UI_IMPORT_XLSX_PATH`, `PMF_UI_IMPORT_INTERNAL_CODE`, `PMF_UI_IMPORT_VIN`, `PMF_UI_IMPORT_DEDICATED=1` | Một file XLSX test hợp lệ gồm đúng một dòng, mã nội bộ và note chứa RUN_ID, VIN do người vận hành cung cấp và cho phép dùng để test, variant/màu dành riêng và hàng chờ rỗng, không có người khác ghi. B04 xem trước rồi nhập xe; cần file mới/mã mới mỗi lượt. Không tự sinh VIN giả. `PMF_UI_IMPORT_DEDICATED=1` là xác nhận môi trường cách ly, không thay thế đối chiếu queue. |
| `PMF_UI_FORD_REQUEST_ID`, `PMF_UI_FORD_ORDER_ID` | Phiếu tổng hợp Ford TEST trạng thái draft có ít nhất một dòng và note chứa RUN_ID, cùng một đơn TEST riêng thuộc Sale. Phiếu phải hiển thị trong trang danh sách hiện tại; B03 gửi/duyệt phiếu và đối chiếu các bước duyệt đơn không đổi. |
| `PMF_UI_PAYMENT_PENDING_ID`, `PMF_UI_PAYMENT_PENDING_ORDER_ID` | Phiếu thu TEST đang pending, thuộc đơn của Sale có note chứa RUN_ID, hiển thị trên trang thu cho Sale, Kế toán và Giám đốc. C01 kiểm tra nút xác nhận/từ chối chỉ hiện với Kế toán; không xác nhận tiền ở ca này. |
| `PMF_UI_PAYMENT_WRITE_ID`, `PMF_UI_PAYMENT_WRITE_ORDER_ID` | Phiếu thu TEST pending có note chứa RUN_ID, thuộc đơn Sale được gắn RUN_ID; fixture riêng cho C01 xác nhận thu mô phỏng bằng UI. |
| `PMF_UI_REFUND_COMPLETE_ID`, `PMF_UI_REFUND_COMPLETE_ORDER_ID` | Yêu cầu hoàn TEST `approved`, thuộc đơn Sale có note chứa RUN_ID; fixture riêng cho C07 tải chứng từ giả và xác nhận hoàn mô phỏng. |
| `PMF_UI_REFUND_REJECT_ID`, `PMF_UI_REFUND_REJECT_ORDER_ID` | Yêu cầu hoàn TEST `pending`, thuộc đơn đã hủy của Sale gắn RUN_ID; C05/C06 từ chối, gửi lại và duyệt yêu cầu mới. Cần fixture ghi riêng, cờ ghi và tài chính mô phỏng. |
| `PMF_UI_CONTRACT_WRITE_INDIVIDUAL_CASH_ORDER_ID`, `PMF_UI_CONTRACT_WRITE_INDIVIDUAL_LOAN_ORDER_ID`, `PMF_UI_CONTRACT_WRITE_COMPANY_CASH_ORDER_ID`, `PMF_UI_CONTRACT_WRITE_COMPANY_LOAN_ORDER_ID` | Bốn đơn TEST riêng thuộc Sale, đúng loại khách/hình thức mua, chưa có chứng từ hợp đồng và chưa có bước duyệt approved. A04 tạo phiên bản mềm, kiểm tra màn preview và tải bản cứng test; cần `PMF_UI_ALLOW_WRITES=1`. |
| `PMF_UI_NOTI_REFUND_REQUESTED_ORDER_ID`, `PMF_UI_NOTI_REFUND_APPROVED_ORDER_ID`, `PMF_UI_NOTI_REFUND_REJECTED_ORDER_ID`, `PMF_UI_NOTI_REFUND_COMPLETED_ORDER_ID` | Đơn TEST đã hủy thuộc Sale với thông báo tương ứng trong trang đầu của đúng người nhận; lý do từ chối chứa RUN_ID. Click thông báo có thể đánh dấu đã đọc, yêu cầu `PMF_UI_ALLOW_WRITES=1`. |
| `PMF_UI_REJECT_STEP1_ORDER_ID`, `PMF_UI_REJECT_STEP1_VEHICLE_ID`, `PMF_UI_REJECT_STEP2_ORDER_ID`, `PMF_UI_REJECT_STEP2_VEHICLE_ID`, `PMF_UI_REJECT_STEP3_ORDER_ID`, `PMF_UI_REJECT_STEP3_VEHICLE_ID` | Ba cặp đơn/xe TEST riêng, note đều chứa RUN_ID; từng đơn đang chờ đúng bước từ chối, các bước trước đã duyệt, xe đang giữ/phân bổ. Ca ghi hủy đơn/nhả xe, cần cờ UI ghi và tài chính mô phỏng. |
| `PMF_UI_CREATE_HOLD_CUSTOMER_ID`, `PMF_UI_CREATE_HOLD_VEHICLE_ID` | A03 dùng khách TEST thuộc Sale có `legalName` chứa RUN_ID, đủ dữ liệu contact/CCCD test mà Sale xem được, và xe TEST available/note chứa RUN_ID. Case tạo hold và đơn nháp qua UI, giữ lại dữ liệu. |
| `PMF_UI_CREATE_WAIT_CUSTOMER_ID`, `PMF_UI_CREATE_WAIT_VARIANT_ID`, `PMF_UI_CREATE_WAIT_COLOR_ID` | B01 dùng khách TEST riêng đủ dữ liệu và cấu hình xe hợp lệ; tạo đơn nháp không hold. Ca này chưa xác nhận thu cọc hoặc thử vào hàng chờ. |
| `PMF_UI_WAIT_QUEUE_ORDER_ID`, `PMF_UI_WAIT_QUEUE_PAYMENT_ID`, `PMF_UI_WAIT_QUEUE_DEDICATED=1` | B01 dùng đơn TEST riêng đã gửi duyệt, hợp đồng test đã ký, ba bước pending và không có hold/phân bổ; phiếu cọc/full pending có note RUN_ID. Cặp variant/màu dành riêng với hàng chờ rỗng; case đối chiếu queue ngay sau xác nhận tiền rồi xác nhận bước 1 trên UI. Theo source hiện tại queue lọc bước 1 đã approved: nếu production giống vậy, soft assertion trước duyệt sẽ FAIL theo kỳ vọng Word, không được sửa expected thành PASS. |

Các case ghi đều cần `PMF_UI_ALLOW_WRITES=1`; những case hóa đơn/vay còn yêu cầu `PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS=1`. File `user-manage-permission.spec.js` cần hai tài khoản riêng `PMF_USER_MANAGE_USERNAME/PASSWORD` (chỉ role Sale, có permission `user.manage`) và `PMF_ADMIN_NO_MANAGE_USERNAME/PASSWORD` (chỉ role Admin, không có permission `user.manage`). Các case dữ liệu không đúng tiền đề sẽ SKIP, không tính PASS. Khi page liệt kê phân trang và fixture không xuất hiện trong các dòng đầu, ghi nhận là giới hạn fixture/UI thay vì kết luận nghiệp vụ.

Ví dụ khai báo từng UUID: `$env:PMF_UI_VEHICLE_ID = '<uuid-xe-test>'`. Trạng thái fixture phải phù hợp lúc chạy; chạy lại một ca ghi thường cần fixture mới. Một số test có bước kiểm tra điều kiện và tự `skip` nếu chưa đủ điều kiện, nhưng lỗi đăng nhập, khác phiên bản giao diện hoặc API có thể được báo `fail`.

Hai ca đề xuất yêu cầu đề xuất xuất hiện trong 50 dòng đầu mà giao diện kho tải. Suite đối chiếu UUID đề xuất với đơn và xe, kiểm tra ghi chú run ID của xe, đơn FIFO và mọi đơn đích ngoại lệ hiển thị, rồi chặn request POST nếu ETag đã đổi so với thời điểm kiểm tra. Đây không phải giao dịch khóa xuyên suốt bước kiểm tra và thao tác; phải cô lập dữ liệu test khỏi người thao tác khác. Chưa có ca tự tạo đề xuất hay gửi yêu cầu ngoại lệ từ giao diện.

## Trace và phạm vi

Mặc định tắt trace, screenshot và video. Đặt `PMF_SAVE_TRACE=1` nếu cần trace Playwright: mỗi browser context được tạo thủ công sẽ ghi `trace-<role>.zip` vào thư mục kết quả của test **kể cả khi test đạt**. Trace bắt đầu sau khi đăng nhập, nhưng vẫn có thể chứa thông tin phiên và dữ liệu khách hàng trong trang hoặc request. Chỉ lưu và chia sẻ trong nơi bảo mật, xóa khi không còn cần; xem bằng `npx playwright show-trace <đường-dẫn-zip>`.

Bộ hiện kiểm tra đăng nhập theo vai trò, đọc/tìm xe, giữ xe, chuỗi ba bước, yêu cầu và duyệt xóa mềm, yêu cầu và duyệt hoàn, điều kiện bàn giao trên giao diện, bàn giao cuối khi được bật, quyền đọc đơn giữa hai Sale và nhãn bốn mẫu hợp đồng. `role-matrix.spec.js` bổ sung kiểm tra hiển thị nút tạo/nhập xe trên desktop/mobile và direct URL một số trang cho năm role đơn; cần tài khoản chỉ có một role. Các ca ghi cần fixture đã chuẩn bị sẵn; đây chưa phải một luồng tạo mới từ đầu đến cuối.

Các spec mới cũng kiểm tra bốn mẫu và tải bản ký test, nhập Excel, gửi/duyệt Ford, từ chối ba bước, khoản vay, đăng ký, thông báo hoàn và các điều kiện bàn giao trên fixture riêng. Chúng chưa được chạy trên production và không bao phủ mọi nhánh UI: xem bảng `docs/kich-ban-kiem-thu-luong-chinh-production.md`. Kiểm tra nút bàn giao bị khóa không chứng minh server chặn gọi API trực tiếp; dùng thêm API và bằng chứng MCP trong `tests-production/evidence-MCP-README.md`.
