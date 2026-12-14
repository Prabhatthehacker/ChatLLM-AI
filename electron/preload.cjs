const { contextBridge, ipcRenderer } = require('electron');

const subscribe = (channel, callback) => {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('devAI', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: settings => ipcRenderer.invoke('settings:save', settings),
  clearGeminiKey: () => ipcRenderer.invoke('settings:clear-gemini-key'),
  transcribeVoice: payload => ipcRenderer.invoke('voice:transcribe', payload),
  chooseWorkspace: () => ipcRenderer.invoke('workspace:choose'),
  listFiles: folder => ipcRenderer.invoke('workspace:list', folder),
  readFile: file => ipcRenderer.invoke('workspace:read', file),
  writeFile: (file, content) => ipcRenderer.invoke('workspace:write', file, content),
  saveArtifact: (name, content) => ipcRenderer.invoke('artifact:save', name, content),
  saveImage: id => ipcRenderer.invoke('images:save', id),
  getImage: id => ipcRenderer.invoke('images:get', id),
  connectMcp: name => ipcRenderer.invoke('mcp:connect', name),
  disconnectMcp: name => ipcRenderer.invoke('mcp:disconnect', name),
  getMcpStatus: () => ipcRenderer.invoke('mcp:status'),
  submitTask: payload => ipcRenderer.invoke('ai:submit', payload),
  getTasks: () => ipcRenderer.invoke('tasks:list'),
  cancelTask: id => ipcRenderer.invoke('tasks:cancel', id),
  localModelStatus: () => ipcRenderer.invoke('local-model:status'),
  ensureLocalModel: () => ipcRenderer.invoke('local-model:ensure'),
  onTaskChanged: callback => subscribe('task:changed', callback),
  onMcpChanged: callback => subscribe('mcp:changed', callback),
  onLocalModelChanged: callback => subscribe('local-model:changed', callback)
});
