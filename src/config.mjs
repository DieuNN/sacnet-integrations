// Cấu hình CLI: ~/.config/sacnet/config.json (quyền 600). Biến môi trường thắng.

import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULT_BASE_URL } from "./client.mjs";

export function configPath(env = process.env) {
  const base = env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "sacnet", "config.json");
}

export async function loadConfig(env = process.env) {
  let file = {};
  try {
    file = JSON.parse(await readFile(configPath(env), "utf8"));
  } catch {
    file = {};
  }
  return {
    apiKey: env.SACNET_API_KEY || file.apiKey || "",
    baseUrl: env.SACNET_BASE_URL || file.baseUrl || DEFAULT_BASE_URL,
  };
}

export async function saveConfig(values, env = process.env) {
  const path = configPath(env);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(values, null, 2)}\n`, { mode: 0o600 });
  await chmod(path, 0o600);
  return path;
}

export async function clearConfig(env = process.env) {
  await rm(configPath(env), { force: true });
}
