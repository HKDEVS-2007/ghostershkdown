'use strict';
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');

app.whenReady().then(async () => {
  const calls = [];
  ipcMain.handle('get-settings', () => ({ ffmpegBundled: true }));
  ipcMain.handle('get-history', () => []);
  ipcMain.handle('fetch-info', (_, url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/sizes')) return {
      success: true, url, title: 'Size test', platform: 'Test',
      formats: [
        { type: 'video', label: '1080p', ext: 'mp4', sizeLabel: '120 MB' },
        { type: 'video', label: '720p', ext: 'mp4', sizeLabel: '65 MB', estimated: true },
        { type: 'video', label: '480p', ext: 'mp4' }
      ]
    };
    return { success: false, error: 'Test response' };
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
    ['dl', 'url-input', 'btn-fetch', 'https://example.org/normal']
  ]) {
    await run(`document.querySelector('[data-nav="${tab}"]').click();
      document.getElementById('${input}').value = '${url}';
      document.getElementById('${action}').click();`);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(await run(`!!document.querySelector('#page-${tab}.active #fetch-error.show')`), true);
    assert.equal(calls.at(-1).url, url);
  }
  assert.deepEqual(calls.map(call => call.options.scan), [true, false, undefined]);
  await run(`document.querySelector('[data-nav="streams"]').click();
    document.getElementById('stream-url').value = 'https://example.org/sizes';
    document.getElementById('stream-find').click();`);
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.deepEqual(await run(`Array.from(document.querySelectorAll('#page-streams .fmt-sub'), el => el.textContent)`),
    ['120 MB · MP4', '≈ 65 MB · MP4', 'Size unavailable · MP4']);
  console.log('Stream tab, direct playlist and regular Fetch passed');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
