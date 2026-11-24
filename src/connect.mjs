// `sacnet connect <app>`: ghi cấu hình MCP cho các ứng dụng AI phổ biến.
//
// Ứng dụng hỗ trợ OAuth (Claude Code, Cursor, VS Code) chỉ cần URL: lần đầu dùng,
// app mở trình duyệt để bạn đăng nhập và bấm Đồng ý. Không có API key nào nằm trong
// tệp cấu hình. Codex và Windsurf đọc key từ biến môi trường SACNET_API_KEY.

import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const SERVER_NAME = "sacnet";
export const APPS = ["claude", "cursor", "vscode", "codex", "windsurf"];

export function mcpUrl(baseUrl) {
  return `${baseUrl.replace(/\/+$/, "")}/mcp`;
}

/** Gộp một server vào tệp JSON cấu hình MCP, giữ nguyên các server khác. */
export function mergeJson(existingText, rootKey, entry) {
  let doc = {};
  if (existingText && existingText.trim()) {
    try {
      doc = JSON.parse(existingText);
    } catch {
      throw new Error("Tệp cấu hình hiện có không phải JSON hợp lệ; sửa tay rồi chạy lại.");
    }
  }
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) doc = {};
  const servers = typeof doc[rootKey] === "object" && doc[rootKey] !== null ? doc[rootKey] : {};
  doc[rootKey] = { ...servers, [SERVER_NAME]: entry };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** Thêm bảng [mcp_servers.sacnet] vào config.toml của Codex nếu chưa có. */
export function appendCodexToml(existingText, url) {
  const text = existingText ?? "";
  if (/^\s*\[mcp_servers\.sacnet\]/m.test(text)) return null;
  const block = `[mcp_servers.${SERVER_NAME}]\nurl = "${url}"\nbearer_token_env_var = "SACNET_API_KEY"\n`;
  return `${text}${text && !text.endsWith("\n") ? "\n" : ""}${text ? "\n" : ""}${block}`;
}

async function readOrEmpty(path) {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

async function writeConfig(path, text) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

function preview(path, text) {
  return { path, preview: text, message: `[dry-run] Sẽ ghi ${path}:\n${text}` };
}

/**
 * @param {string} app
 * @param {{ baseUrl: string, cwd?: string, home?: string, dryRun?: boolean, run?: typeof spawnSync }} opts
 * @returns {Promise<{ message: string, path?: string, command?: string[] }>}
 */
export async function connect(app, { baseUrl, cwd = process.cwd(), home = homedir(), dryRun = false, run = spawnSync }) {
  const url = mcpUrl(baseUrl);
  switch (app) {
    case "claude": {
      const command = ["claude", "mcp", "add", "--transport", "http", "--scope", "user", SERVER_NAME, url];
      if (dryRun) return { command, message: `[dry-run] Sẽ chạy: ${command.join(" ")}` };
      {
        const res = run(command[0], command.slice(1), { stdio: "inherit" });
        if (res.error || res.status !== 0) {
          return { command, message: `Không chạy được lệnh claude. Chạy tay:\n  ${command.join(" ")}` };
        }
      }
      return { command, message: "Đã thêm vào Claude Code. Mở Claude Code, gõ /mcp và chọn sacnet để đăng nhập." };
    }
    case "cursor": {
      const path = join(home, ".cursor", "mcp.json");
      const text = mergeJson(await readOrEmpty(path), "mcpServers", { url });
      if (dryRun) return preview(path, text);
      await writeConfig(path, text);
      return { path, message: `Đã ghi ${path}. Mở Cursor Settings → MCP, bấm Login ở sacnet.` };
    }
    case "vscode": {
      const path = join(cwd, ".vscode", "mcp.json");
      const text = mergeJson(await readOrEmpty(path), "servers", { type: "http", url });
      if (dryRun) return preview(path, text);
      await writeConfig(path, text);
      return { path, message: `Đã ghi ${path}. VS Code sẽ hỏi đăng nhập khi bạn bật server sacnet.` };
    }
    case "codex": {
      const path = join(home, ".codex", "config.toml");
      const next = appendCodexToml(await readOrEmpty(path), url);
      if (next === null) return { path, message: `${path} đã có [mcp_servers.sacnet], không đổi gì.` };
      if (dryRun) return preview(path, next);
      await writeConfig(path, next);
      return { path, message: `Đã ghi ${path}. Đặt biến môi trường SACNET_API_KEY=snr_… trước khi mở Codex.` };
    }
    case "windsurf": {
      const path = join(home, ".codeium", "windsurf", "mcp_config.json");
      const text = mergeJson(await readOrEmpty(path), "mcpServers", {
        serverUrl: url,
        headers: { Authorization: "Bearer ${env:SACNET_API_KEY}" },
      });
      if (dryRun) return preview(path, text);
      await writeConfig(path, text);
      return { path, message: `Đã ghi ${path}. Đặt biến môi trường SACNET_API_KEY=snr_… rồi khởi động lại Windsurf.` };
    }
    default:
      throw new Error(`Chưa hỗ trợ "${app}". Chọn một trong: ${APPS.join(", ")}.`);
  }
}
