'use strict';
const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const http = require('node:http');
const pick = require('../src/main/stream-picker');
process.on('uncaughtException', error => { console.error(error); app.exit(1); });
dialog.showErrorBox = (title, content) => { console.error(title, content); app.exit(1); };
const { identify } = require('../src/stream-source');

app.on('window-all-closed', () => {});
app.on('browser-window-created', (_, win) => win.hide());
app.whenReady().then(async () => {
  const path = '/master.m3u8?tag=29?token=example_A-1';
  const player = 'https://player.vimeo.com/video/123456789?h=sample';
  for (const [url,kind] of [
    ['https://i.vimeocdn.com/video/123-d?mw=80&q=85','image'],
    ['https://vimeo.com/123456789','Vimeo'], [player,'Vimeo'],
    ['https://example.org/seg.m4s',''], ['https://example.org/segment-1.mp4',''],
    ['https://example.org/init.mp4',''],['https://example.org/a.webm','Video'],
    ['https://example.org/file.mpd?query=abc','DASH'], ['blob:https://example.org/id','']
  ]) assert.equal(identify(url),kind,url);
  let videoEnded = false;
  const server = http.createServer((req, res) => {
    if (req.url === path) return res.end('#EXTM3U');
    if (req.url === '/manifest') {
      res.setHeader('Content-Type','application/dash+xml');
      return res.end('<MPD/>');
    }
    if (req.url === '/long') {
      res.writeHead(206, {'Content-Type':'video/mp4','Content-Range':'bytes 0-8191/200000'});
      res.write(Buffer.alloc(4096));
      const timer = setTimeout(()=>{ videoEnded=true; res.end(Buffer.alloc(4096)); }, 5000);
      res.on('close',()=>clearTimeout(timer));
      return;
    }
    res.setHeader('Content-Type', 'text/html');
    if(req.url === '/shadow') return res.end(`<base href="/media/"><div id="player"></div>
      <script>
        const root=document.querySelector('#player').attachShadow({mode:'closed'});
        root.innerHTML='<video src="blob:dummy" poster="/poster.jpg"><source type="application/x-mpegURL"></video>';
        setTimeout(()=>root.querySelector('source').setAttribute('src','../secret-playlist?tag=29?token=test'),650);
      </script>`);
    if(req.url === '/data') return res.end('<div data-hls="/never-requested.m3u8?test=1&amp;q=2"></div>');
    if(req.url === '/metadata') return res.end('<meta property="og:video:url" content="/unrequested.mp4"><meta property="og:image" content="/thumbnail.jpg">');
    if(req.url === '/dash') return res.end('<script>fetch("/manifest")</script>');
    if(req.url === '/range') return res.end('<script>fetch("/long")</script>');
    if(req.url === '/nested') return res.end('<iframe src="/dom"></iframe>');
    if(req.url === '/embed') return res.end(`<iframe loading="lazy" style="display:none" src="${player}"></iframe>`);
    if(req.url === '/multiple') return res.end('<script>fetch("/manifest");fetch("/long")</script>');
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
  for(const [mode,expected] of [['/dash',base+'/manifest'],['/range',base+'/long'],['/nested',base+path],['/embed',player]]){
    assert.equal(await pick(undefined,base+mode),expected);
    console.log('Passed',mode);
  }
  assert.equal(videoEnded,false);
  for (const [route,expected,source] of [
    ['/shadow','/secret-playlist?tag=29?token=test','<source> src'],
    ['/data','/never-requested.m3u8?test=1&q=2','<div> data-hls'],
    ['/metadata','/unrequested.mp4','<meta> content']
  ]) {
    let evidence;
    dialog.showMessageBox = async (_win,options) => { evidence=options.detail; return {response:0}; };
    assert.equal(await pick(undefined,base+route),base+expected);
    assert.ok(evidence.startsWith('Elements · '+source), evidence);
    console.log('Passed Elements-only',route);
  }
  const attempted=[];
  let prompts = 0;
  dialog.showMessageBox = async (win, options) => {
    assert.ok(options.detail.includes('<div> data-hls'));
    if (++prompts === 1) {
      setTimeout(() => win.webContents.sendInputEvent({
        type:'keyDown',keyCode:'E',modifiers:['control','shift']
      }),200);
      return {response:1};
    }
    return {response:0};
  };
  assert.equal(await pick(undefined,base+'/data'),base+'/never-requested.m3u8?test=1&q=2');
  assert.equal(prompts,2);
  console.log('Passed manual Elements rescan');
  dialog.showMessageBox = async () => ({ response: 0 });
  const result=await pick(undefined,base+'/multiple',async url=>{
    attempted.push(url);
    return attempted.length === 1 ? {success:false,error:'Rejected sample'} : url;
  });
  assert.deepEqual(attempted,[base+'/manifest',base+'/long']);
  assert.equal(result,base+'/long');
  console.log('Passed source recovery');
  const retries = [];
  dialog.showMessageBox = async (_win, details) => {
    const labels = details.buttons;
    if (labels.includes('Inspect')) return {response:0};
    assert.ok(['Chrome','Firefox','Edge','Brave'].every(b => labels.includes(b)));
    return {response:labels.indexOf('Firefox')};
  };
  const sessionResult = await pick(undefined,base+'/data',async (url,referrer,browser)=>{
    retries.push([url,browser]);
    return browser === 'firefox' ? {success:true,cookiesBrowser:browser} :
      {success:false,needsCookies:true,error:'[vimeo] The web client only works when logged-in.'};
  },'chrome');
  assert.equal(sessionResult.cookiesBrowser,'firefox');
  assert.deepEqual(retries.map(item=>item[1]),['chrome','firefox']);
  assert.equal(retries[0][0],retries[1][0]);
  console.log('Passed in-place cookie retry on the same source');
  dialog.showMessageBox = async () => ({ response: 2 });
  assert.equal(await pick(undefined, base + '/network'), null);
  console.log('Passed cancel');
  server.close();
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
setTimeout(() => app.exit(2), 35000);
