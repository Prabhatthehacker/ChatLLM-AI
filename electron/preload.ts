import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("chatllm", {
  getKeys: () => ipcRenderer.invoke("settings:get-keys"),
  setKey: (key: string) => ipcRenderer.invoke("settings:set-key", key),
  pickFiles: () => ipcRenderer.invoke("files:pick"),
  pickWorkspace: () => ipcRenderer.invoke("dev:pick-workspace"),
  send: (request: { id: string; baseUrl: string; model: string; messages: { role: string; content: string }[] }) => ipcRenderer.invoke("chat:send", request),
  runDev: (request: { id: string; prompt: string; baseUrl: string; writable: boolean; threadId?: string }) => ipcRenderer.invoke("dev:run", request),
  stopDev: (id: string) => ipcRenderer.invoke("dev:stop", id),
  clearDevData: () => ipcRenderer.invoke("dev:clear-data"),
  prepareImagePrompt: (request: { prompt: string; baseUrl: string; textModel: string }) => ipcRenderer.invoke("image:prepare", request),
  saveImage: (dataUrl: string) => ipcRenderer.invoke("image:save", dataUrl),
  stop: (id: string) => ipcRenderer.invoke("chat:stop", id),
  onChunk: (callback: (id: string, text: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, id: string, text: string) => callback(id, text);
    ipcRenderer.on("chat:chunk", listener);
    return () => ipcRenderer.removeListener("chat:chunk", listener);
  },
  onDevEvent: (callback: (event: { id: string; type: "thread" | "activity" | "text" | "error" | "done"; value?: string }) => void) => {
    const channels = [
      ["dev:thread", "thread"], ["dev:activity", "activity"], ["dev:chunk", "text"],
      ["dev:error", "error"], ["dev:done", "done"],
    ] as const;
    const listeners = channels.map(([channel, type]) => {
      const listener = (_event: Electron.IpcRendererEvent, id: string, value?: string) => callback({ id, type, value });
      ipcRenderer.on(channel, listener);
      return [channel, listener] as const;
    });
    return () => { for (const [channel, listener] of listeners) ipcRenderer.removeListener(channel, listener); };
  },
});
