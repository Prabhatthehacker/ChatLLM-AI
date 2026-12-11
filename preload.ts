import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("chatllm", {
  getKeys: () => ipcRenderer.invoke("settings:get-keys"),
  setKey: (kind: "chat" | "image", key: string) => ipcRenderer.invoke("settings:set-key", kind, key),
  pickFiles: () => ipcRenderer.invoke("files:pick"),
  send: (request: { id: string; baseUrl: string; model: string; messages: { role: string; content: string }[] }) => ipcRenderer.invoke("chat:send", request),
  generateImage: (request: { id: string; prompt: string; baseUrl: string; textModel: string; imageModel: string }) => ipcRenderer.invoke("image:generate", request),
  saveImage: (dataUrl: string) => ipcRenderer.invoke("image:save", dataUrl),
  stop: (id: string) => ipcRenderer.invoke("chat:stop", id),
  onChunk: (callback: (id: string, text: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, id: string, text: string) => callback(id, text);
    ipcRenderer.on("chat:chunk", listener);
    return () => ipcRenderer.removeListener("chat:chunk", listener);
  },
  onImageBrief: (callback: (id: string, text: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, id: string, text: string) => callback(id, text);
    ipcRenderer.on("image:brief", listener);
    return () => ipcRenderer.removeListener("image:brief", listener);
  },
  onImageResult: (callback: (id: string, base64: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, id: string, image: string) => callback(id, image);
    ipcRenderer.on("image:result", listener);
    return () => ipcRenderer.removeListener("image:result", listener);
  }
});
