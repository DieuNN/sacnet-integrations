// Đóng gói project Remotion thành .tar.gz để gửi đi render. Tự viết tar (ustar + pax) để chạy
// giống nhau trên Windows, macOS, Linux mà không cần chương trình hay gói ngoài.

import { createReadStream, createWriteStream } from "node:fs";
import { lstat, open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { join, posix, relative, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";

/** Bỏ ở mọi cấp: cài lại được hoặc là đồ của công cụ khác. */
const SKIP_DIRS = new Set([
  "node_modules", ".git", ".hg", ".svn", ".venv", "venv", "__pycache__", ".next", ".turbo", ".cache",
  ".remotion", ".idea", ".vscode", ".ssh", ".aws", ".gnupg",
]);
const SKIP_FILES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);
/** File khoá không bao giờ rời máy khách, dù nằm ở đâu và viết hoa hay thường. */
const SECRET =
  /^(\.env(\..*)?|\.npmrc|\.yarnrc(\.yml)?|\.netrc|.*\.(pem|key|p12|pfx|jks|keystore)|id_(rsa|dsa|ecdsa|ed25519)(\..*)?|(service[-_]?account|credentials|client_secret).*\.json)$/i;
const VIDEO = /\.(mp4|mov|mkv|webm|avi)$/i;
const MEDIA = /\.(wav|mp3|m4a|aac|ogg|flac|jpe?g|png|webp|gif|svg|glb|gltf|ttf|otf|woff2?|mp4|webm|mov)$/i;
const SOURCE = /\.(tsx?|jsx?|mjs|cjs|css|scss|html)$/i;

/** Đường dẫn khách gõ (có thể kiểu Windows) thành đường dẫn trong gói, luôn dùng "/". */
export function toProjectPath(value) {
  const p = value.trim().replaceAll("\\", "/").replace(/^(\.\/)+/, "").replace(/\/+/g, "/");
  if (!p || /^\/|^[A-Za-z]:/.test(p) || p.split("/").includes("..")) {
    throw new Error(`"${value}" phải là đường dẫn nằm trong project, ví dụ public/voice.wav.`);
  }
  return p;
}

function skipReason(path, name, isDir, excludes) {
  if (excludes.some((e) => path === e || path.startsWith(`${e}/`))) return "--exclude";
  if (isDir) {
    if (SKIP_DIRS.has(name.toLowerCase())) return "cài lại được";
    // Chỗ Remotion ghi video mặc định. Chỉ ở gốc: `src/out` có thể là mã nguồn.
    if (path === "out") return "kết quả cũ";
    return null;
  }
  if (SECRET.test(name)) return "file khoá";
  if (SKIP_FILES.has(name.toLowerCase())) return "cài lại được";
  // Video trong public/ và src/ là nguyên liệu, chỗ khác là bản đã render.
  if (VIDEO.test(name) && !/^(public|src)\//.test(path)) return "video cũ";
  return null;
}

/**
 * Liệt kê file sẽ gửi. Liên kết tới file trong project thì gửi nội dung file; trỏ ra ngoài thì bỏ.
 * @returns {Promise<{ files: {path: string, full: string, size: number, exec: boolean}[], skipped: {path: string, reason: string}[] }>}
 */
export async function scanProject(root, { exclude = [] } = {}) {
  const base = await realpath(root);
  const excludes = exclude.map((e) => toProjectPath(e).replace(/\/$/, ""));
  const files = [];
  const skipped = [];
  const walk = async (dir) => {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const path = relative(base, full).split(sep).join("/");
      const link = entry.isSymbolicLink();
      let info = await lstat(full);
      const reason = skipReason(path, entry.name, entry.isDirectory(), excludes);
      if (reason) {
        skipped.push({ path, reason });
        continue;
      }
      if (link) {
        const target = await realpath(full).catch(() => null);
        info = target && target.startsWith(base + sep) ? await stat(target) : null;
        const inside = target ? relative(base, target).split(sep) : [];
        // Tên liên kết vô hại nhưng đích là file khoá thì vẫn là gửi file khoá.
        const hidden = inside.some((n) => SKIP_DIRS.has(n.toLowerCase())) || SECRET.test(inside.at(-1) ?? "");
        if (!info?.isFile() || hidden) {
          skipped.push({ path, reason: "liên kết" });
          continue;
        }
      }
      if (info.isDirectory()) await walk(full);
      else if (info.isFile()) {
        files.push({ path, full, size: info.size, exec: process.platform !== "win32" && (info.mode & 0o111) !== 0 });
      }
    }
  };
  await walk(base);
  return { files, skipped };
}

/** Dung lượng theo thư mục (tối đa hai cấp), lớn trước. */
export function largestDirs(files, count = 5) {
  const sizes = new Map();
  for (const f of files) {
    const key = f.path.split("/").slice(0, -1).slice(0, 2).join("/") || ".";
    sizes.set(key, (sizes.get(key) ?? 0) + f.size);
  }
  return [...sizes].map(([path, bytes]) => ({ path, bytes })).sort((a, b) => b.bytes - a.bytes).slice(0, count);
}

const FONTS =
  "Segoe UI|Segoe UI Emoji|Segoe Print|Apple Color Emoji|Arial|Arial Black|Calibri|Cambria|Candara|Consolas|Constantia|Corbel|Tahoma|Verdana|Georgia|Trebuchet MS|Impact|Comic Sans MS|Times New Roman|Courier New|Helvetica Neue|Helvetica|SF Pro|Menlo|Monaco|Avenir";
/** Tên font đứng đầu danh sách: sau dấu nháy, dấu hai chấm, hoặc cỡ chữ của canvas; không tính font dự phòng sau dấu phẩy. */
// Tên dài xét trước, để "Arial Black" không bị nhận thành "Arial".
const FONT_NAMES = FONTS.split("|").sort((a, b) => b.length - a.length).join("|");
const FONT_USE = new RegExp(`(?<!,\\s*["']?)(?:["'\`]|font-family:\\s*|\\dpx\\s+["']?)(${FONT_NAMES})(?=["'\`,;}\\s])`, "gi");

/**
 * Đọc mã nguồn để bắt những thứ sẽ hỏng khi render trên máy khác. Chỉ đoán theo chữ trong file,
 * nên trả cảnh báo, không tự sửa.
 */
export async function inspectProject(files) {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const pkgFile = byPath.get("package.json");
  if (!pkgFile) throw new Error("Thư mục này không có package.json. Hãy chạy lệnh ở gốc project Remotion.");
  let pkg;
  try {
    pkg = JSON.parse((await readFile(pkgFile.full, "utf8")).replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("package.json không đọc được.");
  }
  const deps = { ...pkg.devDependencies, ...pkg.dependencies };
  if (!deps.remotion && !deps["@remotion/cli"]) {
    throw new Error("package.json không có Remotion. Hiện chỉ nhận project Remotion.");
  }
  const warnings = [];
  // `file:./goi` nằm trong project nên đi cùng gói; `file:../goi`, `link:`, `workspace:` thì không.
  const outside = Object.entries(deps).filter(([, v]) => /^(link:|workspace:|catalog:|portal:|file:(\.\.|\/|[A-Za-z]:))/.test(String(v)));
  if (outside.length) {
    warnings.push(`Thư viện nằm ngoài project sẽ không cài được: ${outside.map(([n]) => n).join(", ")}.`);
  }
  if (/^[\^~=v]*[1-3](\.|$)/.test(String(deps.remotion ?? deps["@remotion/cli"]))) {
    warnings.push("Project dùng Remotion cũ hơn bản 4 nên sẽ không render được. Hãy nâng cấp lên Remotion 4 trước khi gửi.");
  }
  const config = files.find((f) => /^remotion\.config\.[cm]?[jt]s$/.test(f.path));
  if (config) {
    const code = (await readFile(config.full, "utf8")).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
    if (/setPixelFormat\(\s*["'`]yuva/.test(code)) {
      warnings.push("Project đặt nền trong suốt. Video trả về là MP4, không giữ được nền trong suốt, nên phần đó sẽ thành màu đen.");
    }
  }
  if (!byPath.has("package-lock.json")) {
    warnings.push("Không có package-lock.json nên phiên bản thư viện có thể khác máy của bạn. Chạy `npm install` để tạo file này.");
  }

  const lower = new Map(files.map((f) => [f.path.toLowerCase(), f.path]));
  const wrongCase = new Set();
  const checkCase = (path) => {
    if (byPath.has(path)) return true;
    const real = lower.get(path.toLowerCase());
    if (real) wrongCase.add(`${path} (tên thật: ${real})`);
    return Boolean(real);
  };

  const fonts = new Set();
  const embedded = new Set();
  for (const f of files) {
    if (!SOURCE.test(f.path) || f.size > 2_000_000) continue;
    const text = await readFile(f.full, "utf8");
    // Windows và macOS bỏ qua hoa thường trong tên file, máy render thì không.
    for (const m of text.matchAll(/staticFile\(\s*["'`]([^"'`$]+)["'`]/g)) checkCase(posix.join("public", m[1]));
    for (const m of text.matchAll(/(?:from|import|require\()\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      const path = posix.join(posix.dirname(f.path), m[1]);
      ["", ".tsx", ".ts", ".jsx", ".js", ".mjs", ".json", "/index.tsx", "/index.ts", "/index.jsx", "/index.js"].some((ext) => checkCase(path + ext));
    }
    for (const m of text.matchAll(FONT_USE)) fonts.add(m[1].toLowerCase());
    // @font-face và loadFont({ family }) là font nhúng sẵn.
    for (const m of text.matchAll(/(?:@font-face\s*{[^}]*?font-family:\s*|\bfamily:\s*|new FontFace\(\s*)["'`]?([^"'`;,}]+)/gi)) {
      embedded.add(m[1].trim().toLowerCase());
    }
  }
  if (wrongCase.size) {
    warnings.push(`Tên file trong code viết hoa thường khác tên thật nên máy render sẽ không tìm thấy: ${[...wrongCase].slice(0, 5).join(", ")}${wrongCase.size > 5 ? "…" : ""}.`);
  }
  const missing = FONTS.split("|").filter((n) => fonts.has(n.toLowerCase()) && !embedded.has(n.toLowerCase()));
  if (missing.length) {
    warnings.push(
      `Project dùng font cài sẵn trên máy (${missing.join(", ")}). Máy render thay bằng font khác gần giống nên chữ và emoji có thể khác bản trên máy bạn. ` +
        "Muốn giống hệt, hãy dùng font được phép chia sẻ như Be Vietnam Pro hoặc Inter, để file trong public/ và nạp bằng @remotion/fonts. Đừng chép font của Windows hay macOS vào project.",
    );
  }
  const empty = files.filter((f) => f.size === 0 && MEDIA.test(f.path)).map((f) => f.path);
  if (empty.length) warnings.push(`File rỗng: ${empty.slice(0, 5).join(", ")}${empty.length > 5 ? "…" : ""}.`);
  return { warnings };
}

/** Tìm file theo đường dẫn khách gõ; Windows và macOS không phân biệt hoa thường, máy render thì có. */
export function findFile(files, value) {
  const path = toProjectPath(value);
  const same = files.find((f) => f.path === path) ?? files.find((f) => f.path.toLowerCase() === path.toLowerCase());
  if (!same) throw new Error(`Không thấy "${path}" trong project (hoặc file này không được gửi).`);
  return same;
}

// ---------------------------------------------------------------- tar

function octal(value, length) {
  return `${value.toString(8).padStart(length - 1, "0")}\0`;
}

function header(name, size, mode, type) {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100, "utf8");
  h.write(octal(mode, 8), 100);
  h.write(octal(0, 8), 108);
  h.write(octal(0, 8), 116);
  // Trường cỡ chỉ có 11 chữ số bát phân; file từ 8GB vượt xa trần gói.
  h.write(octal(size, 12), 124);
  h.write(octal(0, 12), 136);
  h.write("        ", 148);
  h.write(type, 156);
  h.write("ustar\0" + "00", 257);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return h;
}

const padding = (size) => Buffer.alloc((512 - (size % 512)) % 512);

/** Bản ghi pax: độ dài tính cả chính nó. */
function paxRecord(key, value) {
  const body = Buffer.byteLength(` ${key}=${value}\n`);
  let length = body + String(body).length;
  if (body + String(length).length !== length) length = body + String(length).length;
  return Buffer.from(`${length} ${key}=${value}\n`);
}

async function* tarChunks(files) {
  for (const f of files) {
    // Tên dài hoặc có dấu không vừa trường 100 byte ASCII: thêm bản ghi pax đứng trước.
    if (Buffer.byteLength(f.path) > 100 || /[^\x20-\x7e]/.test(f.path)) {
      const record = paxRecord("path", f.path);
      yield header("pax", record.length, 0o644, "x");
      yield record;
      yield padding(record.length);
    }
    yield header(f.path.replace(/[^\x20-\x7e]/g, "_").slice(-100), f.size, f.exec ? 0o755 : 0o644, "0");
    let read = 0;
    if (f.size > 0) {
      for await (const chunk of createReadStream(f.full)) {
        read += chunk.length;
        yield chunk;
      }
    }
    if (read !== f.size) throw new Error(`${f.path} đang bị thay đổi trong lúc đóng gói. Hãy thử lại.`);
    yield padding(f.size);
  }
  yield Buffer.alloc(1024);
}

/** Ghi .tar.gz ra `dest`, trả số byte. */
export async function packProject(files, dest) {
  await pipeline(Readable.from(tarChunks(files), { objectMode: false }), createGzip({ level: 6 }), createWriteStream(dest));
  return (await stat(dest)).size;
}

/** Đọc đúng một khúc của file để tải lên. */
export async function readPart(path, offset, size) {
  const file = await open(path, "r");
  try {
    const buf = Buffer.alloc(size);
    let have = 0;
    while (have < size) {
      const { bytesRead } = await file.read(buf, have, size - have, offset + have);
      if (bytesRead === 0) throw new Error("Gói project bị ngắn đi trong lúc tải lên.");
      have += bytesRead;
    }
    return buf;
  } finally {
    await file.close();
  }
}
