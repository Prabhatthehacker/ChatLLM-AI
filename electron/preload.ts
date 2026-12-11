import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("chatllm", {
  getKeys: () => ipcRenderer.invoke("settings:get-keys"),
  setKey: (key: string) => ipcRenderer.invoke("settings:set-key", key),
  pickFiles: () => ipcRenderer.invoke("files:pick"),
  send: (request: { id: string; baseUrl: string; model: string; messages: { role: string; content: string }[] }) => ipcRenderer.invoke("chat:send", request),
  prepareImagePrompt: (request: { prompt: string; baseUrl: string; textModel: string }) => ipcRenderer.invoke("image:prepare", request),
  saveImage: (dataUrl: string) => ipcRenderer.invoke("image:save", dataUrl),
  stop: (id: string) => ipcRenderer.invoke("chat:stop", id),
  onChunk: (callback: (id: string, text: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, id: string, text: string) => callback(id, text);
    ipcRenderer.on("chat:chunk", listener);
    return () => ipcRenderer.removeListener("chat:chunk", listener);
  },
});
