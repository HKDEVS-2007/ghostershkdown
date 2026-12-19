'use strict';

const { BrowserWindow, dialog } = require('electron');
const { randomUUID } = require('crypto');

module.exports = function pickStream(parent, page) {
  const win = new BrowserWindow({
    parent, width: 1050, height: 740, autoHideMenuBar: true,
    title: 'Play the video to find HLS streams • Close to cancel',
    webPreferences: {
      partition: 'stream-' + randomUUID(), sandbox: true,
      nodeIntegration: false, contextIsolation: true
    }
  });
  const wc = win.webContents;
  const session = wc.session;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  session.setPermissionRequestHandler((_wc, _permission, reply) => reply(false));
  session.setPermissionCheckHandler(() => false);
  const prevent = event => event.preventDefault();
  session.on('will-download', prevent);
  win.on('page-title-updated', prevent);
  wc.on('will-navigate', (event, url) => {
    if (!/^https?:\/\//i.test(url)) event.preventDefault();
  });

  return new Promise((resolve, reject) => {
    const seen = new Set();
    const queue = [];
    let busy = false;
    let closed = false;
    function finish(value, error) {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      session.webRequest.onCompleted(null);
      session.removeListener('will-download', prevent);
      if (!win.isDestroyed()) win.destroy();
      if (error) reject(error);
      else resolve(value);
    }
    async function suggest(url, mime = '') {
      if (closed || seen.has(url) || seen.size >= 100 || !/^https?:\/\//i.test(url)) return;
      let parsed;
      try { parsed = new URL(url); } catch { return; }
      if (parsed.username || parsed.password) return;
      if (!/\.m3u8$/i.test(parsed.pathname) && !/mpegurl/i.test(mime)) return;
      seen.add(url);
      queue.push(url);
      if (busy) return;
      busy = true;
      try {
        while (!closed && queue.length) {
          const candidate = queue.shift();
          const { origin, pathname } = new URL(candidate);
          const { response } = await dialog.showMessageBox(win, {
            message: 'Inspect this HLS stream?',
            detail: origin + pathname.slice(0, 160) + '\nSkip ads or alternate tracks to keep looking.',
            buttons: ['Inspect stream', 'Skip', 'Cancel'], cancelId: 2
          });
          if (response === 0) finish(candidate);
          if (response === 2) finish(null);
        }
      } catch (error) { finish(null, error); }
      finally { busy = false; }
    }
    // Network requests also cover iframe players and MediaSource blob URLs.
    session.webRequest.onCompleted(({ url, statusCode, responseHeaders }) => {
      if (statusCode < 200 || statusCode >= 300) return;
      const type = Object.entries(responseHeaders || {}).find(([key]) => key.toLowerCase() === 'content-type');
      suggest(url, type?.[1]?.[0]);
    });
    // Some players expose the master playlist before requesting any segments.
    const timer = setInterval(() => {
      if (busy || closed || wc.isDestroyed()) return;
      wc.executeJavaScript("Array.from(document.querySelectorAll('video[src],video source[src]'), el => el.src)")
        .then(urls => { if (Array.isArray(urls)) urls.forEach(url => suggest(url)); })
        .catch(() => {}); // Navigation can replace the frame during a scan.
    }, 1000);
    win.once('closed', () => finish(null));
    win.loadURL(page).catch(error => {
      if (error.code !== 'ERR_ABORTED') finish(null, error);
    });
  });
};
