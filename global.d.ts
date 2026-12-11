interface Window {
  chatllm: {
    getKeys: () => Promise<{ chat: boolean; image: boolean; secureStorage: boolean }>;
    setKey: (kind: "chat" | "image", key: string) => Promise<void>;
    pickFiles: () => Promise<{ name: string; content: string }[]>;
    send: (request: { id: string; baseUrl: string; model: string; messages: { role: string; content: string }[] }) => Promise<{ ok: boolean; stopped?: boolean }>;
    generateImage: (request: { id: string; prompt: string; baseUrl: string; textModel: string; imageModel: string }) => Promise<{ ok: boolean }>;
    saveImage: (dataUrl: string) => Promise<{ saved: boolean; path?: string }>;
    stop: (id: string) => Promise<void>;
    onChunk: (callback: (id: string, text: string) => void) => () => void;
    onImageBrief: (callback: (id: string, text: string) => void) => () => void;
    onImageResult: (callback: (id: string, base64: string) => void) => () => void;
  };
}
