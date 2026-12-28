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
