---
name: sacnet-images
description: Tạo ảnh bằng Sắc Nét (MCP server "sacnet") cho ảnh sản phẩm, banner, ảnh mạng xã hội. Dùng khi người dùng muốn tạo ảnh từ mô tả.
---

# Ảnh với Sắc Nét

Các tool nằm trong MCP server `sacnet`. Nếu chưa có, bảo người dùng chạy
`npx @dieunn/sacnet connect claude` (hoặc thêm `https://sacnet.vn/mcp`).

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

## Trả bằng Ví credit

- Ví credit dùng chung cho Tạo ảnh, Ảnh Pro và Ảnh cho shop. Tạo ảnh tính 1 credit/ảnh
  (1–4 ảnh một lần, tối đa 4 credit/request).
- Không có giờ hoạt động: cứ gọi `generate_image` như bình thường, server tự trừ Ví nếu đủ.
- Đã mua giờ nhưng giờ chưa kích hoạt: mặc định vẫn dùng giờ. Chỉ truyền
  `billing: "credit"` khi người dùng nói rõ muốn trả lượt này bằng credit. Giờ đang chạy
  thì luôn trừ giờ; không được dùng `billing: "credit"` lúc đó.

## Tài khoản và giới hạn

- Ảnh Pro làm trên web ở `/pro`, MCP không có tool cho gói này: đưa
  https://sacnet.vn/pro cho người dùng.
- Gọi `account` để xem giờ còn lại và số dư Ví credit (`credits`).
- Gặp lỗi `action: "buy_hour"` (cần mua thêm giờ/dùng thử) hoặc `action: "buy_credit"`
  (Ví thiếu credit): dừng, đưa `actionUrl` cho người dùng. Không bao giờ tự mua hay thanh toán.

## Chia sẻ

Chỉ khi người dùng yêu cầu: `share_image(job_id, index)` tạo trang công khai. Prompt
không hiện trên trang.
