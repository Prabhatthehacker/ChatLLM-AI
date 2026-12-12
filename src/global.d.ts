interface Window {
  chatllm: {
    getKeys: () => Promise<{ chat: boolean; secureStorage: boolean }>;
    setKey: (key: string) => Promise<void>;
    pickFiles: () => Promise<{ name: string; content: string }[]>;
    pickWorkspace: () => Promise<{ name: string; path: string } | null>;
    send: (request: { id: string; baseUrl: string; model: string; messages: { role: string; content: string }[] }) => Promise<{ ok: boolean; stopped?: boolean }>;
    runDev: (request: { id: string; prompt: string; baseUrl: string; writable: boolean; threadId?: string }) => Promise<{ ok: boolean }>;
    stopDev: (id: string) => Promise<void>;
    clearDevData: () => Promise<void>;
    prepareImagePrompt: (request: { prompt: string; baseUrl: string; textModel: string }) => Promise<{ ok: boolean; prompt: string }>;
    saveImage: (dataUrl: string) => Promise<{ saved: boolean; path?: string }>;
    stop: (id: string) => Promise<void>;
    onChunk: (callback: (id: string, text: string) => void) => () => void;
    onDevEvent: (callback: (event: { id: string; type: "thread" | "activity" | "text" | "error" | "done"; value?: string }) => void) => () => void;
  };
}
