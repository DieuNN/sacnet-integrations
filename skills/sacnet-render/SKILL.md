---
name: sacnet-render
description: Render tệp Blender (.blend) trên card đồ hoạ của Sắc Nét qua MCP server "sacnet": ảnh tĩnh, chuỗi frame, video mp4. Dùng khi người dùng muốn render scene Blender mà không dùng máy mình.
---

# Render Blender với Sắc Nét

Luôn theo thứ tự này. Không được bỏ bước hỏi người dùng.

1. **Tải scene lên.** Gọi `create_upload_link(purpose="render_scene")` và đưa link cho
   người dùng. Nhắc họ pack texture trước (File → External Data → Pack Resources).
   Đợi họ báo đã tải xong.
2. **Ước tính.** Gọi `render_estimate` với `upload_id` (hoặc `scene_id` đã có),
   `frame_start`/`frame_end`, `width`/`height`, `samples`, `output`
   (`png`, `exr` hoặc `mp4`). Muốn xem nhanh thì đặt `preview: true` với vài frame.
3. **Hỏi người dùng.** Trình bày từng phương án: card, VRAM, số giây render, giá, và
   số giây còn lại trong `balance`. Để người dùng chọn.
   - Nếu số giây vượt số dư, đưa `buy_url` cho họ; không tự mua.
4. **Bắt đầu render.** Gọi `render_submit` với đúng `estimate_id` của phương án đã
   chọn, kèm `max_render_seconds` bằng số giây đã báo, để giá đổi thì bị từ chối thay
   vì tốn thêm. Mỗi lần gọi tạo một job mới: không gọi lại khi đã có `job_id`.
5. **Theo dõi.** Thỉnh thoảng gọi `render_status`; render có thể mất nhiều phút. Khi
   xong, đưa các `download_url` cho người dùng (tệp được giữ 72 giờ).

Huỷ: `render_cancel` chỉ huỷ được job chưa bắt đầu; số giây đã giữ được hoàn lại.
