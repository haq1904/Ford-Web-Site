# Hồ sơ cá nhân

Module này chỉ phục vụ **người đang đăng nhập**, không nhận `userId` hay `fileId` từ client.

- `GET /api/v1/profile` trả `{id, username, fullName, phone, email, roles, avatarUrl, avatarMimeType, avatarUpdatedAt}` và ETag.
- `PATCH /api/v1/profile` chỉ cho phép `phone` và `email` (mỗi trường có thể là `null` để xóa); cần cookie phiên, Origin hợp lệ, `X-CSRF-Token` và `If-Match` từ lần GET gần nhất.
- `POST /api/v1/profile/avatar` nhận multipart đúng một trường `file` PNG/JPEG (tối đa cấu hình `PROFILE_AVATAR_MAX_BYTES`), cần cùng CSRF/ETag. Không nhận `accessScope`.
- `GET /api/v1/profile/avatar` chỉ trả bytes ảnh đại diện hiện tại của chính người gọi. Không có đường dẫn `/files/:id` nào được dùng cho avatar.

Avatar dùng bucket riêng nếu `SUPABASE_PROFILE_AVATAR_BUCKET` được cấu hình, hoặc bucket private chung nhưng với scope `profile-avatar` bị từ chối hoàn toàn bởi router file chung. Khi thay ảnh, việc đổi pointer và xếp hàng dọn ảnh cũ là một transaction; xóa object được thử sau commit. Thất bại được giữ trong `profile_avatar_cleanup` để hàm `cleanupPending()`/một job bảo trì có thể thử lại mà không mở quyền đọc file.

Không tự tạo bucket, không áp migration, và không chạy cleanup trên cơ sở dữ liệu từ module này.
