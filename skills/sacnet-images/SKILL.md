---
name: sacnet-images
description: Tạo ảnh bằng Sắc Nét (MCP server "sacnet") cho ảnh sản phẩm, banner, ảnh mạng xã hội. Dùng khi người dùng muốn tạo ảnh từ mô tả.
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

## Tiền

- **Tạo ảnh**: 25.000đ/giờ, lên tới 600 ảnh/giờ khi chạy hàng loạt; không giới hạn số
  ảnh trong giờ, không watermark.
- **Ảnh Pro**: 35.000đ/giờ, một giờ làm cả tạo, sửa/ghép tới 4 ảnh và nâng lên 16MP.
  Ảnh Pro làm trên web ở `/pro`, MCP không có tool cho gói này: đưa
  https://sacnet.vn/pro cho người dùng.
- **Video** và **Render** tính riêng. Tài khoản mới có 30 phút dùng thử Tạo ảnh, 30
  phút Ảnh Pro và 900 giây render.
- Gọi `account` để xem còn bao nhiêu thời gian.
- Gặp lỗi `action: "buy_hour"`: dừng, đưa `actionUrl` cho người dùng. Không bao giờ tự
  mua hay thanh toán.

## Chia sẻ

Chỉ khi người dùng yêu cầu: `share_image(job_id, index)` tạo trang công khai. Prompt
không hiện trên trang.
