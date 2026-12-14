---
name: sacnet-images
description: Tạo và sửa ảnh bằng Sắc Nét (MCP server "sacnet") cho ảnh sản phẩm, banner, ảnh mạng xã hội, đổi nền ảnh có sẵn. Dùng khi người dùng muốn tạo ảnh từ mô tả hoặc sửa một ảnh cụ thể.
---

# Ảnh với Sắc Nét

Các tool nằm trong MCP server `sacnet`. Nếu chưa có, bảo người dùng chạy
`npx sacnet connect claude` (hoặc thêm `https://sacnet.vn/mcp`).

## Tạo ảnh

1. Viết prompt cụ thể: chủ thể, bối cảnh, ánh sáng, góc máy, phong cách. Tiếng Việt
   hoặc tiếng Anh đều được.
2. Chọn kích thước theo mục đích:
   - Ảnh vuông mạng xã hội, ảnh sản phẩm: 1024x1024.
   - Banner ngang, ảnh bìa: 1216x832.
   - Story, poster dọc: 832x1216.
3. Gọi `generate_image` với `count` 2–4 khi người dùng muốn chọn, rồi đưa các
   `download_url` cho họ.
4. Muốn biến thể của một ảnh ưng ý thì giữ prompt đó và chỉnh thêm từng chút.

## Sửa ảnh

- Ảnh có link https công khai: dùng `edit_image` với `image_url`.
- Ảnh trên máy người dùng: gọi `create_upload_link(purpose="edit_image")`, đưa link cho
  họ, đợi họ báo đã tải xong rồi gọi `edit_image` với `upload_id`.
- Mô tả thay đổi ngắn gọn và cụ thể ("đổi nền thành bãi biển lúc hoàng hôn, giữ
  nguyên người"). Khuôn mặt được giữ.

## Tiền

- Mỗi công cụ tính 25.000đ/giờ (tạo ảnh tối đa 1.500 ảnh/giờ, sửa ảnh không giới hạn).
  Tài khoản mới có 15 phút dùng thử mỗi công cụ.
- Gọi `account` để xem còn bao nhiêu thời gian.
- Gặp lỗi `action: "buy_hour"`: dừng, đưa `actionUrl` cho người dùng. Không bao giờ tự
  mua hay thanh toán.

## Chia sẻ

Chỉ khi người dùng yêu cầu: `share_image(job_id, index)` tạo trang công khai. Prompt
không hiện trên trang.
