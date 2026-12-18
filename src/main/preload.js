'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_CHANNELS = new Set([
  'dl-started',
  'dl-progress',
  'dl-complete',
  'dl-error',
  'dl-paused',
  'dl-resumed',
  'dl-cancelled',
  'ytdlp-status',
  'resume-interrupted',
  'ffmpeg-setup-progress',
  'ffmpeg-setup-status',
  'ffmpeg-setup-complete',
  'ffmpeg-setup-error',
  'win-maximized'
]);

contextBridge.exposeInMainWorld('hk', {
  // Window controls
  minimize: () => ipcRenderer.send('win-min'),
  maximize: () => ipcRenderer.send('win-max'),
  close: () => ipcRenderer.send('win-close'),

  // Settings & engines
  getSettings: () => ipcRenderer.invoke('get-settings'),
  updateSettings: (patch) => ipcRenderer.invoke('update-settings', patch),
  chooseDir: () => ipcRenderer.invoke('choose-dir'),
  checkYtDlpUpdate: () => ipcRenderer.invoke('check-ytdlp-update'),
  startFFmpegSetup: () => ipcRenderer.invoke('start-ffmpeg-setup'),
  cancelFFmpegSetup: () => ipcRenderer.send('cancel-ffmpeg-setup'),
  dismissFFmpegPrompt: () => ipcRenderer.invoke('dismiss-ffmpeg-prompt'),

  // Clipboard & resume
  readClipboard: () => ipcRenderer.invoke('read-clipboard'),
  dismissResume: () => ipcRenderer.invoke('dismiss-resume'),

  // Fetch & download manager
  fetchInfo: (url, opts) => ipcRenderer.invoke('fetch-info', url, opts),
  startDownload: (opts) => ipcRenderer.invoke('start-download', opts),
  pauseDl: (id) => ipcRenderer.send('dl-pause', id),
  resumeDl: (id) => ipcRenderer.send('dl-resume', id),
  cancelDl: (id) => ipcRenderer.send('dl-cancel', id),
  pauseAll: () => ipcRenderer.send('dl-pause-all'),
  resumeAll: () => ipcRenderer.send('dl-resume-all'),

  // History
  getHistory: () => ipcRenderer.invoke('get-history'),
  delHistory: (id) => ipcRenderer.invoke('del-history', id),
  clearHistory: () => ipcRenderer.invoke('clear-history'),

  // Shell actions
  openFile: (p) => ipcRenderer.send('open-file', p),
  showInFolder: (p) => ipcRenderer.send('show-in-folder', p),
  openFolder: (p) => ipcRenderer.send('open-folder', p),
  openExternal: (url) => ipcRenderer.send('open-external', url),

  // Subscriptions
  on: (channel, callback) => {
    if (!ALLOWED_CHANNELS.has(channel) || typeof callback !== 'function') {
      return () => {};
    }
    const listener = (_event, ...args) => callback(...args);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  }
});
