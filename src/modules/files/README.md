# Private file module

Module chưa được nối router hoặc cấu hình; không tạo bucket, không áp migration, chưa thử Supabase Storage thật. Dùng bảng `public.stored_files` trong schema ban đầu.

## Giao diện tích hợp

Tại composition root, tạo `createFileStore(db)`, `createSupabaseStorage({url,key})`, `createFileService({store,storage,policy,bucket,maxBytes,allowedTypes,onCleanupFailure})` và `createFileRouter({service,authenticate,authorizeUpload,verifyCsrf,maxBytes})`; gắn tại `/api/v1`. `url` là project URL HTTPS, key là khóa server có quyền Storage, không được đưa tới browser hoặc log; `bucket` phải được tạo **private** và kiểm tra cấu hình trước. `maxBytes` dương không quá 20 MiB và cần cấu hình đồng nhất tại router/service. Danh sách MIME hiện hỗ trợ PDF, JPEG, PNG, kiểm tra chữ ký đầu file; không thay thế quét mã độc hay xác minh hoàn chỉnh nội dung file. Giới hạn, loại file thực tế và scope cần nghiệp vụ duyệt.

`policy.canUpload(actor, accessScope)` và `policy.canRead(actor, storedFileRow)` phải trả boolean thật, xử lý quyền loại file, hồ sơ liên kết và từng user; `false` hoặc kết quả khác `true` từ chối. Không mặc định cho phép chỉ vì user upload. Các middleware xác thực, quyền upload và CSRF bắt buộc, phải từ chối trước khi parser nhận tệp. Đọc và tải file gọi policy mỗi lần; thiếu file/không có quyền đều trả 404. Chỉ trả metadata theo contract, không trả bucket, object_key, access_scope.

`POST /files`: multipart `file` và `accessScope`, trả 201 + Location và metadata; `GET /files/:id` trả metadata; `GET /files/:id/download` trả binary với `Content-Disposition: attachment`, `nosniff` và `Cache-Control: no-store`. Buffer upload/download có giới hạn, nhưng cần thêm giới hạn đồng thời và hạ tầng phù hợp cho file lớn.

## Giới hạn quan trọng trước tích hợp

- Chưa có chính sách cụ thể để liên kết file và kiểm tra quyền hồ sơ; không mount router cho tới khi có policy đã kiểm thử. RLS/revoke ở database không thay thế kiểm tra quyền máy chủ nếu kết nối PostgreSQL bypass RLS.
- Storage và PostgreSQL không cùng transaction. Nếu insert metadata thất bại, service thử xóa object; nếu xóa thất bại gọi `onCleanupFailure()` không chứa thông tin nhạy cảm. Timeout/đứt kết nối có thể tạo object mồ côi hoặc metadata không khớp do kết quả commit không rõ ràng; cần quy trình đối soát, retry và cleanup bền vững trước khi dùng thật. Không khẳng định việc cleanup luôn thành công.
- Contract yêu cầu `Idempotency-Key` cho tạo tài nguyên; module chưa cung cấp vì cơ chế chung hiện chỉ bao transaction database, không bao gồm Storage. Cần thiết kế riêng cho upload, retry và đối soát cùng agent nền tảng trước khi công bố hoàn thành contract.
- `onCleanupFailure` chỉ báo lỗi không có tên file/key; nếu cần đối soát thực tế phải có cơ chế lưu dấu vết nội bộ an toàn. Chưa có test Storage/DB tích hợp và chưa kiểm chứng schema/migration trên database riêng.

Chạy `node --test tests/files.test.js`: test dùng store, policy và Storage thay thế; không kết nối mạng/DB.
