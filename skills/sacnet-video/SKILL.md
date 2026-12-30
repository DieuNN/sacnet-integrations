---
name: sacnet-video
description: Render project Remotion (video viết bằng React, Three.js, canvas) thành MP4 trên máy của Sắc Nét bằng CLI `sacnet video`. Dùng khi người dùng muốn render hoặc xuất video từ project Remotion mà không dùng máy mình, hoặc hỏi tiến độ, tải lại, huỷ video đã gửi. Không dùng cho tệp Blender (xem sacnet-render).
---

# Render video Remotion với Sắc Nét

Tính năng đang thử kín và miễn phí, mỗi tài khoản một video một lúc. Cần CLI bản 0.3.0 trở lên
(`sacnet --version`): `npm install -g @dieunn/sacnet`. Chưa có API key thì bảo người dùng tự chạy
`sacnet login`, không bảo họ dán key vào khung chat.

Làm bước 1–3 trước mà không hỏi gì, gom mọi câu hỏi vào bước 4. Câu nào người dùng đã trả lời sẵn thì
không hỏi lại. Chưa được đồng ý thì không gửi.

## 1. Tìm composition

Đứng ở gốc project (có `package.json`), đọc `id` và độ dài của `<Composition>` trong mã nguồn.

## 2. Xem tiếng

Tìm `<Audio>` trong composition đó. Video nhận **một** file tiếng, và file này **thay toàn bộ** tiếng
trong mã: `volume`, `loop`, điểm bắt đầu và các `<Audio>` khác đều không còn tác dụng. Không cần gỡ
thẻ `<Audio>`. CLI không cảnh báo khi có tiếng bị bỏ, nên phải tự đọc mã.

- Không có tiếng: không cần cờ nào.
- Một file, phát từ đầu tới cuối, không chỉnh gì: `--audio public/voice.wav`.
- Còn lại: để người dùng chọn giữa trộn thành một file, chỉ giữ một file (nói rõ mất gì), hoặc video câm
  (`--no-audio`). Trộn thì làm giúp họ được, ra file mới trong `public/`, giữ đúng âm lượng và thời điểm
  trong mã, dài đúng bằng video. Ví dụ giọng đọc cộng nhạc nền lặp ở mức 20%, video 60 giây:

  ```bash
  ffmpeg -n -i public/voice.wav -stream_loop -1 -i public/nhac.mp3 -filter_complex \
    "[0:a]apad[a];[1:a]volume=0.2[b];[a][b]amix=inputs=2:normalize=0" -t 60 -ar 48000 public/tieng-tron.wav
  ```

  Giữ các file tiếng gốc, đừng `--exclude` chúng: mã vẫn trỏ tới nên bỏ đi có thể làm hỏng render.
  Máy không có `ffmpeg` thì hỏi người dùng muốn cài hay tự đưa file đã trộn.

## 3. Xem trước

`sacnet video render . --comp <id> --no-audio --dry-run` không gửi gì đi. Chưa chốt tiếng thì cứ để
`--no-audio`. Từ kết quả:

- **Tài liệu riêng.** `.env` và file khoá được tự bỏ, tài liệu khác thì không và CLI không nhắc. Xem
  danh sách file (`--json`: JSON ở stdout, câu chữ ở stderr), thấy hợp đồng, dữ liệu khách, kịch bản nháp hay thư mục nặng mà video không
  dùng thì thêm `--exclude <đường-dẫn>` (dùng được nhiều lần) rồi xem trước lại.
- **Font.** Font cài sẵn trên máy như Segoe UI, Arial không có trên máy render; máy dùng font khác gần giống,
  emoji cũng có hình khác. Project cần chữ giống hệt thì đề nghị thay bằng font miễn phí đủ dấu tiếng Việt
  (Be Vietnam Pro, Inter), đặt file trong `public/` và nạp bằng `@remotion/fonts`. Không chép font hệ thống
  vào project: thường không được phép.
- **Nền và màu chữ** (CLI không nhắc, phải tự đọc mã). Cảnh không đặt nền thì MP4 ra nền đen, mà chữ mặc
  định cũng đen nên không thấy gì. Video đen liền quá 5 giây sẽ bị từ chối. Thấy vậy thì đề nghị đặt nền và
  màu chữ rõ ràng. Người dùng cố ý để đen lâu hơn 5 giây thì báo họ là hiện chưa làm được.
- **Lưu ý khác** (tên file sai hoa thường, thư viện ngoài project, thiếu `package-lock.json`) làm video hỏng.
  Chuẩn bị sẵn cách sửa.

## 4. Hỏi người dùng, một lần

- Composition nào, nếu chưa rõ.
- Cách xử lý tiếng, font và nền, nếu có vướng. Chỉ sửa project khi họ đồng ý.
- Đồng ý gửi: bao nhiêu file, nặng bao nhiêu (số trong bản xem trước là trước khi nén), đã bỏ ra những gì.
  Sẽ thêm file tiếng trộn hay font thì nói trước. Họ đã nhờ trộn thì file trộn coi như đã được đồng ý.
- **Licence Remotion.** `free`: cá nhân, công ty tối đa 3 người, tổ chức phi lợi nhuận. `company`: công ty
  lớn hơn, đã mua Company License. Điều kiện: https://remotion.dev/license. **Không tự chọn thay**, kể cả
  khi đoán được: đây là lời khai của họ với Remotion. `company` thì họ tự đặt key vào biến môi trường
  `REMOTION_LICENSE_KEY`; không bảo họ dán key vào khung chat, không ghi key vào lệnh hay file.
- Lần đầu với project này thì đề nghị thử 10 giây đầu (`--seconds 10`, không cần cắt file tiếng).

## 5. Gửi

Nếu vừa sửa project thì xem trước lại với đúng các cờ sẽ gửi; có file ngoài phần người dùng đã đồng ý
thì hỏi lại. Dùng lại **đủ** các cờ `--exclude` ở bước 3; quên là gửi nhầm tài liệu riêng.

`sacnet video render . --comp <id> --audio <file> --exclude <đường-dẫn> --license <free|company> --no-wait --json`

Bản thử thì thêm `--seconds 10`. Mã video nằm ở `job.id`. Mạng chậm thì gửi lâu, nên chạy nền. Đã có mã thì **không gửi lại**.

## 6. Theo dõi rồi tải về

`sacnet video status <mã> --json`, mỗi phút một lần; công cụ không cho lệnh chạy lâu thì đặt vòng chờ chạy
nền. `job.status` là `queued` hoặc `running` thì đợi tiếp; `done`, `failed`, `canceled` là đã dừng hẳn.

`job.stage` là `preparing` khi đang mở máy. Bước này thường mất 1–3 phút, lâu hơn khi khan máy hoặc phải
đổi máy. Cả lượt cho video 20 phút khoảng 11–19 phút. Quá 10 phút ở bước này thì báo người dùng là vẫn đang chờ máy; đừng huỷ hay gửi lại. JSON có `downloadUrl`
là link tải riêng của người dùng: không dán vào khung chat hay ghi ra file.

`done` thì tải **ra ngoài thư mục project**, nếu không lượt sau sẽ gửi kèm cả video cũ:
`sacnet video status <mã> -o ../<tên>.mp4`. Bản thử và bản đầy đủ đặt tên khác nhau. Video được giữ 6 ngày.

Kiểm tra file có thật, đúng độ dài và có tiếng (`ffprobe` nếu máy có), xem vài khung hình để soát font, nền
và chữ, rồi mới báo xong. Xong bản thử thì dừng để người dùng xem; họ đồng ý mới gửi bản đầy đủ, không cần
hỏi lại licence.

## Khi có lỗi

Có `--json` thì lỗi cũng là JSON trên stdout, mã thoát 1.

- `job.status` là `failed`: đọc `job.error.message` và `job.error.log`. Mã `project`, `install`, `bundle`,
  `composition`, `render`, `check` là lỗi từ project: tìm nguyên nhân trong log, sửa khi người dùng đồng ý rồi mới
  gửi lại. Mã khác là lỗi phía Sắc Nét: gửi lại một lần, vẫn hỏng thì báo người dùng kèm mã video.
- `check` nghĩa là đã render xong nhưng video không đạt nên không có file để xem. Log "đen liền 10.0s từ
  giây 0.0" thường do thiếu nền (xem bước 3); "thiếu tiếng" hay sai số khung thì xem lại tiếng và độ dài.
- "Đang có video chưa xong": đợi video đó. Chỉ `sacnet video cancel <mã>` khi người dùng bảo huỷ.
- "Tài khoản này chưa được mở": báo người dùng liên hệ ho-tro@sacnet.vn. Không thử lại.

## Không làm

- Không render bằng `npx remotion render` trên máy người dùng, trừ khi họ yêu cầu. Họ dùng Sắc Nét vì
  không muốn máy mình phải render.
- Không gửi thư mục cha hay ổ đĩa chứa project.
