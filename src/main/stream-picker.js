'use strict';

const { BrowserWindow, dialog, Menu } = require('electron');
const { watchElements } = require('./element-scanner');
const { randomUUID } = require('crypto');
const { identify, isPlayer } = require('../stream-source');

const browserNames = { chrome: 'Chrome', firefox: 'Firefox', edge: 'Edge', brave: 'Brave', none: 'Off' };

module.exports = function pickStream(parent, page, inspect = async url => url, browser = 'none') {
  const win = new BrowserWindow({
    parent, width: 1050, height: 740, autoHideMenuBar: false,
    title: 'Play the video to detect streams • Close to cancel',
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
    let prompt;
    const scanning = new Set();
    const title = win.getTitle();
    const elements = watchElements(wc, suggest);
    let manualScan = false;
    async function rescan() {
      if (manualScan || closed || busy) return;
      manualScan = true;
      win.setTitle('Inspecting live page elements…');
      try {
        await elements.scan(true);
        if (closed || busy) return;
        win.setTitle(title);
        if (!queue.length) await dialog.showMessageBox(win, {
          message: 'No playable URL found in Elements yet',
          detail: 'Start playback, then press Ctrl+Shift+E to scan again. A thumbnail or a blob URL alone cannot identify a video. Network detection is still listening.',
          buttons: ['Keep watching']
        });
      } catch {
        if (!closed) win.setTitle('Elements unavailable • Let the page load and press Ctrl+Shift+E again');
      } finally { manualScan = false; }
    }
    win.setMenu(Menu.buildFromTemplate([
      { label: 'Inspect Elements', accelerator: 'CommandOrControl+Shift+E', click: rescan },
      { label: 'Close', click: () => win.close() }
    ]));
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !input.shift || !(input.control || input.meta) || input.code !== 'KeyE') return;
      event.preventDefault();
      if (!input.isAutoRepeat) rescan();
    });
    function finish(value, error) {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      clearTimeout(prompt);
      clearTimeout(fallback);
      elements.stop();
      session.webRequest.onResponseStarted(null);
      session.removeListener('will-download', prevent);
      if (!win.isDestroyed()) win.destroy();
      if (error) reject(error);
      else resolve(value);
    }
    function suggest(url, kind, source, evidence = 'Network', manual = false) {
      if (closed || !kind || kind === 'image') return;
      const existing = queue.find(item => item.url === url);
      if (existing) {
        if (evidence.startsWith('Elements')) existing.evidence = evidence;
        return;
      }
      if (!manual && (seen.has(url) || seen.size >= 100)) return;
      if (kind === 'Video' && /[?&](?:range|bytestart|byteend|segment|sq)=/i.test(url)) return;
      const target = new URL(url);
      // Pass only the referring origin, never the parent URL's query or credentials.
      let referrer;
      try {
        const from = new URL(source);
        if (/^https?:$/.test(from.protocol) && from.origin !== target.origin &&
            !(from.protocol === 'https:' && target.protocol === 'http:')) referrer = from.origin + '/';
      } catch {}
      seen.add(url);
      const rank = isPlayer(kind) ? 0 : kind === 'Video' ? 2 : kind === 'Page' ? 3 : 1;
      queue.push({ url, kind, referrer, rank, evidence });
      if (!busy && !prompt) prompt = setTimeout(showNext, 300);
    }
    async function showNext() {
      prompt = null;
      if (busy) return;
      busy = true;
      try {
        while (!closed && queue.length) {
          queue.sort((a,b) => a.rank - b.rank);
          const { url: candidate, kind, referrer, evidence } = queue.shift();
          const { origin, pathname } = new URL(candidate);
          const { response } = await dialog.showMessageBox(win, {
            message: kind === 'Page' ? 'No complete stream found yet. Inspect the page?' : 'Inspect this ' + kind + ' source?',
            detail: evidence + '\n' + origin + pathname.slice(0, 110) + '\nBrowser cookies: ' + browserNames[browser],
            buttons: ['Inspect', 'Keep looking', 'Cancel'], cancelId: 2
          });
          if (closed) return;
          if (response === 2) finish(null);
          if (response !== 0) continue;
          let selected = browser;
          while (!closed) {
            win.setTitle('Checking ' + kind + ' formats • Cookies: ' + browserNames[selected]);
            const result = await inspect(candidate, referrer, selected);
            if (closed) return;
            if (result?.success !== false) return finish(result);
            win.setTitle(title);
            const choices = result.needsCookies ? ['chrome','firefox','edge','brave'] : [];
            if (result.needsCookies && selected !== 'none') choices.push('none');
            const retry = await dialog.showMessageBox(win, {
              message: result.needsCookies ? 'Retry ' + origin + ' with browser cookies?' : 'Could not inspect this source',
              detail: result.error || 'Try a different player or playlist.',
              buttons: ['Keep looking', 'Show error', ...choices.map(b => b === 'none' ? 'Without cookies' : browserNames[b])],
              cancelId: 0, defaultId: 0, noLink: true
            });
            if (retry.response === 1) return finish(result);
            selected = choices[retry.response - 2];
            if (!selected) break;
          }
        }
      } catch (error) { finish(null, error); }
      finally { busy = false; }
    }
    // Network requests also cover iframe players and MediaSource blob URLs.
    session.webRequest.onResponseStarted(({ url, statusCode, responseHeaders, resourceType, referrer, method }) => {
      if (statusCode < 200 || statusCode >= 300 || method !== 'GET') return;
      const type = Object.entries(responseHeaders || {}).find(([key]) => key.toLowerCase() === 'content-type');
      const kind = identify(url, type?.[1]?.[0]);
      if (isPlayer(kind) && resourceType !== 'subFrame' && resourceType !== 'mainFrame') return;
      if (kind === 'Video' && resourceType === 'image') return;
      if (resourceType === 'mainFrame' && url === page && isPlayer(kind)) return;
      suggest(url, kind, referrer);
    });
    // Some players expose the master playlist before requesting any segments.
    const timer = setInterval(() => {
      if (closed || wc.isDestroyed()) return;
      for (const frame of wc.mainFrame.framesInSubtree) {
        if (scanning.has(frame)) continue;
        // Electron 28 releases frame handles during navigation without isDestroyed().
        let from;
        try { from = frame.url; } catch { continue; }
        if (!/^https?:|^about:srcdoc/.test(from)) continue;
        scanning.add(frame);
        Promise.resolve().then(() => frame.executeJavaScript(`Array.from(document.querySelectorAll('video, video source[src], iframe[src]'))
          .slice(0, 60).map(el => [el.localName, el.currentSrc || el.src])`))
          .then(items => {
            if (closed || !Array.isArray(items) || frame.url !== from) return;
            for (const [tag,url] of items) {
              const kind = identify(url);
              if (tag !== 'iframe' || isPlayer(kind)) suggest(url, kind, from, 'Elements · <' + tag + '>');
            }
          }).catch(() => {}).finally(() => scanning.delete(frame));
      }
    }, 800);
    const fallback = setTimeout(() => {
      if (closed || busy || queue.length) return;
      const current = wc.getURL() || page;
      if (/^https?:\/\//i.test(current) && !identify(current)) suggest(current, 'Page', undefined, 'Page address');
      if (!seen.size) win.setTitle('No supported stream detected • Try the original video page');
    }, 12000);
    win.once('closed', () => finish(null));
    win.loadURL(page).catch(error => {
      if (error.code !== 'ERR_ABORTED') finish(null, error);
    });
  });
};
