# Worker, race và bằng chứng Supabase MCP cho production

Các công cụ này **chưa được chạy** trong lúc viết. Chúng phát triển thêm A02/A11/E07; không kết nối DB hoặc MCP trực tiếp, không khởi động ứng dụng/database local. Chạy Node trên máy agent như HTTP client vào Render; sau đó agent **phải tự gọi MCP Supabase** để thực thi SQL chỉ đọc đã sinh, lưu kết quả và đối chiếu. `STATE_ASSERTIONS_PASS`/`DB_ASSERTIONS_PASS` chỉ là kiểm tra snapshot; chưa tự chứng minh cả case PASS nếu thiếu API, điều kiện đầu hoặc evidence worker.

## Chuẩn bị chung

- Xác định đúng build Render, project Supabase mà website đang dùng và DB đã dựng theo `docs/huong-dan-agent-test-production-supabase.md`. Agent thao tác MCP phải có quyền đọc các bảng application; nếu MCP không cho truy vấn, project/schema khác hoặc RLS trả thiếu dữ liệu, BLOCKED, không chuyển sang DB local.
- Tạo run ID độc nhất dạng `TEST-` + 4–40 ký tự chữ/số/`_`/`-`, dữ liệu TEST biệt lập, note của xe/đơn chứa chính xác run ID. Các ca ghi phải có fixture riêng và không có người/agent khác thao tác trong thời gian chạy. Không dùng khách, chứng từ, chữ ký hay giao dịch thật. Ghi nhận build, thời gian, điều kiện đầu và ID test, không log mật khẩu, session, dữ liệu cá nhân hoặc chứng từ.
- Các lệnh dưới đây chạy trong thư mục dự án, đã cấu hình `.env.production-test` bằng biến theo `tests-production/README.md`. `PMF_BASE_URL` phải là origin HTTPS, `PMF_FIXTURES_PATH` là JSON riêng và `PMF_RUN_ID` phải bằng `runId` trong JSON. Dùng thư mục `tests-production/results/` đã được ignore cho JSONL và snapshot JSON; tự tạo thư mục nếu chưa có. Mỗi lần chạy dùng tên file mới, script ghi theo chế độ tạo mới để không ghi đè. File có thể chứa ID nội bộ, lưu nơi phù hợp.
- Mọi ca ghi cần `PMF_RUN_API=1`, `PMF_ALLOW_WRITES=1`; ca worker cần thêm `PMF_WORKER_ALLOW_WRITES=1`; các ca race liên quan hoàn/bàn giao cần `PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS=1` và `PMF_RACE_ALLOW_WRITES=1`, riêng bàn giao còn cần `PMF_UI_ALLOW_FINALIZE=1`. Chỉ bật cờ sau khi đúng DB và fixture được xác minh. Đây là trạng thái tài chính mô phỏng, không chuyển tiền.
- Trước khi chạy một ca, đọc đúng phần mã tương ứng, xác nhận fixture hoàn toàn riêng và yêu cầu tiền đề; mọi 403/404/409/422 không dự kiến là FAIL hoặc BLOCKED theo nguyên nhân, không sửa expected để ép PASS. Nếu lỗi mạng sau khi ghi, dữ liệu có thể đã tạo; đối chiếu MCP trước khi thử lại, dùng fixture và RUN_ID mới.

## A11/E02 — đơn gắn hold, worker hết hạn độc lập

Trong JSON fixture thêm `workerVehicleId` (UUID xe test riêng, khác mọi `*VehicleId` khác, available, đúng `variantId`/`colorId` và note chứa RUN_ID). Cần Sale role đơn và Storage để tải hợp đồng PDF test. Tuỳ chọn `PMF_WORKER_INCLUDE_PENDING_PAYMENT=1` tạo yêu cầu cọc **chưa xác nhận** để kiểm tra không tự ghi đã thu/hoàn; không tương đương khách đã đưa tiền ngoài đời. Không có bước Kế toán duyệt. Script tạo khách test, hold, nháp gắn hold, hợp đồng ký giả và gửi đơn; từng ID được ghi ngay vào JSONL kể cả khi bước sau lỗi.

```powershell
$env:PMF_WORKER_ALLOW_WRITES = '1'
$env:PMF_WORKER_INCLUDE_PENDING_PAYMENT = '1'  # tùy chọn
$env:PMF_WORKER_ARTIFACT_PATH = 'tests-production/results/worker-<RUN_ID>.jsonl'
node --env-file=.env.production-test tests-production/evidence-worker-prepare.js
```

1. Sau khi nhận record `ready`, lưu `vehicleId`, `orderId`, `holdId`, `expiresAt` và `runId`. Nếu không có `ready`, không chạy xác nhận như một case hoàn chỉnh; vẫn đối chiếu những ID đã ghi để tránh bỏ sót dữ liệu test.
2. Xác nhận cấu hình worker chạy trên Render và khoảng quét thực tế qua cấu hình/log. Ngay trước hạn, sinh truy vấn bằng các ID từ `ready`:

   ```powershell
   node tests-production/evidence-mcp-query.js worker 'TEST-run-id' '<vehicle-uuid>' '<order-uuid>' '<hold-uuid>'
   ```

   Chép SQL đầu ra vào MCP Supabase của đúng project, chạy **chỉ đọc**, lưu JSON object `evidence` trả về thành `tests-production/results/worker-before.json`. `matches` phải bằng 1; kiểm tra `observedAt < expiresAt`, đơn đã gửi, hold còn mở, không bước duyệt nào approved. Truy vấn không trả nội dung khách/file/token.
3. Từ lúc chụp trước hạn cho đến khi lấy snapshot sau hạn, **không** truy cập `GET /vehicle-holds/:id`, active holds, tạo hold khác trên xe, gọi tác vụ sweep thủ công hoặc thao tác có thể kích hoạt expire; cô lập xe/đơn khỏi writer khác. Chờ theo `expiresAt` của server cộng ít nhất khoảng quét worker và một khoảng dự phòng. Đo thời gian bằng `observedAt` của DB, không chỉnh thời gian DB để giả lập.
4. Sau hạn và thời gian dự phòng, chạy lại đúng SQL qua MCP, lưu JSON object `evidence` thành `worker-after.json`; không dùng API đọc hold để tạo kết quả. Chạy:

   ```powershell
   node tests-production/evidence-verify.js worker tests-production/results/worker-before.json tests-production/results/worker-after.json
   ```

   Script so khớp run/xe/đơn/hold, thời điểm, trạng thái hủy/nhả xe, zero claims, một thông báo Sale, cọc pending không thành thực thu và không có hoàn completed. Muốn kết luận worker tự chạy còn phải có cấu hình/log worker hoặc evidence vận hành, và chứng minh không có on-demand expiry khác; chỉ SQL không chứng minh nguyên nhân. Thiếu bất kỳ bằng chứng nào ghi BLOCKED hoặc NOT RUN, không gọi case PASS. Nếu worker không xử lý sau khoảng quét đã xác minh và các tiền đề đều đúng, ghi FAIL kèm snapshot/log.

## A02/E07 — hai Sale tranh chấp hold và kiểm claim qua DB

Suite cũ có ca API hai Sale cùng giữ xe, dùng `raceVehicleId` riêng và `PMF_SALE_B_*`. Thu đủ hai response 201/409 trước khi hold hết hạn. Dùng SQL sinh bởi:

```powershell
node tests-production/evidence-mcp-query.js claims 'TEST-run-id' '<race-vehicle-uuid>'
```

Chạy SQL qua MCP, lưu `evidence` thành `claims-after.json` và chạy `node tests-production/evidence-verify.js claims tests-production/results/claims-after.json`. Snapshot yêu cầu một hold đang mở, không proposal/allocation hiệu lực; chỉ chạy trước thời hạn và không có writer khác. API + DB đều đạt mới kết luận nhánh hold race; kiểm một lần không chứng minh tuyệt đối mọi lịch trình đồng thời.

## E07 — giữ xe đồng thời với tạo đề xuất hoặc phân bổ

Hai mode của `concurrency-vehicle-claim.js` dùng hai phiên Sale và Admin role đơn. Mỗi mode phải có RUN_ID, xe, đơn, variant/màu và hàng chờ biệt lập, không dùng chung fixture với bài test khác. Hai request được phát cùng lúc; một thành công và một 409, sau đó đối chiếu claim duy nhất qua MCP. Kết quả không chứng minh mọi lịch trình lock có thể xảy ra.

- Mode `proposal`: JSON cần `proposalHoldRaceVehicleId`, `proposalHoldRaceOrderId`, `proposalHoldRaceVariantId`, `proposalHoldRaceColorId` và `proposalHoldRaceQueueDedicated: true`. Xe available, nguồn `Sẵn`, có mã nội bộ và note chứa RUN_ID. Đơn thuộc Sale và note chứa RUN_ID, đã được Kế toán duyệt với cọc/full confirmed; queue API theo variant/màu phải chỉ có đúng đơn này, chưa có proposal/hold/allocation.
- Mode `allocation`: JSON cần `allocationHoldRaceVehicleId`, `allocationHoldRaceOrderId`, `allocationHoldRaceVariantId`, `allocationHoldRaceColorId`, `allocationHoldRaceRequestId` và `allocationHoldRaceQueueDedicated: true`. Yêu cầu phân bổ pending thuộc đơn test của Sale, xe cùng variant/màu, note có RUN_ID, có **VIN hợp lệ được phép dùng**. Legacy API hiện yêu cầu cọc confirmed tối thiểu 50 triệu, mỗi khoản có đúng một confirmation khớp tiền và không có điều chỉnh chưa xử lý; đây là tiền đề policy hiện tại, không khẳng định Word yêu cầu mức cọc này. Nếu không có VIN được phép dùng hoặc tiền đề, BLOCKED; không bịa VIN, không sửa DB để bỏ guard.

1. Sinh SQL `node tests-production/evidence-mcp-query.js claims 'TEST-run-id' '<vehicle-uuid>'`, chạy qua MCP đúng project, lưu `evidence` vào file JSON riêng và kiểm chứng `matches=1`, ba số claim bằng 0. Bảo đảm thời gian máy chạy đồng bộ và snapshot không quá 60 giây trước khi bắt đầu (runner từ chối snapshot cũ).
2. Thiết lập `PMF_RACE_BEFORE_SNAPSHOT` trỏ JSON trên, `PMF_RACE_ARTIFACT_PATH` trỏ một JSONL mới, `PMF_RACE_ALLOW_WRITES=1`; xác nhận `PMF_RUN_API=1` và `PMF_ALLOW_WRITES=1`. Chạy một mode:

   ```powershell
   node --env-file=.env.production-test tests-production/concurrency-vehicle-claim.js proposal
   # hoặc, trên fixture/RUN_ID khác:
   node --env-file=.env.production-test tests-production/concurrency-vehicle-claim.js allocation
   ```

3. Ngay sau khi có `responses`, chạy lại chính SQL claims qua MCP, lưu `claims-race-after.json` trước khi hold hết hạn. Đối chiếu cả API và DB bằng `node tests-production/evidence-verify.js claim-race <before.json> <after.json> <artifact.jsonl>` (thay các placeholder bằng đường dẫn thật). Script kiểm trước race không có claim, sau race đúng một claim, loại claim/hold ID hoặc order ID khớp winner. Nếu một request lỗi mạng, BLOCKED và kiểm DB trước khi retry.

## B02/B06 — đối chiếu thứ tự queue qua MCP

Sau khi tạo hai đơn TEST được Kế toán xác nhận theo thứ tự và trước khi proposal làm thay đổi queue, agent lấy variant/color của fixture và hai ID đơn từ log đã che. Sinh SQL bằng `node tests-production/evidence-mcp-query.js queue 'TEST-run-id' '<variant-uuid>' '<color-uuid>'`, chạy qua MCP và lưu object `evidence` vào JSON. SQL trả tổng số đơn đủ điều kiện trong queue và danh sách ID TEST theo thứ tự xác nhận, không trả thông tin khách. Chạy `node tests-production/evidence-verify.js queue '<snapshot.json>' '<first-order-uuid>' '<second-order-uuid>'`; assertion yêu cầu đúng hai đơn TEST và đúng thứ tự. Dùng lại SQL sau khi Admin từ chối proposal để đối chiếu đơn đầu giữ vị trí, với fixture tách biệt và không writer khác. Snapshot này đối chiếu điều kiện queue hiện tại của schema, không thay thế assertion B01 của Word về thời điểm vào queue trước duyệt bước 1.

## E07 — Kế toán duyệt bước 1 sát hạn so với worker

Tạo hold/đơn TEST mới riêng qua `evidence-worker-prepare.js` với `PMF_WORKER_INCLUDE_PENDING_PAYMENT=1`, `PMF_WORKER_CONFIRM_PAYMENT=1`, `PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS=1` và tài khoản Kế toán role đơn: runner xác nhận **cọc mô phỏng** nhưng không duyệt bước 1. Chép `vehicleId`, `orderId`, `holdId` vào JSON fixture tương ứng `approvalTimeoutRaceVehicleId`, `approvalTimeoutRaceOrderId`, `approvalTimeoutRaceHoldId`; không đưa cùng xe vào hai trường `*VehicleId` vì runner chuẩn bị yêu cầu fixture tách biệt. Có thể dùng file fixture riêng cho giai đoạn chuẩn bị và giai đoạn race, vẫn cùng RUN_ID.

1. Trước hạn ít nhất 150 giây, sinh SQL `evidence-mcp-query.js worker 'TEST-run-id' '<vehicle-uuid>' '<order-uuid>' '<hold-uuid>'`, chạy qua MCP, lưu `before.json`. DB phải cho thấy đơn đã gửi, ba bước chưa approved, một hold mở, không allocation/proposal. Chỉ định `PMF_RACE_BEFORE_SNAPSHOT` trỏ file này; phải chạy tiếp trong 60 giây và bảo đảm đồng hồ máy đồng bộ để preflight đủ mới.
2. Xác nhận cấu hình worker Render, khoảng quét và log; đảm bảo không có writer khác trên đơn/xe. Bật `PMF_RUN_API`, `PMF_ALLOW_WRITES`, `PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS`, `PMF_RACE_ALLOW_WRITES`, `PMF_APPROVAL_TIMEOUT_RACE` bằng `1`, đặt `PMF_RACE_ARTIFACT_PATH` mới. `PMF_RACE_OFFSET_MS` là số nguyên từ -1000 đến 1000 (mặc định 0); chọn lệch nhẹ trước/sau để khảo sát nhiều lần trên fixture riêng.
3. Chạy `node --env-file=.env.production-test tests-production/concurrency-approval-timeout.js`. Runner xác minh role, cọc confirmed, trạng thái pending và một lần đọc hold **trước hạn** với snapshot tươi; sau đó chờ theo `serverTime` rồi gửi yêu cầu duyệt. Không gọi các endpoint có thể tự expire hold sau thời điểm hạn; chờ qua hạn cộng khoảng quét worker và dự phòng. Runner ghi record `ready`, `response` vào JSONL. Lỗi mạng là BLOCKED vì request có thể đã commit.
4. Chạy lại cùng worker SQL qua MCP sau hạn, lưu `after.json`, rồi `node tests-production/evidence-verify.js approval-timeout <before.json> <after.json> <artifact.jsonl>`. Nếu API trả 200, DB phải có đúng một bước approved, hold kết thúc `approved` trước hạn và một allocation đúng đơn. Nếu API trả 409/412, chờ worker và kiểm đơn canceled, hold `expired`, không claim; chưa có kết quả worker thì BLOCKED. Đối chiếu cấu hình/log và thời điểm thực tế; do độ trễ mạng, lịch quét, JavaScript timer và lock, một lần chạy quanh deadline có thể diễn ra tuần tự. Không tuyên bố đã kiểm chứng tranh chấp thực sự nếu không có evidence các thao tác chồng lấn; chạy nhiều lần với fixture độc lập khi cần.

## E07 — hai phiên Sale cùng yêu cầu hoàn

JSON fixture thêm `refundRaceOrderId`: đơn canceled, note chứa run ID, thuộc Sale role đơn, có ít nhất một khoản thu **test** confirmed, mọi payment thuộc case có note chứa run ID, không payment pending, không refund open/completed. Tách khỏi đơn mọi ca khác. Hai phiên dùng cùng tài khoản Sale; kết quả và ID ghi vào JSONL ngay, không tự duyệt hoặc thực hiện hoàn.

1. Sinh SQL `node tests-production/evidence-mcp-query.js refund 'TEST-run-id' '<order-uuid>'`, chạy qua MCP và lưu `refund-before.json`; trước race, pending/approved/completed phải bằng 0.
2. Bật `PMF_RACE_ALLOW_WRITES=1`, chọn `PMF_RACE_ARTIFACT_PATH` mới rồi chạy `node --env-file=.env.production-test tests-production/concurrency-refund.js`. Chờ cả hai phản hồi: kỳ vọng một 201 và một 409. Script preflight lại role, tag và payment trước khi ghi; sự cố mạng là BLOCKED cần đối chiếu DB trước khi chạy lại.
3. Chạy cùng SQL qua MCP, lưu `refund-after.json`; `node tests-production/evidence-verify.js refund tests-production/results/refund-before.json tests-production/results/refund-after.json`. Kỳ vọng đúng một yêu cầu pending và có refund items. Snapshot không xác minh việc hoàn tiền thật.

## E07 — hai phiên cùng xác nhận hoàn hoặc bàn giao

Mỗi ca dùng đơn, tài khoản, hồ sơ và RUN_ID riêng; không tái sử dụng fixture. Thêm vào fixture tương ứng:

- `refundFinalizeRaceOrderId`, `refundFinalizeRaceId`: đơn test gắn tag, yêu cầu hoàn `approved`, chưa completed, Kế toán role đơn. Script tải một chứng từ PDF giả và hai phiên Kế toán cùng xác nhận hoàn. Đây là xác nhận trạng thái mô phỏng trên DB, không chuyển tiền.
- `handoverFinalizeRaceOrderId`, `handoverFinalizeRaceId`, `handoverFinalizeRaceDocumentId`: đơn test gắn tag của Sale role đơn, bàn giao chưa hoàn tất, readiness API trả ready, biên bản test đã có phiên bản ký giả. Hai phiên Sale cùng xác nhận bàn giao và khóa đơn; cần thêm `PMF_UI_ALLOW_FINALIZE=1`.

Với hoàn, chụp MCP trước/sau bằng `evidence-mcp-query.js refund 'TEST-run-id' '<order-uuid>'`, lưu `before.json`/`after.json`, chạy `node --env-file=.env.production-test tests-production/concurrency-finalize.js refund`, rồi `node tests-production/evidence-verify.js refund-complete before.json after.json`. DB phải chuyển từ một approved sang một completed, không có pending; API phải trả một 200 và một 409/412.

Với bàn giao, sinh MCP SQL bằng `node tests-production/evidence-mcp-query.js handover 'TEST-run-id' '<order-uuid>' '<handover-uuid>'`; chụp trước/sau và gọi `node --env-file=.env.production-test tests-production/concurrency-finalize.js handover`, sau đó `node tests-production/evidence-verify.js handover before.json after.json`. DB phải có đơn và bàn giao delivered, đơn có `lockedAt` và `completedAt`; API một 200 và một 409/412. Cần tự đặt `PMF_RACE_ARTIFACT_PATH` mới trước mỗi lần chạy.

## Phạm vi còn thiếu và trả kết quả

Các script này không tự dựng fixture cho race hoàn/bàn giao và proposal/allocation, không kết nối MCP, không chụp/lưu SQL response thay agent, không kiểm toàn bộ nhiều biến thể lịch trình hoặc audit chi tiết. Runner duyệt sát hạn dùng timer best-effort, không tự ép worker chạy cùng thời điểm; nếu không quan sát được interleaving thì báo giới hạn đó. Cọc pending/confirmed trong bài test là mô phỏng, không chứng minh khách đã đưa tiền thật hay refund đã xảy ra.

Ghi từng kết quả API/DB/worker tách biệt, trạng thái snapshot trước/sau, RUN_ID, ID test, cấu hình đã kiểm tra, HTTP và bug. Gửi agent chính mã case, kết quả PASS/FAIL/BLOCKED/SKIP/NOT RUN, chứng cứ không chứa secret, dữ liệu còn lại và ca chưa chạy. Không dùng snapshot giả, kết quả mô phỏng hoặc `node --check` làm bằng chứng production.
