# sacnet — CLI, SDK và cấu hình MCP cho Sắc Nét

Tạo ảnh và render Blender bằng [Sắc Nét](https://sacnet.vn/developers), từ dòng lệnh, từ
code Node, hoặc để trợ lý AI (Claude Code, Cursor, VS Code, Codex, Windsurf) tự gọi qua
MCP.

Giá: **Tạo ảnh** 25.000đ/giờ (lên tới 600 ảnh/giờ khi chạy hàng loạt) và **Ảnh Pro**
35.000đ/giờ (một giờ làm cả tạo, sửa/ghép tới 4 ảnh và nâng lên 16MP); **Video** và
**Render** tính riêng. Không giới hạn số ảnh trong giờ, không watermark. Tài khoản mới có
30 phút dùng thử Tạo ảnh, 30 phút Ảnh Pro và 900 giây render.

Repo này lo Tạo ảnh và Render. Ảnh Pro làm trên web, ở trang
[sacnet.vn/pro](https://sacnet.vn/pro).

> Gói `sacnet` **chưa được phát hành lên npm**. Trước khi phát hành, chạy từ thư mục
> này: `node bin/sacnet.mjs …` hoặc `npm link`.

## Cài cho trợ lý AI

```bash
npx sacnet connect claude     # chạy claude mcp add, rồi gõ /mcp trong Claude Code để đăng nhập
npx sacnet connect cursor     # ghi ~/.cursor/mcp.json, bấm Login ở Settings → MCP
npx sacnet connect vscode     # ghi .vscode/mcp.json của dự án hiện tại
npx sacnet connect codex      # ghi ~/.codex/config.toml, cần biến SACNET_API_KEY
npx sacnet connect windsurf   # ghi ~/.codeium/windsurf/mcp_config.json, cần SACNET_API_KEY
```

- Claude Code, Cursor và VS Code đăng nhập bằng OAuth: không có key nào nằm trong tệp
  cấu hình.
- Thêm `--dry-run` để xem trước thay đổi mà không ghi gì.
- `connect` giữ nguyên các MCP server khác đã có trong tệp.

## Dòng lệnh

```bash
sacnet login                                   # dán API key snr_… (tạo ở trang tài khoản)
sacnet gen "con mèo phi hành gia, tranh màu nước" -n 2 --size 1216x832 -o out/
sacnet render canh.blend --frames 1-48 --output mp4      # hiện phương án, hỏi trước khi render
sacnet status <job-id> [--render]
sacnet share <job-id>                          # tạo trang công khai /s/…
sacnet quota
```

- Key được lưu ở `~/.config/sacnet/config.json` (quyền 600).
- Biến môi trường `SACNET_API_KEY` và `SACNET_BASE_URL` thắng tệp cấu hình.
- `--json` in kết quả dạng JSON cho script.

## SDK (Node ≥ 20, không phụ thuộc gói ngoài)

```js
import { SacNet } from "sacnet";

const sn = new SacNet({ apiKey: process.env.SACNET_API_KEY });
const job = await sn.waitJob((await sn.generate({ prompt: "banner cà phê tông ấm", width: 1216, height: 832 })).id);
await sn.download(job.files[0].downloadUrl, "banner.png");
```

- Lỗi là `SacNetError` với `code`, `retryable`, `action`, `actionUrl`, `retryAfter`.
- SDK chỉ tự gửi lại khi lỗi `retryable` **và** request an toàn để lặp: GET, hoặc POST có
  `Idempotency-Key`. Các hàm tạo job luôn tự gắn key này.
- `action: "buy_hour"` nghĩa là hết giờ. Đưa `actionUrl` cho người dùng, không tự mua.

## Nội dung repo

| Đường dẫn | Dùng cho |
|---|---|
| `bin/sacnet.mjs`, `src/` | CLI và SDK |
| `server.json` | Đăng lên [MCP Registry](https://github.com/modelcontextprotocol/registry). Tên `vn.sacnet/sacnet` cần xác minh domain `sacnet.vn` |
| `glama.json` | Đăng lên Glama. Điền `maintainers` (GitHub username) trước khi gửi |
| `.claude-plugin/plugin.json`, `.mcp.json`, `skills/` | Plugin Claude Code: MCP server + skill `sacnet-images`, `sacnet-render` |

## Trước khi phát hành

1. Chọn license và thêm tệp `LICENSE`.
2. Tạo repo công khai, `npm publish`.
3. Gửi `server.json` lên MCP Registry, điền `glama.json`, gửi lên cursor.directory và
   Smithery.

## Phát triển

```bash
npm test     # node --test, không cần mạng hay server thật
```
