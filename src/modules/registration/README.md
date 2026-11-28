# Registration cases and checklists

Module độc lập; chưa gắn vào app, chưa áp migration hay sửa database, chưa có policy nghiệp vụ đã được phê duyệt. Giao diện `createRegistrationStore(db)`, `createRegistrationService({store,policy,files,audit,write})`, `createRegistrationRouter({service,authenticate,verifyCsrf})`; router mount `/api/v1`. Migration revision `20261128050000_registration_revision.sql` chỉ là đề xuất; phải đối chiếu lịch sử và kiểm thử trên DB cô lập trước.

## Truy cập và dữ liệu

`policy.listScope(actor)` chỉ trả `{kind:'all'}` hoặc `{kind:'assigned'|'sale',userId:actor.id}`; phạm vi được áp vào SQL trước phân trang. `canRead(actor,caseRow,client)` phải kiểm lại quyền tại từng hồ sơ; mọi user không có quyền nhận 404. Các hàm `canCreate`, `canAssign`, `canUpdate`, `canCreateItem`, `canUpdateItem`, `canSubmitItem` phải kiểm đúng hành động, bản ghi và các trường được phép; không chỉ kiểm vai trò tổng quát. Ví dụ `canUpdateItem` phải từ chối đổi file của checklist đã valid khi chưa có quy trình đánh giá lại. `canViewSensitiveField(actor,caseRow,field)` chỉ trả true khi được xem `licensePlate`, `note`, `item.note`; `canViewFileRef(actor,caseRow,fileId,kind)` kiểm quyền với tham chiếu file. Tất cả phải trả chính xác true mới cho phép.

`files.canLink(actor,fileId,caseRow,client)` phải kiểm file private, user được phép sử dụng, scope và liên kết hợp lệ trong transaction. Không tin fileId từ FE hoặc chỉ dựa vào người upload. `audit(client,event)` phải ghi cùng client/transaction; module chỉ gửi metadata hành động và lý do; integration cần chốt audit before/after phù hợp cho chuyển trạng thái, không ghi dữ liệu nhạy cảm dư thừa.

Không tự duyệt checklist. `allowInitial(actor,order,client)` phải cho phép tạo hồ sơ `pending`; `caseTransition` và `itemTransition` phải trả `{allowed:true,requiresReason:boolean}` sau khi nghiệp vụ duyệt. Mặc định policy phải fail closed. Chuyển lùi cần policy đặt `requiresReason:true`. Khi Sale submit-document, trạng thái chỉ chuyển `submitted`, không tự chuyển `valid`; chính sách phải cho phép chuyển đó. Một số chuyển checklist không có trường reason theo contract, nên policy phải chặn nếu nghiệp vụ yêu cầu lý do mà API chưa hỗ trợ.

## Giao dịch và idempotency

`createRegistrationWriter({db,idempotent,verifyReplay})` cần transaction và primitive idempotency tương thích foundation; tạo case/checklist bắt buộc Idempotency-Key. Idempotency fingerprint gồm method, đường dẫn, body và If-Match. Các request có key dùng chung transaction cho insert idempotency, business write và `audit`; lỗi phải rollback tất cả. Không key trên action/patch không yêu cầu key sử dụng transaction thông thường.

`verifyReplay(descriptor,result)` **phải** kiểm quyền hành động, phạm vi record và toàn bộ trường trong response tại thời điểm replay; nếu bất cứ quyền nào đã mất thì trả false để không lộ dữ liệu. Bản thân module không có policy replay cụ thể. Không tích hợp cho đến khi implement và test đầy đủ replay, vì response có thể chứa ghi chú/số biển/file nhạy cảm. Secret, retention và cleanup của idempotency phải do nền tảng quản lý.

ETag mạnh được tính từ id, version và DTO đã lọc trường, kiểm tra sau khi khóa row trong transaction. `PATCH` và action trên case/item yêu cầu If-Match. `GET /registration-checklist-items/:id` là endpoint bổ sung để FE lấy ETag cho PATCH/submit; cần FE đồng ý và cập nhật contract trước khi triển khai. Module chưa kiểm chứng tính tương thích với ETag helper chung.

## Kiểm thử và giới hạn

`node --test tests/registration.test.js` dùng mock. PostgreSQL test chỉ chạy khi `RUN_REGISTRATION_DB_TEST=1`, `REGISTRATION_TEST_DATABASE_URL` là DB riêng đã có schema + migration đề xuất, và `REGISTRATION_TEST_ORDER_ID` là đơn test chưa có case. Test ghi trong transaction và rollback; chưa chạy ở lần bàn giao này. Chưa test hai request đồng thời, scoped permissions/CSRF HTTP end-to-end, Storage thật hoặc migration trên DB riêng. Không chạy trên production, không deploy hoặc mount trước khi hoàn tất các phụ thuộc.
