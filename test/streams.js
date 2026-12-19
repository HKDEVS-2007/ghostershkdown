'use strict';
const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const http = require('node:http');
const pick = require('../src/main/stream-picker');

app.on('window-all-closed', () => {});
app.on('browser-window-created', (_, win) => win.hide());
app.whenReady().then(async () => {
  const path = '/master.m3u8?tag=29?token=example_A-1';
  const server = http.createServer((req, res) => {
    if (req.url === path) return res.end('#EXTM3U');
    res.setHeader('Content-Type', 'text/html');
    res.end(req.url === '/dom'
      ? `<video src="blob:dummy"><source src="${path}"></video>`
      : `<script>fetch('${path}')</script>`);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const base = 'http://127.0.0.1:' + server.address().port;
  dialog.showMessageBox = async () => ({ response: 0 });
  for (const mode of ['/dom', '/network']) {
    assert.equal(await pick(undefined, base + mode), base + path);
    console.log('Passed', mode);
  }
  dialog.showMessageBox = async () => ({ response: 2 });
  assert.equal(await pick(undefined, base + '/network'), null);
  console.log('Passed cancel');
  server.close();
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
setTimeout(() => app.exit(2), 15000);
