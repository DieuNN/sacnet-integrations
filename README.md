# sacnet — CLI, SDK và cấu hình MCP cho Sắc Nét

Tạo ảnh và render Blender bằng [Sắc Nét](https://sacnet.vn/developers), từ dòng lệnh, từ
code Node, hoặc để trợ lý AI (Claude Code, Cursor, VS Code, Codex, Windsurf) tự gọi qua
MCP.

Repo này lo Tạo ảnh và Render. Ảnh Pro làm trên web, ở trang
[sacnet.vn/pro](https://sacnet.vn/pro). Tạo ảnh qua CLI/SDK/MCP dùng giờ như cũ, hoặc
trả theo từng ảnh bằng **Ví credit** dùng chung với Ảnh Pro và Ảnh cho shop (1 credit/ảnh).

Cài từ npm: `npm install @dieunn/sacnet` hoặc chạy trực tiếp bằng `npx @dieunn/sacnet`.

## Cài cho trợ lý AI

```bash
npx @dieunn/sacnet connect claude     # chạy claude mcp add, rồi gõ /mcp trong Claude Code để đăng nhập
npx @dieunn/sacnet connect cursor     # ghi ~/.cursor/mcp.json, bấm Login ở Settings → MCP
npx @dieunn/sacnet connect vscode     # ghi .vscode/mcp.json của dự án hiện tại
npx @dieunn/sacnet connect codex      # ghi ~/.codex/config.toml, cần biến SACNET_API_KEY
npx @dieunn/sacnet connect windsurf   # ghi ~/.codeium/windsurf/mcp_config.json, cần SACNET_API_KEY
```

- Claude Code, Cursor và VS Code đăng nhập bằng OAuth: không có key nào nằm trong tệp
  cấu hình.
- Thêm `--dry-run` để xem trước thay đổi mà không ghi gì.
- `connect` giữ nguyên các MCP server khác đã có trong tệp.

## Dòng lệnh

```bash
sacnet login                                   # dán API key snr_… (tạo ở trang tài khoản)
sacnet gen "con mèo phi hành gia, tranh màu nước" -n 2 --size 1216x832 -o out/
sacnet gen "banner cà phê tông ấm" --credit    # trả bằng Ví credit (1 credit/ảnh)
sacnet estimate canh.blend --frames 1-48 --output mp4    # chỉ xem giá từng card, không render, không tốn giây
sacnet render canh.blend --frames 1-48 --output mp4      # hiện phương án, hỏi trước khi render
sacnet status <job-id> [--render]
sacnet share <job-id>                          # tạo trang công khai /s/…
sacnet quota
sacnet balance                                 # số dư Ví credit dùng chung
```

- Key được lưu ở `~/.config/sacnet/config.json` (quyền 600).
- Biến môi trường `SACNET_API_KEY` và `SACNET_BASE_URL` thắng tệp cấu hình.
- `--json` in kết quả dạng JSON cho script.
- `sacnet estimate` in kèm scene-id. Đưa scene-id đó cho `sacnet render <scene-id> --tier <card>`
  để khỏi tải tệp lên lần nữa; nhớ ghi lại đúng `--frames`, `--size`, `--samples`, `--output` đã xem giá.
- `sacnet render` hỏi trước khi render. Script và trợ lý AI không trả lời được câu hỏi này: lệnh báo
  lỗi và không render. Hãy chạy `sacnet estimate`, để người dùng đồng ý giá, rồi thêm `--yes`.
- `--credit` chỉ có tác dụng khi tài khoản đã mua giờ nhưng giờ chưa kích hoạt: chọn trả
  riêng lượt này bằng Ví. Không có giờ thì server tự trừ Ví nếu đủ; giờ đang chạy luôn
  được trừ trước và `--credit` bị từ chối.

## Render video Remotion (đang thử kín)

Chỉ dùng được với tài khoản đã được mở. Đứng ở gốc project:

```bash
sacnet video render . --comp Tap14 --dry-run   # xem sẽ gửi gì, chưa gửi
sacnet video render . --comp Tap14 --license free -o tap14.mp4
sacnet video status                            # các video gần đây
sacnet video status <mã> -o tap14.mp4          # tải lại video đã xong
sacnet video cancel <mã>
```

- Không gửi `node_modules`, `.git`, `out/`, video cũ và các file khoá như `.env`, `*.pem`. Bỏ thêm bằng
  `--exclude <đường-dẫn>`, dùng được nhiều lần.
- Video lấy đủ tiếng như Remotion: nhiều file, âm lượng, tiếng của video chèn vào. `--audio <file>` thay toàn bộ
  bằng một file, `--no-audio` bỏ tiếng.
- `--license` là licence Remotion **của bạn**: `free` cho cá nhân, công ty tối đa 3 người và tổ chức phi lợi nhuận, `company` nếu đã mua
  Company License, kèm key trong biến môi trường `REMOTION_LICENSE_KEY`. Key chỉ dùng để báo lượt render cho
  Remotion, được mã hoá và xoá sau khi báo, chậm nhất 7 ngày sau khi render xong. Điều kiện: https://remotion.dev/license.
  Trợ lý AI phải hỏi người dùng, không tự chọn thay.
- CLI cảnh báo trước khi gửi nếu project dùng font cài sẵn trên máy hoặc tên file sai hoa thường.
- Chạy tự động (script, CI, trợ lý AI): đặt `SACNET_API_KEY` và truyền đủ cờ. Không có terminal hoặc có `--json`
  thì CLI không hỏi gì, thiếu thông tin là báo lỗi và thoát ngay.
- Ctrl+C chỉ dừng việc chờ, video vẫn render tiếp. `--no-wait` trả mã video ngay.
- Có `--json` thì stdout luôn là một object JSON, kể cả khi lỗi (`error.code`, `error.message`); mã thoát 1 là lỗi.

## SDK (Node ≥ 20, không phụ thuộc gói ngoài)

```js
import { SacNet } from "@dieunn/sacnet";

const sn = new SacNet({ apiKey: process.env.SACNET_API_KEY });
const job = await sn.waitJob((await sn.generate({ prompt: "banner cà phê tông ấm", width: 1216, height: 832 })).id);
await sn.download(job.files[0].downloadUrl, "banner.png");

// Trả bằng Ví khi có giờ chưa kích hoạt nhưng muốn tạo 1 ảnh bằng credit:
const { job: job2, billing, credits } = await sn.generateWithBilling({
  prompt: "banner cà phê tông ấm",
  billing: "credit",
});
console.log(billing, credits); // "credit" 1
console.log(await sn.creditsBalance()); // { credits: 51 }
```

- Lỗi là `SacNetError` với `code`, `retryable`, `action`, `actionUrl`, `retryAfter`.
- SDK chỉ tự gửi lại khi lỗi `retryable` **và** request an toàn để lặp: GET, hoặc POST có
  `Idempotency-Key`. Các hàm tạo job luôn tự gắn key này.
- `generate()` trả về job như trước; `generateWithBilling()` trả thêm `billing`
  (`"pass"` hoặc `"credit"`) và `credits` đã trừ. `creditsBalance()` trả số dư Ví.
- `action: "buy_hour"` nghĩa là cần mua thêm giờ/dùng thử; `action: "buy_credit"` (mã
  `INSUFFICIENT_CREDIT`) nghĩa là Ví thiếu credit. Đưa `actionUrl` cho người dùng, không tự mua.

## Nội dung repo

| Đường dẫn | Dùng cho |
|---|---|
| `bin/sacnet.mjs`, `src/` | CLI và SDK |
| `server.json` | Đăng lên [MCP Registry](https://github.com/modelcontextprotocol/registry). Tên `vn.sacnet/sacnet` cần xác minh domain `sacnet.vn` |
| `glama.json` | Đăng lên Glama. Điền `maintainers` (GitHub username) trước khi gửi |
| `.claude-plugin/plugin.json`, `.mcp.json`, `skills/` | Plugin Claude Code: MCP server + skill `sacnet-images`, `sacnet-render`, `sacnet-video` |

## Phát hành bản mới

1. Tăng `version` trong `package.json`.
2. Chạy `npm test`, rồi `npm publish --access public` (gói scoped công khai;
   `prepublishOnly` tự chạy test trước khi đóng gói).
3. Gửi `server.json` lên MCP Registry, điền `glama.json`, gửi lên cursor.directory và
   Smithery.

## Phát triển

```bash
npm test     # node --test, không cần mạng hay server thật
```
