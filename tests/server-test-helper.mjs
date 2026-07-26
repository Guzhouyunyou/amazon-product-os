import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function request(baseUrl, pathName, options = {}) {
  const response = await fetch(`${baseUrl}${pathName}`, {
    headers: { "content-type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const raw = await response.text();
  const body = raw ? JSON.parse(raw) : {};
  return { response, body };
}

export async function startTestServer(prefix = "amazon-product-os-core-") {
  const tempDir = await mkdtemp(path.join(tmpdir(), prefix));
  const databasePath = path.join(tempDir, "test.sqlite");
  const port = 20100 + Math.floor(Math.random() * 1500);
  const baseUrl = `http://127.0.0.1:${port}`;
  const processHandle = spawn(process.execPath, ["server/server.mjs"], {
    cwd: rootDir,
    env: { ...process.env, AMAZON_PRODUCT_OS_DB_PATH: databasePath, PORT: String(port), KEYWORD_CLASSIFIER_PROVIDER: "mock" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  processHandle.stdout.on("data", (chunk) => { output += String(chunk); });
  processHandle.stderr.on("data", (chunk) => { output += String(chunk); });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (processHandle.exitCode !== null) throw new Error(`测试服务提前退出：\n${output}`);
    try {
      const response = await fetch(`${baseUrl}/api/bootstrap`);
      if (response.ok) return { baseUrl, databasePath, processHandle, tempDir, output: () => output };
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`测试服务未启动：\n${output}`);
}

export async function stopTestServer(handle) {
  if (handle.processHandle.exitCode === null) {
    handle.processHandle.kill();
    await once(handle.processHandle, "exit");
  }
  await rm(handle.tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
