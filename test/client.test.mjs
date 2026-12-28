import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { SacNet, SacNetError } from "../src/client.mjs";

let server;
let base;
const seen = [];
let genCalls = 0;
let polls = 0;

before(async () => {
  server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    seen.push({ method: req.method, url: req.url, headers: req.headers, body });
    const send = (status, data, headers = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(data));
    };
    if (req.url === "/api/jobs/gen") {
      genCalls += 1;
      // Lần đầu bị giới hạn tốc độ: client có Idempotency-Key nên được gửi lại.
      if (genCalls === 1) return send(429, { error: { code: "RATE_LIMITED", message: "chậm lại", retryable: true, action: "wait", retryAfter: 0 } });
      const parsed = JSON.parse(body || "{}");
      if (parsed.prompt === "hết ví") {
        return send(402, {
          error: {
            code: "INSUFFICIENT_CREDIT",
            message: "Ví không đủ credit",
            retryable: false,
            action: "buy_credit",
            actionUrl: "/shop#nap-credit",
          },
        });
      }
      return send(202, {
        job: { id: "j1", status: "queued", files: [] },
        billing: parsed.billing === "credit" ? "credit" : "pass",
        credits: parsed.billing === "credit" ? 0.25 : 0,
      });
    }
    if (req.url === "/api/jobs/j1") {
      polls += 1;
      return polls < 2
        ? send(200, { job: { id: "j1", status: "running", files: [] } })
        : send(200, { job: { id: "j1", status: "succeeded", files: [{ index: 0, downloadUrl: "/api/files/s/tok" }] } });
    }
    if (req.url === "/api/files/s/tok") {
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(Buffer.from("PNGDATA"));
    }
    if (req.url === "/api/jobs/j1/cancel") {
      return send(503, { error: { code: "POD_UNAVAILABLE", message: "bận", retryable: true, action: "wait" } });
    }
    if (req.url === "/api/me/quota") {
      return send(402, { error: { code: "NO_ACTIVE_PASS", message: "hết giờ", retryable: false, action: "buy_hour", actionUrl: "/pricing" } });
    }
    if (req.url === "/api/credits/balance") {
      return send(200, { credits: 12.75 });
    }
    send(404, { error: { code: "NOT_FOUND", message: "không có", retryable: false } });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

test("tạo ảnh: gửi Bearer + Idempotency-Key, tự gửi lại khi 429, chờ xong rồi tải", async () => {
  const client = new SacNet({ apiKey: "snr_test", baseUrl: base });
  const job = await client.generate({ prompt: "mèo" });
  assert.equal(job.id, "j1");
  const gens = seen.filter((s) => s.url === "/api/jobs/gen");
  assert.equal(gens.length, 2);
  assert.equal(gens[0].headers.authorization, "Bearer snr_test");
  assert.ok(gens[0].headers["idempotency-key"]);
  assert.equal(gens[0].headers["idempotency-key"], gens[1].headers["idempotency-key"]);

  const done = await client.waitJob("j1", { intervalMs: 5 });
  assert.equal(done.status, "succeeded");
  const dir = await mkdtemp(join(tmpdir(), "sacnet-dl-"));
  const path = await client.download(done.files[0].downloadUrl, join(dir, "a.png"));
  assert.equal(await readFile(path, "utf8"), "PNGDATA");
});

test("POST không có Idempotency-Key thì không tự gửi lại", async () => {
  const client = new SacNet({ apiKey: "snr_test", baseUrl: base });
  const before = seen.filter((s) => s.url === "/api/jobs/j1/cancel").length;
  await assert.rejects(client.cancelJob("j1"), (err) => err instanceof SacNetError && err.code === "POD_UNAVAILABLE");
  assert.equal(seen.filter((s) => s.url === "/api/jobs/j1/cancel").length, before + 1);
});

test("lỗi buy_hour có actionUrl tuyệt đối, không retry", async () => {
  const client = new SacNet({ apiKey: "snr_test", baseUrl: base });
  await assert.rejects(client.quota(), (err) => {
    assert.equal(err.action, "buy_hour");
    assert.equal(err.actionUrl, `${base}/pricing`);
    assert.equal(err.retryable, false);
    return true;
  });
});

test("generateWithBilling gửi billing=credit và trả billing/credits; creditsBalance đọc Ví", async () => {
  const client = new SacNet({ apiKey: "snr_test", baseUrl: base });
  const res = await client.generateWithBilling({ prompt: "mèo", count: 1, billing: "credit" });
  assert.equal(res.job.id, "j1");
  assert.equal(res.billing, "credit");
  assert.equal(res.credits, 0.25);
  const last = seen.filter((s) => s.url === "/api/jobs/gen").at(-1);
  assert.deepEqual(JSON.parse(last.body), { prompt: "mèo", count: 1, billing: "credit" });
  assert.deepEqual(await client.creditsBalance(), { credits: 12.75 });
});

test("lỗi INSUFFICIENT_CREDIT có action buy_credit và actionUrl tuyệt đối tới trang nạp Ví", async () => {
  const client = new SacNet({ apiKey: "snr_test", baseUrl: base });
  await assert.rejects(
    client.generateWithBilling({ prompt: "hết ví", billing: "credit" }),
    (err) => {
      assert.ok(err instanceof SacNetError);
      assert.equal(err.code, "INSUFFICIENT_CREDIT");
      assert.equal(err.action, "buy_credit");
      assert.equal(err.actionUrl, `${base}/shop#nap-credit`);
      assert.equal(err.retryable, false);
      return true;
    },
  );
});

test("thiếu key thì báo ngay", () => {
  assert.throws(() => new SacNet({ apiKey: "" }), /API key/);
});
