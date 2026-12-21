'use strict';
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');

app.whenReady().then(async () => {
  const calls = [];
  const downloads = [];
  ipcMain.handle('get-settings', () => ({ ffmpegBundled: true, cookiesBrowser:'edge' }));
  ipcMain.handle('start-download', (_,opts) => {downloads.push(opts);return {success:true};});
  ipcMain.handle('get-history', () => []);
  ipcMain.handle('fetch-info', (_, url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/sizes')) return {
      cookiesBrowser: 'firefox',
      success: true, url, title: 'Size test', platform: 'Test',
      formats: [
        { type: 'video', label: '1080p', ext: 'mp4', sizeLabel: '120 MB' },
        { type: 'video', label: '720p', ext: 'mp4', sizeLabel: '65 MB', estimated: true },
        { type: 'video', label: '480p', ext: 'mp4' }
      ]
    };
    return { success: false, needsCookies:true, error: 'Test response' };
  });
  const win = new BrowserWindow({ show: false, webPreferences: {
    preload: path.resolve(__dirname, '../src/main/preload.js')
  } });
  await win.loadFile(path.resolve(__dirname, '../src/renderer/index.html'));
  const run = code => win.webContents.executeJavaScript(code);
  const playlist = 'https://example.org/test.m3u8?tag=29?token=sample';
  for (const [tab, input, action, url] of [
    ['streams', 'stream-url', 'stream-find', 'https://example.org/watch'],
    ['streams', 'stream-url', 'stream-find', playlist],
    ['streams', 'stream-url', 'stream-find', 'https://vimeo.com/1084537'],
    ['streams', 'stream-url', 'stream-find', 'https://example.org/master.mpd?key=example'],
    ['streams', 'stream-url', 'stream-find', 'https://example.org/movie.mp4'],
    ['streams', 'stream-url', 'stream-elements', 'https://vimeo.com/1084537'],
    ['dl', 'url-input', 'btn-fetch', 'https://example.org/normal']
  ]) {
    await run(`document.querySelector('[data-nav="${tab}"]').click();
      document.getElementById('${input}').value = '${url}';
      document.getElementById('${action}').click();`);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(await run(`!!document.querySelector('#page-${tab}.active #fetch-error.show')`), true);
    assert.equal(calls.at(-1).url, url);
  }
  assert.deepEqual(calls.map(call => call.options.scan), [true, false, false, false, false, true, undefined]);
  assert.equal(calls[0].options.cookiesBrowser,'edge');
  await run(`document.querySelector('[data-nav="streams"]').click();
    document.getElementById('stream-url').value='https://vimeo.com/1251935598';
    document.getElementById('stream-cookies').value='none';
    document.getElementById('stream-find').click()`);
  await new Promise(resolve=>setTimeout(resolve,150));
  assert.equal(calls.at(-1).options.cookiesBrowser,'none');
  await run(`Array.from(document.querySelectorAll('#fetch-error-actions button')).find(b=>b.textContent.includes('Chrome Cookies')).click()`);
  await new Promise(resolve=>setTimeout(resolve,150));
  assert.equal(calls.at(-1).options.cookiesBrowser,'chrome');
  assert.equal(calls.at(-1).url,'https://vimeo.com/1251935598');
  await run(`document.querySelector('[data-nav="streams"]').click();
    document.getElementById('stream-url').value = 'https://example.org/sizes';
    document.getElementById('stream-elements').click();`);
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.deepEqual(await run(`Array.from(document.querySelectorAll('#page-streams .fmt-sub'), el => el.textContent)`),
    ['120 MB · MP4', '≈ 65 MB · MP4', 'Size unavailable · MP4']);
  assert.equal(calls.at(-1).options.cookiesBrowser,'chrome');
  await run("document.getElementById('btn-start-dl').click()");
  await new Promise(resolve=>setTimeout(resolve,180));
  assert.equal(downloads[0].cookiesBrowser,'firefox');
  win.webContents.send('dl-error',{id:downloads[0].id,error:'Login required',needsCookies:true});
  await new Promise(resolve=>setTimeout(resolve,180));
  await run("document.querySelector('[data-action=retry-cookies][data-browser=brave]').click()");
  await new Promise(resolve=>setTimeout(resolve,180));
  assert.equal(downloads[1].cookiesBrowser,'brave');
  console.log('Stream tab, regular Fetch, cookie override, download and queue retry passed');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
