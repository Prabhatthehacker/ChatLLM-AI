import { app, BrowserWindow, dialog, ipcMain, safeStorage } from "electron";
import { readFile, writeFile, mkdir, realpath, rm, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startGeminiResponsesProxy } from "./gemini-responses-proxy.js";

const here = path.dirname(fileURLToPath(import.meta.url));
let win: BrowserWindow | null = null;
const controllers = new Map<string, AbortController>();
const devProcesses = new Map<string, ReturnType<typeof spawn>>();
let selectedWorkspace: string | null = null;
const keyPath = (kind = "chat") => path.join(app.getPath("userData"), `${kind}-api-key.bin`);
const decryptKey = async (kind = "chat") => {
  if (!safeStorage.isEncryptionAvailable()) return "";
  try { return safeStorage.decryptString(await readFile(keyPath(kind))); } catch { return ""; }
};
const saveKey = async (kind: string, key: string) => {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Secure local key storage is not available on this device.");
  await mkdir(app.getPath("userData"), { recursive: true });
  await writeFile(keyPath(kind), safeStorage.encryptString(key), { mode: 0o600 });
};

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 960, minWidth: 920, minHeight: 640,
    backgroundColor: "#101113", title: "ChatLLM AI",
    webPreferences: { preload: path.join(here, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  if (process.env.VITE_DEV_SERVER_URL) void win.loadURL(process.env.VITE_DEV_SERVER_URL);
  else void win.loadFile(path.join(here, "../dist/index.html"));
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("before-quit", () => {
  for (const controller of controllers.values()) controller.abort();
  for (const child of devProcesses.values()) child.kill();
  devProcesses.clear();
});

ipcMain.handle("settings:get-keys", async () => ({ chat: Boolean(await decryptKey("chat")), secureStorage: safeStorage.isEncryptionAvailable() }));
ipcMain.handle("settings:set-key", async (_event, key: string) => saveKey("chat", key));
ipcMain.handle("files:pick", async () => {
  const result = await dialog.showOpenDialog({ properties: ["openFile", "multiSelections"], filters: [{ name: "Text and code", extensions: ["txt", "md", "json", "ts", "tsx", "js", "jsx", "py", "html", "css", "yml", "yaml", "toml", "rs", "go", "java", "c", "cpp", "h", "sh"] }] });
  if (result.canceled) return [];
  const files = await Promise.all(result.filePaths.map(async file => ({ name: path.basename(file), content: (await readFile(file, "utf8")).slice(0, 50000) })));
  return files;
});
ipcMain.handle("dev:pick-workspace", async () => {
  const result = await dialog.showOpenDialog({ properties: ["openDirectory"] });
  if (result.canceled || !result.filePaths[0]) return null;
  const candidate = await realpath(result.filePaths[0]);
  const details = await stat(candidate);
  if (!details.isDirectory()) throw new Error("Choose a project folder, not a file.");
  selectedWorkspace = candidate;
  return { name: path.basename(candidate), path: candidate };
});
ipcMain.handle("dev:run", async (event, request: { id: string; prompt: string; baseUrl: string; writable: boolean; threadId?: string }) => {
  if (!request || typeof request.id !== "string" || !/^[a-zA-Z0-9_-]{1,120}$/.test(request.id)) throw new Error("Invalid Dev AI request ID.");
  if (typeof request.prompt !== "string" || !request.prompt.trim() || request.prompt.length > 100_000) throw new Error("Enter a prompt under 100,000 characters.");
  if (devProcesses.has(request.id)) throw new Error("This Dev AI request is already running.");
  if (!selectedWorkspace) throw new Error("Choose a project folder before asking Dev AI to work on code.");
  const apiKey = await decryptKey("chat");
  if (!apiKey) throw new Error("Add your Gemini API key in Settings before using Dev AI.");
  const baseUrl = request.baseUrl.trim().replace(/\/+$/, "");
  let providerUrl: URL;
  try { providerUrl = new URL(baseUrl); } catch { throw new Error("Set a valid Gemini API endpoint in Settings."); }
  if (providerUrl.protocol !== "https:" || providerUrl.hostname !== "generativelanguage.googleapis.com") {
    throw new Error("Dev AI uses Gemini 2.5 Flash through Google's Gemini API endpoint.");
  }
  const codexName = process.platform === "win32" ? "codex.exe" : "codex";
  const packagedBinary = path.join(process.resourcesPath, "codex", codexName);
  const developmentBinary = path.resolve(here, "../build-resources/codex", codexName);
  const binary = app.isPackaged ? packagedBinary : developmentBinary;
  if (!existsSync(binary)) throw new Error("The Codex runtime is not built yet. Run `npm run build:codex` before starting Dev AI.");

  let localToken = randomBytes(32).toString("base64url");
  const proxy = await startGeminiResponsesProxy({
    getApiKey: () => decryptKey("chat"),
    getBaseUrl: () => baseUrl,
    getModel: () => "gemini-2.5-flash",
    localToken,
  });
  const codexHome = path.join(app.getPath("userData"), "codex");
  await mkdir(codexHome, { recursive: true });
  const config: Array<[string, string | boolean]> = [
    ["model", "gemini-2.5-flash"],
    ["model_provider", "gemini"],
    ["model_providers.gemini.name", "Gemini 2.5 Flash"],
    ["model_providers.gemini.base_url", proxy.baseUrl],
    ["model_providers.gemini.env_key", "DEVAI_LOCAL_TOKEN"],
    ["model_providers.gemini.wire_api", "responses"],
    ["approval_policy", "never"],
    ["sandbox_workspace_write.network_access", false],
  ];
  const args = [
    "exec", "--experimental-json", "--cd", selectedWorkspace, "--skip-git-repo-check",
    "--sandbox", request.writable ? "workspace-write" : "read-only",
    ...config.flatMap(([key, value]) => ["--config", `${key}=${typeof value === "string" ? JSON.stringify(value) : String(value)}`]),
  ];
  if (request.threadId && /^[a-zA-Z0-9_-]{1,160}$/.test(request.threadId)) args.push("resume", request.threadId);

  const inheritedEnvironment = ["PATH", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR", "SystemRoot", "WINDIR", "SystemDrive", "HOMEDRIVE", "HOMEPATH", "USERNAME", "USER", "LOGNAME", "LANG", "LC_ALL", "TERM", "COMSPEC"];
  const childEnv: NodeJS.ProcessEnv = { CODEX_HOME: codexHome, DEVAI_LOCAL_TOKEN: localToken };
  for (const key of inheritedEnvironment) if (process.env[key]) childEnv[key] = process.env[key];
  const child = spawn(binary, args, { cwd: selectedWorkspace, env: childEnv, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  devProcesses.set(request.id, child);
  let pending = "";
  let stderr = "";
  const send = (channel: string, ...payload: unknown[]) => {
    if (!event.sender.isDestroyed()) event.sender.send(channel, request.id, ...payload);
  };
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    pending += chunk;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? "";
    for (const line of lines) {
      let message: Record<string, unknown>;
      try { message = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
      if (message.type === "thread.started" && typeof message.thread_id === "string") send("dev:thread", message.thread_id);
      if (message.type === "turn.started") send("dev:activity", "Codex is working in the selected project…");
      const item = message.item && typeof message.item === "object" ? message.item as Record<string, unknown> : {};
      if (message.type === "item.started" && item.type === "command_execution") send("dev:activity", "Codex is running a command inside the selected project.");
      if (message.type === "item.completed" && item.type === "file_change" && Array.isArray(item.changes)) send("dev:activity", `Codex reported ${item.changes.length} project file change(s).`);
      if (message.type === "item.completed" && item.type === "agent_message" && typeof item.text === "string") send("dev:chunk", item.text);
      if (message.type === "turn.failed") {
        const details = (message.error && typeof message.error === "object" ? (message.error as Record<string, unknown>).message : "Codex turn failed.");
        send("dev:error", String(details ?? "Codex turn failed.").replaceAll(apiKey, "[redacted]").replaceAll(localToken, "[redacted]"));
      }
      if (message.type === "error") send("dev:error", typeof message.message === "string" ? message.message.replaceAll(apiKey, "[redacted]").replaceAll(localToken, "[redacted]") : "Codex reported an error.");
    }
  });
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-8000); });

  try {
    child.stdin?.end(request.prompt);
    const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code, signal) => resolve({ code, signal }));
    });
    if (pending.trim()) {
      try {
        const message = JSON.parse(pending) as Record<string, unknown>;
        const item = message.item && typeof message.item === "object" ? message.item as Record<string, unknown> : {};
        if (message.type === "item.completed" && item.type === "agent_message" && typeof item.text === "string") send("dev:chunk", item.text);
      } catch { /* Ignore a final incomplete JSONL line. */ }
    }
    if (result.code !== 0) {
      const safeError = stderr.replaceAll(apiKey, "[redacted]").replaceAll(localToken, "[redacted]").trim().slice(-1200);
      throw new Error(safeError || `Codex stopped with ${result.signal ?? `exit code ${result.code ?? "unknown"}`}.`);
    }
    send("dev:done");
    return { ok: true };
  } finally {
    devProcesses.delete(request.id);
    localToken = "";
    await proxy.close();
  }
});
ipcMain.handle("dev:stop", (_event, id: string) => { devProcesses.get(id)?.kill(); devProcesses.delete(id); });
ipcMain.handle("dev:clear-data", async () => {
  const children = [...devProcesses.values()];
  for (const child of children) child.kill();
  await Promise.all(children.map(child => new Promise<void>(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    const timeout = setTimeout(resolve, 5000);
    child.once("close", () => { clearTimeout(timeout); resolve(); });
  })));
  await rm(path.join(app.getPath("userData"), "codex"), { recursive: true, force: true });
});
ipcMain.handle("chat:stop", (_event, id: string) => { controllers.get(id)?.abort(); controllers.delete(id); });
ipcMain.handle("chat:send", async (event, request: { id: string; baseUrl: string; model: string; messages: { role: string; content: string }[] }) => {
  const secret = await decryptKey("chat");
  if (!secret) throw new Error("Add an API key in Settings before sending a message.");
  const baseUrl = request.baseUrl.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(baseUrl)) throw new Error("API endpoint must start with http:// or https://.");
  const controller = new AbortController();
  controllers.set(request.id, controller);
  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST", signal: controller.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ model: request.model, messages: request.messages, stream: true })
    });
    if (!response.ok) throw new Error(`Provider error ${response.status}: ${(await response.text()).slice(0, 1000)}`);
    if (!response.body) throw new Error("The provider returned an empty response.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split("\n"); pending = lines.pop() ?? "";
      for (const line of lines) {
        const data = line.trim().replace(/^data:\s*/, "");
        if (!data || data === "[DONE]") continue;
        try {
          const token = JSON.parse(data)?.choices?.[0]?.delta?.content;
          if (typeof token === "string") event.sender.send("chat:chunk", request.id, token);
        } catch { /* Ignore non-JSON keepalive lines. */ }
      }
      if (done) break;
    }
    return { ok: true };
  } catch (error) {
    if ((error as Error).name === "AbortError") return { ok: false, stopped: true };
    throw error;
  } finally { controllers.delete(request.id); }
});

ipcMain.handle("image:prepare", async (_event, request: { prompt: string; baseUrl: string; textModel: string }) => {
  const chatKey = await decryptKey("chat");
  if (!chatKey) throw new Error("Add your Gemini API key in Settings before creating an image.");
  const baseUrl = request.baseUrl.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(baseUrl)) throw new Error("Chat API endpoint must start with http:// or https://.");
  const briefResponse = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${chatKey}` },
    body: JSON.stringify({ model: request.textModel, temperature: 0.4, messages: [
      { role: "system", content: "Turn the user's request into a vivid, concise image-generation prompt for Drawable. Describe only the requested image. Preserve the subject, mood, style, composition, and any text requested. Do not add commentary or explanations." },
      { role: "user", content: request.prompt }
    ] })
  });
  if (!briefResponse.ok) throw new Error(`Could not prepare the image prompt (${briefResponse.status}): ${(await briefResponse.text()).slice(0, 600)}`);
  const brief = (await briefResponse.json() as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content?.trim();
  if (!brief) throw new Error("Gemini returned an empty image prompt.");
  return { ok: true, prompt: brief };
});

ipcMain.handle("image:save", async (_event, dataUrl: string) => {
  const result = await dialog.showSaveDialog({ defaultPath: `chatllm-image-${Date.now()}.png`, filters: [{ name: "PNG image", extensions: ["png"] }] });
  if (result.canceled || !result.filePath) return { saved: false };
  const encoded = dataUrl.replace(/^data:image\/png;base64,/, "");
  await writeFile(result.filePath, Buffer.from(encoded, "base64"));
  return { saved: true, path: result.filePath };
});
