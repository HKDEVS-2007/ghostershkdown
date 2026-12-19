'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const transfer = require('../src/main/transfer');
const bin = process.argv[2] || 'yt-dlp';
const parts = Array.from({length: 96}, (_, i) => Buffer.alloc(128 * 1024, i));
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'hk-speed-'));
let masters = 0;
let active = 0;
let peak = 0;
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
  if (req.url === '/master.m3u8') {
    masters++;
    return setTimeout(() => res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=3840x2160\nhigh.m3u8\n'), 200);
  }
  if (req.url.endsWith('.m3u8')) {
    const prefix = req.url.startsWith('/high') ? 'h' : 'l';
    return res.end('#EXTM3U\n#EXT-X-TARGETDURATION:2\n' + parts.map((_, i) =>
      '#EXTINF:2,\n' + prefix + i + '.ts\n').join('') + '#EXT-X-ENDLIST\n');
  }
  const match = req.url.match(/^\/([hl])(\d+)\.ts$/);
  if (!match) return res.writeHead(404).end();
  res.setHeader('Content-Type', 'video/mp2t');
  peak = Math.max(peak, ++active);
  setTimeout(() => {
    active--;
    res.end(match[1] === 'h' ? parts[match[2]] : Buffer.alloc(1024));
  }, 100);
});

function run(args, json) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, ['--ignore-config', '--proxy', '', ...args], {windowsHide:true});
    let out = '', err = '';
    proc.stdout.on('data', chunk => out += chunk);
    proc.stderr.on('data', chunk => err += chunk);
    proc.on('error', reject);
    proc.on('close', code => code ? reject(new Error(err)) : resolve(out));
    proc.stdin.end(json);
  });
}

server.listen(0, '127.0.0.1', async () => {
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/master.m3u8';
    const start = Date.now();
    const info = JSON.parse(await run(['--dump-single-json', url]));
    transfer.remember(url, info, { success:true });
    assert.equal(transfer.lookup(url + 'x'), undefined);
    assert.equal(transfer.lookup(url).response.success, true);
    console.log('Inspection ms', Date.now() - start);
    const fastStart = Date.now();
    const manifest = await require('../src/main/hls-inspect')(url);
    console.log('Direct inspection ms', Date.now() - fastStart);
    assert.equal(manifest.duration, 192);
    assert.equal(manifest.formats[1].height, 2160);
    for (const mode of ['old', 'auto', '24', 'direct']) {
      if (mode === 'direct') transfer.remember(url, manifest, {success:true});
      const file = path.join(dir, mode + '.ts');
      const old = mode === 'old';
      const args = old ? ['-N', '8'] : transfer.transferArgs(mode === 'auto' ? 0 : 24, 0, true);
      const before = masters;
      peak = 0;
      const time = Date.now();
      await run([...args, '--no-simulate', '--newline', '--progress', '--fixup', 'never',
        '--hls-use-mpegts', '-o', file, '-f', mode === 'direct' ? 'hls-2160' : 'best[height=2160]',
        ...(old ? [url] : ['--load-info-json', '-'])], old ? undefined : transfer.lookup(url).json);
      console.log(mode, Date.now() - time, 'ms, peak requests', peak, 'master requests', masters - before);
      assert.ok(fs.readFileSync(file).equals(Buffer.concat(parts)));
      if (!old) assert.equal(masters, before);
      fs.unlinkSync(file);
    }
    fs.rmdirSync(dir);
  } finally { server.close(); }
});
