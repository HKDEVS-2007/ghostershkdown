const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
app.setPath('userData',path.join(__dirname,'profile'));
app.commandLine.appendSwitch('force-device-scale-factor','1');
app.commandLine.appendSwitch('use-angle','swiftshader');
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:1360,height:900,frame:false,enableLargerThanScreen:true,webPreferences:{offscreen:true,backgroundThrottling:false}});
  const wc=win.webContents,run=js=>wc.executeJavaScript(js);
  wc.on('console-message',(_,level,msg)=>{if(level>1)console.log(msg.slice(0,380))});
  wc.session.webRequest.onBeforeRequest({urls:['https://*/*']},(_,cb)=>cb({cancel:true}));
  const target=path.resolve(__dirname,'../website/index.html');
  const shot=async n=>{await wait(900);wc.invalidate();await wait(300);fs.writeFileSync(path.join(__dirname,n+'.jpg'),(await wc.capturePage(undefined,{stayHidden:true})).toJPEG(90))};
  await win.loadFile(target,{search:'poster'});
  await wait(1100);
  const poster=await run("document.querySelector('.object canvas')?.toDataURL('image/webp',.96)");
  if(poster)fs.writeFileSync(path.join(__dirname,'../website/assets/arrow.webp'),Buffer.from(poster.split(',')[1],'base64'));
  console.log('poster',poster?.length);
  await shot('desktop');
  await run("history.replaceState(null,'',location.pathname);");
  await wait(600);
  await run("document.getElementById('features').scrollIntoView({behavior:'instant'})");
  await wait(1500);
  console.log(await run("[scrollY,getComputedStyle(document.getElementById('features')).opacity,document.querySelector('[aria-current]').hash]"));
  try{await shot('features')}catch(e){console.log(e.message)}
  for(const width of [390,320,768,1024,1440]){
    win.setContentSize(width,844);await run("window.scrollTo({top:0,behavior:'instant'})");
    await wait(850);
    console.log(await run("[innerWidth,document.documentElement.scrollWidth,document.querySelector('[data-download]').getAttribute('href')]"));
    if(width===390)await shot('mobile');
  }
  console.log(await run(`document.querySelectorAll('[data-view]')[1].click();document.querySelector('.expand').click();[document.querySelector('dialog').open,document.querySelector('#shot').src]`));
  const assert = require('node:assert/strict');
  assert.equal(await run("document.querySelector('dialog').open"),true);
  const local = await run("document.querySelector('[data-download]').href");
  assert.ok(fs.statSync(require('url').fileURLToPath(local)).size > 100000000);
  assert.equal(await run("document.querySelector('.credit a').href"),'https://ghoster.netlify.app/');
  const script=fs.readFileSync(path.join(__dirname,'../website/site.js'),'utf8').split('const menu=')[0].replace("const local=location.protocol==='file:'","const local=false");
  const release='https://github.com/HKDEVS-2007/HK-DOWN/releases/download/';
  const old=release+'HkDownloaderByHKUKO%28ELECTRON%2BNODE.js%29/hkdown.zip';
  const setup=release+'v2.0.7/HK-Downloader-Setup-2.0.7.exe';
  for(const [url,expected] of [[old,old],[setup,setup],[null,'https://github.com/HKDEVS-2007/HK-DOWN/releases/latest']]){
    const data={tag_name:'v2.0.7',assets:[{name:url?.split('/').pop(),browser_download_url:url,size:253823623}]};
    const actual=await run(`(async()=>{const fetch=async()=>({ok:${!!url},json:async()=> (${JSON.stringify(data)})});${script}
      await new Promise(done=>setTimeout(done,50));return all('[data-download]').map(el=>el.href)})()`);
    assert.ok(actual.every(v=>v===expected));
  }
  console.log('Local installer, public ZIP, installer upgrade and API fallback passed');
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
