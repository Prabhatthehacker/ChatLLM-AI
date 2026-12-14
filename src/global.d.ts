export {};

declare global {
type DevMode = "Auto" | "Chat" | "Code" | "Image" | "Slides" | "Docs";
interface DevMcpConfig { name: string; command: string; args?: string[]; env?: Record<string, string>; [key: string]: unknown }
interface DevMcpStatus { name: string; connected?: boolean; status?: string; detail?: string; [key: string]: unknown }
interface DevTask { id: string; clientTaskId?: string; conversationId?: string; kind?: "gemini" | "codex" | "drawable"; status?: string; state?: string; mode?: DevMode; prompt?: string; progress?: string; detail?: string; output?: string; content?: string; error?: string; imageId?: string; events?: Array<{ time: number; text: string }>; [key: string]: unknown }
interface DevSettings { gemini: { model: "gemini-2.5-flash-lite"; hasApiKey: boolean; apiKey?: string }; workspace: string; mcpServers: DevMcpConfig[] }
interface Window {
  devAI: {
    getSettings(): Promise<DevSettings>;
    saveSettings(settings: Partial<DevSettings>): Promise<DevSettings>;
    clearGeminiKey(): Promise<DevSettings>;
    transcribeVoice(request: { mimeType: string; audioBase64: string }): Promise<{ transcript: string }>;
    chooseWorkspace(): Promise<string | null>;
    listFiles(folder?: string): Promise<{ name: string; directory: boolean; path: string }[]>;
    readFile(path: string): Promise<string>;
    writeFile(path: string, content: string): Promise<boolean>;
    saveArtifact(name: string, content: string): Promise<string | null>;
    saveImage(imageId: string): Promise<string | null>;
    getImage(imageId: string): Promise<string>;
    connectMcp(name: string): Promise<DevMcpStatus>;
    disconnectMcp(name: string): Promise<boolean>;
    getMcpStatus(): Promise<DevMcpStatus[]>;
    onMcpChanged(callback: (status: DevMcpStatus[]) => void): () => void;
    submitTask(request: { prompt: string; mode: DevMode; clientTaskId: string; conversationId: string; messages: { role: string; content: string }[] }): Promise<string>;
    getTasks(): Promise<DevTask[]>;
    cancelTask(id: string): Promise<boolean>;
    onTaskChanged(callback: (task: DevTask) => void): () => void;
    localModelStatus(): Promise<{ state: "missing" | "starting" | "downloading" | "ready" | "error"; model: string; progress: string; detail: string }>;
    ensureLocalModel(): Promise<{ state: "missing" | "starting" | "downloading" | "ready" | "error"; model: string; progress: string; detail: string }>;
    onLocalModelChanged(callback: (status: { state: "missing" | "starting" | "downloading" | "ready" | "error"; model: string; progress: string; detail: string }) => void): () => void;
  };
}
}
