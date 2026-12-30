// SDK tối giản cho API Sắc Nét (không phụ thuộc gói ngoài, Node >= 20).
// Hợp đồng API: https://sacnet.vn/openapi.json

import { randomUUID } from "node:crypto";
import { createWriteStream, openAsBlob } from "node:fs";
import { rename, rm, stat, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { readPart } from "./project-pack.mjs";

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

const VIDEO_TERMINAL = new Set(["done", "failed", "canceled"]);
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

  /**
   * Tạo ảnh và trả đủ phản hồi `{ job, billing, credits }`.
   * `input`: { prompt, width?, height?, count?, negative?, billing? }.
   * `billing: "credit"` chỉ dùng khi khách có giờ đã mua nhưng chưa kích hoạt và chọn trả
   * lượt này bằng Ví credit; giờ đang chạy luôn thắng.
   */
  async generateWithBilling(input, { idempotencyKey = randomUUID() } = {}) {
    return this.request("POST", "/api/jobs/gen", { json: input, idempotencyKey });
  }

  /** Tạo ảnh và trả về job (giữ tương thích cũ). */
  async generate(input, opts) {
    return (await this.generateWithBilling(input, opts)).job;
  }

  /** Số dư Ví credit dùng chung: `{ credits }`. */
  async creditsBalance() {
    return this.request("GET", "/api/credits/balance");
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

  // ------------------------------------------------------------------ video vẽ bằng code (thử kín)

  /** Tải gói project (.tar.gz) lên theo từng phần, phần nào hỏng thì gửi lại phần đó. Trả `uploadToken`. */
  async uploadVideoPackage(file, { onProgress, concurrency = 3, retries = 6, retryMs = 1000 } = {}) {
    const total = (await stat(file)).size;
    const { upload } = await this.request("POST", "/api/video-code/uploads", {
      json: { bytes: total },
      idempotencyKey: randomUUID(),
    });
    const queue = [...upload.parts];
    let sent = 0;
    let failed = false;
    const lane = async () => {
      for (let part = queue.shift(); part && !failed; part = queue.shift()) {
        const body = await readPart(file, (part.partNumber - 1) * upload.partSize, part.size).catch((err) => {
          failed = true;
          throw err;
        });
        for (let attempt = 1; ; attempt++) {
          const status = await this.fetch(part.url, { method: "PUT", body }).then(
            async (res) => {
              await res.arrayBuffer().catch(() => undefined);
              return res.status;
            },
            () => 0,
          );
          if (status >= 200 && status < 300) break;
          // 4xx là link hỏng hoặc hết hạn, gửi lại cũng vậy.
          const permanent = status >= 400 && status < 500 && status !== 408 && status !== 429;
          if (permanent || attempt >= retries) {
            failed = true;
            throw new Error(`Tải project lên không xong (${status ? `HTTP ${status}` : "mất mạng"}). Hãy chạy lại lệnh.`);
          }
          await sleep(retryMs * 2 ** (attempt - 1));
        }
        sent += part.size;
        onProgress?.(sent, total);
      }
    };
    // Đợi mọi luồng dừng hẳn rồi mới báo lỗi: Windows không cho xoá gói khi còn luồng đang đọc.
    const lanes = await Promise.allSettled(Array.from({ length: concurrency }, lane));
    const broken = lanes.find((l) => l.status === "rejected");
    if (broken) throw broken.reason;
    return upload.token;
  }

  /** `input`: { uploadToken, composition, license, entry?, audio?, muted?, seconds? }. Gửi lại cùng token không tạo job thứ hai. */
  async createVideo(input) {
    return (await this.request("POST", "/api/video-code/jobs", { json: input, idempotencyKey: randomUUID() })).job;
  }

  async listVideos() {
    return (await this.request("GET", "/api/video-code/jobs")).jobs;
  }

  async getVideo(id) {
    return (await this.request("GET", `/api/video-code/jobs/${id}`)).job;
  }

  async cancelVideo(id) {
    return (await this.request("POST", `/api/video-code/jobs/${id}/cancel`, { idempotencyKey: randomUUID() })).job;
  }

  /** Chờ video xong. Mất mạng hay máy ngủ một lúc không làm hỏng việc chờ. */
  async waitVideo(id, { intervalMs = 5000, offlineMs = 15 * 60_000, onUpdate } = {}) {
    let failingSince = null;
    for (;;) {
      try {
        const job = await this.getVideo(id);
        failingSince = null;
        onUpdate?.(job);
        if (VIDEO_TERMINAL.has(job.status)) return job;
      } catch (err) {
        if (err instanceof SacNetError && !err.retryable && err.status < 500) throw err;
        failingSince ??= Date.now();
        if (Date.now() - failingSince > offlineMs) throw err;
      }
      await sleep(intervalMs);
    }
  }

  /**
   * Tải MP4 về `dest`, nối tiếp khi đứt, xin link mới mỗi lần thử. Ghi vào file `.part` rồi mới
   * đổi tên nên không bao giờ có file dở mang tên thật. Trả đường dẫn đã lưu.
   */
  async downloadVideo(id, dest, { retries = 6, retryMs = 1000 } = {}) {
    const part = `${dest}.${id.slice(0, 8)}.part`;
    for (let attempt = 1; ; attempt++) {
      const job = await this.getVideo(id);
      if (!job.downloadUrl) throw new Error("Video này không còn để tải.");
      const size = async () => (await stat(part).catch(() => ({ size: 0 }))).size;
      try {
        const have = await size();
        if (have > job.bytes) await rm(part, { force: true });
        else if (have < job.bytes) {
          const res = await this.fetch(job.downloadUrl, have ? { headers: { range: `bytes=${have}-` } } : {});
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
          await pipeline(Readable.fromWeb(res.body), createWriteStream(part, { flags: res.status === 206 ? "a" : "w" }));
        }
        const got = await size();
        if (got !== job.bytes) throw new Error(`mới có ${got}/${job.bytes} byte`);
        break;
      } catch (err) {
        if (["ENOSPC", "EACCES", "EPERM", "EROFS", "ENOENT"].includes(err?.code)) throw err;
        if (attempt >= retries) throw new Error(`Tải video về không xong (${err.message}). Chạy lại: sacnet video status ${id} -o "${dest}"`);
        await sleep(retryMs * 2 ** (attempt - 1));
      }
    }
    try {
      await rename(part, dest);
      return dest;
    } catch (err) {
      // Windows không cho ghi đè file đang mở trong trình phát video.
      if (!["EPERM", "EBUSY", "EACCES"].includes(err?.code)) throw err;
      const other = dest.replace(/(\.[^./\\]*)?$/, `-${id.slice(0, 8)}$1`);
      await rename(part, other);
      return other;
    }
  }

  // ------------------------------------------------------------------ tài khoản

  async quota() {
    return this.request("GET", "/api/me/quota");
  }
}
