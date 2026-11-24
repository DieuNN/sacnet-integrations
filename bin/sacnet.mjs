#!/usr/bin/env node
// CLI Sắc Nét: tạo ảnh, sửa ảnh, render Blender, cài MCP cho trợ lý AI.

import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { SacNet, SacNetError } from "../src/client.mjs";
import { clearConfig, loadConfig, saveConfig } from "../src/config.mjs";
import { APPS, connect } from "../src/connect.mjs";

const HELP = `sacnet — Sắc Nét từ dòng lệnh

Cách dùng:
  sacnet login [--key snr_…] [--base-url URL]   Lưu API key (tạo ở trang tài khoản)
  sacnet logout                                 Xoá key đã lưu
  sacnet gen "mô tả" [-n 1-4] [--size 1024x1024] [--seed N] [-o thư-mục]
  sacnet edit "mô tả" (--image tệp | --url https://…) [-o thư-mục]
  sacnet render scene.blend [--frames 1-24] [--size 1920x1080] [--samples 128]
                [--output png|exr|mp4] [--tier rtx3090|rtx4090|rtx5090] [--yes] [-o thư-mục]
  sacnet status <job-id> [--render]
  sacnet share <job-id> [--index 0]
  sacnet quota
  sacnet connect <${APPS.join("|")}> [--dry-run]

Tuỳ chọn chung: --json (in JSON), --base-url URL. Biến môi trường: SACNET_API_KEY, SACNET_BASE_URL.
`;

const OPTIONS = {
  key: { type: "string" },
  "base-url": { type: "string" },
  n: { type: "string", short: "n" },
  size: { type: "string" },
  seed: { type: "string" },
  negative: { type: "string" },
  out: { type: "string", short: "o" },
  image: { type: "string" },
  url: { type: "string" },
  frames: { type: "string" },
  samples: { type: "string" },
  output: { type: "string" },
  tier: { type: "string" },
  fps: { type: "string" },
  index: { type: "string" },
  render: { type: "boolean" },
  yes: { type: "boolean", short: "y" },
  json: { type: "boolean" },
  "dry-run": { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
};

export function parseSize(value, fallback) {
  if (!value) return fallback;
  const m = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(value.trim());
  if (!m) throw new Error(`Kích thước "${value}" không hợp lệ. Ví dụ: 1024x1024.`);
  return { width: Number(m[1]), height: Number(m[2]) };
}

export function parseFrames(value) {
  if (!value) return { frameStart: 1, frameEnd: 1 };
  const m = /^(\d+)(?:-(\d+))?$/.exec(value.trim());
  if (!m) throw new Error(`--frames "${value}" không hợp lệ. Ví dụ: 1 hoặc 1-240.`);
  const start = Number(m[1]);
  const end = m[2] ? Number(m[2]) : start;
  if (end < start) throw new Error("Frame cuối phải ≥ frame đầu.");
  return { frameStart: start, frameEnd: end };
}

function int(value, name) {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n)) throw new Error(`--${name} phải là số nguyên.`);
  return n;
}

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

function makeClient(cfg) {
  if (!cfg.apiKey) {
    throw new Error("Chưa có API key. Chạy `sacnet login` hoặc đặt SACNET_API_KEY.");
  }
  return new SacNet({ apiKey: cfg.apiKey, baseUrl: cfg.baseUrl });
}

async function downloadAll(client, files, outDir, prefix) {
  await mkdir(outDir, { recursive: true });
  const saved = [];
  for (const f of files) {
    const ext = f.name ? "" : ".png";
    const name = f.name ?? `${prefix}-${f.index}${ext}`;
    saved.push(await client.download(f.downloadUrl, join(outDir, name)));
  }
  return saved;
}

function log(...args) {
  console.error(...args);
}

async function main(argv) {
  const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  const [command, ...rest] = positionals;
  if (values.version) {
    const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
    console.log(pkg.version);
    return;
  }
  if (!command || values.help || command === "help") {
    console.log(HELP);
    return;
  }

  const cfg = await loadConfig();
  if (values["base-url"]) cfg.baseUrl = values["base-url"];
  const out = values.out ?? ".";
  const print = (human, data) => (values.json ? console.log(JSON.stringify(data, null, 2)) : console.log(human));

  switch (command) {
    case "login": {
      const key = values.key ?? (await ask("Dán API key (snr_…): "));
      if (!key.startsWith("snr_")) throw new Error("API key phải bắt đầu bằng snr_.");
      const quota = await new SacNet({ apiKey: key, baseUrl: cfg.baseUrl }).quota();
      const path = await saveConfig({ apiKey: key, baseUrl: cfg.baseUrl });
      print(`Đã lưu key vào ${path}.${quota.trial.granted ? " Tài khoản có dùng thử." : ""}`, { path });
      return;
    }
    case "logout":
      await clearConfig();
      print("Đã xoá key đã lưu.", { ok: true });
      return;

    case "gen": {
      const prompt = rest.join(" ").trim();
      if (!prompt) throw new Error('Thiếu mô tả. Ví dụ: sacnet gen "con mèo phi hành gia"');
      const client = makeClient(cfg);
      const size = parseSize(values.size, { width: 1024, height: 1024 });
      let job = await client.generate({
        prompt,
        ...size,
        count: int(values.n, "n") ?? 1,
        ...(values.seed !== undefined ? { seed: int(values.seed, "seed") } : {}),
        ...(values.negative ? { negative: values.negative } : {}),
      });
      log(`Job ${job.id} đã vào hàng đợi…`);
      job = await client.waitJob(job.id);
      if (job.status !== "succeeded") throw new Error(`Job ${job.status}: ${job.error ?? "không có ảnh"}`);
      const saved = await downloadAll(client, job.files, out, `sacnet-${job.id.slice(0, 8)}`);
      print(saved.map((p) => `Đã lưu ${p}`).join("\n"), { job, saved });
      return;
    }

    case "edit": {
      const prompt = rest.join(" ").trim();
      if (!prompt) throw new Error('Thiếu mô tả thay đổi. Ví dụ: sacnet edit "đổi nền thành biển" --image anh.jpg');
      const client = makeClient(cfg);
      let job = await client.edit({
        prompt,
        ...(values.image ? { file: values.image } : {}),
        ...(values.url ? { imageUrl: values.url } : {}),
        ...(values.seed !== undefined ? { seed: int(values.seed, "seed") } : {}),
      });
      log(`Job ${job.id} đã vào hàng đợi…`);
      job = await client.waitJob(job.id);
      if (job.status !== "succeeded") throw new Error(`Job ${job.status}: ${job.error ?? "không có ảnh"}`);
      const saved = await downloadAll(client, job.files, out, `sacnet-edit-${job.id.slice(0, 8)}`);
      print(saved.map((p) => `Đã lưu ${p}`).join("\n"), { job, saved });
      return;
    }

    case "render": {
      const file = rest[0];
      if (!file) throw new Error("Thiếu tệp .blend. Ví dụ: sacnet render canh.blend --frames 1-24");
      const client = makeClient(cfg);
      log("Đang tải scene lên…");
      const scene = await client.uploadScene(file);
      const params = {
        ...parseFrames(values.frames),
        ...parseSize(values.size, { width: 1920, height: 1080 }),
        samples: int(values.samples, "samples") ?? 128,
        output: values.output ?? "png",
        fps: int(values.fps, "fps") ?? 24,
      };
      const est = await client.estimate(scene.id, params);
      log("Phương án:");
      for (const o of est.options) {
        log(`  ${o.tier.padEnd(8)} ${o.card} ${o.vramGb}GB  ~${o.renderSeconds} giây render  ${o.vnd.toLocaleString("vi-VN")}đ`);
      }
      log(`Còn lại: ${est.credit.remainingSeconds} giây render.`);
      const tier = values.tier ?? est.options[0].tier;
      const chosen = est.options.find((o) => o.tier === tier);
      if (!chosen) throw new Error(`--tier "${tier}" không có trong phương án.`);
      if (!values.yes) {
        const answer = await ask(`Render bằng ${chosen.card} (~${chosen.renderSeconds} giây render)? [y/N] `);
        if (!/^y(es)?$/i.test(answer)) {
          print("Đã huỷ, chưa tốn giây render nào.", { canceled: true });
          return;
        }
      }
      let job = await client.render(scene.id, tier, params);
      log(`Render ${job.id} đã vào hàng đợi…`);
      job = await client.waitRender(job.id, {
        onUpdate: (j) => j.progress && log(`  ${j.progress.framesDone}/${j.progress.framesTotal} frame`),
      });
      if (job.status !== "succeeded") throw new Error(`Render ${job.status}: ${job.error ?? ""}`);
      const saved = await downloadAll(client, job.files, out, "render");
      print(saved.map((p) => `Đã lưu ${p}`).join("\n"), { job, saved });
      return;
    }

    case "status": {
      const id = rest[0];
      if (!id) throw new Error("Thiếu job id.");
      const client = makeClient(cfg);
      const job = values.render ? await client.getRender(id) : await client.getJob(id);
      const links = job.files.map((f) => `  ${client.url(f.downloadUrl)}`).join("\n");
      print(`${job.id}: ${job.status}${job.error ? ` (${job.error})` : ""}${links ? `\n${links}` : ""}`, job);
      return;
    }

    case "share": {
      const id = rest[0];
      if (!id) throw new Error("Thiếu job id.");
      const share = await makeClient(cfg).share(id, int(values.index, "index") ?? 0);
      print(share.url, share);
      return;
    }

    case "quota": {
      const q = await makeClient(cfg).quota();
      const lines = q.usage.map((u) => {
        const name = { gen: "Tạo ảnh", edit: "Sửa ảnh", render: "Render" }[u.kind];
        const state = u.active ? `đang chạy tới ${new Date(u.windowEndsAt).toLocaleString("vi-VN")}` : u.pending ? "chờ kích hoạt" : "chưa có";
        const used = u.limit !== null ? ` · đã dùng ${u.used}/${u.limit}` : "";
        return `${name}: ${state}${used}${u.source === "trial" ? " (dùng thử)" : ""}`;
      });
      print(`${lines.join("\n")}\nMua giờ: ${cfg.baseUrl}${q.buyUrl}`, q);
      return;
    }

    case "connect": {
      const app = rest[0];
      if (!app) throw new Error(`Chọn ứng dụng: sacnet connect <${APPS.join("|")}>`);
      const res = await connect(app, { baseUrl: cfg.baseUrl, dryRun: Boolean(values["dry-run"]) });
      print(res.message, res);
      return;
    }

    default:
      throw new Error(`Không có lệnh "${command}". Xem: sacnet help`);
  }
}

const isMain = import.meta.url === new URL(`file://${process.argv[1]}`).href ||
  process.argv[1]?.endsWith("/sacnet") || process.argv[1]?.endsWith("sacnet.mjs");
if (isMain) {
  main(process.argv.slice(2)).catch((err) => {
    if (err instanceof SacNetError) {
      console.error(`Lỗi ${err.code}: ${err.message}`);
      if (err.action === "buy_hour" && err.actionUrl) console.error(`Mua giờ tại: ${err.actionUrl}`);
    } else {
      console.error(`Lỗi: ${err.message}`);
    }
    process.exitCode = 1;
  });
}

export { main };
