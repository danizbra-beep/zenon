/* ============================================================
   Zenón Conection Pro — preload (puente seguro)
   Expone window.zenon al renderer sin dar acceso directo a Node.
   ============================================================ */
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const listeners = { data: new Set(), status: new Set(), close: new Set(), error: new Set(), scan: new Set() };
ipcRenderer.on('session-data', (_e, p) => listeners.data.forEach(f => f(p)));
ipcRenderer.on('session-status', (_e, p) => listeners.status.forEach(f => f(p)));
ipcRenderer.on('session-close', (_e, p) => listeners.close.forEach(f => f(p)));
ipcRenderer.on('session-error', (_e, p) => listeners.error.forEach(f => f(p)));
ipcRenderer.on('scan-progress', (_e, p) => listeners.scan.forEach(f => f(p)));

contextBridge.exposeInMainWorld('zenon', {
  isElectron: true,
  platform: process.platform,

  // Sesiones (SSH/Telnet/Serial)
  openSession: (opts) => ipcRenderer.invoke('session-open', opts),
  writeSession: (id, data) => ipcRenderer.send('session-write', { id, data }),
  resizeSession: (id, cols, rows) => ipcRenderer.send('session-resize', { id, cols, rows }),
  closeSession: (id) => ipcRenderer.send('session-close', { id }),
  onData: (f) => { listeners.data.add(f); return () => listeners.data.delete(f); },
  onStatus: (f) => { listeners.status.add(f); return () => listeners.status.delete(f); },
  onClose: (f) => { listeners.close.add(f); return () => listeners.close.delete(f); },
  onError: (f) => { listeners.error.add(f); return () => listeners.error.delete(f); },

  // Serial
  listSerial: () => ipcRenderer.invoke('serial-list'),

  // SFTP
  sftpList: (id, path) => ipcRenderer.invoke('sftp-list', { id, path }),
  sftpDownload: (id, remotePath, filename) => ipcRenderer.invoke('sftp-download', { id, remotePath, filename }),
  sftpUpload: (id, remoteDir) => ipcRenderer.invoke('sftp-upload', { id, remoteDir }),
  sftpMkdir: (id, path) => ipcRenderer.invoke('sftp-mkdir', { id, path }),
  sftpDelete: (id, path, dir) => ipcRenderer.invoke('sftp-delete', { id, path, dir }),
  sftpRename: (id, from, to) => ipcRenderer.invoke('sftp-rename', { id, from, to }),

  // Red
  ping: (host, count) => ipcRenderer.invoke('net-ping', { host, count }),
  arp: () => ipcRenderer.invoke('net-arp'),
  scan: (cidr) => ipcRenderer.invoke('net-scan', { cidr }),
  onScanProgress: (f) => { listeners.scan.add(f); return () => listeners.scan.delete(f); },
  wifiScan: () => ipcRenderer.invoke('wifi-scan'),

  // Sistema
  sysExec: (cmd, elevated) => ipcRenderer.invoke('sys-exec', { cmd, elevated }),
  sysInfo: () => ipcRenderer.invoke('sys-info'),
  saveFile: (name, content) => ipcRenderer.invoke('file-save', { name, content })
});
