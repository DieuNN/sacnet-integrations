import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { main, parseFrames, parseSize } from "../bin/sacnet.mjs";
import { appendCodexToml, connect, mergeJson } from "../src/connect.mjs";

const run = promisify(execFile);
const bin = fileURLToPath(new URL("../bin/sacnet.mjs", import.meta.url));

test("parseSize / parseFrames", () => {
  assert.deepEqual(parseSize("1216x832"), { width: 1216, height: 832 });
  assert.deepEqual(parseSize(undefined, { width: 1, height: 2 }), { width: 1, height: 2 });
  assert.throws(() => parseSize("to"));
  assert.deepEqual(parseFrames("1-240"), { frameStart: 1, frameEnd: 240 });
  assert.deepEqual(parseFrames("5"), { frameStart: 5, frameEnd: 5 });
  assert.throws(() => parseFrames("10-2"));
});

test("help liệt kê lệnh còn hỗ trợ, lệnh lạ bị từ chối", async () => {
  const { stdout } = await run(process.execPath, [bin, "--help"]);
  assert.match(stdout, /sacnet gen/);
  assert.match(stdout, /sacnet render/);
  assert.match(stdout, /sacnet estimate/);
  assert.match(stdout, /sacnet balance/);
  assert.match(stdout, /--credit/);
  await assert.rejects(main(["khong-co-lenh-nay"]), /Không có lệnh/);
});

test("sacnet balance in số dư Ví credit", async () => {
  const server = createServer((req, res) => {
    if (req.url === "/api/credits/balance" && req.headers.authorization === "Bearer snr_test") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ credits: 12.75 }));
    }
    res.writeHead(401, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "thiếu key", retryable: false } }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const { stdout } = await run(process.execPath, [bin, "balance"], {
      env: { ...process.env, SACNET_API_KEY: "snr_test", SACNET_BASE_URL: base },
    });
    assert.match(stdout, /Ví: 12,75 credit/);
  } finally {
    server.close();
  }
});

test("mergeJson giữ server khác, ghi đè sacnet cũ", () => {
  const before = JSON.stringify({ mcpServers: { other: { url: "x" }, sacnet: { url: "cũ" } }, theme: "dark" });
  const after = JSON.parse(mergeJson(before, "mcpServers", { url: "https://a/mcp" }));
  assert.deepEqual(after.mcpServers.other, { url: "x" });
  assert.deepEqual(after.mcpServers.sacnet, { url: "https://a/mcp" });
  assert.equal(after.theme, "dark");
  assert.throws(() => mergeJson("{hỏng", "mcpServers", {}));
});

test("appendCodexToml không thêm lần hai", () => {
  const once = appendCodexToml('model = "x"', "https://a/mcp");
  assert.match(once, /\[mcp_servers\.sacnet\]\nurl = "https:\/\/a\/mcp"\nbearer_token_env_var = "SACNET_API_KEY"/);
  assert.match(once, /^model = "x"\n\n/);
  assert.equal(appendCodexToml(once, "https://a/mcp"), null);
});

test("connect ghi đúng tệp cho từng app, không nhúng key", async () => {
  const home = await mkdtemp(join(tmpdir(), "sacnet-home-"));
  const cwd = await mkdtemp(join(tmpdir(), "sacnet-cwd-"));
  const base = "https://sacnet.example";

  await mkdir(join(home, ".cursor"), { recursive: true });
  await writeFile(join(home, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { khac: { url: "k" } } }));
  await connect("cursor", { baseUrl: base, home, cwd });
  const cursor = JSON.parse(await readFile(join(home, ".cursor", "mcp.json"), "utf8"));
  assert.deepEqual(cursor.mcpServers, { khac: { url: "k" }, sacnet: { url: `${base}/mcp` } });

  await connect("vscode", { baseUrl: base, home, cwd });
  const vscode = JSON.parse(await readFile(join(cwd, ".vscode", "mcp.json"), "utf8"));
  assert.deepEqual(vscode.servers.sacnet, { type: "http", url: `${base}/mcp` });

  await connect("codex", { baseUrl: base, home, cwd });
  assert.match(await readFile(join(home, ".codex", "config.toml"), "utf8"), /bearer_token_env_var/);

  await connect("windsurf", { baseUrl: base, home, cwd });
  const ws = await readFile(join(home, ".codeium", "windsurf", "mcp_config.json"), "utf8");
  assert.match(ws, /\$\{env:SACNET_API_KEY\}/);
  assert.doesNotMatch(ws, /snr_/);

  const calls = [];
  const res = await connect("claude", {
    baseUrl: base,
    home,
    cwd,
    run: (cmd, args) => {
      calls.push([cmd, ...args]);
      return { status: 0 };
    },
  });
  assert.deepEqual(calls[0], ["claude", "mcp", "add", "--transport", "http", "--scope", "user", "sacnet", `${base}/mcp`]);
  assert.match(res.message, /\/mcp/);

  await assert.rejects(connect("notepad", { baseUrl: base, home, cwd }), /Chưa hỗ trợ/);
});

const SCENE = "3f2b8c1e-5a4d-4e6f-8a9b-0c1d2e3f4a5b";

/** Server render giả, ghi lại mọi request; `runCli` chạy CLI thật với stdin tuỳ chọn. */
async function withRenderServer(fn) {
  const seen = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString();
    seen.push({ method: req.method, url: req.url, body });
    const send = (status, data) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (req.url === "/api/render/scenes") return send(201, { scene: { id: SCENE, name: "canh.blend" } });
    if (req.url === "/api/render/estimate") {
      const option = (tier, card, vramGb, renderSeconds, vnd, remainingSeconds, low = {}) => ({ tier, card, vramGb, renderSeconds, vnd, ...low, credit: { remainingSeconds } });
      return send(200, {
        engine: "cycles",
        engineWarning: null,
        options: [option("rtx3090", "RTX 3090", 24, 90, 750, 600), option("rtx4090", "RTX 4090", 24, 50, 486, 1200), option("rtx5090", "RTX 5090", 32, 917, 10189, 1741, { renderSecondsLow: 165, vndLow: 1834 })],
        credit: { active: true, remainingSeconds: 1800 },
      });
    }
    if (req.url === "/api/render/jobs") return send(202, { job: { id: "r1", status: "queued", files: [] } });
    if (req.url === "/api/render/jobs/r1") {
      return send(200, { job: { id: "r1", status: "succeeded", files: [{ name: "0001.png", downloadUrl: "/f/0001.png" }] } });
    }
    if (req.url === "/f/0001.png") return res.end("PNGDATA");
    send(404, { error: { code: "NOT_FOUND", message: "không có", retryable: false } });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const dir = await mkdtemp(join(tmpdir(), "sacnet-render-"));
  const blend = join(dir, "canh.blend");
  await writeFile(blend, "BLENDER");
  const env = { ...process.env, SACNET_API_KEY: "snr_test", SACNET_BASE_URL: `http://127.0.0.1:${server.address().port}` };
  const runCli = async (args, stdin = "") => {
    const p = run(process.execPath, [bin, ...args], { env, timeout: 15_000 });
    p.child.stdin.end(stdin);
    return p.then(({ stdout, stderr }) => ({ code: 0, stdout, stderr }), (e) => ({ code: e.code, stdout: e.stdout, stderr: e.stderr }));
  };
  const count = (url) => seen.filter((s) => s.method === "POST" && s.url === url).length;
  try {
    await fn({ runCli, seen, count, blend, dir });
  } finally {
    server.close();
  }
}

test("sacnet estimate in giá và số dư từng card, không tạo job", () =>
  withRenderServer(async ({ runCli, seen, count, blend }) => {
    const r = await runCli(["estimate", blend, "--frames", "1-4", "--size", "1080x1080"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /rtx4090\s+RTX 4090 24GB\s+~50 giây render\s+486đ\s+còn 1200 giây/);
    assert.match(r.stdout, /RTX 5090 32GB\s+165–917 giây render\s+1\.834–10\.189đ\s+còn 1741 giây/);
    assert.match(r.stdout, /Chỉ trừ theo giây render thật/);
    assert.match(r.stdout, new RegExp(SCENE));
    assert.equal(count("/api/render/jobs"), 0);
    const { params } = JSON.parse(seen.find((s) => s.url === "/api/render/estimate").body);
    assert.deepEqual(params, { frameStart: 1, frameEnd: 4, width: 1080, height: 1080, samples: 128, output: "png", fps: 24 });

    const json = await runCli(["estimate", SCENE, "--json"]);
    const data = JSON.parse(json.stdout);
    assert.equal(data.sceneId, SCENE);
    assert.equal(data.options.length, 3);
    assert.equal(count("/api/render/scenes"), 1, "scene-id không được tải tệp lên lại");
    assert.equal(count("/api/render/jobs"), 0);
  }));

test("sacnet render nhận scene-id: không tải lại tệp, render đúng card rồi tải kết quả", () =>
  withRenderServer(async ({ runCli, seen, count, dir }) => {
    const r = await runCli(["render", SCENE, "--tier", "rtx4090", "--yes", "-o", dir]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(count("/api/render/scenes"), 0);
    const job = JSON.parse(seen.find((s) => s.url === "/api/render/jobs").body);
    assert.equal(job.sceneId, SCENE);
    assert.equal(job.tier, "rtx4090");
    assert.equal(await readFile(join(dir, "0001.png"), "utf8"), "PNGDATA");
  }));

test("sacnet render thiếu --yes: stdin đóng thì báo lỗi, trả lời y thì render, n thì huỷ", () =>
  withRenderServer(async ({ runCli, count, dir }) => {
    const closed = await runCli(["render", SCENE]);
    assert.equal(closed.code, 1);
    assert.match(closed.stderr, /--yes/);
    const no = await runCli(["render", SCENE], "n\n");
    assert.equal(no.code, 0);
    assert.match(no.stdout, /Đã huỷ/);
    assert.equal(count("/api/render/jobs"), 0);
    const yes = await runCli(["render", SCENE, "-o", dir], "y\n");
    assert.equal(yes.code, 0, yes.stderr);
    assert.equal(count("/api/render/jobs"), 1);
  }));

test("sacnet estimate thiếu tệp thì báo cách dùng", () =>
  withRenderServer(async ({ runCli, seen }) => {
    const r = await runCli(["estimate"]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /Thiếu tệp \.blend/);
    assert.equal(seen.length, 0);
  }));
