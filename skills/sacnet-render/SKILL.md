---
name: sacnet-render
description: Render tệp Blender (.blend) trên card đồ hoạ của Sắc Nét qua MCP server "sacnet" hoặc CLI `sacnet`: ảnh tĩnh, chuỗi frame, video mp4. Dùng khi người dùng muốn render scene Blender mà không dùng máy mình.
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

Huỷ: `render_cancel` huỷ được cả job đang chờ lẫn đang chạy. Số giây đã render bị trừ, phần còn
lại được hoàn. Với PNG/EXR, các frame đã xong vẫn giữ: khoảng một phút sau gọi `render_status`
để lấy.

## Khi có CLI và tệp nằm trên máy

Chạy được lệnh trên máy người dùng thì dùng CLI, khỏi bắt họ tải tệp qua trình duyệt. Vẫn
phải hỏi trước khi render.

1. `sacnet estimate canh.blend --frames 1-4 --size 1920x1080 --samples 128`: tải scene lên,
   in giá từng card, số giây còn lại và scene-id. Lệnh này không render.
2. Trình bày các phương án, đợi người dùng chọn card và đồng ý.
3. `sacnet render <scene-id> --tier <card đã chọn> --yes -o ket-qua/`, kèm đúng
   `--frames`, `--size`, `--samples`, `--output` đã xem giá. Chỉ dùng `--yes` sau khi người
   dùng đã đồng ý. Render lâu thì chạy nền.

- Không render thử trên máy người dùng, kể cả bản nhỏ, trừ khi họ yêu cầu: họ thuê card vì
  không muốn máy mình phải render. Kiểm tra cảnh bằng cách đọc dữ liệu (camera, vật liệu,
  keyframe, số frame). Muốn xem trước thì đề nghị render một frame trên Sắc Nét, kèm giá.
- Ảnh động, video xoay sản phẩm: `--frames 1-N --output mp4 --fps 24`. Nói rõ số frame và độ
  dài khi báo giá.
- Cảnh chưa render lần nào thì giá là một khoảng, từ cảnh nhẹ tới cảnh nặng. Báo cả khoảng, nói
  cảnh rất nặng có thể vượt và chỉ trừ theo giây render thật. Muốn số sát hơn thì đề nghị
  render 1 frame trước.
- Báo chưa có API key: bảo người dùng tự chạy `sacnet login`. Không bảo họ dán key vào khung chat.
- Nhiều biến thể của một cảnh (đổi màu, đổi góc máy): làm trên một bản sao của tệp, mỗi
  frame một biến thể (keyframe kiểu Constant), rồi render một job `--frames 1-N`. Chỉ phải
  tải lên và hỏi giá một lần. Không sửa tệp gốc.
