// SDK tối giản cho API Sắc Nét (không phụ thuộc gói ngoài, Node >= 20).
// Hợp đồng API: https://sacnet.vn/openapi.json

import { randomUUID } from "node:crypto";
import { openAsBlob } from "node:fs";
import { writeFile } from "node:fs/promises";
import { basename } from "node:path";

export const DEFAULT_BASE_URL = "https://sacnet.vn";

/** Lỗi API, mang các gợi ý cho client máy (`retryable`, `action`, `actionUrl`). */
export class SacNetError extends Error {
  constructor(status, body) {
    const e = body?.error ?? {};
    super(e.message ?? `HTTP ${status}`);
    this.name = "SacNetError";
    this.status = status;
    this.code = e.code ?? "INTERNAL";
    this.retryable = Boolean(e.retryable);
    this.action = e.action;
    this.actionUrl = e.actionUrl;
    this.retryAfter = e.retryAfter;
  }
}

const TERMINAL = new Set(["succeeded", "failed", "canceled"]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class SacNet {
  /**
   * @param {{ apiKey: string, baseUrl?: string, fetch?: typeof fetch, maxRetries?: number }} opts
   */
  constructor({ apiKey, baseUrl = DEFAULT_BASE_URL, fetch: fetchImpl = globalThis.fetch, maxRetries = 3 }) {
    if (!apiKey) throw new Error("Thiếu API key (snr_…). Tạo ở trang tài khoản Sắc Nét.");
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.fetch = fetchImpl;
    this.maxRetries = maxRetries;
  }

  /** URL tuyệt đối từ đường dẫn server trả về (có thể tương đối). */
  url(path) {
    return /^https?:\/\//.test(path) ? path : `${this.baseUrl}${path}`;
  }

  /**
   * Gửi request. Chỉ tự gửi lại khi lỗi `retryable` VÀ request an toàn để lặp
   * (GET, hoặc có Idempotency-Key).
   */
  async request(method, path, { json, form, idempotencyKey, auth = true } = {}) {
    const headers = { accept: "application/json" };
    if (auth) headers.authorization = `Bearer ${this.apiKey}`;
    if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
    let body;
    if (json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(json);
    } else if (form) {
      body = form;
    }
    const safeToRetry = method === "GET" || Boolean(idempotencyKey);
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await this.fetch(this.url(path), { method, headers, body });
      } catch (err) {
        if (safeToRetry && attempt < this.maxRetries) {
          await sleep(1000 * 2 ** attempt);
          continue;
        }
        throw err;
      }
      if (res.status === 204) return undefined;
      const text = await res.text();
      const data = text ? JSON.parse(text) : undefined;
      if (res.ok) return data;
      const err = new SacNetError(res.status, data);
      if (err.actionUrl) err.actionUrl = this.url(err.actionUrl);
      if (err.retryable && safeToRetry && attempt < this.maxRetries) {
        await sleep(1000 * (err.retryAfter ?? 2 ** attempt));
        continue;
      }
      throw err;
    }
  }

  // ------------------------------------------------------------------ ảnh

  /** Tạo ảnh. `input`: { prompt, width?, height?, count?, seed?, negative? }. */
  async generate(input, { idempotencyKey = randomUUID() } = {}) {
    const { job } = await this.request("POST", "/api/jobs/gen", { json: input, idempotencyKey });
    return job;
  }

  /** Sửa ảnh từ `imageUrl` (https công khai) hoặc `file` (đường dẫn trên máy). */
  async edit({ prompt, imageUrl, file, seed }, { idempotencyKey = randomUUID() } = {}) {
    if (Boolean(imageUrl) === Boolean(file)) throw new Error("Cần đúng một trong hai: imageUrl hoặc file.");
    if (imageUrl) {
      const { job } = await this.request("POST", "/api/jobs/edit", {
        json: { imageUrl, prompt, ...(seed !== undefined ? { seed } : {}) },
        idempotencyKey,
      });
      return job;
    }
    const form = new FormData();
    form.set("prompt", prompt);
    if (seed !== undefined) form.set("seed", String(seed));
    form.set("image", await openAsBlob(file), basename(file));
    const { job } = await this.request("POST", "/api/jobs/edit", { form, idempotencyKey });
    return job;
  }

  async getJob(id) {
    return (await this.request("GET", `/api/jobs/${id}`)).job;
  }

  async cancelJob(id) {
    return (await this.request("POST", `/api/jobs/${id}/cancel`)).job;
  }

  /** Chờ job ảnh xong (hoặc lỗi/huỷ). */
  async waitJob(id, { intervalMs = 1500, timeoutMs = 10 * 60_000, onUpdate } = {}) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const job = await this.getJob(id);
      onUpdate?.(job);
      if (TERMINAL.has(job.status)) return job;
      if (Date.now() > deadline) throw new Error(`Job ${id} chưa xong sau ${Math.round(timeoutMs / 1000)} giây.`);
      await sleep(intervalMs);
    }
  }

  /** Tải một tệp kết quả (`downloadUrl` có chữ ký, không cần key) về `dest`. */
  async download(downloadUrl, dest) {
    const res = await this.fetch(this.url(downloadUrl));
    if (!res.ok) throw new SacNetError(res.status, await res.json().catch(() => undefined));
    await writeFile(dest, Buffer.from(await res.arrayBuffer()));
    return dest;
  }

  async share(jobId, index = 0) {
    return (await this.request("POST", `/api/jobs/${jobId}/files/${index}/share`)).share;
  }

  // ------------------------------------------------------------------ render

  async uploadScene(file) {
    const form = new FormData();
    form.set("file", await openAsBlob(file), basename(file));
    return (await this.request("POST", "/api/render/scenes", { form })).scene;
  }

  /** Ước tính cho mọi cấu hình card. `params`: RenderParams (xem OpenAPI). */
  async estimate(sceneId, params) {
    return this.request("POST", "/api/render/estimate", { json: { sceneId, params } });
  }

  async render(sceneId, tier, params, { idempotencyKey = randomUUID() } = {}) {
    const { job } = await this.request("POST", "/api/render/jobs", {
      json: { sceneId, tier, params },
      idempotencyKey,
    });
    return job;
  }

  async getRender(id) {
    return (await this.request("GET", `/api/render/jobs/${id}`)).job;
  }

  async waitRender(id, { intervalMs = 5000, timeoutMs = 12 * 3_600_000, onUpdate } = {}) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const job = await this.getRender(id);
      onUpdate?.(job);
      if (TERMINAL.has(job.status)) return job;
      if (Date.now() > deadline) throw new Error(`Render ${id} chưa xong.`);
      await sleep(intervalMs);
    }
  }

  // ------------------------------------------------------------------ tài khoản

  async quota() {
    return this.request("GET", "/api/me/quota");
  }
}
