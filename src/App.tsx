import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, ArrowDown, ArrowLeft, ArrowUp, Check, ChevronDown, ChevronRight, CircleHelp, Clock3, Code2, Download, File, FileCode2, FilePlus2, Folder, FolderOpen, Image as ImageIcon, LoaderCircle, Menu, MessageSquare, MoreHorizontal, Plus, PlugZap, RefreshCw, Save, Settings2, ShieldCheck, Sparkles, Square, Terminal, Trash2, X } from "lucide-react";

type Mode = "Auto" | "Chat" | "Code" | "Image" | "Slides" | "Docs";
type WorkspaceMode = "galaxy-ai" | "dev-ai";
type Message = { role: "user" | "assistant"; content: string; files?: string[]; imageId?: string; imageData?: string; taskId?: string; mode?: Mode; status?: string };
type Conversation = { id: string; title: string; updatedAt: number; space: WorkspaceMode; messages: Message[] };
type LocalSettings = { gemini: { model: "gemini-3.6-flash"; hasApiKey: boolean; apiKey?: string }; workspace: string; mcpServers: McpConfig[] };
type FileEntry = { name: string; directory: boolean; path: string };
type McpConfig = { name: string; command: string; args?: string[]; env?: Record<string, string>; [key: string]: unknown };
type McpStatus = { name: string; connected?: boolean; status?: string; detail?: string; [key: string]: unknown };
type Task = { id: string; clientTaskId?: string; conversationId?: string; kind?: "gemini" | "codex" | "drawable"; status?: string; state?: string; mode?: Mode; prompt?: string; progress?: string; detail?: string; output?: string; content?: string; error?: string; imageId?: string; events?: Array<{ time: number; text: string }>; [key: string]: unknown };
type StoredMessage = Omit<Message, "imageData">;

const CHAT_STORAGE = "dev-ai-conversations-v1";
const APP_MODE_STORAGE = "galaxy-ai-workspace-mode-v1";
const LEGACY_APP_MODE_STORAGE = "chat-llm-workspace-mode-v1";
const readAppMode = (): WorkspaceMode => { const stored = localStorage.getItem(APP_MODE_STORAGE) || localStorage.getItem(LEGACY_APP_MODE_STORAGE); return stored === "dev-ai" ? "dev-ai" : "galaxy-ai"; };
const newConversation = (space: WorkspaceMode): Conversation => ({ id: crypto.randomUUID(), title: "New conversation", updatedAt: Date.now(), space, messages: [] });
const readChats = (): Conversation[] => { try { const saved = JSON.parse(localStorage.getItem(CHAT_STORAGE) || "[]") as Array<Partial<Conversation>>; return Array.isArray(saved) ? saved.map(chat => ({ ...chat, space: chat.space === "dev-ai" ? "dev-ai" : "galaxy-ai" } as Conversation)) : []; } catch { return []; } };
const textFromTask = (task: Task): string => String(task.output ?? task.content ?? "");
const isDone = (status?: string) => ["completed", "complete", "done", "success", "succeeded"].includes((status || "").toLowerCase());
const isFailed = (status?: string) => ["failed", "error", "cancelled", "canceled"].includes((status || "").toLowerCase());
const taskLabel = (task: Task) => task.progress || task.detail || task.status || task.state || "Working…";

export default function App() {
  const [settings, setSettings] = useState<LocalSettings>({ gemini: { model: "gemini-3.6-flash", hasApiKey: false }, workspace: "", mcpServers: [] });
  const [appMode, setAppMode] = useState<WorkspaceMode>(readAppMode);
  const [chats, setChats] = useState<Conversation[]>(readChats);
  const [currentId, setCurrentId] = useState(() => readChats()[0]?.id || "");
  const [mode, setMode] = useState<Mode>("Chat");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [serverDraft, setServerDraft] = useState<McpConfig>({ name: "", command: "", args: [] });
  const [serverArgs, setServerArgs] = useState("");
  const [serverEnv, setServerEnv] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskDrawer, setTaskDrawer] = useState(true);
  const [localModel, setLocalModel] = useState<{ state: "missing" | "starting" | "downloading" | "ready" | "error"; model: string; progress: string; detail: string }>({ state: "missing", model: "Local coding model", progress: "", detail: "" });
  const [mcpStatuses, setMcpStatuses] = useState<McpStatus[]>([]);
  const [activeView, setActiveView] = useState<"chat" | "workspace" | "mcp">("chat");
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [folder, setFolder] = useState("");
  const [selectedFile, setSelectedFile] = useState<FileEntry | null>(null);
  const [fileContent, setFileContent] = useState("");
  const [fileDirty, setFileDirty] = useState(false);
  const [fileLoading, setFileLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [savedArtifact, setSavedArtifact] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const current = chats.find(chat => chat.id === currentId);
  const orderedChats = useMemo(() => [...chats].sort((a, b) => b.updatedAt - a.updatedAt), [chats]);
  const workspaceChats = useMemo(() => orderedChats.filter(chat => chat.space === appMode), [orderedChats, appMode]);
  const devHistoryChats = useMemo(() => appMode === "galaxy-ai" ? orderedChats.filter(chat => chat.space === "dev-ai") : [], [orderedChats, appMode]);
  const viewingDevHistory = appMode === "galaxy-ai" && current?.space === "dev-ai";
  const activeWorkspaceConversationIds = useMemo(() => new Set(workspaceChats.map(chat => chat.id)), [workspaceChats]);
  const activeTasks = useMemo(() => tasks.filter(task => activeWorkspaceConversationIds.has(String(task.conversationId || "")) && !isDone(task.status || task.state) && !isFailed(task.status || task.state)), [tasks, activeWorkspaceConversationIds]);
  const switchWorkspaceMode = (next: WorkspaceMode, conversationId?: string) => {
    const target = conversationId || orderedChats.find(chat => chat.space === next)?.id || "";
    setAppMode(next); setMode(next === "dev-ai" ? "Code" : "Chat"); setActiveView("chat"); setCurrentId(target); setDraft(""); setError("");
  };

  useEffect(() => { localStorage.setItem(CHAT_STORAGE, JSON.stringify(chats.map(chat => ({ ...chat, messages: chat.messages.map(({ imageData: _imageData, ...message }) => message) })))); }, [chats]);
  useEffect(() => { localStorage.setItem(APP_MODE_STORAGE, appMode); }, [appMode]);
  useEffect(() => { void window.devAI.getSettings().then(setSettings).catch(e => setError(`Settings unavailable: ${String(e)}`)); void window.devAI.getTasks().then(setTasks).catch(e => setError(`Could not load task history: ${String(e)}`)); void window.devAI.localModelStatus().then(setLocalModel).catch(e => setError(`Local model status unavailable: ${String(e)}`)); void window.devAI.getMcpStatus().then(setMcpStatuses).catch(e => setError(`MCP status unavailable: ${String(e)}`)); }, []);
  useEffect(() => window.devAI.onTaskChanged(task => setTasks(previous => [...previous.filter(item => item.id !== task.id), task])), []);
  useEffect(() => window.devAI.onLocalModelChanged(setLocalModel), []);
useEffect(() => window.devAI.onMcpChanged(setMcpStatuses), []);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [current?.messages]);
  useEffect(() => {
    const related = tasks.filter(task => task.conversationId === currentId || current?.messages.some(message => message.taskId === task.id || message.taskId === task.clientTaskId));
    if (!related.length || !currentId) return;
    setChats(previous => previous.map(chat => {
      if (chat.id !== currentId) return chat;
      const messages = [...chat.messages];
      related.forEach(task => {
        const i = messages.findIndex(message => message.taskId === task.id || message.taskId === task.clientTaskId);
        if (i < 0) return;
        const content = textFromTask(task) || (task.error ? `Task failed: ${task.error}` : messages[i].content);
        messages[i] = { ...messages[i], content, status: taskLabel(task), imageId: task.imageId || messages[i].imageId };
      });
      return { ...chat, messages, updatedAt: Date.now() };
    }));
  }, [tasks, currentId]);
  useEffect(() => { if (settings.workspace && activeView === "workspace") void loadFiles(""); }, [settings.workspace, activeView]);

  const loadFiles = async (path?: string) => {
    setFileLoading(true); setError("");
    try { const nextPath = path ?? ""; setFolder(nextPath); setFiles(await window.devAI.listFiles(nextPath || undefined)); }
    catch (e) { setError(`Could not browse workspace: ${e instanceof Error ? e.message : String(e)}`); setFiles([]); }
    finally { setFileLoading(false); }
  };
  const createChat = () => { const chat = newConversation(appMode); setChats(previous => [chat, ...previous]); setCurrentId(chat.id); setActiveView("chat"); setDraft(""); setError(""); };
  const patchMessage = (chatId: string, taskId: string, patch: Partial<Message>) => setChats(previous => previous.map(chat => chat.id === chatId ? { ...chat, messages: chat.messages.map(message => message.taskId === taskId ? { ...message, ...patch } : message), updatedAt: Date.now() } : chat));
  const submit = async () => {
    const prompt = draft.trim(); if (!prompt || busy) return;
    if (viewingDevHistory) { setError("Dev AI history is read-only in Galaxy AI. Switch to Dev AI mode to continue this conversation."); return; }
    const routeMode: Mode = appMode === "dev-ai" ? "Code" : mode;
    let chat = current;
    if (!chat) { chat = newConversation(appMode); setChats(previous => [chat!, ...previous]); setCurrentId(chat.id); }
    if (["Chat", "Slides", "Docs"].includes(routeMode) && !settings.gemini.hasApiKey) { setError("Add a Gemini API key in Settings to use Galaxy AI, Slides, or Docs."); setSettingsOpen(true); return; }
    if (routeMode === "Code" && !settings.workspace) { setError("Choose a coding workspace first. Code tasks always use the local agent; they never fall back to cloud."); setActiveView("workspace"); return; }
    const localChat = chat;
    const clientTaskId = crypto.randomUUID();
    const user: Message = { role: "user", content: prompt, mode: routeMode };
    const assistant: Message = { role: "assistant", content: "", taskId: clientTaskId, mode: routeMode, status: "Submitting task…" };
    setChats(previous => previous.map(item => item.id === localChat!.id ? { ...item, title: item.messages.length ? item.title : prompt.slice(0, 46), updatedAt: Date.now(), messages: [...item.messages, user, assistant] } : item));
    setDraft(""); setBusy(true); setError(""); setSavedArtifact("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    try {
      const taskId = await window.devAI.submitTask({ prompt, mode: routeMode, clientTaskId, conversationId: localChat.id, messages: localChat.messages.map(m => ({ role: m.role, content: m.content })) });
      patchMessage(localChat.id, clientTaskId, { taskId, status: "Queued" });
      const snapshot = await window.devAI.getTasks(); setTasks(snapshot);
      const returned = snapshot.find(task => task.id === taskId || task.clientTaskId === clientTaskId);
      if (returned) patchMessage(localChat.id, taskId, { content: textFromTask(returned), status: taskLabel(returned), imageId: returned.imageId });
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      patchMessage(localChat.id, clientTaskId, { content: `Task could not be started: ${detail}`, status: "Error" });
      setError(`Task failed to start. No alternate model was used. ${detail}`);
    } finally { setBusy(false); }
  };
  const cancel = async (task: Task) => { try { const ok = await window.devAI.cancelTask(task.id); if (!ok) setError("The task could not be cancelled."); } catch (e) { setError(`Cancel failed: ${String(e)}`); } };
  const selectWorkspace = async () => {
    try { const workspace = await window.devAI.chooseWorkspace(); if (!workspace) return; const next = await window.devAI.saveSettings({ workspace }); setSettings(next); setActiveView("workspace"); setFolder(""); }
    catch (e) { setError(`Workspace selection failed: ${e instanceof Error ? e.message : String(e)}`); }
  };
  const openFile = async (entry: FileEntry) => {
    if (entry.directory) { await loadFiles(entry.path); return; }
    setFileLoading(true); setError("");
    try { setSelectedFile(entry); setFileContent(await window.devAI.readFile(entry.path)); setFileDirty(false); }
    catch (e) { setError(`Could not read ${entry.name}: ${e instanceof Error ? e.message : String(e)}`); }
    finally { setFileLoading(false); }
  };
  const saveFile = async () => {
    if (!selectedFile || !fileDirty) return;
    if (!window.confirm(`Write changes to ${selectedFile.path}? This will modify the file on disk.`)) return;
    try { const ok = await window.devAI.writeFile(selectedFile.path, fileContent); if (!ok) throw new Error("The main process did not confirm the write."); setFileDirty(false); setError(""); }
    catch (e) { setError(`Write failed: ${e instanceof Error ? e.message : String(e)}`); }
  };
  const saveSettings = async () => {
    setSavingSettings(true); setError("");
    try {
      const patch: Partial<LocalSettings> = { mcpServers: settings.mcpServers };
      if (apiKey.trim()) patch.gemini = { model: "gemini-3.6-flash", hasApiKey: true, apiKey: apiKey.trim() };
      const next = await window.devAI.saveSettings(patch);
      setSettings(next); setApiKey(""); setSettingsOpen(false);
    } catch (e) { setError(`Settings were not saved: ${e instanceof Error ? e.message : String(e)}`); }
    finally { setSavingSettings(false); }
  };
  const addServer = async () => {
    if (!serverDraft.name.trim() || !serverDraft.command.trim()) { setError("MCP server name and stdio command are required."); return; }
    let env: Record<string, string> = {};
    try { if (serverEnv.trim()) env = JSON.parse(serverEnv); if (!env || Array.isArray(env) || typeof env !== "object") throw new Error(); }
    catch { setError("MCP environment variables must be a JSON object."); return; }
    const config: McpConfig = { name: serverDraft.name.trim(), command: serverDraft.command.trim(), args: serverArgs.split(/\s+/).filter(Boolean), env };
    try { const next = await window.devAI.saveSettings({ mcpServers: [...settings.mcpServers.filter(item => item.name !== config.name), config] }); setSettings(next); setServerDraft({ name: "", command: "", args: [] }); setServerArgs(""); setServerEnv(""); setError(""); }
    catch (e) { setError(`Could not save MCP configuration: ${String(e)}`); }
  };
  const connectServer = async (config: McpConfig) => { try { const result = await window.devAI.connectMcp(config.name); setMcpStatuses(previous => [...previous.filter(item => item.name !== result.name), result]); setError(""); } catch (e) { setError(`MCP connection failed: ${e instanceof Error ? e.message : String(e)}. Tool calls require explicit main-process approval.`); } };
  const disconnectServer = async (name: string) => { try { if (!await window.devAI.disconnectMcp(name)) setError(`Could not disconnect ${name}.`); } catch (e) { setError(`Disconnect failed: ${String(e)}`); } };
  const ensureModel = async () => { try { setLocalModel(await window.devAI.ensureLocalModel()); } catch (e) { setLocalModel(previous => ({ ...previous, state: "error", detail: e instanceof Error ? e.message : String(e) })); setError(`Local model setup failed: ${String(e)}. Coding will not be sent to cloud.`); } };
  const saveArtifact = async (message: Message) => { try { const name = `${(current?.title || "dev-ai-artifact").replace(/[^a-z0-9-_ ]/gi, "").slice(0, 48)}.md`; const path = await window.devAI.saveArtifact(name, message.content); setSavedArtifact(path || ""); if (!path) setError("Artifact was not saved."); } catch (e) { setError(`Could not save artifact: ${String(e)}`); } };
  const hydrateImage = useCallback(async (task: Task) => {
    const taskId = task.id; const imageId = task.imageId; if (!imageId) return;
    try { const imageData = await window.devAI.getImage(imageId); setChats(previous => previous.map(chat => chat.messages.some(message => message.taskId === taskId || message.taskId === task.clientTaskId) ? { ...chat, messages: chat.messages.map(message => message.taskId === taskId || message.taskId === task.clientTaskId ? { ...message, imageId, imageData } : message) } : chat)); }
    catch (e) { setError(`Image result unavailable: ${String(e)}`); }
  }, []);
  useEffect(() => { tasks.filter(task => task.imageId && isDone(task.status || task.state)).forEach(task => { const exists = chats.some(chat => chat.messages.some(message => message.imageId === task.imageId && message.imageData)); if (!exists) void hydrateImage(task); }); }, [tasks, chats, hydrateImage]);

  const displayMode = (value?: Mode) => value || "Auto";
  return <div className="app-shell">
    <aside className={`sidebar ${sidebarOpen ? "" : "sidebar-closed"}`}>
      <div className="brand-row"><div className="brand"><div className="brand-mark">{appMode === "galaxy-ai" ? <img className="brand-logo" src="/ChatLLM.ico" alt=""/> : <Sparkles size={17}/>}</div><span>{appMode === "galaxy-ai" ? "Galaxy AI" : "Dev AI"}</span><span className="beta-chip">DESKTOP</span></div><button className="icon-button quiet" aria-label="Collapse sidebar" onClick={() => setSidebarOpen(false)}><Menu size={18}/></button></div>
      <div className="workspace-mode-switch" role="tablist" aria-label="App mode"><button role="tab" aria-selected={appMode === "galaxy-ai"} className={appMode === "galaxy-ai" ? "active" : ""} onClick={() => switchWorkspaceMode("galaxy-ai")}><MessageSquare size={14}/> Galaxy AI</button><button role="tab" aria-selected={appMode === "dev-ai"} className={appMode === "dev-ai" ? "active" : ""} onClick={() => switchWorkspaceMode("dev-ai")}><Code2 size={14}/> Dev AI</button></div>
      <button className="new-chat" onClick={createChat}><Plus size={17}/> New conversation <kbd>Ctrl N</kbd></button>
      <div className="nav-caption">WORKSPACE</div>
      <button className={`nav-item ${activeView === "chat" ? "active" : ""}`} onClick={() => setActiveView("chat")}><MessageSquare size={17}/> Chat</button>
      <button className={`nav-item ${activeView === "workspace" ? "active" : ""}`} onClick={() => { setActiveView("workspace"); if (settings.workspace) void loadFiles(""); }}><FolderOpen size={17}/> Files & workspace</button>
      <button className={`nav-item ${activeView === "mcp" ? "active" : ""}`} onClick={() => setActiveView("mcp")}><PlugZap size={17}/> MCP servers <span className="nav-count">{settings.mcpServers.length}</span></button>
      <div className="sidebar-rule"/><div className="nav-caption recent-caption">{appMode === "galaxy-ai" ? "GALAXY AI CONVERSATIONS" : "DEV AI CONVERSATIONS"}</div>
      <div className="chat-list">{workspaceChats.map(chat => <button key={chat.id} className={`chat-item ${chat.id === currentId && activeView === "chat" ? "selected" : ""}`} onClick={() => { setCurrentId(chat.id); setActiveView("chat"); }}><MessageSquare size={14}/><span>{chat.title}</span></button>)}</div>
      {appMode === "galaxy-ai" && devHistoryChats.length > 0 && <><div className="nav-caption shared-history-caption">DEV AI HISTORY <span className="nav-count">READ</span></div><div className="chat-list shared-history-list">{devHistoryChats.map(chat => <button key={chat.id} className={`chat-item ${chat.id === currentId && activeView === "chat" ? "selected" : ""}`} onClick={() => { setCurrentId(chat.id); setActiveView("chat"); }}><Code2 size={14}/><span>{chat.title}</span></button>)}</div></>}
      <div className="sidebar-spacer"/>
      <div className="sidebar-model"><div className={`status-dot ${localModel.state}`}/><div><b>Local coding model</b><span>{localModel.state === "ready" ? "Ready on this device" : localModel.state === "downloading" ? localModel.progress || "Downloading…" : localModel.state === "error" ? "Needs attention" : "Not installed yet"}</span></div><button className="icon-button tiny" onClick={() => setSettingsOpen(true)} title="Model settings"><Settings2 size={15}/></button></div>
      <button className="profile" onClick={() => setSettingsOpen(true)}><div className="avatar"><ShieldCheck size={15}/></div><div><strong>Private by design</strong><span>{settings.gemini.hasApiKey ? "Gemini key saved by app" : "Set up Gemini access"}</span></div><ChevronRight size={15}/></button>
    </aside>

    <main className="main-area">
      <header className="topbar">{!sidebarOpen && <button className="icon-button" onClick={() => setSidebarOpen(true)}><Menu size={18}/></button>}<div className="crumb"><span>{appMode === "galaxy-ai" ? "Galaxy AI" : "Dev AI"}</span><ChevronRight size={14}/><strong>{activeView === "workspace" ? "Workspace" : activeView === "mcp" ? "MCP servers" : current?.title || "New conversation"}</strong></div><div className="topbar-right"><div className="secure-pill"><span/>Local-first tools</div><button className="icon-button" aria-label="Settings" onClick={() => setSettingsOpen(true)}><Settings2 size={18}/></button></div></header>
      {error && <div className="error-banner" role="alert"><CircleHelp size={16}/><span>{error}</span><button onClick={() => setError("")} aria-label="Dismiss"><X size={15}/></button></div>}
      {activeView === "workspace" ? <section className="page-scroll"><div className="page-wrap"><div className="section-eyebrow"><FolderOpen size={14}/> LOCAL PROJECT</div><h1>Your workspace,<br/><em>under your control.</em></h1><p className="page-intro">Choose a folder for the local coding agent. Files are read through the main process; writes always require your confirmation.</p><div className="workspace-card"><div className="workspace-card-icon"><Folder size={21}/></div><div className="workspace-card-copy"><span>ACTIVE WORKSPACE</span><strong>{settings.workspace || "No folder selected"}</strong><small>{settings.workspace ? "Local path · never uploaded by this UI" : "Select a project folder to browse local files"}</small></div><button className="outline-button" onClick={() => void selectWorkspace()}><FolderOpen size={15}/>{settings.workspace ? "Change folder" : "Choose folder"}</button></div>
        {settings.workspace && <><div className="file-toolbar"><div><strong>Project files</strong><span>{folder || "Workspace root"}</span></div><div className="toolbar-actions"><button className="outline-button compact" disabled={!folder} onClick={() => void loadFiles(folder.includes("/") ? folder.slice(0, folder.lastIndexOf("/")) : "")}><ArrowLeft size={14}/> Parent</button><button className="icon-button" onClick={() => void loadFiles(folder)}><RefreshCw size={15}/></button></div></div><div className="file-list">{fileLoading ? <div className="empty-files"><LoaderCircle className="spin" size={20}/> Loading files…</div> : files.length ? files.map(entry => <button className="file-row" key={entry.path} onClick={() => void openFile(entry)}>{entry.directory ? <Folder size={17}/> : <FileCode2 size={17}/>}<span>{entry.name}</span>{entry.directory ? <ChevronRight size={15}/> : <span className="file-action">Read</span>}</button>) : <div className="empty-files">No files in this folder.</div>}</div></>}
        <div className="privacy-note"><ShieldCheck size={17}/><div><strong>Read carefully. Write deliberately.</strong><span>Opening a file reads it locally. Saving modified content invokes the main process only after a clear confirmation prompt.</span></div></div>
      </div></section> : activeView === "mcp" ? <section className="page-scroll"><div className="page-wrap"><div className="section-eyebrow"><PlugZap size={14}/> MODEL CONTEXT PROTOCOL</div><h1>Connect useful tools.<br/><em>Keep the keys.</em></h1><p className="page-intro">Configure MCP servers using stdio. Connections and tool permissions are brokered in the main process; each tool action must be explicitly approved there.</p><button className="primary-button" onClick={() => setSettingsOpen(true)}><Settings2 size={15}/> Configure servers</button><div className="server-list">{settings.mcpServers.length ? settings.mcpServers.map(server => { const status = mcpStatuses.find(item => item.name === server.name); const connected = Boolean(status?.connected || status?.status === "connected"); return <div className="server-card" key={server.name}><div className="server-icon"><Terminal size={17}/></div><div className="server-info"><strong>{server.name}</strong><span><code>{server.command} {(server.args || []).join(" ")}</code></span><small>{status?.detail || status?.status || (connected ? "Connected" : "Not connected")}</small></div><span className={`server-state ${connected ? "online" : ""}`}><i/>{connected ? "Connected" : "Offline"}</span><button className="outline-button compact" onClick={() => void (connected ? disconnectServer(server.name) : connectServer(server))}>{connected ? "Disconnect" : "Connect"}</button></div>; }) : <div className="empty-files">No MCP servers configured. Add one in Settings.</div>}</div><div className="privacy-note coral"><ShieldCheck size={17}/><div><strong>Approval happens in the main process</strong><span>Dev AI does not auto-approve tool calls. If a server requests access, review the native approval dialog carefully.</span></div></div></div></section> : <>
        <section className={`conversation ${current?.messages.length ? "has-messages" : ""}`}>
          {!current?.messages.length ? <div className="welcome"><div className="welcome-symbol">{appMode === "galaxy-ai" ? <img className="welcome-logo" src="/ChatLLM.ico" alt=""/> : <Sparkles size={23}/>}</div><div className="section-eyebrow">{appMode === "galaxy-ai" ? "GALAXY AI · GENERAL ASSISTANT" : "DEV AI · FOCUSED CODING MODE"}</div><h1>{appMode === "galaxy-ai" ? <>Chat, make, build.<br/><em>All in Galaxy AI.</em></> : <>Code with focus.<br/><em>Build locally.</em></>}</h1><p className="welcome-sub">{appMode === "galaxy-ai" ? "Chat with Gemini, route coding to Dev AI, and create images with Drawable. Choose a route or let Galaxy AI route your request." : "A separate workspace for local coding tasks, workspace files, and progress—without mixing new chats into your Galaxy AI history."}</p>
            {notice && appMode === "galaxy-ai" && <div className="first-run"><button className="dismiss-notice" aria-label="Dismiss notice" onClick={() => setNotice(false)}><X size={15}/></button><div className="first-run-head"><ShieldCheck size={18}/><strong>Know where your work goes</strong></div><p><b>Code stays local.</b> The coding agent uses a downloadable local model; setup is several GB and inference can use substantial CPU, GPU, and RAM. It is less capable than cloud Codex. No Codex account sign-in is used.</p><p><b>Galaxy AI uses Gemini 3.6 Flash.</b> A Gemini API key, access, quotas, and any applicable billing apply. Your key is saved by the main process.</p><p><b>Images use bundled Drawable.</b> MCP actions require explicit approval in the main process.</p></div>}
            <div className={`quick-prompts ${appMode === "dev-ai" ? "dev-quick-prompts" : ""}`}>{appMode === "dev-ai" ? <><button onClick={() => { setMode("Code"); setActiveView("workspace"); }}><span className="quick-icon teal"><Code2 size={16}/></span><span><b>Open my code workspace</b><small>Local model · private</small></span><ArrowUp size={15}/></button><button onClick={() => { setMode("Code"); textareaRef.current?.focus(); }}><span className="quick-icon teal"><Code2 size={16}/></span><span><b>Start a coding task</b><small>Codex source · local inference</small></span><ArrowUp size={15}/></button></> : <><button onClick={() => { setMode("Chat"); setDraft("Help me think through a product idea."); textareaRef.current?.focus(); }}><span className="quick-icon cobalt"><MessageSquare size={16}/></span><span><b>Think it through</b><small>Gemini 3.6 Flash</small></span><ArrowUp size={15}/></button><button onClick={() => { setMode("Code"); setActiveView("workspace"); }}><span className="quick-icon teal"><Code2 size={16}/></span><span><b>Work on my code</b><small>Local model · private</small></span><ArrowUp size={15}/></button><button onClick={() => { setMode("Image"); setDraft("Create an image of "); textareaRef.current?.focus(); }}><span className="quick-icon coral"><ImageIcon size={16}/></span><span><b>Make an image</b><small>Drawable · bundled</small></span><ArrowUp size={15}/></button></>}</div>
          </div> : <div className="messages">{current.messages.map((message, index) => <article key={`${current.id}-${index}`} className={`message ${message.role}`}><div className={`message-avatar ${message.role}`}>{message.role === "assistant" ? <div className="assistant-mark">{current.space === "galaxy-ai" ? <img className="assistant-message-logo" src="/ChatLLM.ico" alt=""/> : <Sparkles size={14}/>}</div> : <div className="user-mark">Y</div>}</div><div className="message-body"><div className="message-heading"><div><b>{message.role === "assistant" ? (current.space === "dev-ai" ? "Dev AI" : "Galaxy AI") : "You"}</b><span>{message.role === "assistant" ? displayMode(message.mode) : "Message"}</span></div>{message.role === "assistant" && message.content && <div className="message-actions"><button title="Save as artifact" onClick={() => void saveArtifact(message)}><Save size={15}/></button></div>}</div>{message.content ? <div className="message-content">{message.content}</div> : message.status && <div className="task-inline"><LoaderCircle size={15} className="spin"/>{message.status}</div>}{message.status && message.content && !isDone(message.status) && !isFailed(message.status) && <div className="task-inline"><Activity size={14}/>{message.status}</div>}{message.imageData && <div className="result-image"><img src={message.imageData} alt="Drawable generated image"/><button className="outline-button compact" onClick={async () => { const path = await window.devAI.saveImage(message.imageId!); if (path) setSavedArtifact(path); else setError("Could not save image."); }}><Download size={14}/>{savedArtifact ? "Saved" : "Save image"}</button></div>}{message.status === "Error" && <div className="failure-note">This request was not rerouted to another model.</div>}</div></article>)}<div ref={bottomRef}/></div>}
        </section>
        <div className="chat-bottom">
          {viewingDevHistory && <div className="shared-history-banner"><span>Read-only Dev AI history</span><button className="outline-button compact" onClick={() => switchWorkspaceMode("dev-ai", current?.id)}>Open in Dev AI</button></div>}
          {taskDrawer && <div className="task-drawer"><div className="drawer-heading"><div><span className="drawer-kicker"><Activity size={13}/> LIVE ACTIVITY</span><strong>Tasks & progress <span className="task-count">{activeTasks.length}</span></strong></div><button className="icon-button tiny" onClick={() => setTaskDrawer(false)} aria-label="Hide task drawer"><ChevronDown size={16}/></button></div><div className="task-strip">{activeTasks.length ? activeTasks.map(task => <div className="task-card" key={task.id}><div className="task-card-mark"><LoaderCircle size={15} className="spin"/></div><div className="task-card-copy"><b>{task.mode || "Task"} task</b><span>{taskLabel(task)}</span>{task.detail && <small>{task.detail}</small>}</div><button className="cancel-task" title="Cancel task" onClick={() => void cancel(task)}><Square size={13}/></button></div>) : <div className="no-active"><Clock3 size={14}/> No active tasks <span>Task progress and events appear here.</span></div>}</div></div>}
          {!taskDrawer && <button className="show-tasks" onClick={() => setTaskDrawer(true)}><Activity size={14}/> Show task activity{activeTasks.length > 0 && <span>{activeTasks.length}</span>}</button>}
          <div className="composer-wrap"><div className="composer"><textarea ref={textareaRef} rows={1} disabled={viewingDevHistory} value={draft} placeholder={viewingDevHistory ? "Read-only Dev AI history · open it in Dev AI to continue…" : appMode === "dev-ai" ? "Describe a coding task for Dev AI…" : mode === "Code" ? "Describe a coding task for the local agent…" : mode === "Image" ? "Describe what Drawable should create…" : "Ask Galaxy AI anything…"} onChange={event => { setDraft(event.target.value); event.target.style.height = "auto"; event.target.style.height = `${Math.min(event.target.scrollHeight, 150)}px`; }} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void submit(); } }}/><div className="composer-tools"><div className="composer-left">{appMode === "dev-ai" ? <div className="dev-mode-route"><Code2 size={14}/><span>DEV AI · LOCAL CODING</span></div> : <><label className="mode-label" htmlFor="mode-select">MODE</label><div className="mode-select-wrap"><select id="mode-select" disabled={viewingDevHistory} value={mode} onChange={event => setMode(event.target.value as Mode)}><option>Chat</option><option>Auto</option><option>Code</option><option>Image</option><option>Slides</option><option>Docs</option></select><ChevronDown size={13}/></div><span className="route-hint">{mode === "Code" ? "Local · no cloud fallback" : mode === "Image" ? "Bundled Drawable" : mode === "Chat" ? "Gemini 3.6 Flash" : "Main process routes automatically"}</span></>}</div><div className="composer-right">{busy || activeTasks.some(task => task.conversationId === currentId) ? <button className="send-button stop" disabled={!activeTasks.some(task => task.conversationId === currentId)} onClick={() => { const related = activeTasks.filter(task => task.conversationId === currentId); if (related.length) void cancel(related[related.length - 1]); }} title="Cancel the latest active task"><Square size={13} fill="currentColor"/></button> : <button className="send-button" disabled={!draft.trim() || viewingDevHistory} onClick={() => void submit()} title="Send"><ArrowUp size={18}/></button>}</div></div></div><div className="composer-foot"><ShieldCheck size={12}/>{mode === "Code" ? `Local coding · ${settings.workspace ? "workspace selected" : "choose workspace"} · model ${localModel.state}` : mode === "Image" ? "Drawable image generation · no image API key required" : "Gemini API key, access, and billing apply to general chat"}<span>Enter to send · Shift + Enter for a new line</span></div></div>
        </div>
      </>}
    </main>

    {selectedFile && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setSelectedFile(null); }}><section className="file-modal"><header><div><FileCode2 size={17}/><div><strong>{selectedFile.name}</strong><span>{selectedFile.path}</span></div></div><button className="icon-button" onClick={() => setSelectedFile(null)}><X size={17}/></button></header><textarea className="file-editor" value={fileContent} onChange={event => { setFileContent(event.target.value); setFileDirty(true); }}/><footer><span>{fileDirty ? "Unsaved local changes" : "Read from selected workspace"}</span><button className="outline-button" onClick={() => setSelectedFile(null)}>Close</button><button className="primary-button" disabled={!fileDirty} onClick={() => void saveFile()}><Save size={14}/> Confirm & write</button></footer></section></div>}
    {settingsOpen && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setSettingsOpen(false); }}><section className="settings-modal"><header><div><div className="settings-icon"><Settings2 size={18}/></div><div><h2>{appMode === "galaxy-ai" ? "Galaxy AI settings" : "Dev AI settings"}</h2><p>Gemini chat, local coding, and connected tools</p></div></div><button className="icon-button" onClick={() => setSettingsOpen(false)}><X size={18}/></button></header><div className="settings-content">
      <div className="settings-block"><div className="block-title"><MessageSquare size={15}/> GEMINI CHAT</div><div className="fixed-model"><span className="model-badge"><Sparkles size={14}/></span><div><strong>Gemini 3.6 Flash</strong><span>Fixed general chat model</span></div><span className={`key-status ${settings.gemini.hasApiKey ? "ok" : "missing"}`}><i/>{settings.gemini.hasApiKey ? "Key saved" : "Key needed"}</span></div><label className="field-label">Gemini API key <span>Only sent to the main process on Save</span></label><input className="settings-input" type="password" value={apiKey} onChange={event => setApiKey(event.target.value)} placeholder={settings.gemini.hasApiKey ? "Saved securely · enter to replace" : "Paste Gemini API key"} autoComplete="new-password"/><p className="field-help">The main process stores your key. Gemini access, quotas, and any applicable billing apply to Galaxy AI. The key is never saved in renderer localStorage.</p>{settings.gemini.hasApiKey && <button className="text-button danger" onClick={async () => { try { await window.devAI.clearGeminiKey(); const next = await window.devAI.getSettings(); setSettings(next); setApiKey(""); } catch (e) { setError(`Could not clear Gemini key: ${String(e)}`); } }}><Trash2 size={13}/> Remove saved key</button>}</div>
      <div className="settings-block"><div className="block-title"><Code2 size={15}/> LOCAL CODING AGENT</div><div className="local-model-card"><div className={`status-dot ${localModel.state}`}/><div><strong>{localModel.model || "Local coding model"}</strong><span>{localModel.state === "downloading" ? localModel.progress : localModel.detail || localModel.state}</span>{localModel.progress && localModel.state === "downloading" && <div className="download-progress"><span/></div>}</div><button className="outline-button compact" disabled={localModel.state === "downloading" || localModel.state === "starting" || localModel.state === "ready"} onClick={() => void ensureModel()}>{localModel.state === "downloading" || localModel.state === "starting" ? <LoaderCircle className="spin" size={14}/> : <Download size={14}/>} {localModel.state === "ready" ? "Ready" : "Install model"}</button></div><p className="field-help">First setup downloads several GB. Inference is local and can use significant CPU/GPU/RAM. This agent is lower capability than cloud Codex. No ChatGPT/OpenAI sign-in. Errors are shown; code is never silently sent to cloud.</p></div>
      <div className="settings-block"><div className="block-title"><PlugZap size={15}/> MCP STDIO SERVERS</div><div className="mcp-form"><div className="form-grid"><label>Name<input className="settings-input" value={serverDraft.name} onChange={e => setServerDraft(previous => ({ ...previous, name: e.target.value }))} placeholder="filesystem"/></label><label>Command<input className="settings-input" value={serverDraft.command} onChange={e => setServerDraft(previous => ({ ...previous, command: e.target.value }))} placeholder="npx"/></label></div><label>Arguments<input className="settings-input" value={serverArgs} onChange={e => setServerArgs(e.target.value)} placeholder="-y @modelcontextprotocol/server-filesystem /path"/></label><label>Environment JSON<input className="settings-input" value={serverEnv} onChange={e => setServerEnv(e.target.value)} placeholder='{"TOKEN":"…"}' autoComplete="off"/></label><p className="field-help">Environment details are saved through the main process, not renderer localStorage. Review secrets before connecting.</p><button className="outline-button" onClick={() => void addServer()}><Plus size={14}/> Save server configuration</button></div>{settings.mcpServers.map(server => <div className="saved-server" key={server.name}><Terminal size={14}/><span><b>{server.name}</b><small>{server.command} {(server.args || []).join(" ")}</small></span><button className="text-button" onClick={async () => { const next = await window.devAI.saveSettings({ mcpServers: settings.mcpServers.filter(item => item.name !== server.name) }); setSettings(next); }}>Remove</button></div>)}<p className="field-help">Tool requests require explicit approval in a dialog presented by the main process.</p></div>
      <div className="settings-block workspace-setting"><div className="block-title"><FolderOpen size={15}/> CODE WORKSPACE</div><span className="workspace-path">{settings.workspace || "No workspace selected"}</span><button className="outline-button compact" onClick={() => void selectWorkspace()}><FolderOpen size={14}/> Choose folder</button></div>
      <div className="settings-block"><div className="block-title"><ShieldCheck size={15}/> PRIVACY & LOCAL DATA</div><p className="field-help">Conversation text is kept locally. Generated image data is intentionally excluded from localStorage. Workspace access and writes are mediated by the main process.</p><button className="text-button danger" onClick={() => { if (window.confirm("Delete all locally saved conversations from this device?")) { setChats([]); setCurrentId(""); } }}><Trash2 size={14}/> Clear local conversations</button></div>
      </div><footer><button className="outline-button" onClick={() => setSettingsOpen(false)}>Close</button><button className="primary-button" disabled={savingSettings} onClick={() => void saveSettings()}>{savingSettings ? <LoaderCircle className="spin" size={14}/> : <Check size={14}/>} Save settings</button></footer></section></div>}
  </div>;
}
