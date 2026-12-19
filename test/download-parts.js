'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { openParts, outputArgs, cleanParts } = require('../src/main/download-parts');

const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'hk-cancel-'));
const bin = process.argv[2] || 'yt-dlp';
const server = http.createServer((req, res) => {
  if (req.url === '/test.m3u8') {
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    return res.end('#EXTM3U\n#EXT-X-TARGETDURATION:2\n' +
      Array.from({length: 16}, (_, i) => '#EXTINF:2,\n' + i + '.ts\n').join('') + '#EXT-X-ENDLIST\n');
  }
  setTimeout(() => res.end(Buffer.alloc(65536, 12)), 150);
});

async function download(parts, cancel) {
  const proc = spawn(bin, ['--ignore-config', '--proxy', '', '--hls-use-mpegts',
    '--fixup', 'never', '--newline', '--progress', '--no-simulate', '-N', '2',
    ...outputArgs(parts, 'Episode'), '--print', 'after_move:filepath',
    'http://127.0.0.1:' + server.address().port + '/test.m3u8'], {cwd: root, windowsHide: true});
  let stopped = false, output = '';
  proc.stderr.pipe(process.stderr);
  proc.stdout.on('data', chunk => {
    output += chunk;
    if (cancel && !stopped && fs.readdirSync(parts.folder).some(f => f.includes('.part'))) {
      stopped = true;
      if (process.platform === 'win32') spawn('taskkill', ['/F','/T','/PID', String(proc.pid)], {windowsHide:true});
      else proc.kill('SIGKILL');
    }
  });
  const [code] = await once(proc, 'close');
  if (cancel) {
    assert.ok(stopped && code !== 0, output);
    console.log('Interrupted files', fs.readdirSync(parts.folder));
  } else {
    assert.equal(code, 0);
    const final = path.resolve(root, output.trim().split(/\r?\n/).at(-1));
    assert.equal(path.dirname(final), fs.realpathSync(root));
    assert.equal(fs.statSync(final).size, 16 * 65536);
    return final;
  }
}

server.listen(0, '127.0.0.1', async () => {
  try {
    const paused = openParts(root);
    await download(paused, true);
    const resumed = openParts(root, paused.name);
    assert.ok(fs.readdirSync(resumed.folder).length);
    const other = openParts(root);
    const final = await download(other, false);
    await cleanParts(other, false);
    const queued = openParts(root);
    await cleanParts(queued, true);
    assert.ok(fs.readdirSync(resumed.folder).length);
    await cleanParts(resumed, true);
    assert.deepEqual(fs.readdirSync(root), [path.basename(final)]);
    fs.unlinkSync(final);
    fs.rmdirSync(root);
    console.log('Cancellation, isolation and completed output passed');
  } finally { server.close(); }
});
