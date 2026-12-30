// `sacnet video render | status | cancel`: render project Remotion, bản thử kín.

import { rmSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { SacNetError } from "./client.mjs";
import { findFile, inspectProject, largestDirs, packProject, scanProject } from "./project-pack.mjs";

const STAGES = {
  waiting: "đang chờ máy",
  preparing: "đang chuẩn bị máy",
  building: "đang cài thư viện và đóng gói project",
  rendering: "đang vẽ hình",
  checking: "đang kiểm tra video",
  uploading: "đang lưu video",
  finished: "đã kết thúc",
};
const STATUS = { queued: "đang chờ", running: "đang chạy", done: "xong", failed: "hỏng", canceled: "đã huỷ" };

export function formatBytes(bytes) {
  const [value, unit] = bytes >= 1024 ** 3 ? [bytes / 1024 ** 3, "GB"] : bytes >= 1024 ** 2 ? [bytes / 1024 ** 2, "MB"] : [bytes / 1024, "KB"];
  return `${value.toFixed(value < 10 ? 1 : 0).replace(".", ",")} ${unit}`;
}

/** Job hỏng: CLI in câu lỗi và log của project, `--json` in cả job. */
export class VideoFailed extends Error {
  constructor(job) {
    super(job.status === "canceled" ? "Video đã bị huỷ." : (job.error?.message ?? "Render không hoàn tất."));
    this.job = job;
  }
}

/** `-o` là thư mục có sẵn thì đặt tên theo composition. */
async function outputPath(out, composition) {
  if (!out) return resolve(`${composition}.mp4`);
  const isDir = /[\\/]$/.test(out) || (await stat(out).catch(() => null))?.isDirectory();
  if (isDir) return resolve(out, `${composition}.mp4`);
  if (extname(out).toLowerCase() !== ".mp4") throw new Error("-o phải là tên file .mp4 hoặc một thư mục có sẵn.");
  return resolve(out);
}

async function chooseLicense(values, env, ask) {
  let type = values.license?.toLowerCase();
  if (!type) {
    const answer = await ask(
      "Remotion cần biết licence bạn đang dùng (điều kiện: https://remotion.dev/license).\n  free     cá nhân, công ty tối đa 3 người, tổ chức phi lợi nhuận\n  company  công ty lớn hơn, đã mua Company License\nBạn dùng loại nào? [free/company] ",
    );
    if (answer === null) {
      throw new Error(
        "Thiếu --license. Hãy hỏi chủ project họ dùng Remotion theo licence nào, đừng tự chọn thay:\n  --license free     cá nhân, công ty tối đa 3 người, tổ chức phi lợi nhuận\n  --license company  công ty lớn hơn, đã mua Company License (key đặt trong REMOTION_LICENSE_KEY)\nĐiều kiện: https://remotion.dev/license",
      );
    }
    type = answer.toLowerCase();
  }
  if (type === "free") return { type };
  if (type !== "company") throw new Error("--license phải là free hoặc company.");
  const key = env.REMOTION_LICENSE_KEY || (await ask(
    "Key chỉ dùng để báo lượt render cho Remotion. Sắc Nét mã hoá key và xoá sau khi báo,\nchậm nhất 7 ngày sau khi render xong.\nLicense key của Remotion (gõ hoặc dán, chữ sẽ không hiện): ",
    { hidden: true },
  ));
  if (!key) throw new Error("Company License cần license key: đặt biến môi trường REMOTION_LICENSE_KEY rồi chạy lại.");
  if (!/^[\x21-\x7e]{8,200}$/.test(key.trim())) throw new Error("License key của Remotion không hợp lệ.");
  return { type, key: key.trim() };
}

function chooseAudio(values, files, info) {
  if (values.audio && values["no-audio"]) throw new Error("Chọn một trong hai: --audio hoặc --no-audio.");
  if (values.audio) {
    const file = findFile(files, values.audio);
    if (file.size === 0) throw new Error(`File tiếng ${file.path} đang rỗng.`);
    return file.path;
  }
  if (info.sound && !values["no-audio"]) {
    const list = info.audioFiles.slice(0, 10).map((f) => `  ${f}`).join("\n");
    throw new Error(
      `Project có dùng tiếng nhưng chưa biết lấy file nào. Thêm --audio <file> (một file, dài cả video), hoặc --no-audio để lấy video câm.${list ? `\nFile tiếng tìm thấy:\n${list}` : ""}`,
    );
  }
  return undefined;
}

function positive(value, name) {
  if (value === undefined) return undefined;
  const n = Number(value.replace(",", "."));
  if (!(n > 0)) throw new Error(`--${name} phải là số lớn hơn 0.`);
  return n;
}

async function render(dir, values, { client, log, print, ask, env }) {
  const composition = values.comp;
  if (!composition) throw new Error("Thiếu --comp. Ví dụ: sacnet video render . --comp Tap14 -o tap14.mp4");
  // Đúng luật đặt tên của Remotion. Bắt ở đây vì tên này còn dùng làm tên file.
  if (!/^[A-Za-z0-9\u4E00-\u9FFF][A-Za-z0-9\u4E00-\u9FFF-]{0,99}$/.test(composition)) {
    throw new Error("--comp phải là id của <Composition>: chỉ gồm chữ không dấu, số và dấu gạch ngang.");
  }
  const seconds = positive(values.seconds, "seconds");
  const dest = await outputPath(values.out, composition);

  const { files, skipped } = await scanProject(dir ?? ".", { exclude: values.exclude ?? [] }).catch((err) => {
    if (err?.code === "ENOENT" || err?.code === "ENOTDIR") throw new Error(`Không thấy thư mục "${dir ?? "."}".`);
    throw err;
  });
  const info = await inspectProject(files);
  const audio = chooseAudio(values, files, info);
  const entry = values.entry ? findFile(files, values.entry).path : undefined;
  const bytes = files.reduce((sum, f) => sum + f.size, 0);

  log(`Sẽ gửi ${files.length} file, ${formatBytes(bytes)} trước khi nén. Nặng nhất:`);
  for (const d of largestDirs(files)) log(`  ${formatBytes(d.bytes).padStart(8)}  ${d.path}`);
  const shown = skipped.filter((s) => s.reason !== "cài lại được");
  if (shown.length) {
    log("Không gửi:");
    for (const s of shown.slice(0, 15)) log(`  ${s.path} (${s.reason})`);
    if (shown.length > 15) log(`  và ${shown.length - 15} mục khác`);
  }
  for (const w of info.warnings) log(`Lưu ý: ${w}`);
  if (values["dry-run"]) {
    print("Mới xem thử, chưa gửi gì.", {
      dryRun: true, bytes, files: files.map(({ path, size }) => ({ path, size })), skipped, warnings: info.warnings, audio: audio ?? null,
    });
    return;
  }

  const api = client();
  const license = await chooseLicense(values, env, ask);
  // Hỏi trước khi gửi: gói có thể vài trăm MB, đừng để tải xong mới bị từ chối.
  const active = (await api.listVideos().catch((err) => { throw notOpened(err); })).find((j) => j.status === "queued" || j.status === "running");
  if (active) {
    throw new Error(`Đang có video chưa xong: ${line(active)}\nĐợi xong, hoặc huỷ: sacnet video cancel ${active.id}`);
  }
  // Báo lỗi ghi file ngay, đừng đợi render xong mới biết.
  await mkdir(dirname(dest), { recursive: true });

  const tmp = await mkdtemp(join(tmpdir(), "sacnet-video-"));
  // Trình diệt virus trên Windows hay giữ file vừa ghi vài trăm mili giây.
  const clean = () => rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  let job = null;
  const onInterrupt = () => {
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch {
      // Windows còn giữ file đang gửi; thư mục tạm của hệ thống sẽ tự dọn.
    }
    if (job) log(`\nVideo vẫn đang render. Xem: sacnet video status ${job.id}\nHuỷ: sacnet video cancel ${job.id}`);
    process.exit(130);
  };
  process.once("SIGINT", onInterrupt);
  try {
    const pkg = join(tmp, "project.tar.gz");
    const packed = await packProject(files, pkg);
    log(`Đang gửi ${formatBytes(packed)}…`);
    let last = 0;
    const uploadToken = await api
      .uploadVideoPackage(pkg, {
        onProgress: (sent, total) => {
          const percent = Math.floor((sent / total) * 100);
          if (percent - last >= 10 || percent === 100) log(`  ${(last = percent)}%`);
        },
      })
      .catch((err) => {
        throw notOpened(err);
      });
    await clean();
    job = await api.createVideo({
      uploadToken, composition, license, ...(entry ? { entry } : {}), ...(audio ? { audio } : {}), ...(seconds ? { seconds } : {}),
    });
    log(`Video ${job.id} đã nhận.`);
    if (values["no-wait"]) {
      print(`${job.id}\nXem và tải về: sacnet video status ${job.id} -o "${dest}"`, { job, saved: null });
      return;
    }
    let stage = "";
    job = await api.waitVideo(job.id, {
      onUpdate: (j) => {
        if (j.stage !== stage && j.stage !== "finished") log(`  ${STAGES[(stage = j.stage)] ?? j.stage}…`);
      },
    });
    if (job.status !== "done") throw new VideoFailed(job);
    const saved = await api.downloadVideo(job.id, dest);
    print(`Đã lưu ${saved}\n${describe(job)}`, { job, saved });
  } finally {
    process.off("SIGINT", onInterrupt);
    await clean();
  }
}

/** Server cố ý trả 404 trơn cho tài khoản chưa được mở. */
function notOpened(err) {
  if (err instanceof SacNetError && err.status === 404) {
    err.message = "Tính năng render video đang thử kín, tài khoản này chưa được mở.";
  }
  return err;
}

function describe(job) {
  const length = job.frames && job.fps ? `, ${(job.frames / job.fps).toFixed(1).replace(".", ",")} giây` : "";
  return `${job.width}x${job.height}, ${job.fps} fps${length}, ${formatBytes(job.bytes ?? 0)}`;
}

function line(job) {
  const stage = job.status === "running" ? `, ${STAGES[job.stage] ?? job.stage}${job.cancelRequested ? ", đang huỷ" : ""}` : "";
  return `${job.id}  ${job.composition}: ${STATUS[job.status] ?? job.status}${stage}${job.error ? ` (${job.error.message})` : ""}`;
}

async function status(id, values, { client, print }) {
  if (!id) {
    if (values.out) throw new Error("Thiếu mã video. Ví dụ: sacnet video status <mã> -o tap14.mp4");
    const jobs = await client().listVideos().catch((err) => { throw notOpened(err); });
    print(jobs.length ? jobs.map(line).join("\n") : "Chưa có video nào.", { jobs });
    return;
  }
  const api = client();
  const job = await api.getVideo(id);
  if (values.out && job.status === "done") {
    const dest = await outputPath(values.out, job.composition);
    await mkdir(dirname(dest), { recursive: true });
    const saved = await api.downloadVideo(id, dest);
    print(`Đã lưu ${saved}\n${describe(job)}`, { job, saved });
    return;
  }
  const text = [line(job)];
  if (job.status === "done") {
    text.push(describe(job), job.downloadUrl ? `Tải về: sacnet video status ${id} -o ${job.composition}.mp4` : "Video đã hết hạn lưu.");
  } else if (values.out) text.push("Chưa có video để tải.");
  if (job.error?.log.length) text.push(...job.error.log.map((l) => `  ${l}`));
  print(text.join("\n"), { job, saved: null });
}

async function cancel(id, { client, print }) {
  if (!id) throw new Error("Thiếu mã video. Xem danh sách: sacnet video status");
  const job = await client().cancelVideo(id);
  print(job.status === "canceled" ? "Đã huỷ." : "Đã gửi yêu cầu huỷ, sẽ dừng trong ít giây.", { job });
}

export async function videoCommand([action, target], values, ctx) {
  switch (action) {
    case "render":
      return render(target, values, ctx);
    case "status":
      return status(target, values, ctx);
    case "cancel":
      return cancel(target, ctx);
    default:
      throw new Error("Dùng: sacnet video render | status | cancel. Xem: sacnet help");
  }
}
