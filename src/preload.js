const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,

  ready: () => ipcRenderer.send('renderer-ready'),
  openFileDialog: () => ipcRenderer.send('open-file-dialog'),
  openPath: (p) => ipcRenderer.send('open-path', p),
  openExternal: (url) => ipcRenderer.send('open-external', url),
  getPathForFile: (file) => webUtils.getPathForFile(file),

  find: (text, forward, findNext) => ipcRenderer.send('find', { text, forward, findNext }),
  findStop: () => ipcRenderer.send('find-stop'),
  exportHtml: (payload) => ipcRenderer.invoke('export-html', payload),
  saveFile: (path, content) => ipcRenderer.invoke('save-file', { path, content }),

  onFileOpened: (cb) => ipcRenderer.on('file-opened', (_e, data) => cb(data)),
  onFileUpdated: (cb) => ipcRenderer.on('file-updated', (_e, data) => cb(data)),
  onToggleToc: (cb) => ipcRenderer.on('toggle-toc', () => cb()),
  onToggleTheme: (cb) => ipcRenderer.on('toggle-theme', () => cb()),
  onShowFind: (cb) => ipcRenderer.on('show-find', () => cb()),
  onRequestExport: (cb) => ipcRenderer.on('request-export', () => cb()),
  onToggleEdit: (cb) => ipcRenderer.on('toggle-edit', () => cb()),
  onSaveRequest: (cb) => ipcRenderer.on('save-request', () => cb()),
  onFindResult: (cb) => ipcRenderer.on('find-result', (_e, data) => cb(data)),
});
