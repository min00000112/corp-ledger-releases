const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  db: (method, ...args) => ipcRenderer.invoke('db', method, args),
  meta: () => ipcRenderer.invoke('meta'),
  exportExcel: (fileName, sheets) => ipcRenderer.invoke('export-excel', { fileName, sheets }),
  backup: () => ipcRenderer.invoke('backup'),
  restore: () => ipcRenderer.invoke('restore'),
  openTable: () => ipcRenderer.invoke('open-table'),
  companies: () => ipcRenderer.invoke('companies'),
  addCompany: (name) => ipcRenderer.invoke('company-add', name),
  switchCompany: (id) => ipcRenderer.invoke('company-switch', id),
  deleteCompany: (id) => ipcRenderer.invoke('company-delete', id),
  openDataFolder: () => ipcRenderer.invoke('open-data-folder'),
  checkUpdate: () => ipcRenderer.invoke('update-check'),
  updateStatus: () => ipcRenderer.invoke('update-status'),
  installUpdate: () => ipcRenderer.invoke('update-install'),
  onUpdateStatus: (cb) => ipcRenderer.on('update-status', (_e, s) => cb(s)),
});
