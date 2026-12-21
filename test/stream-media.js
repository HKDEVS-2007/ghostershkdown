'use strict';

// Real media smoke test. Serve generated video only over loopback.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);
const { identify } = require('../src/stream-source');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'hk-local-media-'));
const ff = path.resolve('ffmpeg/bin');
const bin = process.argv[2] || 'yt-dlp';
const options = {cwd:dir,windowsHide:true,timeout:45000};
const types={'.mpd':'application/dash+xml','.mp4':'video/mp4','.m4s':'video/iso.segment'};
const server = http.createServer((req,res)=>{
  const name = path.basename(new URL(req.url,'http://localhost').pathname);
  if(!/^[\w.-]+\.(mp4|mpd|m4s)$/.test(name) || !fs.existsSync(path.join(dir,name))) return res.writeHead(404).end();
  const data = fs.readFileSync(path.join(dir,name));
  res.setHeader('Content-Type',types[path.extname(name)]);
  res.setHeader('Content-Length',data.length);
  res.end(data);
});

async function test(){
  await run(path.join(ff,'ffmpeg.exe'),['-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=20',
    '-f','lavfi','-i','sine=frequency=440','-t','3','-c:v','libx264','-g','20','-preset','ultrafast','-c:a','aac','sample.mp4'],options);
  await run(path.join(ff,'ffmpeg.exe'),['-v','error','-i','sample.mp4','-c','copy','-f','dash','-seg_duration','1','master.mpd'],options);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  for(const name of ['sample.mp4','master.mpd']){
    const url = 'http://127.0.0.1:'+server.address().port+'/'+name+'?token=example';
    const kind=identify(url);
    assert.ok(kind);
    const args=['--ignore-config','--proxy','','--ffmpeg-location',ff,'--no-playlist'];
    const {stdout}=await run(bin,[...args,'--dump-single-json',url],options);
    const info=JSON.parse(stdout);
    if(kind==='DASH') assert.ok(info.formats.some(f=>f.height===180));
    const file=kind+'.mp4';
    await run(bin,[...args,'--merge-output-format','mp4','-f','bestvideo+bestaudio/best','-o',file,url],options);
    const probe=await run(path.join(ff,'ffprobe.exe'),['-v','error','-show_entries','stream=codec_type,height','-of','json',file],options);
    const {streams}=JSON.parse(probe.stdout);
    assert.ok(streams.some(s=>s.height===180));
    assert.ok(streams.some(s=>s.codec_type==='audio'));
    console.log(kind,'metadata, download and audio/video verification passed');
  }
}
test().catch(error=>{console.error(error.message);process.exitCode=1}).finally(()=>{
  server.close();
  for(const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir,name));
  fs.rmdirSync(dir);
});
