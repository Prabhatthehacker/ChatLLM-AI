import { app, BrowserWindow, dialog, ipcMain, safeStorage } from "electron";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
let win: BrowserWindow | null = null;
const controllers = new Map<string, AbortController>();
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

ipcMain.handle("settings:get-keys", async () => ({ chat: Boolean(await decryptKey("chat")), image: Boolean(await decryptKey("image")), secureStorage: safeStorage.isEncryptionAvailable() }));
ipcMain.handle("settings:set-key", async (_event, kind: "chat" | "image", key: string) => saveKey(kind, key));
ipcMain.handle("files:pick", async () => {
  const result = await dialog.showOpenDialog({ properties: ["openFile", "multiSelections"], filters: [{ name: "Text and code", extensions: ["txt", "md", "json", "ts", "tsx", "js", "jsx", "py", "html", "css", "yml", "yaml", "toml", "rs", "go", "java", "c", "cpp", "h", "sh"] }] });
  if (result.canceled) return [];
  const files = await Promise.all(result.filePaths.map(async file => ({ name: path.basename(file), content: (await readFile(file, "utf8")).slice(0, 50000) })));
  return files;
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

ipcMain.handle("image:generate", async (event, request: { id: string; prompt: string; baseUrl: string; textModel: string; imageModel: string }) => {
  const chatKey = await decryptKey("chat");
  const imageKey = await decryptKey("image");
  if (!chatKey) throw new Error("Add your GPT Astra key under Settings → Chat model API key first.");
  if (!imageKey) throw new Error("Add a Pollinations API key under Settings → Drawable image API key.");
  const baseUrl = request.baseUrl.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(baseUrl)) throw new Error("Chat API endpoint must start with http:// or https://.");
  const briefResponse = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${chatKey}` },
    body: JSON.stringify({ model: request.textModel, temperature: 0.4, messages: [
      { role: "system", content: "Turn the user's request into a vivid, concise image-generation prompt. Describe only the requested image. Preserve the subject, mood, style, composition, and any text the user asked to include. Do not add commentary or explanations." },
      { role: "user", content: request.prompt }
    ] })
  });
  if (!briefResponse.ok) throw new Error(`Could not prepare the image brief (${briefResponse.status}): ${(await briefResponse.text()).slice(0, 600)}`);
  const brief = (await briefResponse.json() as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content?.trim();
  if (!brief) throw new Error("The chat model returned an empty image brief.");
  event.sender.send("image:brief", request.id, brief);
  const imageUrl = new URL(`https://gen.pollinations.ai/image/${encodeURIComponent(brief)}`);
  imageUrl.searchParams.set("model", request.imageModel || "openai/gpt-image-2.5-flare");
  imageUrl.searchParams.set("width", "1024"); imageUrl.searchParams.set("height", "1024");
  imageUrl.searchParams.set("safe", "true"); imageUrl.searchParams.set("nologo", "true");
  const imageResponse = await fetch(imageUrl, { headers: { Authorization: `Bearer ${imageKey}` } });
  if (!imageResponse.ok) throw new Error(`Image API error ${imageResponse.status}: ${(await imageResponse.text()).slice(0, 700)}`);
  const mime = imageResponse.headers.get("content-type") || "image/png";
  if (!mime.startsWith("image/")) throw new Error("The image provider returned an invalid image response.");
  const image = Buffer.from(await imageResponse.arrayBuffer()).toString("base64");
  event.sender.send("image:result", request.id, image);
  return { ok: true };
});

ipcMain.handle("image:save", async (_event, dataUrl: string) => {
  const result = await dialog.showSaveDialog({ defaultPath: `chatllm-image-${Date.now()}.png`, filters: [{ name: "PNG image", extensions: ["png"] }] });
  if (result.canceled || !result.filePath) return { saved: false };
  const encoded = dataUrl.replace(/^data:image\/png;base64,/, "");
  await writeFile(result.filePath, Buffer.from(encoded, "base64"));
  return { saved: true, path: result.filePath };
});
