import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gunzipSync } from "node:zlib";
import { SacNet } from "../src/client.mjs";
import { findFile, inspectProject, packProject, scanProject, toProjectPath } from "../src/project-pack.mjs";

const run = promisify(execFile);
const bin = fileURLToPath(new URL("../bin/sacnet.mjs", import.meta.url));
const windows = process.platform === "win32";

const PROJECT = {
  "package.json": JSON.stringify({ dependencies: { remotion: "4.0.540", react: "19.0.0" } }),
  "package-lock.json": "{}",
  "src/index.ts": 'import { Root } from "./Root";',
  "src/Root.tsx": "export const Root = () => null;",
};

async function project(extra = {}) {
  const dir = await mkdtemp(join(tmpdir(), "sacnet dự án-"));
  for (const [path, body] of Object.entries({ ...PROJECT, ...extra })) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), body);
  }
  return dir;
}

const paths = (list) => list.map((f) => f.path);

test("gói bỏ node_modules, bản render cũ và file khoá, giữ nguyên liệu", async () => {
  const dir = await project({
    "node_modules/a/index.js": "x", "packages/b/node_modules/c.js": "x", ".git/config": "x", "out/cu.mp4": "x",
    "ban-cu.mp4": "x", ".env": "KEY=1", ".ENV.local": "KEY=1", "keys/server.pem": "x", "service-account.json": "x", ".npmrc": "x",
    "public/nen.mp4": "x", "src/out/scene.ts": "x", "public/giọng đọc.wav": "x", "nhap/anh.png": "x",
  });
  const { files, skipped } = await scanProject(dir, { exclude: [".\\nhap\\"] });
  assert.deepEqual(paths(files).sort(), [...Object.keys(PROJECT), "public/giọng đọc.wav", "public/nen.mp4", "src/out/scene.ts"].sort());
  assert.deepEqual(
    paths(skipped.filter((s) => s.reason === "file khoá")).sort(),
    [".ENV.local", ".env", ".npmrc", "keys/server.pem", "service-account.json"].sort(),
  );
});

test("liên kết trỏ ra ngoài project hoặc tới file khoá không được gửi", { skip: windows && "cần quyền tạo liên kết" }, async () => {
  const outside = await mkdtemp(join(tmpdir(), "sacnet-ngoai-"));
  await writeFile(join(outside, "bi-mat.txt"), "x");
  const dir = await project({ ".env": "KEY=1", "public/a.png": "ANH" });
  await symlink(join(outside, "bi-mat.txt"), join(dir, "public/ngoai.txt"));
  await symlink(outside, join(dir, "public/thu-muc"));
  await symlink("../.env", join(dir, "public/cau-hinh.txt"));
  await symlink("a.png", join(dir, "public/b.png"));
  const { files } = await scanProject(dir);
  assert.deepEqual(paths(files).filter((p) => p.startsWith("public/")), ["public/a.png", "public/b.png"]);
});

test("file .tar.gz giải nén ra đúng từng byte, kể cả tên dài, tên có dấu, file rỗng", async () => {
  const long = `public/${"thu-muc-dai/".repeat(12)}hinh.bin`;
  const extra = { [long]: randomBytes(100_000), "public/Tập 14 – giọng.wav": randomBytes(512), "public/rong.txt": "" };
  const dir = await project(extra);
  const out = await mkdtemp(join(tmpdir(), "sacnet-tar-"));
  const pkg = join(out, "p.tar.gz");
  const { files } = await scanProject(dir);
  await packProject(files, pkg);
  // Máy render giải nén bằng tarfile của Python. Không dùng tar của Windows: nó bỏ qua tên có dấu.
  await run(windows ? "python" : "python3", ["-c", "import tarfile; tarfile.open('p.tar.gz').extractall('.')"], { cwd: out });
  await rm(pkg);
  for (const [path, body] of Object.entries({ ...PROJECT, ...extra })) {
    assert.ok((await readFile(join(out, path))).equals(Buffer.from(body)), path);
  }
});

test("đường dẫn kiểu Windows đổi thành đường dẫn trong gói", () => {
  assert.equal(toProjectPath(".\\public\\voice.wav"), "public/voice.wav");
  for (const bad of ["C:\\a.wav", "/a.wav", "..\\a.wav", "public/../../a", " "]) assert.throws(() => toProjectPath(bad), /nằm trong project/);
  assert.equal(findFile([{ path: "public/Voice.wav" }], "Public\\voice.WAV").path, "public/Voice.wav");
});

test("cảnh báo font hệ thống, sai hoa thường, thiếu khoá phiên bản, thư viện ngoài project", async () => {
  const dir = await project({
    "package.json": `\uFEFF${JSON.stringify({ dependencies: { remotion: "~4.0.1", chung: "file:../chung", rieng: "file:./rieng" } })}`,
    "src/Root.tsx": 'import "./scenes/Intro"; staticFile("Nen.png"); staticFile("a.wav"); const s = { fontFamily: "Segoe UI, Arial" }; ctx.font = "bold 20px Impact"; const t = { fontFamily: "Inter, Tahoma" };',
    "src/fonts.ts": 'loadFont({ family: "Impact", url: staticFile("impact.ttf") })',
    "src/scenes/intro.tsx": "<Audio src={x} />", "public/nen.png": "x", "public/a.wav": "",
  });
  await rm(join(dir, "package-lock.json"));
  const info = await inspectProject((await scanProject(dir)).files);
  const text = info.warnings.join("\n");
  assert.match(text, /font cài sẵn trên máy \(Segoe UI\)/);
  assert.match(text, /Đừng chép font của Windows/);
  assert.match(text, /public\/Nen\.png \(tên thật: public\/nen\.png\)/);
  assert.match(text, /src\/scenes\/Intro\.tsx \(tên thật: src\/scenes\/intro\.tsx\)/);
  assert.match(text, /package-lock/);
  assert.match(text, /không cài được: chung\./);
  assert.match(text, /File rỗng: public\/a\.wav/);
  assert.deepEqual((await inspectProject((await scanProject(await project())).files)).warnings, []);
});

test("cảnh báo Remotion cũ hơn bản 4 và nền trong suốt", async () => {
  const config = (line) => ({ "remotion.config.ts": line });
  const warn = async (extra) => (await inspectProject((await scanProject(await project(extra))).files)).warnings.join("\n");
  assert.match(await warn({ "package.json": JSON.stringify({ dependencies: { remotion: "^3.3.102" } }) }), /cũ hơn bản 4/);
  assert.match(await warn(config('Config.setPixelFormat("yuva444p10le");')), /nền trong suốt/);
  assert.equal(await warn(config('// Config.setPixelFormat("yuva444p10le");\nConfig.setPixelFormat("yuv420p");')), "");
});

test("nhận ra Arial Black, Segoe UI Emoji và Segoe Print, kể cả chữ vẽ trên canvas", async () => {
  const dir = await project({
    "src/a.tsx": `ctx.font = "900 54px 'Arial Black', Arial"; const s = { fontFamily: "'Segoe UI Emoji'" }; const f = "'Segoe Print', cursive";`,
  });
  const text = (await inspectProject((await scanProject(dir)).files)).warnings.join("\n");
  assert.match(text, /font cài sẵn trên máy \(Segoe UI Emoji, Segoe Print, Arial Black\)/);
});

/** Server giả đủ các đường của /api/video-code, có thể chen lỗi. */
async function withServer(fn, opts = {}) {
  const video = opts.video ?? randomBytes(300_000);
  const state = { creates: [], parts: new Map(), jobs: new Map(), calls: [], drop: opts.drop ?? 0, putFails: opts.putFails ?? 0, ranges: [] };
  const partSize = 1000;
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const send = (status, data) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };
    const path = new URL(req.url, "http://x").pathname;
    state.calls.push(`${req.method} ${path}`);
    const base = `http://127.0.0.1:${server.address().port}`;
    if (path.startsWith("/part/")) {
      assert.equal(req.headers.authorization, undefined, "không gửi API key tới kho file");
      if (opts.putStatus) return send(opts.putStatus, {});
      if (state.putFails-- > 0) return send(503, {});
      state.parts.set(Number(path.slice(6)), body);
      return send(200, {});
    }
    if (path === "/video.mp4") {
      const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1] ?? 0);
      state.ranges.push(from);
      res.writeHead(from ? 206 : 200, { "content-length": video.length - from });
      if (state.drop-- > 0) return res.write(video.subarray(from, from + 100_000), () => setTimeout(() => res.destroy(), 30));
      return res.end(video.subarray(from));
    }
    if (opts.closed || req.headers.authorization !== "Bearer snr_test") return send(404, { error: { code: "NOT_FOUND", message: "không có", retryable: false } });
    if (path === "/api/video-code/uploads") {
      const { bytes } = JSON.parse(body);
      const parts = Array.from({ length: Math.ceil(bytes / partSize) }, (_, i) => ({ partNumber: i + 1, size: Math.min(partSize, bytes - i * partSize), url: `${base}/part/${i + 1}` }));
      return send(201, { upload: { token: "tok", partSize, parts, expiresAt: "" } });
    }
    const [, id, action] = /^\/api\/video-code\/jobs(?:\/([^/]+))?(?:\/(\w+))?$/.exec(path) ?? [];
    if (req.method === "POST" && !id) {
      const input = JSON.parse(body);
      state.creates.push(input);
      const job = { id: randomUUID(), status: "queued", stage: "waiting", composition: input.composition, error: null, reads: 0, downloadUrl: null, bytes: null };
      state.jobs.set(job.id, job);
      return send(202, { job });
    }
    if (!id) return send(200, { jobs: [...state.jobs.values()] });
    const job = state.jobs.get(id);
    if (!job) return send(404, { error: { code: "NOT_FOUND", message: "Không tìm thấy video này.", retryable: false } });
    if (action === "cancel") Object.assign(job, { status: "canceled", stage: "finished" });
    else if (!opts.hold && ++job.reads >= 1) {
      Object.assign(job, opts.fail
        ? { status: "failed", stage: "finished", error: opts.fail }
        : { status: "done", stage: "finished", width: 1920, height: 1080, fps: 30, frames: 300, bytes: video.length, downloadUrl: `${base}/video.mp4` });
    }
    return send(200, { job });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const temp = await mkdtemp(join(tmpdir(), "sacnet-tmp-"));
  const env = { ...process.env, SACNET_API_KEY: "snr_test", SACNET_BASE_URL: baseUrl, TMPDIR: temp, TEMP: temp, TMP: temp, REMOTION_LICENSE_KEY: "", ...opts.env };
  const cli = (args, { cwd, stdin = "" } = {}) => {
    const p = run(process.execPath, [bin, "video", ...args], { env, cwd, timeout: 30_000 });
    p.child.stdin.end(stdin);
    return p.then(({ stdout, stderr }) => ({ code: 0, stdout, stderr }), (e) => ({ code: e.code, stdout: e.stdout, stderr: e.stderr }));
  };
  try {
    await fn({ cli, state, video, baseUrl, env, temp });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("render: gửi đủ gói, khai đúng licence, lưu đúng video, dọn file tạm", () =>
  withServer(async ({ cli, state, video, temp }) => {
    const cwd = await project({ "public/Voice.wav": randomBytes(5000), "src/Scene.tsx": "<Audio src={x} />" });
    const r = await cli(["render", "--comp", "Tap14", "--license", "free", "--audio", "public\\voice.wav", "--seconds", "1,5", "-o", "ra/tap14.mp4", "--json"], { cwd });
    assert.equal(r.code, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.job.status, "done");
    assert.ok((await readFile(out.saved)).equals(video));
    assert.deepEqual(state.creates, [{ uploadToken: "tok", composition: "Tap14", license: { type: "free" }, audio: "public/Voice.wav", seconds: 1.5 }]);
    const pkg = Buffer.concat([...state.parts].sort((a, b) => a[0] - b[0]).map(([, b]) => b));
    assert.ok(gunzipSync(pkg).includes("public/Voice.wav"));
    assert.deepEqual(await readdir(temp), []);
    assert.deepEqual(await readdir(join(cwd, "ra")), ["tap14.mp4"]);
  }, { putFails: 1 }));

test("mặc định lấy đủ tiếng của project, --no-audio thì gửi muted", async () => {
  const cwd = await project({ "public/a.wav": "x", "public/b.wav": "x", "src/Scene.tsx": "<Audio src={a} /><Audio src={b} />" });
  for (const [flags, sent] of [[[], {}], [["--no-audio"], { muted: true }]]) {
    await withServer(async ({ cli, state }) => {
      const r = await cli(["render", "--comp", "A", "--license", "free", "--no-wait", ...flags], { cwd });
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(state.creates, [{ uploadToken: "tok", composition: "A", license: { type: "free" }, ...sent }]);
    });
  }
});

test("thiếu thông tin thì dừng trước khi gửi, --json vẫn trả lỗi đọc được", () =>
  withServer(async ({ cli, state }) => {
    const cwd = await project({ "public/voice.wav": "x", "public/rong.wav": "", "src/Scene.tsx": "<Audio src={x} />" });
    const cases = [
      [[], /--comp/], [["--comp", "a/b"], /--comp/],
      [["--comp", "A", "--audio", "public/voice.wav", "--no-audio"], /một trong hai/],
      [["--comp", "A"], /--license/],
      [["--comp", "A", "--audio", "public/khac.wav"], /Không thấy/],
      [["--comp", "A", "--audio", "public/rong.wav"], /rỗng/],
      [["--comp", "A", "--no-audio"], /--license/],
      [["--comp", "A", "--no-audio", "--license", "company"], /REMOTION_LICENSE_KEY/],
      [["--comp", "A", "--no-audio", "--license", "free", "-o", "a.mov"], /\.mp4/],
    ];
    for (const [args, message] of cases) {
      const r = await cli(["render", ...args, "--json"], { cwd });
      assert.equal(r.code, 1, args.join(" "));
      assert.match(JSON.parse(r.stdout).error.message, message);
    }
    const empty = await mkdtemp(join(tmpdir(), "sacnet-trong-"));
    assert.match((await cli(["render", "--comp", "A"], { cwd: empty })).stderr, /package\.json/);
    const dry = await cli(["render", "--comp", "A", "--audio", "public/voice.wav", "--dry-run", "--json"], { cwd });
    assert.equal(JSON.parse(dry.stdout).dryRun, true);
    assert.match(dry.stderr, /Tiếng: chỉ public\/voice\.wav/);
    assert.deepEqual(state.calls, []);
  }));

test("chạy không có terminal: thiếu licence thì thoát ngay dù stdin vẫn mở", () =>
  withServer(async ({ env, state }) => {
    const cwd = await project();
    for (const extra of [[], ["--json"], ["--license", "company"]]) {
      const child = spawn(process.execPath, [bin, "video", "render", "--comp", "A", ...extra], { cwd, env, stdio: ["pipe", "ignore", "pipe"], timeout: 10_000 });
      let err = "";
      child.stderr.on("data", (d) => (err += d));
      const [code] = await once(child, "close");
      assert.equal(code, 1, `bị treo: ${extra.join(" ")}`);
      assert.match(err, extra.includes("company") ? /REMOTION_LICENSE_KEY/ : /--license free/);
    }
    assert.deepEqual(state.calls, []);
  }));

test("license key lấy từ biến môi trường và không in ra", () =>
  withServer(async ({ cli, state }) => {
    const r = await cli(["render", "--comp", "A", "--license", "company", "--no-wait", "--json"], { cwd: await project() });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(state.creates[0].license, { type: "company", key: "rm_pub_khoa-thu" });
    assert.doesNotMatch(r.stdout + r.stderr, /khoa-thu/);
  }, { env: { REMOTION_LICENSE_KEY: "rm_pub_khoa-thu" } }));

test("status liệt kê, xem một video, tải về; cancel huỷ", () =>
  withServer(async ({ cli, video, state }) => {
    const cwd = await project();
    const id = JSON.parse((await cli(["render", "--comp", "Tap14", "--license", "free", "--no-wait", "--json"], { cwd })).stdout).job.id;
    assert.match((await cli(["status"])).stdout, new RegExp(`${id}  Tap14: đang chờ`));
    const again = await cli(["render", "--comp", "B", "--license", "free"], { cwd });
    assert.match(again.stderr, new RegExp(`sacnet video cancel ${id}`));
    assert.equal(state.calls.filter((c) => c === "POST /api/video-code/uploads").length, 1, "không gửi gói khi còn video đang chạy");
    const got = await cli(["status", id, "-o", "."], { cwd });
    assert.equal(got.code, 0, got.stderr);
    assert.ok((await readFile(join(cwd, "Tap14.mp4"))).equals(video));
    assert.match((await cli(["cancel", id])).stdout, /Đã huỷ/);
    const missing = await cli(["status", randomUUID(), "--json"]);
    assert.equal(missing.code, 1);
    assert.equal(JSON.parse(missing.stdout).error.code, "NOT_FOUND");
  }));

test("project hỏng: mã thoát 1, in log, --json có đủ job", () =>
  withServer(async ({ cli }) => {
    const cwd = await project();
    const r = await cli(["render", "--comp", "A", "--license", "free", "--json"], { cwd });
    assert.equal(r.code, 1);
    const out = JSON.parse(r.stdout);
    assert.equal(out.error.code, "bundle");
    assert.equal(out.job.error.log[0], "Cannot find ./Foo");
    assert.match(r.stderr, /Cannot find \.\/Foo/);
    assert.equal(existsSync(join(cwd, "A.mp4")), false);
  }, { fail: { code: "bundle", message: "Project không đóng gói được.", log: ["Cannot find ./Foo"] } }));

test("tài khoản chưa mở và link tải lên hỏng đều báo rõ", async () => {
  const cwd = await project();
  const args = ["render", "--comp", "A", "--license", "free"];
  await withServer(async ({ cli }) => assert.match((await cli(args, { cwd })).stderr, /đang thử kín/), { closed: true });
  await withServer(async ({ cli, state, temp }) => {
    assert.match((await cli(args, { cwd })).stderr, /HTTP 403/);
    assert.equal(state.creates.length, 0);
    assert.deepEqual(await readdir(temp), []);
  }, { putStatus: 403 });
});

test("tải video đứt giữa chừng thì nối tiếp, không để lại file dở", () =>
  withServer(async ({ cli, state, baseUrl, video }) => {
    const cwd = await project();
    const id = JSON.parse((await cli(["render", "--comp", "A", "--license", "free", "--no-wait", "--json"], { cwd })).stdout).job.id;
    const api = new SacNet({ apiKey: "snr_test", baseUrl });
    await api.downloadVideo(id, join(cwd, "ra.mp4"), { retryMs: 5 });
    const hash = (b) => createHash("sha256").update(b).digest("hex");
    assert.equal(hash(await readFile(join(cwd, "ra.mp4"))), hash(video));
    assert.equal(state.ranges.length, 3);
    assert.ok(state.ranges[2] > state.ranges[1], "lần sau phải tải tiếp từ chỗ đứt");
    assert.deepEqual((await readdir(cwd)).filter((f) => f.endsWith(".part")), []);
  }, { drop: 2 }));

test("Ctrl+C khi đang chờ: video vẫn chạy và CLI chỉ cách xem lại", { skip: windows && "Windows không gửi SIGINT cho tiến trình con" }, () =>
  withServer(async ({ env, state }) => {
    const child = spawn(process.execPath, [bin, "video", "render", "--comp", "A", "--license", "free"], { cwd: await project(), env });
    let err = "";
    const code = new Promise((resolve) => child.once("exit", resolve));
    child.stderr.on("data", (d) => {
      const before = err;
      err += d;
      if (!before.includes("đã nhận") && err.includes("đã nhận")) child.kill("SIGINT");
    });
    assert.equal(await code, 130);
    const [id] = state.jobs.keys();
    assert.match(err, new RegExp(`sacnet video cancel ${id}`));
    assert.equal(state.jobs.get(id).status, "queued");
  }, { hold: true }));
