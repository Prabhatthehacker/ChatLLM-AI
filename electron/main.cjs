const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, session } = require('electron');
const path = require('node:path');
const net = require('node:net');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

let win;
let isQuitting = false;
const mcpSessions = new Map();
const tasks = new Map();
const taskControllers = new Map();
let drawableChild = null;
let drawableReadyPromise = null;
let drawableQueue = [];
let drawableQueueActive = false;
const LOCAL_MODEL = 'qwen2.5-coder:7b-instruct-q4_K_M';
let ollamaChild = null;
let ollamaPort = 0;
let ollamaReadyPromise = null;
let localModelEnsurePromise = null;
let localModelState = { state: 'missing', model: LOCAL_MODEL, progress: '', detail: 'First code task downloads approximately 4.7 GB. Local inference uses this device.' };
let localPullChild = null;
const taskProcesses = new Map();
const cancelledTasks = new Set();
const MAX_TASKS = 150;
const defaults = {
  gemini: { model: 'gemini-2.5-flash-lite', hasApiKey: false },
  workspace: '', mcpServers: [], recentFiles: []
};
const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');
const codexHome = () => path.join(app.getPath('userData'), 'codex');
const generatedPath = () => path.join(app.getPath('userData'), 'generated-images');
const localModelMarkerPath = () => path.join(app.getPath('userData'), 'local-coder-ready.json');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const childEnvAllowlist = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE', 'COMSPEC', 'PROGRAMDATA', 'PROGRAMFILES', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'USERNAME', 'USER', 'LOGNAME', 'LANG', 'LANGUAGE', 'LC_ALL', 'TERM', 'COLORTERM', 'CUDA_VISIBLE_DEVICES', 'CUDA_PATH', 'HIP_VISIBLE_DEVICES', 'ROCR_VISIBLE_DEVICES']);
function childEnvironment(overrides = {}, includeProxy = false) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    const normalized = key.toUpperCase();
    const proxySetting = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'REQUESTS_CA_BUNDLE'].includes(normalized);
    if (childEnvAllowlist.has(normalized) || (includeProxy && proxySetting)) env[key] = value;
  }
  return { ...env, ...overrides };
}

function getOllamaExecutable() {
  if (process.env.DEV_AI_OLLAMA_PATH) return process.env.DEV_AI_OLLAMA_PATH;
  const base = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '../build-resources');
  return path.join(base, 'ollama', 'ollama.exe');
}
function publishLocalModel(state, progress = '', detail = '') {
  localModelState = { state, model: LOCAL_MODEL, progress: String(progress || '').slice(0, 500), detail: String(detail || '').slice(0, 700) };
  if (win && !win.isDestroyed()) win.webContents.send('local-model:changed', localModelState);
}
async function getLocalModelStatus() {
  try {
    const marker = JSON.parse(await fs.readFile(localModelMarkerPath(), 'utf8'));
    if (marker.model === LOCAL_MODEL && localModelState.state === 'missing') {
      localModelState = { state: 'ready', model: LOCAL_MODEL, progress: '100%', detail: 'Local coding model is downloaded.' };
    }
  } catch {}
  return localModelState;
}
async function reserveLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}
async function ensureOllamaServer() {
  if (ollamaReadyPromise) return ollamaReadyPromise;
  ollamaReadyPromise = (async () => {
    const executable = getOllamaExecutable();
    await fs.access(executable).catch(() => { throw new Error('The bundled local model runtime is missing. Install the latest Dev AI Windows build.'); });
    ollamaPort = await reserveLoopbackPort();
    const modelDirectory = path.join(app.getPath('userData'), 'local-models');
    await fs.mkdir(modelDirectory, { recursive: true });
    const env = childEnvironment({ OLLAMA_HOST: `127.0.0.1:${ollamaPort}`, OLLAMA_MODELS: modelDirectory, OLLAMA_NO_CLOUD: '1' }, true);
    publishLocalModel('starting', '', 'Starting the private local inference service on this device…');
    const child = spawn(executable, ['serve'], { cwd: path.dirname(executable), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    ollamaChild = child;
    let stderrTail = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { stderrTail = (stderrTail + chunk).slice(-2500); });
    child.on('error', error => { publishLocalModel('error', '', `Could not start the local model service: ${error.message}`); });
    child.on('exit', (code, signal) => {
      if (ollamaChild === child) {
        ollamaChild = null; ollamaReadyPromise = null; ollamaPort = 0;
        if (code !== 0 && code !== null) publishLocalModel('error', '', `The local model service exited (${code}). ${stderrTail.trim().slice(-500)}`);
        else if (!isQuitting) publishLocalModel('missing', '', 'The local model service stopped. It will restart when needed.');
      }
    });
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`The bundled local model service stopped during startup. ${stderrTail.trim().slice(-800)}`);
      try {
        const response = await fetch(`http://127.0.0.1:${ollamaPort}/api/tags`, { signal: AbortSignal.timeout(2000) });
        if (response.ok) return { port: ollamaPort, env };
      } catch {}
      await sleep(350);
    }
    try { child.kill(); } catch {}
    throw new Error('The bundled local model service did not become ready in time.');
  })().catch(error => { ollamaReadyPromise = null; publishLocalModel('error', '', error.message || String(error)); throw error; });
  return ollamaReadyPromise;
}
async function localModelInstalled(port) {
  const response = await fetch(`http://127.0.0.1:${port}/api/tags`, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Local model service returned ${response.status} while checking installed models.`);
  const data = await response.json();
  return (data.models || []).some(item => [item.name, item.model].includes(LOCAL_MODEL) || [item.name, item.model].includes(`${LOCAL_MODEL}:latest`));
}
async function pullLocalModel(port, task) {
  publishLocalModel('downloading', 'Preparing download…', `Downloading ${LOCAL_MODEL} from Ollama's public model registry (about 4.7 GB). Once downloaded, coding inference runs locally.`);
  if (task) noteTask(task, `Downloading the local coding model (${LOCAL_MODEL}, about 4.7 GB)…`, 'running');
  const executable = getOllamaExecutable();
  const env = childEnvironment({ OLLAMA_HOST: `127.0.0.1:${port}`, OLLAMA_MODELS: path.join(app.getPath('userData'), 'local-models'), OLLAMA_NO_CLOUD: '1' }, true);
  const child = spawn(executable, ['pull', LOCAL_MODEL], { cwd: path.dirname(executable), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  localPullChild = child;
  if (task) taskProcesses.set(task.id, child);
  let output = '';
  let errorTail = '';
  const processChunk = chunk => {
    output += chunk;
    const lines = output.split(/[\r\n]/); output = lines.pop() || '';
    for (const line of lines) {
      const text = line.trim();
      if (!text) continue;
      const pct = text.match(/\b(\d{1,3})%\b/);
      const progress = pct ? `${pct[1]}% · ${text.slice(-150)}` : text.slice(-220);
      publishLocalModel('downloading', progress, `Downloading ${LOCAL_MODEL} (about 4.7 GB). Model files stay in this app's local data directory.`);
      if (task) noteTask(task, `Local model download · ${progress}`, 'running');
    }
  };
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', processChunk);
  child.stderr.on('data', chunk => { errorTail = (errorTail + chunk).slice(-3500); processChunk(chunk); });
  try {
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => code === 0 ? resolve() : reject(new Error(`Local model download failed (${code === null ? signal || 'stopped' : `exit ${code}`}). ${errorTail.trim().slice(-1200)}`)));
    });
    await fs.writeFile(localModelMarkerPath(), JSON.stringify({ model: LOCAL_MODEL, downloadedAt: Date.now() }), { mode: 0o600 });
    publishLocalModel('ready', '100%', 'Local coding model downloaded. Code tasks now run on this device.');
  } finally {
    if (localPullChild === child) localPullChild = null;
    if (task && taskProcesses.get(task.id) === child) taskProcesses.delete(task.id);
  }
}
async function ensureLocalModel(task = null) {
  if (localModelEnsurePromise) return localModelEnsurePromise;
  localModelEnsurePromise = (async () => {
    const { port } = await ensureOllamaServer();
    const installed = await localModelInstalled(port);
    if (task && cancelledTasks.has(task.id)) return { port, model: LOCAL_MODEL };
    if (!installed) await pullLocalModel(port, task);
    else publishLocalModel('ready', '100%', 'Local coding model is available on this device.');
    return { port, model: LOCAL_MODEL };
  })().catch(error => {
    publishLocalModel('error', '', error.message || String(error));
    throw error;
  }).finally(() => { localModelEnsurePromise = null; });
  return localModelEnsurePromise;
}

async function readStoredSettings() {
  try { return JSON.parse(await fs.readFile(settingsPath(), 'utf8')); }
  catch { return {}; }
}
async function getGeminiKey() {
  const raw = await readStoredSettings();
  const encrypted = raw.gemini?.apiKeyEncrypted || raw.provider?.apiKeyEncrypted;
  if (!encrypted || !safeStorage.isEncryptionAvailable()) return '';
  try { return safeStorage.decryptString(Buffer.from(encrypted, 'base64')); }
  catch { return ''; }
}
async function getStoredMcpServers(raw = null) {
  const source = raw || await readStoredSettings();
  let servers = source.mcpServers || [];
  if (source.mcpServersEncrypted && safeStorage.isEncryptionAvailable()) {
    try { servers = JSON.parse(safeStorage.decryptString(Buffer.from(source.mcpServersEncrypted, 'base64'))); }
    catch { servers = []; }
  }
  return Array.isArray(servers) ? servers : [];
}
async function getSettings() {
  const raw = await readStoredSettings();
  const hasApiKey = Boolean(raw.gemini?.apiKeyEncrypted || raw.provider?.apiKeyEncrypted);
  const gemini = { ...defaults.gemini, ...(raw.gemini || {}), apiKey: '', hasApiKey };
  delete gemini.apiKeyEncrypted;
  const mcpServers = await getStoredMcpServers(raw);
  const result = {
    ...defaults, ...raw,
    gemini,
    workspace: raw.workspace || '',
    mcpServers: mcpServers.map(server => ({ name: server.name, command: server.command, args: Array.isArray(server.args) ? server.args : [] })),
    recentFiles: raw.recentFiles || []
  };
  delete result.provider;
  delete result.mcpServersEncrypted;
  return result;
}
async function saveSettings(value = {}) {
  const raw = await readStoredSettings();
  const current = await getSettings();
  const incomingGemini = value.gemini || {};
  let encrypted = raw.gemini?.apiKeyEncrypted || raw.provider?.apiKeyEncrypted || '';
  const suppliedKeyValue = typeof incomingGemini.apiKey === 'string' ? incomingGemini.apiKey : value.apiKey;
  const suppliedKey = typeof suppliedKeyValue === 'string' ? suppliedKeyValue.trim() : '';
  if (suppliedKey) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure local storage is unavailable; the Gemini key was not saved.');
    encrypted = safeStorage.encryptString(suppliedKey).toString('base64');
  }
  const next = { ...current, ...value, gemini: { ...current.gemini, ...incomingGemini, model: 'gemini-2.5-flash-lite', apiKey: '', hasApiKey: Boolean(encrypted) } };
  const stored = { ...raw, ...next, gemini: { model: 'gemini-2.5-flash-lite' } };
  delete stored.apiKey;
  const mcpServers = Array.isArray(next.mcpServers) ? next.mcpServers : [];
  const existingMcpServers = await getStoredMcpServers(raw);
  const encryptedMcpServers = mcpServers.map(server => {
    const previous = existingMcpServers.find(item => item.name === server.name);
    const env = Object.hasOwn(server, 'env') ? server.env : previous?.env;
    return {
      name: String(server.name || '').trim(),
      command: String(server.command || '').trim(),
      args: Array.isArray(server.args) ? server.args.map(String) : [],
      env: env && typeof env === 'object' && !Array.isArray(env)
        ? Object.fromEntries(Object.entries(env).filter(([key, val]) => typeof key === 'string' && typeof val === 'string'))
        : {}
    };
  }).filter(server => server.name && server.command);
  delete stored.mcpServers;
  delete stored.mcpServersEncrypted;
  if (encryptedMcpServers.length) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure local storage is unavailable; MCP server settings were not saved.');
    stored.mcpServersEncrypted = safeStorage.encryptString(JSON.stringify(encryptedMcpServers)).toString('base64');
  }
  delete stored.gemini.apiKey;
  delete stored.gemini.hasApiKey;
  if (encrypted) stored.gemini.apiKeyEncrypted = encrypted;
  else delete stored.gemini.apiKeyEncrypted;
  delete stored.provider;
  await fs.mkdir(app.getPath('userData'), { recursive: true });
  await fs.writeFile(settingsPath(), JSON.stringify(stored, null, 2), { mode: 0o600 });
  return getSettings();
}
async function clearGeminiKey() {
  const raw = await readStoredSettings();
  if (raw.gemini) { delete raw.gemini.apiKeyEncrypted; }
  delete raw.provider;
  await fs.writeFile(settingsPath(), JSON.stringify(raw, null, 2), { mode: 0o600 });
  return getSettings();
}
function inside(root, relative) {
  const base = path.resolve(root);
  const target = path.resolve(base, relative || '');
  if (target !== base && !target.startsWith(base + path.sep)) throw new Error('Path is outside the selected workspace.');
  return target;
}
async function workspacePath(root, relative, allowMissing = false) {
  const base = await fs.realpath(root);
  const target = inside(base, relative);
  let resolved;
  try { resolved = await fs.realpath(target); }
  catch (error) {
    if (!allowMissing || error.code !== 'ENOENT') throw error;
    const tail = [];
    let parent = target;
    while (true) {
      try { resolved = path.join(await fs.realpath(parent), ...tail); break; }
      catch (parentError) {
        if (parentError.code !== 'ENOENT' || parent === base) throw parentError;
        tail.unshift(path.basename(parent));
        parent = path.dirname(parent);
      }
    }
  }
  const relativeResolved = path.relative(base, resolved);
  if (relativeResolved === '..' || relativeResolved.startsWith(`..${path.sep}`) || path.isAbsolute(relativeResolved)) throw new Error('Path is outside the selected workspace.');
  return target;
}
function publishMcpStatus() {
  if (win && !win.isDestroyed()) win.webContents.send('mcp:changed', [...mcpSessions.values()].map(x => ({ name: x.name, status: x.status, tools: x.tools || [], error: x.error || '' })));
}
async function disconnectServer(name) {
  const item = mcpSessions.get(name);
  if (item) { try { await item.transport.close(); } catch {} mcpSessions.delete(name); }
  publishMcpStatus();
}
async function connectServer(server) {
  await disconnectServer(server.name);
  const item = { name: server.name, status: 'connecting', tools: [] };
  mcpSessions.set(server.name, item); publishMcpStatus();
  try {
    if (!server.command) throw new Error('A stdio command is required.');
    const transport = new StdioClientTransport({ command: server.command, args: server.args || [], env: childEnvironment(server.env || {}), cwd: server.cwd || undefined, stderr: 'pipe' });
    const client = new Client({ name: 'dev-ai', version: app.getVersion() }, { capabilities: {} });
    item.transport = transport;
    item.client = client;
    await client.connect(transport);
    const response = await client.listTools();
    Object.assign(item, { status: 'connected', client, transport, tools: response.tools || [] });
  } catch (e) {
    try { await item.transport?.close(); } catch {}
    Object.assign(item, { status: 'error', error: e.message || String(e) });
  }
  publishMcpStatus();
  return { name: item.name, status: item.status, tools: item.tools, error: item.error || '' };
}
async function connectSavedServer(name) {
  const server = (await getStoredMcpServers()).find(item => item.name === String(name));
  if (!server) throw new Error(`MCP server ${name} is not configured.`);
  return connectServer(server);
}
async function callMcpTool(serverName, toolName, args, taskId = '') {
  const item = mcpSessions.get(serverName);
  if (!item || item.status !== 'connected') throw new Error(`MCP server ${serverName} is not connected.`);
  const details = JSON.stringify(args || {}, null, 2);
  if (details.length > 12000) return { isError: true, content: [{ type: 'text', text: 'Tool call was not run: its arguments exceed the 12,000-character approval limit, so they could not be reviewed in full.' }] };
  const result = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Run tool', 'Cancel'], defaultId: 1, cancelId: 1, title: 'MCP tool approval', message: `Allow ${serverName} to run “${toolName}”?`, detail: details });
  if (taskId && cancelledTasks.has(taskId)) return { isError: true, content: [{ type: 'text', text: 'Task was cancelled before the tool call ran.' }] };
  if (result.response !== 0) return { isError: true, content: [{ type: 'text', text: 'User denied this tool call.' }] };
  return item.client.callTool({ name: toolName, arguments: args || {} });
}
function createWindow() {
  win = new BrowserWindow({ width: 1440, height: 940, minWidth: 960, minHeight: 680, backgroundColor: '#101112', title: 'Dev AI', webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  if (process.env.VITE_DEV_SERVER_URL) win.loadURL(process.env.VITE_DEV_SERVER_URL); else win.loadFile(path.join(__dirname, '../dist/index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https:')) shell.openExternal(url); return { action: 'deny' }; });
}
function taskView(task) {
  const { id, clientTaskId, conversationId, mode, kind, status, progress, content, error, imageId, events, created, updated } = task;
  return { id, clientTaskId, conversationId, mode, kind, status, progress, content, error, imageId, events, created, updated };
}
function publishTask(task) {
  task.updated = Date.now();
  if (win && !win.isDestroyed()) win.webContents.send('task:changed', taskView(task));
}
function newTask(kind, prompt, requestedId, conversationId = '', mode = 'Auto') {
  const id = /^[a-f0-9-]{36}$/i.test(String(requestedId || '')) && !tasks.has(requestedId) ? requestedId : crypto.randomUUID();
  const task = { id, clientTaskId: requestedId || '', conversationId, mode, kind, prompt, status: 'queued', progress: 'Queued', content: '', error: '', imageId: '', events: [], created: Date.now(), updated: Date.now() };
  tasks.set(task.id, task);
  while (tasks.size > MAX_TASKS) tasks.delete(tasks.keys().next().value);
  publishTask(task);
  return task;
}
function noteTask(task, text, status = task.status) {
  task.status = status;
  task.progress = String(text || '').slice(0, 700);
  if (text) task.events = [...task.events, { time: Date.now(), text: String(text).slice(0, 350) }].slice(-30);
  publishTask(task);
}
function classify(prompt, mode) {
  const text = String(prompt || '');
  const imageIntent = (/\b(create|generate|draw|paint|make|design|render|produce|illustrate|sketch)\b/i.test(text) && /\b(image|picture|illustration|artwork|wallpaper|poster|logo|icon|portrait|drawing|sketch|avatar|cover art)\b/i.test(text))
    || /\b(?:draw|paint|illustrate|sketch)\s+(?:(?:me|us)\s+)?(?:a|an|the)\s+(?!conclusion\b|comparison\b|chart\b|diagram\b|graph\b|table\b|plan\b|line\b|distinction\b)[a-z]/i.test(text);
  if (mode === 'Image' || imageIntent) return 'drawable';
  if (mode === 'Code' || mode === 'Codex' || mode === 'App builder') return 'codex';
  if (mode === 'Chat') return 'gemini';
  const codeIntent = /\b(code|coding|program(?:ming)?|script|function|class|debug|bug|refactor|repo(?:sitory)?|workspace|source file|terminal|unit test|compile|syntax error)\b/i.test(text)
    || /\b(build|create|make|develop|implement|fix|improve|update|test)\b.{0,60}\b(app|website|web app|game|tool|program|script|project|feature|component|API|code)\b/i.test(text);
  if (codeIntent && !['Slides', 'Docs'].includes(mode)) return 'codex';
  return 'gemini';
}

ipcMain.handle('settings:get', getSettings);
ipcMain.handle('settings:save', (_e, value) => saveSettings(value));
ipcMain.handle('settings:clear-gemini-key', clearGeminiKey);
ipcMain.handle('voice:transcribe', async (_e, payload) => {
  const key = await getGeminiKey();
  if (!key) throw new Error('Add your Gemini API key in Settings before using voice input.');
  const mimeType = String(payload?.mimeType || 'audio/webm').trim().toLowerCase();
  const audioBase64 = String(payload?.audioBase64 || '');
  if (!/^audio\/(webm|wav|mp4|mpeg|ogg)(;[^,]{1,80})?$/.test(mimeType)) throw new Error('This microphone recording format is not supported. Try recording again.');
  if (!audioBase64 || audioBase64.length > 16 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(audioBase64)) throw new Error('The recording is empty or too large. Keep voice messages under 30 seconds.');
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [
      { text: 'Transcribe the spoken words in this audio verbatim. Return only the transcript, with no introduction, labels, or commentary.' },
      { inlineData: { mimeType, data: audioBase64 } }
    ] }], generationConfig: { temperature: 0, maxOutputTokens: 1200 } }),
    signal: AbortSignal.timeout(120000)
  });
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error(`Gemini returned an unreadable voice response (${response.status}).`); }
  if (!response.ok) throw new Error(`Gemini 2.5 Flash Lite transcription failed (${response.status}): ${String(data.error?.message || raw).slice(0, 700)}`);
  const transcript = (data.candidates?.[0]?.content?.parts || []).filter(part => typeof part.text === 'string').map(part => part.text).join('').trim();
  if (!transcript) throw new Error('Gemini 2.5 Flash Lite returned no transcript. Check model access and try again.');
  return { transcript };
});
ipcMain.handle('workspace:choose', async () => {
  const result = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  if (result.canceled || !result.filePaths[0]) return null;
  await saveSettings({ workspace: result.filePaths[0] }); return result.filePaths[0];
});
ipcMain.handle('workspace:list', async (_e, folder = '') => {
  const { workspace } = await getSettings(); if (!workspace) throw new Error('Choose a workspace first.');
  const workspaceRoot = await fs.realpath(workspace);
  const current = await workspacePath(workspace, folder);
  const entries = await fs.readdir(current, { withFileTypes: true });
  return entries.filter(x => !x.name.startsWith('.') && !['node_modules','dist','build','.git'].includes(x.name)).map(x => ({ name: x.name, directory: x.isDirectory(), path: path.relative(workspaceRoot, path.join(current, x.name)).split(path.sep).join('/') })).sort((a,b) => Number(b.directory)-Number(a.directory) || a.name.localeCompare(b.name));
});
ipcMain.handle('workspace:read', async (_e, rel) => {
  const { workspace } = await getSettings(); if (!workspace) throw new Error('Choose a workspace first.');
  const file = await workspacePath(workspace, rel); const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > 1_000_000) throw new Error('Only text files smaller than 1 MB can be opened.');
  return fs.readFile(file, 'utf8');
});
ipcMain.handle('workspace:write', async (_e, rel, content) => {
  const { workspace } = await getSettings(); if (!workspace) throw new Error('Choose a workspace first.');
  const file = await workspacePath(workspace, rel, true);
  const answer = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Save file', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Confirm file change', message: `Save changes to ${rel}?`, detail: 'This writes the editor content into your selected local workspace.' });
  if (answer.response !== 0) return false;
  await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, String(content), 'utf8'); return true;
});
ipcMain.handle('artifact:save', async (_e, name, content) => {
  const result = await dialog.showSaveDialog(win, { defaultPath: name || 'dev-ai-artifact.md', filters: [{ name: 'Markdown', extensions: ['md'] }, { name: 'HTML', extensions: ['html'] }, { name: 'Text', extensions: ['txt'] }, { name: 'All files', extensions: ['*'] }] });
  if (result.canceled || !result.filePath) return null;
  await fs.writeFile(result.filePath, String(content), 'utf8'); return result.filePath;
});
ipcMain.handle('mcp:connect', (_e, name) => connectSavedServer(name));
ipcMain.handle('mcp:disconnect', async (_e, name) => { await disconnectServer(name); return true; });
ipcMain.handle('mcp:status', () => [...mcpSessions.values()].map(x => ({ name: x.name, status: x.status, tools: x.tools || [], error: x.error || '' })));
ipcMain.handle('tasks:list', () => [...tasks.values()].map(taskView));
ipcMain.handle('tasks:cancel', async (_e, id) => {
  const task = tasks.get(String(id));
  if (!task || !['queued', 'running'].includes(task.status)) return false;
  cancelledTasks.add(task.id);
  taskControllers.get(task.id)?.abort();
  const child = taskProcesses.get(task.id);
  if (child) { try { child.kill(); } catch {} }
  task.content ||= 'Task cancelled by user.';
  noteTask(task, 'Task cancelled by user.', 'cancelled');
  return true;
});
ipcMain.handle('images:get', async (_e, id) => {
  if (!/^[a-f0-9-]{36}$/i.test(String(id))) throw new Error('Invalid image identifier.');
  const data = await fs.readFile(path.join(generatedPath(), `${id}.png`));
  return `data:image/png;base64,${data.toString('base64')}`;
});
ipcMain.handle('images:save', async (_e, id) => {
  if (!/^[a-f0-9-]{36}$/i.test(String(id))) throw new Error('Invalid image identifier.');
  const result = await dialog.showSaveDialog(win, { defaultPath: 'drawable-image.png', filters: [{ name: 'PNG image', extensions: ['png'] }] });
  if (result.canceled || !result.filePath) return null;
  await fs.copyFile(path.join(generatedPath(), `${id}.png`), result.filePath);
  return result.filePath;
});
ipcMain.handle('local-model:status', () => getLocalModelStatus());
ipcMain.handle('local-model:ensure', async () => {
  try { await ensureLocalModel(); return await getLocalModelStatus(); }
  catch (error) { return { ...(await getLocalModelStatus()), state: 'error', detail: error.message || String(error) }; }
});
ipcMain.handle('ai:submit', async (_e, payload) => {
  const prompt = String(payload?.prompt || '').trim();
  if (!prompt) throw new Error('Enter a message first.');
  const kind = classify(prompt, payload.mode || 'Code');
  const task = newTask(kind, prompt, payload?.clientTaskId, String(payload?.conversationId || ''), String(payload?.mode || 'Auto'));
  const input = { ...payload, prompt, taskId: task.id };
  if (kind === 'drawable') {
    drawableQueue.push(input); pumpDrawableQueue();
  } else if (kind === 'codex') {
    void runCodexTask(input);
  } else {
    void runGeminiTask(input);
  }
  return task.id;
});

function geminiSchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return { type: 'OBJECT', properties: {} };
  const result = {};
  if (typeof schema.type === 'string') result.type = schema.type.toUpperCase();
  if (typeof schema.description === 'string') result.description = schema.description.slice(0, 1000);
  if (Array.isArray(schema.required)) result.required = schema.required.filter(x => typeof x === 'string');
  if (Array.isArray(schema.enum)) result.enum = schema.enum.slice(0, 100);
  if (schema.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties)) {
    result.properties = Object.fromEntries(Object.entries(schema.properties).slice(0, 100).map(([key, value]) => [key, geminiSchema(value)]));
  }
  if (schema.items && typeof schema.items === 'object') result.items = geminiSchema(schema.items);
  if (!result.type) result.type = result.properties ? 'OBJECT' : 'STRING';
  return result;
}
function geminiMcpTools() {
  const declarations = [];
  const targets = new Map();
  let index = 0;
  for (const server of mcpSessions.values()) {
    if (server.status !== 'connected') continue;
    for (const tool of server.tools || []) {
      if (declarations.length >= 50) break;
      const name = `mcp_${index++}_${String(tool.name || 'tool').replace(/[^a-zA-Z0-9_]/g, '_')}`.slice(0, 64);
      declarations.push({ name, description: `${server.name}: ${String(tool.description || tool.name).slice(0, 900)}`, parameters: geminiSchema(tool.inputSchema) });
      targets.set(name, { serverName: server.name, toolName: tool.name });
    }
  }
  return { declarations, targets };
}
function mcpResultForGemini(result) {
  const content = Array.isArray(result?.content) ? result.content.slice(0, 30).map(item => {
    if (item?.type === 'text') return { type: 'text', text: String(item.text || '').slice(0, 12000) };
    if (item?.type === 'image') return { type: 'image', mimeType: String(item.mimeType || 'image/unknown'), note: 'Image payload omitted from text context.' };
    return { type: String(item?.type || 'resource'), text: JSON.stringify(item).slice(0, 4000) };
  }) : [];
  return { isError: Boolean(result?.isError), content };
}
async function runGeminiTask(input) {
  const task = tasks.get(input.taskId);
  if (!task) return;
  const controller = new AbortController();
  taskControllers.set(task.id, controller);
  try {
    const key = await getGeminiKey();
    if (!key) throw new Error('Add your Gemini API key in Settings to use general chat. Dev AI does not require a separate API key.');
    noteTask(task, 'Sending to Gemini 2.5 Flash Lite…', 'running');
    const prior = Array.isArray(input.messages) ? input.messages : [];
    const history = prior.filter(m => ['user','assistant'].includes(m.role) && typeof m.content === 'string').slice(-24).map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content.slice(0, 12000) }] }));
    const modeGuidance = input.mode === 'Slides' ? 'Create a useful slide-deck outline with a title, audience, and slide-by-slide titles, key points, and suggested visuals. Do not claim to create a native PowerPoint file.\n\n'
      : input.mode === 'Docs' ? 'Draft a well-structured document in Markdown, with an appropriate title, sections, and a concise conclusion.\n\n' : '';
    history.push({ role: 'user', parts: [{ text: `${modeGuidance}${input.prompt.slice(0, 12000)}` }] });
    const system = 'You are Dev AI, a helpful general-purpose assistant. Coding tasks are routed to Codex; do not access local files or execute commands yourself. Connected MCP tools may be used when useful, but every call requires explicit user approval. Be clear, accurate, and honest about limitations. Format useful outputs in Markdown. Dev AI is an MVP: it can draft text and plans, but does not create native PowerPoint files or publish applications by itself.';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent`;
    const { declarations, targets } = geminiMcpTools();
    let answer = '';
    for (let round = 0; round < 6; round++) {
      const request = { systemInstruction: { parts: [{ text: system }] }, contents: history, generationConfig: { temperature: 0.35, maxOutputTokens: 4096 } };
      if (declarations.length) {
        request.tools = [{ functionDeclarations: declarations }];
        request.toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
      }
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(request), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]) });
      const raw = await response.text();
      let data; try { data = JSON.parse(raw); } catch { throw new Error(`Gemini returned an unreadable response (${response.status}).`); }
      if (!response.ok) {
        const details = data.error?.message || raw.slice(0, 500);
        if ([400,403,404].includes(response.status)) throw new Error(`Gemini API error ${response.status}: ${details}. Check the API key, project access, and availability of gemini-2.5-flash-lite.`);
        throw new Error(`Gemini API error ${response.status}: ${details}`);
      }
      const parts = data.candidates?.[0]?.content?.parts || [];
      const calls = parts.filter(part => part.functionCall?.name);
      if (!calls.length) {
        answer = parts.filter(part => typeof part.text === 'string' && !part.thought).map(part => part.text).join('').trim();
        break;
      }
      if (round === 5) throw new Error('Gemini reached the MCP tool-call limit for this request.');
      history.push({ role: 'model', parts });
      for (const part of calls) {
        const call = part.functionCall;
        const target = targets.get(call.name);
        let result;
        if (!target) result = { isError: true, error: 'The requested MCP tool is no longer connected.' };
        else {
          noteTask(task, `Waiting for approval to run ${target.serverName} · ${target.toolName}…`, 'running');
          try { result = mcpResultForGemini(await callMcpTool(target.serverName, target.toolName, call.args || {}, task.id)); }
          catch (error) { result = { isError: true, error: error.message || String(error) }; }
          if (cancelledTasks.has(task.id)) { noteTask(task, 'Task cancelled by user.', 'cancelled'); return; }
        }
        history.push({ role: 'user', parts: [{ functionResponse: { name: call.name, response: { result } } }] });
      }
    }
    if (!answer) throw new Error('Gemini returned no text. The response may have been blocked or the model may be unavailable.');
    task.content = answer;
    noteTask(task, 'Gemini finished.', 'complete');
  } catch (error) {
    if (cancelledTasks.has(task.id)) noteTask(task, 'Task cancelled by user.', 'cancelled');
    else { task.error = error.message || String(error); noteTask(task, task.error, 'error'); }
  } finally {
    taskControllers.delete(task.id);
    cancelledTasks.delete(task.id);
  }
}

function getCodexExecutable() {
  if (process.env.DEV_AI_CODEX_PATH) return process.env.DEV_AI_CODEX_PATH;
  const base = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '../build-resources');
  return path.join(base, 'codex', process.platform === 'win32' ? 'codex.exe' : 'codex');
}
async function getCodexEnvironment(port) {
  const home = codexHome();
  await fs.mkdir(home, { recursive: true });
  const config = path.join(home, 'config.toml');
  const configText = `model = "${LOCAL_MODEL}"\nmodel_context_window = 32768\noss_provider = "ollama"\napproval_policy = "never"\nsandbox_mode = "workspace-write"\nweb_search = "disabled"\n\n[sandbox_workspace_write]\nnetwork_access = false\n`;
  await fs.writeFile(config, configText, { mode: 0o600 });
  return childEnvironment({ CODEX_HOME: home, CODEX_OSS_BASE_URL: `http://127.0.0.1:${port}/v1`, OLLAMA_NO_CLOUD: '1', DO_NOT_TRACK: '1' });
}
function parseCodexEvent(task, line) {
  let event;
  try { event = JSON.parse(line); } catch { return; }
  if (event.type === 'item.started') {
    const item = event.item || {};
    const label = item.type === 'command_execution' ? `Codex is running a workspace command${item.command ? `: ${String(item.command).slice(0, 160)}` : ''}`
      : item.type === 'file_change' ? 'Codex is editing project files'
      : item.type === 'mcp_tool_call' ? 'Codex is calling an MCP tool'
      : item.type === 'web_search' ? 'Codex is searching the web'
      : `Codex started ${String(item.type || 'a step').replaceAll('_', ' ')}`;
    noteTask(task, label, 'running');
  } else if (event.type === 'item.completed') {
    const item = event.item || {};
    if (item.type === 'agent_message' && item.text) task.content = String(item.text);
    else if (item.type === 'file_change') noteTask(task, 'Codex applied a file change.', 'running');
    else if (item.type === 'command_execution') noteTask(task, 'Codex finished a workspace command.', 'running');
  } else if (event.type === 'turn.started') noteTask(task, 'Codex started a turn.', 'running');
  else if (event.type === 'turn.completed') noteTask(task, 'Codex completed the task.', 'running');
  else if (event.type === 'turn.failed' || event.type === 'error') task.error = String(event.message || event.error?.message || 'Codex reported an error.');
}
async function runCodexTask(input) {
  const task = tasks.get(input.taskId);
  if (!task) return;
  try {
    const { workspace } = await getSettings();
    if (!workspace) throw new Error('Choose a project folder first. The local coding agent is confined to that selected workspace.');
    noteTask(task, 'Preparing the local coding model…', 'running');
    const local = await ensureLocalModel(task);
    if (cancelledTasks.has(task.id)) return;
    const executable = getCodexExecutable();
    await fs.access(executable).catch(() => { throw new Error('The bundled Codex CLI was not found. Run the Windows build workflow again.'); });
    const env = await getCodexEnvironment(local.port);
    const history = (Array.isArray(input.messages) ? input.messages : []).filter(m => ['user','assistant'].includes(m.role) && typeof m.content === 'string').slice(-8).map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.slice(0, 1800)}`).join('\n\n');
    const prompt = `Work on the user's request in the selected project. Inspect files before editing, make focused changes, and run relevant tests when practical. Report what changed and tests/results. Do not claim success if a command failed.\n\n${history ? `Recent conversation context:\n${history}\n\n` : ''}Current request:\n${input.prompt.slice(0, 12000)}`;
    noteTask(task, `Starting Codex with ${LOCAL_MODEL} via the local-only Ollama Responses API…`, 'running');
    const args = ['--oss', '--local-provider', 'ollama', '-m', LOCAL_MODEL, 'exec', '--json', '--skip-git-repo-check', '--sandbox', 'workspace-write', '--cd', workspace, '-'];
    const child = spawn(executable, args, { cwd: workspace, env, windowsHide: true, stdio: ['pipe','pipe','pipe'] });
    taskProcesses.set(task.id, child);
    let stdoutBuffer = ''; let stderrTail = '';
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      stdoutBuffer += chunk;
      const lines = stdoutBuffer.split(/\r?\n/); stdoutBuffer = lines.pop() || '';
      for (const line of lines) if (line.trim()) parseCodexEvent(task, line);
    });
    child.stderr.on('data', chunk => { stderrTail = (stderrTail + chunk).slice(-5000); });
    child.stdin.end(prompt);
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => {
        if (stdoutBuffer.trim()) parseCodexEvent(task, stdoutBuffer.trim());
        if (cancelledTasks.has(task.id)) resolve();
        else if (code === 0) resolve(); else reject(new Error(`Local Codex exited ${code === null ? `(${signal || 'stopped'})` : `with code ${code}`}.${stderrTail.trim() ? ` ${stderrTail.trim().slice(-1200)}` : ''}`));
      });
    });
    taskProcesses.delete(task.id);
    if (cancelledTasks.has(task.id)) return;
    if (task.error) throw new Error(task.error);
    if (!task.content) task.content = 'Codex completed the run. Check the selected workspace for its changes.';
    noteTask(task, 'Codex completed the task.', 'complete');
  } catch (error) {
    taskProcesses.delete(task.id);
    if (cancelledTasks.has(task.id)) { noteTask(task, 'Task cancelled by user.', 'cancelled'); return; }
    task.error = error.message || String(error);
    noteTask(task, task.error, 'error');
  } finally {
    taskProcesses.delete(task.id);
    cancelledTasks.delete(task.id);
  }
}

function getDrawableExecutable() {
  if (process.env.DEV_AI_DRAWABLE_PATH) return process.env.DEV_AI_DRAWABLE_PATH;
  const base = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '../build-resources');
  return path.join(base, 'drawable', 'Drawable.exe');
}
async function ensureDrawableBridge() {
  if (drawableReadyPromise) return drawableReadyPromise;
  drawableReadyPromise = (async () => {
    const executable = getDrawableExecutable();
    await fs.access(executable).catch(() => { throw new Error('Drawable is missing from this installation. Run the Windows build workflow again.'); });
    const bridgeDir = path.join(app.getPath('userData'), 'drawable-bridge');
    await fs.mkdir(bridgeDir, { recursive: true });
    const token = crypto.randomBytes(32).toString('hex');
    const configFile = path.join(bridgeDir, 'startup.json');
    const readyFile = path.join(bridgeDir, 'ready.json');
    await fs.rm(readyFile, { force: true });
    await fs.writeFile(configFile, JSON.stringify({ token, readyFile }), { mode: 0o600 });
    const child = spawn(executable, ['--dev-ai-bridge', configFile], { cwd: app.getPath('userData'), env: childEnvironment(), windowsHide: true, stdio: 'ignore' });
    drawableChild = child;
    let launchError = '';
    child.on('error', error => { launchError = error.message; });
    child.on('exit', () => { if (drawableChild === child) { drawableChild = null; drawableReadyPromise = null; } });
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      if (launchError) throw new Error(`Could not launch Drawable: ${launchError}`);
      if (child.exitCode !== null) throw new Error(`Drawable closed during startup (exit code ${child.exitCode}).`);
      try {
        const ready = JSON.parse(await fs.readFile(readyFile, 'utf8'));
        if (Number.isInteger(ready.port) && ready.port > 0 && ready.port < 65536) {
          await fs.rm(configFile, { force: true });
          return { port: ready.port, token };
        }
      } catch {}
      await sleep(400);
    }
    child.kill();
    throw new Error('Drawable did not start its local bridge in time. The image model may take longer only after generation begins; this is the bridge startup timeout.');
  })().catch(error => { drawableReadyPromise = null; throw error; });
  return drawableReadyPromise;
}
async function drawableFetch(bridge, method, endpoint, body) {
  const response = await fetch(`http://127.0.0.1:${bridge.port}${endpoint}`, { method, headers: { 'Content-Type': 'application/json', 'X-DevAI-Token': bridge.token }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  const raw = await response.text();
  let data; try { data = JSON.parse(raw); } catch { throw new Error(`Drawable local bridge returned invalid JSON (${response.status}).`); }
  if (!response.ok) throw new Error(data.error || `Drawable bridge returned ${response.status}.`);
  return data;
}
async function runDrawableTask(input) {
  const task = tasks.get(input.taskId);
  if (!task) return;
  try {
    if (cancelledTasks.has(task.id)) { noteTask(task, 'Task cancelled by user.', 'cancelled'); return; }
    noteTask(task, 'Starting Drawable in the background…', 'running');
    const bridge = await ensureDrawableBridge();
    if (cancelledTasks.has(task.id)) { noteTask(task, 'Task cancelled by user.', 'cancelled'); return; }
    noteTask(task, 'Sending the image prompt to Drawable. First use downloads its image model.', 'running');
    const created = await drawableFetch(bridge, 'POST', '/jobs', { prompt: input.prompt });
    if (cancelledTasks.has(task.id)) { noteTask(task, 'Task cancelled by user.', 'cancelled'); return; }
    const deadline = Date.now() + 45 * 60 * 1000;
    let lastProgress = '';
    while (Date.now() < deadline) {
      if (cancelledTasks.has(task.id)) { noteTask(task, 'Task cancelled by user.', 'cancelled'); return; }
      await sleep(1300);
      const job = await drawableFetch(bridge, 'GET', `/jobs/${encodeURIComponent(created.jobId)}`);
      if (job.progress && job.progress !== lastProgress) { lastProgress = job.progress; noteTask(task, `Drawable: ${lastProgress}`, 'running'); }
      if (job.status === 'error') throw new Error(job.error || 'Drawable failed to create the image.');
      if (job.status === 'complete') {
        if (!job.image) throw new Error('Drawable finished without returning an image.');
        await fs.mkdir(generatedPath(), { recursive: true });
        await fs.writeFile(path.join(generatedPath(), `${task.id}.png`), Buffer.from(job.image, 'base64'));
        task.imageId = task.id;
        task.content = job.message || 'Drawable finished the image.';
        noteTask(task, 'Drawable finished the image.', 'complete');
        return;
      }
    }
    throw new Error('Drawable image generation exceeded the 45-minute limit.');
  } catch (error) {
    if (cancelledTasks.has(task.id)) noteTask(task, 'Task cancelled by user.', 'cancelled');
    else { task.error = error.message || String(error); noteTask(task, task.error, 'error'); }
  } finally {
    cancelledTasks.delete(task.id);
  }
}
async function pumpDrawableQueue() {
  if (drawableQueueActive) return;
  drawableQueueActive = true;
  try {
    while (drawableQueue.length) await runDrawableTask(drawableQueue.shift());
  } finally { drawableQueueActive = false; }
}

app.whenReady().then(async () => {
  await fs.mkdir(app.getPath('userData'), { recursive: true });
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => permission === 'media');
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const audioOnly = permission === 'media' && details?.mediaTypes?.includes('audio') && !details.mediaTypes.includes('video');
    callback(Boolean(audioOnly));
  });
  createWindow();
  const settings = await getSettings();
  for (const server of settings.mcpServers || []) connectSavedServer(server.name).catch(() => {});
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('before-quit', () => {
  isQuitting = true;
  for (const controller of taskControllers.values()) controller.abort();
  for (const child of taskProcesses.values()) { try { child.kill(); } catch {} }
  for (const item of mcpSessions.values()) { try { item.transport.close(); } catch {} }
  if (drawableChild && !drawableChild.killed) { try { drawableChild.kill(); } catch {} }
  if (localPullChild && !localPullChild.killed) { try { localPullChild.kill(); } catch {} }
  if (ollamaChild && !ollamaChild.killed) { try { ollamaChild.kill(); } catch {} }
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
