import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, ArrowDown, ArrowUp, Check, ChevronDown, Code2, Download, FileCode2, FilePlus2, Globe2, Menu, MessageSquare, MoreHorizontal, PanelLeftClose, Plus, Settings2, ShieldCheck, Sparkles, Square, Trash2, X, Image as ImageIcon, BookOpen, PlugZap, GitPullRequest, FolderOpen, SlidersHorizontal } from "lucide-react";

type Message = { role: "user" | "assistant"; content: string; files?: string[]; image?: string; imageGenerating?: boolean };
type Conversation = { id: string; title: string; model: string; updatedAt: number; messages: Message[]; devThreadId?: string };
type ContextFile = { name: string; content: string };
type DevWorkspace = { name: string; path: string };
type Settings = { endpoint: string; model: string; temperature: number };

const presets = ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"];
const initialSettings: Settings = { endpoint: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash", temperature: 0.7 };
const storage = { chats: "chatllm-chats-v1", settings: "chatllm-settings-v1" };
const readJson = <T,>(key: string, fallback: T): T => { try { const value = localStorage.getItem(key); return value ? JSON.parse(value) as T : fallback; } catch { return fallback; } };
const makeChat = (model: string): Conversation => ({ id: crypto.randomUUID(), title: "New chat", model, updatedAt: Date.now(), messages: [] });

export default function App() {
  const [settings, setSettings] = useState<Settings>(() => ({ ...initialSettings, ...readJson(storage.settings, initialSettings) }));
  const [chats, setChats] = useState<Conversation[]>(() => readJson(storage.chats, []));
  const [currentId, setCurrentId] = useState<string>(() => readJson<Conversation[]>(storage.chats, [])[0]?.id ?? "");
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<ContextFile[]>([]);
  const [streamingId, setStreamingId] = useState("");
  const [streamingMode, setStreamingMode] = useState<"chat" | "dev">("chat");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [apiKey, setApiKey] = useState("");
  const [keyReady, setKeyReady] = useState(false);
  const [keySecure, setKeySecure] = useState(true);
  const [drawableVisible, setDrawableVisible] = useState(false);
  const [error, setError] = useState("");
  const [showModelMenu, setShowModelMenu] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [mode, setMode] = useState<"chat" | "dev">("chat");
  const [activeView, setActiveView] = useState("chats");
  const [sidebarItems, setSidebarItems] = useState<string[]>(() => readJson("chatllm-sidebar-v1", ["chats", "projects", "library", "review", "mcp", "images"]));
  const [projects, setProjects] = useState<string[]>(() => readJson("chatllm-projects-v1", []));
  const [library, setLibrary] = useState<string[]>(() => readJson("chatllm-library-v1", ["Explain this clearly", "Review this code for bugs", "Help me plan a project"]));
  const [mcpServers, setMcpServers] = useState<string[]>(() => readJson("chatllm-mcp-servers-v1", []));
  const [savedImagePath, setSavedImagePath] = useState("");
  const [devWorkspace, setDevWorkspace] = useState<DevWorkspace | null>(null);
  const [devWritable, setDevWritable] = useState(false);
  const [devActivities, setDevActivities] = useState<Record<string, string>>({});
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const drawableFrameRef = useRef<HTMLIFrameElement>(null);
  const pendingDrawableId = useRef("");
  const current = chats.find(chat => chat.id === currentId);
  const ordered = useMemo(() => [...chats].sort((a, b) => b.updatedAt - a.updatedAt), [chats]);

  useEffect(() => { localStorage.setItem(storage.chats, JSON.stringify(chats.map(chat => ({ ...chat, messages: chat.messages.map(({ image, ...message }) => message) })))); }, [chats]);
  useEffect(() => { localStorage.setItem(storage.settings, JSON.stringify(settings)); }, [settings]);
  useEffect(() => { window.chatllm.getKeys().then(result => { setKeyReady(result.chat); setKeySecure(result.secureStorage); }); }, []);
  useEffect(() => window.chatllm.onChunk((id, text) => {
    setChats(previous => previous.map(chat => chat.id === id ? { ...chat, messages: chat.messages.map((message, index) => index === chat.messages.length - 1 && message.role === "assistant" ? { ...message, content: message.content + text } : message), updatedAt: Date.now() } : chat));
  }), []);
  useEffect(() => window.chatllm.onDevEvent(event => {
    if (event.type === "thread" && event.value) setChats(previous => previous.map(chat => chat.id === event.id ? { ...chat, devThreadId: event.value } : chat));
    if (event.type === "activity") setDevActivities(previous => ({ ...previous, [event.id]: event.value ?? "" }));
    if (event.type === "text" && typeof event.value === "string" && event.value) {
      const text = event.value;
      setChats(previous => previous.map(chat => {
        if (chat.id !== event.id) return chat;
        const messages = [...chat.messages];
        const last = messages.at(-1);
        if (last?.role === "assistant") messages[messages.length - 1] = { ...last, content: last.content ? `${last.content}\n\n${text}` : text };
        return { ...chat, messages, updatedAt: Date.now() };
      }));
    }
    if (event.type === "error") { setError(event.value ?? "Dev AI encountered an error."); setStreamingId(""); }
    if (event.type === "done") setStreamingId(value => value === event.id ? "" : value);
  }), []);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== drawableFrameRef.current?.contentWindow || !event.data || typeof event.data !== "object") return;
      const data = event.data as { type?: string; dataUrl?: string; message?: string };
      const id = pendingDrawableId.current;
      if (!id) return;
      if (data.type === "chatllm:drawable:result" && typeof data.dataUrl === "string") {
        setChats(previous => previous.map(chat => chat.id === id ? { ...chat, messages: chat.messages.map(message => message.imageGenerating ? { ...message, content: "Drawable finished the drawing. Save the image to your device whenever you’re ready.", image: data.dataUrl, imageGenerating: false } : message) } : chat));
        pendingDrawableId.current = ""; setStreamingId(""); setDrawableVisible(false);
      } else if (data.type === "chatllm:drawable:error") {
        const message = typeof data.message === "string" ? data.message : "Drawable could not finish this image.";
        setChats(previous => previous.map(chat => chat.id === id ? { ...chat, messages: chat.messages.map(m => m.imageGenerating ? { ...m, content: `Drawable failed: ${message}`, imageGenerating: false } : m) } : chat));
        setError(message); pendingDrawableId.current = ""; setStreamingId(""); setDrawableVisible(false);
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);
  useEffect(() => { if (!scrolled) bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [current?.messages, scrolled]);
  useEffect(() => { localStorage.setItem("chatllm-projects-v1", JSON.stringify(projects)); }, [projects]);
  useEffect(() => { localStorage.setItem("chatllm-library-v1", JSON.stringify(library)); }, [library]);
  useEffect(() => { localStorage.setItem("chatllm-mcp-servers-v1", JSON.stringify(mcpServers)); }, [mcpServers]);
  useEffect(() => { localStorage.setItem("chatllm-sidebar-v1", JSON.stringify(sidebarItems)); }, [sidebarItems]);

  const createChat = () => { const next = makeChat(settings.model); setChats(previous => [next, ...previous]); setCurrentId(next.id); setDraft(""); setFiles([]); setError(""); setActiveView("chats"); };
  const patchChat = (id: string, patch: Partial<Conversation>) => setChats(previous => previous.map(chat => chat.id === id ? { ...chat, ...patch } : chat));
  const send = async () => {
    const prompt = draft.trim();
    if (!prompt || streamingId) return;
    let chat = current;
    if (!chat) { chat = makeChat(settings.model); setChats(previous => [chat!, ...previous]); setCurrentId(chat.id); }
    if (!keyReady) { setSettingsOpen(true); setError("Add an API key to connect your model provider."); return; }
    const id = chat.id;
    const context = files.length ? `\n\n--- Attached context ---\n${files.map(file => `### ${file.name}\n${file.content}`).join("\n\n")}\n--- End context ---` : "";
    const userMessage: Message = { role: "user", content: prompt, files: files.map(file => file.name) };
    const wantsImage = /\b(draw|paint|illustrate)\b/i.test(prompt) || (/\b(generate|create|make|design|want|need)\b.{0,40}\b(image|picture|illustration|artwork|portrait|landscape|logo|poster|wallpaper|drawing|photo|icon)\b/i.test(prompt));
    if (mode === "dev" && !wantsImage && !devWorkspace) { setError("Choose a project folder in Projects before using Codex Dev AI."); setActiveView("projects"); return; }
    const nextMessages = [...chat.messages, userMessage, { role: "assistant" as const, content: wantsImage ? "Preparing an image brief…" : "", ...(wantsImage ? { imageGenerating: true } : {}) }];
    patchChat(id, { model: mode === "dev" ? "gemini-2.5-flash" : settings.model, messages: nextMessages, title: chat.messages.length ? chat.title : prompt.slice(0, 44), updatedAt: Date.now() });
    setDraft(""); setFiles([]); setError(""); setStreamingId(id); setStreamingMode(mode === "dev" && !wantsImage ? "dev" : "chat"); setScrolled(false);
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    try {
      if (wantsImage) {
        setDrawableVisible(true);
        const prepared = await window.chatllm.prepareImagePrompt({ prompt: `${prompt}${context}`, baseUrl: settings.endpoint, textModel: settings.model });
        const frame = drawableFrameRef.current;
        if (!frame?.contentWindow) throw new Error("Drawable is not ready yet. Please try again.");
        pendingDrawableId.current = id;
        frame.contentWindow.postMessage({ type: "chatllm:drawable:create", prompt: prepared.prompt, id }, "*");
        setChats(previous => previous.map(item => item.id === id ? { ...item, messages: item.messages.map(m => m.imageGenerating ? { ...m, content: `Gemini prepared the prompt. Drawable is creating and drawing it…\n\nPrompt: ${prepared.prompt}` } : m) } : item));
        return;
      } else if (mode === "dev") {
        const earlierContext = !chat.devThreadId && chat.messages.length ? `Conversation so far:\n${chat.messages.map(message => `${message.role === "user" ? "User" : "Assistant"}: ${message.content}`).join("\n\n")}\n\n` : "";
        await window.chatllm.runDev({ id, baseUrl: settings.endpoint, prompt: `${earlierContext}Current task:\n${prompt}${context}`, writable: devWritable, threadId: chat.devThreadId });
      } else {
        const history = [...chat.messages, { role: "user" as const, content: `${prompt}${context}` }].map(message => ({ role: message.role, content: message.content }));
        await window.chatllm.send({ id, baseUrl: settings.endpoint, model: settings.model, messages: history });
      }
      setChats(previous => previous.map(item => item.id === id ? { ...item, messages: item.messages.map((message, index) => index === item.messages.length - 1 && message.role === "assistant" && !message.content ? { ...message, content: "No text response received. Check that this model supports streaming chat completions." } : message) } : item));
    } catch (reason) {
      const errorText = reason instanceof Error ? reason.message : "Could not reach the model provider.";
      pendingDrawableId.current = "";
      setDrawableVisible(false);
      setError(errorText);
      setChats(previous => previous.map(item => {
        if (item.id !== id) return item;
        const last = item.messages.at(-1);
        if (last?.imageGenerating) return { ...item, messages: item.messages.map(message => message.imageGenerating ? { ...message, content: `Image request failed: ${errorText}`, imageGenerating: false } : message) };
        if (last?.role === "assistant" && !last.content) return { ...item, messages: item.messages.slice(0, -1) };
        return item;
      }));
    } finally { if (!wantsImage || !pendingDrawableId.current) setStreamingId(""); }
  };

  const addProject = async () => {
    const selected = await window.chatllm.pickFiles();
    if (selected.length) { setProjects(previous => [...new Set([...previous, ...selected.map(file => file.name)])]); setFiles(selected); setActiveView("projects"); }
  };
  const chooseWorkspace = async () => {
    try {
      const selected = await window.chatllm.pickWorkspace();
      if (selected) { setDevWorkspace(selected); setActiveView("chats"); setError(""); }
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not select a project folder."); }
  };
  const reviewFiles = async () => { const selected = await window.chatllm.pickFiles(); if (selected.length) { setFiles(selected); setDraft("Review these files for correctness, bugs, and security issues. List findings first, with file names and line numbers where possible."); setMode("dev"); setActiveView("chats"); } };
  const addLibraryPrompt = () => { const title = window.prompt("Name this prompt"); if (title?.trim()) setLibrary(previous => [...previous, title.trim()]); };
  const addMcpServer = () => { const server = window.prompt("MCP server name and URL (connection setup only; tool approvals are being built)"); if (server?.trim()) setMcpServers(previous => [...previous, server.trim()]); };
  const saveImage = async (dataUrl: string) => { const result = await window.chatllm.saveImage(dataUrl); setSavedImagePath(result.path ?? ""); };

  const attach = async () => {
    try { const selected = await window.chatllm.pickFiles(); setFiles(previous => [...previous, ...selected.filter(file => !previous.some(old => old.name === file.name))]); setError(""); }
    catch { setError("Could not read the selected files. Try a text or code file."); }
  };

  return <div className="app-shell">
    <aside className={`sidebar ${sidebarOpen ? "" : "sidebar-hidden"}`}>
      <div className="brand-row"><div className="brand"><div className="brand-mark"><Sparkles size={16} /></div><span>ChatLLM</span><span className="brand-ai">AI</span></div><button className="icon-button subtle" aria-label="Hide sidebar" onClick={() => setSidebarOpen(false)}><PanelLeftClose size={17}/></button></div>
      <button className="new-chat" onClick={createChat}><Plus size={16}/><span>New chat</span><kbd>⌘ K</kbd></button>
      {sidebarItems.includes("chats") && <button className={`nav-item ${activeView === "chats" ? "active" : ""}`} onClick={() => setActiveView("chats")}><MessageSquare size={16}/><span>Chats</span></button>}
      {sidebarItems.includes("projects") && <button className={`nav-item ${activeView === "projects" ? "active" : ""}`} onClick={() => setActiveView("projects")}><FolderOpen size={16}/><span>Projects</span></button>}
      {sidebarItems.includes("library") && <button className={`nav-item ${activeView === "library" ? "active" : ""}`} onClick={() => setActiveView("library")}><BookOpen size={16}/><span>Library</span></button>}
      {sidebarItems.includes("review") && <button className={`nav-item ${activeView === "review" ? "active" : ""}`} onClick={() => setActiveView("review")}><GitPullRequest size={16}/><span>Code review</span></button>}
      {sidebarItems.includes("mcp") && <button className={`nav-item ${activeView === "mcp" ? "active" : ""}`} onClick={() => setActiveView("mcp")}><PlugZap size={16}/><span>Plugins & MCP</span></button>}
      {sidebarItems.includes("images") && <button className={`nav-item ${activeView === "images" ? "active" : ""}`} onClick={() => { setActiveView("chats"); setDraft("Create an image of "); textareaRef.current?.focus(); }}><ImageIcon size={16}/><span>Drawable</span></button>}
      <button className={`nav-item ${activeView === "customize" ? "active" : ""}`} onClick={() => setActiveView("customize")}><SlidersHorizontal size={16}/><span>Customize sidebar</span></button>
      <div className="sidebar-divider" />
      <div className="section-label">Recent <button className="icon-button tiny"><MoreHorizontal size={16}/></button></div>
      <div className="chat-list">{ordered.map(chat => <button key={chat.id} className={`chat-item ${chat.id === currentId && activeView === "chats" ? "selected" : ""}`} onClick={() => { setCurrentId(chat.id); setFiles([]); setActiveView("chats"); }}><MessageSquare size={15}/><span>{chat.title || "New chat"}</span><button className="chat-delete" aria-label="Delete chat" onClick={event => { event.stopPropagation(); setChats(previous => previous.filter(item => item.id !== chat.id)); if (currentId === chat.id) setCurrentId(ordered.find(item => item.id !== chat.id)?.id ?? ""); }}><Trash2 size={13}/></button></button>)}</div>
      <div className="sidebar-spacer" />
      <div className="local-note"><ShieldCheck size={14}/><span>Your chats stay on this device</span></div>
      <button className="profile" onClick={() => setSettingsOpen(true)}><div className="avatar">P</div><div className="profile-info"><strong>Local workspace</strong><span>{keyReady ? "Provider connected" : "Set up an API key"}</span></div><Settings2 size={16}/></button>
    </aside>

    <iframe ref={drawableFrameRef} className={drawableVisible ? "drawable-active" : "drawable-worker"} title="Drawable image workflow" src="/drawable/index.html" aria-hidden={!drawableVisible} tabIndex={drawableVisible ? 0 : -1} />
    <main className="main-area">
      <header className="topbar">{!sidebarOpen && <button className="icon-button" onClick={() => setSidebarOpen(true)}><Menu size={18}/></button>}<div className="top-title"><span>{current?.title ?? "AI workspace"}</span><ChevronDown size={14}/></div><div className="mode-switch"><button className={mode === "chat" ? "chosen" : ""} onClick={() => setMode("chat")}><MessageSquare size={13}/>ChatLLM</button><button className={mode === "dev" ? "chosen" : ""} onClick={() => setMode("dev")}><Code2 size={13}/>Dev AI</button></div><div className="top-actions"><span className="privacy-pill"><span/>Private by default</span><button className="icon-button" aria-label="Settings" onClick={() => setSettingsOpen(true)}><Settings2 size={17}/></button></div></header>
      <section className="conversation" onScroll={event => { const el = event.currentTarget; setScrolled(el.scrollHeight - el.scrollTop - el.clientHeight > 100); }}>
        {activeView !== "chats" ? <div className="workspace-page">
          {activeView === "projects" && <><div className="page-icon"><FolderOpen/></div><p className="eyebrow">YOUR LOCAL WORKSPACES</p><h1>Projects</h1><p className="page-copy">Choose a project folder to let Codex Dev AI inspect it. It starts read-only; editing and command execution require the separate permission toggle in the composer.</p><button className="primary-button" onClick={() => void chooseWorkspace()}><FolderOpen size={15}/> Choose coding workspace</button> <button className="secondary-button" onClick={() => void addProject()}><Plus size={15}/> Add project files</button>{devWorkspace && <div className="feature-note"><ShieldCheck size={16}/> Codex Dev AI workspace: <strong>{devWorkspace.name}</strong>. Your selection is required again when you restart the app.</div>}<div className="workspace-list">{projects.length ? projects.map(name => <div className="workspace-card" key={name}><FileCode2 size={16}/><span>{name}</span><button onClick={() => setProjects(previous => previous.filter(item => item !== name))}><X size={14}/></button></div>) : <div className="empty-card">No project files yet. Choose files to create a local project context.</div>}</div></>}
          {activeView === "library" && <><div className="page-icon"><BookOpen/></div><p className="eyebrow">REUSABLE PROMPTS</p><h1>Library</h1><p className="page-copy">Save prompts you use often. Select one to bring it into the composer.</p><button className="primary-button" onClick={addLibraryPrompt}><Plus size={15}/> Add prompt</button><div className="workspace-list">{library.map((prompt, index) => <button className="workspace-card library-card" key={`${prompt}-${index}`} onClick={() => { setDraft(prompt); setActiveView("chats"); }}><Sparkles size={15}/><span>{prompt}</span><ArrowUp size={14}/></button>)}</div></>}
          {activeView === "review" && <><div className="page-icon"><GitPullRequest/></div><p className="eyebrow">DEV AI WORKFLOW</p><h1>Code review</h1><p className="page-copy">Select code files and Dev AI will review the attached context for bugs, security issues, and edge cases.</p><button className="primary-button" onClick={() => void reviewFiles()}><FilePlus2 size={15}/> Choose files to review</button><div className="feature-note"><ShieldCheck size={16}/> Review results appear in a chat. Edits stay off unless you enable project-edit permission; this app does not create GitHub reviews.</div></>}
          {activeView === "mcp" && <><div className="page-icon"><PlugZap/></div><p className="eyebrow">TOOLS AND CONNECTORS</p><h1>Plugins & MCP</h1><p className="page-copy">MCP support is the planned extension point for external tools and data sources.</p><button className="primary-button" onClick={addMcpServer}><Plus size={15}/> Add MCP server</button><div className="workspace-list">{mcpServers.length ? mcpServers.map((server, index) => <div className="workspace-card" key={`${server}-${index}`}><PlugZap size={15}/><span>{server}</span><span className="soon">saved</span></div>) : <div className="empty-card">No servers configured. Server connections and per-tool approvals are not enabled in this starter build.</div>}</div><div className="feature-note"><ShieldCheck size={16}/> MCP servers can run actions or access data. This app will require per-tool approvals before enabling execution.</div></>}
          {activeView === "customize" && <><div className="page-icon"><SlidersHorizontal/></div><p className="eyebrow">PERSONALIZE</p><h1>Customize sidebar</h1><p className="page-copy">Choose which workspace areas appear in the navigation.</p>{[["chats","Chats"],["projects","Projects"],["library","Library"],["review","Code review"],["mcp","Plugins & MCP"],["images","Drawable"]].map(([key,label]) => <label className="workspace-card" key={key}><input type="checkbox" checked={sidebarItems.includes(key)} onChange={event => setSidebarItems(previous => event.target.checked ? [...previous,key] : previous.filter(item => item !== key))}/>{label}</label>)}</>}
        </div> : !current?.messages.length ? <div className="welcome"><div className="welcome-icon"><Sparkles size={22}/></div><p className="eyebrow">{mode === "dev" ? "DEV AI · CODING WORKSPACE" : "YOUR PERSONAL AI WORKSPACE"}</p><h1>{mode === "dev" ? <>What are we<br/><span>building today?</span></> : <>What can I help you<br/><span>think through?</span></>}</h1><p className="welcome-sub">{mode === "dev" ? <>Choose a workspace folder to let Codex inspect your project.<br/>Gemini 2.5 Flash powers the agent.</> : <>Chat, explore ideas, and create images.<br/>Choose a model and bring your own API key.</>}</p><div className="suggestions"><button onClick={() => setDraft(mode === "dev" ? "Review these files for bugs and security issues." : "Explain a complex idea in a clear, simple way.")}><Sparkles size={15}/><span>{mode === "dev" ? "Review code" : "Explain a tricky concept"}</span><ArrowUp size={14}/></button><button onClick={() => { setMode("dev"); setDraft("Help me plan the structure of a new coding project."); }}><Code2 size={15}/><span>Plan a coding project</span><ArrowUp size={14}/></button><button onClick={() => setDraft("Create an image of ")}><ImageIcon size={15}/><span>Create an image with Drawable</span><ArrowUp size={14}/></button></div></div> : <div className="messages">{current.messages.map((message, index) => <article className={`message ${message.role}`} key={`${current.id}-${index}`}><div className="message-avatar">{message.role === "assistant" ? <div className="assistant-mark"><Sparkles size={13}/></div> : <div className="user-mark">P</div>}</div><div className="message-body"><div className="message-label">{message.role === "assistant" ? mode === "dev" ? "Dev AI" : "ChatLLM" : "You"}</div><div className="message-text">{message.content || (streamingId === current.id && index === current.messages.length - 1 ? <span className="typing"><i/><i/><i/></span> : null)}</div>{message.role === "assistant" && index === current.messages.length - 1 && devActivities[current.id] && <div className="dev-activity"><Activity size={12}/>{devActivities[current.id]}</div>}{message.imageGenerating && <div className="image-loading"><span className="typing"><i/><i/><i/></span> Creating image…</div>}{message.image && <div className="generated-image"><img src={message.image} alt="AI generated image"/><button className="save-image" onClick={() => void saveImage(message.image!)}><Download size={14}/>{savedImagePath ? "Saved to device" : "Save image"}</button></div>}{message.files?.length ? <div className="message-files">{message.files.map(name => <span key={name}><FileCode2 size={13}/>{name}</span>)}</div> : null}</div></article>)}<div ref={bottomRef}/></div>}
        {!current?.messages.length ? <div className="welcome"><div className="welcome-icon"><Sparkles size={22}/></div><p className="eyebrow">YOUR PERSONAL AI WORKSPACE</p><h1>What can I help you<br/><span>think through?</span></h1><p className="welcome-sub">Chat, explore ideas, and work with your files.<br/>Choose a model and bring your own API key.</p><div className="suggestions"><button onClick={() => setDraft("Explain a complex idea in a clear, simple way.")}><Sparkles size={15}/><span>Explain a tricky concept</span><ArrowUp size={14}/></button><button onClick={() => setDraft("Help me plan the structure of a new coding project.")}><Code2 size={15}/><span>Plan a coding project</span><ArrowUp size={14}/></button><button onClick={() => setDraft("Help me brainstorm and improve an idea I have.")}><MessageSquare size={15}/><span>Brainstorm an idea</span><ArrowUp size={14}/></button></div></div> : <div className="messages">{current.messages.map((message, index) => <article className={`message ${message.role}`} key={`${current.id}-${index}`}><div className="message-avatar">{message.role === "assistant" ? <div className="assistant-mark"><Sparkles size={13}/></div> : <div className="user-mark">P</div>}</div><div className="message-body"><div className="message-label">{message.role === "assistant" ? "ChatLLM" : "You"}</div><div className="message-text">{message.content || (streamingId === current.id && index === current.messages.length - 1 ? <span className="typing"><i/><i/><i/></span> : null)}</div>{message.files?.length ? <div className="message-files">{message.files.map(name => <span key={name}><FileCode2 size={13}/>{name}</span>)}</div> : null}</div></article>)}<div ref={bottomRef}/></div>}
      </section>
      {scrolled && <button className="scroll-down" onClick={() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); setScrolled(false); }}><ArrowDown size={16}/></button>}
      <div className="composer-wrap">
        {error && <div className="error-banner"><span>{error}</span><button onClick={() => setError("")}><X size={14}/></button></div>}
        {files.length > 0 && <div className="attachment-row">{files.map(file => <div className="attachment-chip" key={file.name}><FileCode2 size={13}/><span>{file.name}</span><button onClick={() => setFiles(previous => previous.filter(item => item.name !== file.name))}><X size={12}/></button></div>)}</div>}
        <div className="composer">{mode === "dev" && <div className="dev-controls"><div className="dev-workspace-label"><FolderOpen size={14}/><span>{devWorkspace ? devWorkspace.name : "No coding workspace selected"}</span><button className="secondary-button" onClick={() => void chooseWorkspace()}>{devWorkspace ? "Change" : "Choose folder"}</button></div><label className="dev-write-toggle"><input type="checkbox" checked={devWritable} onChange={event => setDevWritable(event.target.checked)}/> Allow project edits and commands</label><span>When enabled, edits and commands are scoped to this selected folder. Network access is disabled.</span></div>}<textarea ref={textareaRef} rows={1} value={draft} placeholder={mode === "dev" ? "Ask Codex Dev AI about this project…" : "Message ChatLLM..."} onChange={event => { setDraft(event.target.value); event.target.style.height = "auto"; event.target.style.height = `${Math.min(event.target.scrollHeight, 180)}px`; }} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} />
          <div className="composer-tools"><div className="composer-left"><button className="icon-button attach-button" title="Attach files" onClick={() => void attach()}><FilePlus2 size={16}/></button><span className="tool-divider"/><div className="model-wrap"><button className="model-select" onClick={() => setShowModelMenu(value => !value)}><span className="model-orb"><Sparkles size={12}/></span><span>{mode === "dev" ? "gemini-2.5-flash" : settings.model}</span><ChevronDown size={13}/></button>{showModelMenu && mode === "chat" && <div className="model-menu">{presets.map(model => <button key={model} onClick={() => { setSettings(previous => ({ ...previous, model })); setShowModelMenu(false); }}>{model}{settings.model === model && <Check size={14}/>}</button>)}<div className="menu-separator"/><button onClick={() => { setShowModelMenu(false); setSettingsOpen(true); }}>Configure endpoint <Settings2 size={14}/></button></div>}</div><span className="endpoint-indicator"><Globe2 size={12}/>{settings.endpoint ? (() => { try { return new URL(settings.endpoint).host; } catch { return "endpoint invalid"; } })() : "set endpoint"}</span></div><div className="composer-right"><span className="enter-hint">↵ to send</span>{streamingId ? <button className="send-button stop" title="Stop generating" onClick={() => void (streamingMode === "dev" ? window.chatllm.stopDev(streamingId) : window.chatllm.stop(streamingId)).then(() => setStreamingId(""))}><Square size={14} fill="currentColor"/></button> : <button className="send-button" disabled={!draft.trim()} title="Send message" onClick={() => void send()}><ArrowUp size={17}/></button>}</div></div>
        </div><div className="composer-foot">AI can make mistakes. Check important details before you act.</div>
      </div>
    </main>

    {settingsOpen && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setSettingsOpen(false); }}><section className="settings-modal"><header><div><div className="settings-icon"><Settings2 size={17}/></div><div><h2>Model settings</h2><p>Connect Gemini; images are drawn by the included Drawable app</p></div></div><button className="icon-button" onClick={() => setSettingsOpen(false)}><X size={18}/></button></header><div className="settings-content"><div className="settings-section-title">CHAT PROVIDER</div><label className="field-label">API endpoint <span>OpenAI-compatible</span></label><div className="input-with-icon"><Globe2 size={15}/><input value={settings.endpoint} onChange={event => setSettings(previous => ({ ...previous, endpoint: event.target.value }))} placeholder="https://generativelanguage.googleapis.com/v1beta/openai"/></div><p className="field-help">Gemini OpenAI-compatible endpoint is prefilled.</p><label className="field-label key-label">Gemini API key <span>{keyReady ? <><Check size={12}/> saved locally</> : "encrypted on this device"}</span></label><input className="settings-input" type="password" value={apiKey} onChange={event => setApiKey(event.target.value)} placeholder="Paste your Gemini API key" autoComplete="new-password"/><p className="field-help">Your key is encrypted with this device’s operating-system secure storage. Gemini API usage and any charges depend on your Google AI Studio account tier and usage.</p>{!keySecure && <div className="security-note">Secure storage is unavailable. The app will not save keys on this device.</div>}<label className="field-label">Chat model name</label><input className="settings-input" value={settings.model} list="model-presets" onChange={event => setSettings(previous => ({ ...previous, model: event.target.value }))} placeholder="Exact model ID from your provider"/><datalist id="model-presets">{presets.map(model => <option key={model} value={model}/>)}</datalist><p className="field-help">Default: gemini-2.5-flash. Gemini prepares image prompts; the included Drawable app handles image generation and its drawing workflow without a separate image key.</p><label className="field-label temperature-label">Temperature <span>{settings.temperature.toFixed(1)}</span></label><input className="range-input" type="range" min="0" max="1.5" step="0.1" value={settings.temperature} onChange={event => setSettings(previous => ({ ...previous, temperature: Number(event.target.value) }))}/><div className="settings-section-title data-heading">YOUR DATA</div><div className="data-row"><ShieldCheck size={16}/><div><strong>Private by default</strong><span>Chats and library items stay on this device.</span></div></div><button className="clear-data" onClick={async () => { if (confirm("Delete all local conversations and Codex sessions from this device? This cannot be undone.")) { setChats([]); setCurrentId(""); await window.chatllm.clearDevData(); } }}><Trash2 size={15}/>Clear all conversations</button></div><footer><button className="secondary-button" onClick={() => setSettingsOpen(false)}>Close</button><button className="primary-button" onClick={async () => { try { if (apiKey.trim()) await window.chatllm.setKey(apiKey.trim()); setKeyReady(Boolean(apiKey.trim()) || keyReady); setApiKey(""); setSettingsOpen(false); setError(""); } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save API key."); } }}>Save settings</button></footer></section></div>}
  </div>;
}
