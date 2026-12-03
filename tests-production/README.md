# Kiểm thử website production

Hai bộ độc lập với `npm test`: API dùng Node Test, UI dùng Playwright/Chromium. Cả hai trỏ tới URL HTTPS được cấu hình, không khởi động server hay database local. Mã tham chiếu từ workspace có thể khác bản đang chạy: trước khi chạy, xác nhận URL, build, tài khoản và database đích. Các kịch bản viết theo `D:/Web/tai_lieu/Cac_luong_chinh.docx`; một số ca vẫn cần manual test theo `docs/ke-hoach-manual-test-production-luong-chinh.md`.

## Cài đặt và cấu hình

Yêu cầu Node 24–26. Sau khi checkout cài dependency bằng `npm ci`, rồi cài browser với `npx playwright install chromium`. Không lưu mật khẩu, cookie hay dữ liệu khách trong Git.

1. Chép `.env.production-test.example` thành `.env.production-test` ở thư mục dự án. File này được Git bỏ qua. Điền `PMF_BASE_URL` là origin HTTPS production đã xác nhận, ví dụ `https://your-site.example` (không có đường dẫn), và tài khoản TEST theo vai trò. Nên có Sale A, Sale B, Kế toán, Admin, Giám đốc và Đăng ký riêng. Thiếu tài khoản phụ thuộc sẽ SKIP ca tương ứng.
2. Chép `tests-production/fixtures.example.json` thành `tests-production/fixtures.local.json` (được Git bỏ qua). Thay ID ví dụ bằng UUID thật của dữ liệu TEST được chuẩn bị trên production; các xe phải khác nhau, `available`, đúng variant/màu và `note` chứa đúng `runId`. `raceVehicleId` là xe riêng để hai Sale gửi yêu cầu giữ đồng thời. `PMF_RUN_ID` trong env phải trùng `runId` trong JSON. Riêng case hàng chờ phải có phiên bản/màu dành riêng hoàn toàn cho test, không có đơn thật, và đặt `queueDedicated: true` chỉ sau khi xác minh. Không dùng xe hay khách thật.
3. Với UI, điền các `PMF_UI_*_ID` trong env bằng fixture TEST riêng tương ứng và ghi đúng run ID trong note của mỗi xe/đơn. Không dùng cùng fixture cho hai ca có thể thay đổi trạng thái. Thiếu fixture → SKIP, không tính PASS.

Vì đây là test production, thao tác ghi có thể tạo đơn, xác nhận thu/hoàn mô phỏng, thông báo và trạng thái bàn giao trong database thật. Không thực hiện chuyển tiền hoặc liên lạc thật. Các cờ ghi được tắt trong file mẫu; chỉ bật khi dữ liệu TEST và tác động đã được hiểu rõ. Script không reset hay xóa dữ liệu đã tạo; các ID được in để đối soát. Mỗi lần chạy ghi cần fixture và `runId` mới.

## Chạy trên PowerShell

Chạy test API ở chế độ kiểm tra phiên/đọc, sau khi đặt `PMF_RUN_API=1` trong `.env.production-test`. Chế độ này không tạo dữ liệu nghiệp vụ; đăng nhập/đăng xuất vẫn tạo và thu hồi phiên trên production:

```powershell
node --env-file=.env.production-test --test tests-production/api/production.test.js
```

Muốn chạy các luồng API tạo dữ liệu, đặt `PMF_ALLOW_WRITES=1`; các ca ghi nhận thanh toán/hoàn/bàn giao mô phỏng còn yêu cầu `PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS=1`. Ca hết hạn thực 30 phút chỉ chạy nếu thêm `PMF_RUN_30_MINUTE_TEST=1`. Những cờ này ghi trạng thái nghiệp vụ vào production, dù không chuyển tiền thật. Chi tiết từng case và giới hạn tại `tests-production/api/README.md`.

Chạy UI; không đặt `PMF_UI_ALLOW_WRITES` thì chỉ chạy các case đọc/đăng nhập. Đặt `PMF_UI_ALLOW_WRITES=1` để bật các ca thao tác trên fixture được gắn nhãn; ca xác nhận bàn giao cuối còn yêu cầu `PMF_UI_ALLOW_FINALIZE=1`:

```powershell
node --env-file=.env.production-test node_modules/@playwright/test/cli.js test --config=playwright.production.config.cjs
npm run test:production:report
```

Để chỉ xem danh sách UI mà không truy cập mạng: `npm run test:production:ui:list`. Trong nhiệm vụ này, chỉ chạy test trên website và database production đã chuẩn bị theo chỉ dẫn của chủ dự án; không dùng test local thay cho kết quả đó. Script Playwright xuất báo cáo vào `playwright-report/`, bỏ qua Git. `PMF_SAVE_TRACE=1` bật trace các phiên UI sau đăng nhập; trace có thể chứa dữ liệu và thông tin phiên, cần bảo quản riêng và không commit. Xem trace bằng `npx playwright show-trace <duong-dan-trace.zip>`. Mặc định trace tắt.

Ngoài `production.test.js`, chạy `edge-cases.test.js` và `role-edge.test.js` theo hướng dẫn trong `api/README.md` để không bỏ sót A05, D05 và E06. Các ca role bổ sung dùng tài khoản TEST riêng: `PMF_NO_ROLE_*` (không role/permission), `PMF_USER_MANAGE_*` (có `user.manage`, không Admin), `PMF_ADMIN_NO_MANAGE_*` (Admin không `user.manage`), `PMF_MIX_A_*`/`PMF_MIX_B_*` (hai tài khoản Sale+Kế toán). Không khai báo thì các ca phụ thuộc bị SKIP. Ca role ghép Sale+Đăng ký chưa có quyết định scope nên không tự gán expected.

## Phạm vi và kết quả

API có các ca giữ xe, hai Sale cùng giữ xe, tạo hợp đồng, duyệt, thanh toán/hóa đơn, đăng ký/bàn giao, xóa mềm/hoàn tiền, một phần thông báo, đề xuất ngoại lệ và vay. UI có đăng nhập theo vai trò, xe và hợp đồng, kiểm tra phạm vi và một số thao tác giữ/duyệt/xóa/hoàn/bàn giao, từ chối đề xuất và ngoại lệ; thêm ma trận role trên một số route và màn đăng ký. Mỗi ca chỉ PASS khi thực sự chạy và đạt; SKIP là thiếu dữ liệu/cờ/quyền, không phải thành công. Chưa bao phủ đầy đủ import Excel, kiểm thử đồng thời bằng PostgreSQL, audit/thông báo và các nhánh còn lại; xem `docs/kich-ban-kiem-thu-luong-chinh-production.md` và README từng bộ để đối chiếu cụ thể. Đọc hold quá hạn có thể tự kích hoạt hết hạn, nên không chứng minh worker chạy độc lập.
