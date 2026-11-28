# Phần dùng chung cho agent tài khoản và danh mục

Tài liệu này mô tả các hàm hiện có, không tự phê duyệt quyền nghiệp vụ hoặc thay đổi contract DOCX.

## Xác thực và quyền

`createAuthMiddleware({ service, config })` từ `src/modules/auth/router.js` cung cấp `authenticate` và `verifyCsrf`. Tạo service qua `createAuthService({ store, config })`; `authenticate` gắn `req.auth.user` và `req.auth.tokenHash`. Với endpoint thay đổi, gọi `authenticate` rồi `verifyCsrf` trước xử lý.

`requirePermissions(store, ...codes)` từ `src/middleware/authorization.js` kiểm tra phiên, yêu cầu đổi mật khẩu và nạp lại tập quyền. Store cần có `getRolesAndPermissions(userId)`, trả `{roles: string[], permissions: string[]}`. Cần bổ sung kiểm tra quyền từng bản ghi và từng trường ở module, kể cả khi permission chung đã hợp lệ.

Contract yêu cầu quyền riêng `user.manage`. Database test hiện chưa có code này; không mặc định trao nó cho Admin. Database test đang dùng role `ketoan`, `quanly`, `dangky`, trong khi contract ghi `accountant`, `manager`, `registration`; chưa đổi hoặc ánh xạ tự động. Thống nhất migration và phân công trước khi phụ thuộc các mã này.

## Danh sách

`parseListQuery(query, options)` từ `src/shared/query.js` xử lý `page`, `pageSize`, `sort` và filter được khai báo trong `options.filters`. Mặc định trang 1, cỡ 20, tối đa 100; giá trị hoặc tên không hỗ trợ trả 422. `options.sorts` ánh xạ tên API sang tên cột cố định do code định nghĩa, tuyệt đối không lấy cột SQL trực tiếp từ request. Hàm chỉ parse filter; module chịu trách nhiệm validate nội dung và dùng tham số SQL.

`pageMeta(page, pageSize, total)` tạo metadata; `total` phải là số nguyên an toàn sau khi áp dụng quyền và bộ lọc.

## ETag

`versionTag(version)` và `requireVersion(ifMatch)` từ `src/shared/version.js` chuẩn hóa chuỗi revision nguyên dương; thiếu header trả 428, header không hợp lệ trả 412. Module phải có revision lưu bền vững và thực thi so sánh **nguyên tử trong câu UPDATE/transaction**. Khi không có bản ghi khớp version, phân biệt theo quyền và trả `versionConflict()` khi phù hợp. Các hàm này chưa tự bổ sung cột version hoặc kiểm soát concurrent update. Chỉ dùng ETag mạnh khi revision thay đổi cho mọi thay đổi của representation tương ứng, kể cả khác biệt trường theo quyền.

## Migration và test

Supabase test hiện đã có bảng phiên nhưng lịch sử migration không khớp hai file local. Không chạy `db push`, reset hay seed cũ trước khi đối chiếu; đề xuất migration mới và gửi agent tích hợp. Không đưa mật khẩu hay dữ liệu thật vào test.

Các phần nền chưa triển khai: lưu trữ idempotency và kiểm tra đồng thời, revision trong database, audit/outbox, decimal helper, OpenAPI và mapping quyền chi tiết. Không coi các helper trên là thay thế cho những phần này.
