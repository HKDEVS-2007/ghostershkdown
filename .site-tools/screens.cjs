const {app, BrowserWindow, ipcMain}=require('electron');
const fs=require('fs'), path=require('path');
const wait = ms=>new Promise(r=>setTimeout(r,ms));
app.commandLine.appendSwitch('force-device-scale-factor','1');
app.setPath('userData',path.join(__dirname,'profile'));
const scenes=['Alpine Light — A Journey Through the Dolomites','Midnight Sessions • Live in Studio','Tokyo in the Rain — A Short Film'];
function poster(index){
  const colors=[['#4b579d','#ffbaa3','#37448c'],['#11092b','#cc578f','#411449'],['#150c62','#49b9d6','#323594']][index];
  return 'data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 224"><defs><linearGradient id="g" x2="0%" y2="100%"><stop stop-color="${colors[0]}"/><stop offset=".62" stop-color="${colors[1]}"/></linearGradient></defs><path fill="url(#g)" d="M0 0h400v224H0z"/><circle cx="${270-index*63}" cy="86" r="36" fill="#fff2d6"/><path fill="${colors[2]}" d="M0 154L64 86 79 91 135 43 204 122 243 107 272 133 362 76 400 96V224H0Z"/><path fill="#ede3ff" d="M82 89L135 43 170 83 138 64 149 84 121 68Z"/><path fill="#15132b" d="M0 125L92 148 169 141 214 164 304 135 400 112V224H0Z"/></svg>`);
}
const formats=[2160,1440,1080,720,480].map((h,i)=>({type:'video',label:h+'p',tag:['4K','2K','FHD','HD',''][i],ext:'mp4',estimated:true,sizeLabel:['1.2 GB','846 MB','512 MB','306 MB','188 MB'][i]}));
const media=i=>({title:scenes[i],platform:['Vimeo','SoundCloud','YouTube'][i],thumbnail:poster(i),formats,success:true,duration:'12:48',uploader:'Field Recordings',url:'https://vimeo.com/18273645'});
ipcMain.handle('get-settings',()=>({version:require('../package.json').version,ffmpegBundled:true,ytDlpInstalled:true,downloadDir:'Downloads',jsRuntimes:[{name:'node'}]}));
ipcMain.handle('get-history',()=>[0,1,2].map(i=>({...media(i),id:String(i),format:formats[i],fileSize:formats[i].sizeLabel,date:'2026-02-18T08:00:00Z'})));
ipcMain.handle('fetch-info',(_,url)=>({...media(url.includes('soundcloud')?1:url.includes('youtu')?2:0),url}));
let win;
ipcMain.handle('start-download',(_,d)=>{
  const i=scenes.indexOf(d.title);
  setTimeout(()=>win.webContents.send('dl-progress',{id:d.id,percent:[64,36,87][i],speed:'8.2 MB/s',speedBytes:8200000,downloadedLabel:'202 MB',size:'512 MB',eta:'00:38'}),100);
  return {success:true};
});
app.whenReady().then(async()=>{
  win=new BrowserWindow({show:false,frame:false,width:1240,height:790,webPreferences:{offscreen:true,preload:path.resolve(__dirname,'../src/main/preload.js'),backgroundThrottling:false}});
  const wc=win.webContents,run=s=>wc.executeJavaScript(s);
  wc.on('console-message',(_,level,msg)=>{if(level>=3)console.log(msg)});
  wc.session.webRequest.onBeforeRequest({urls:['https://*/*']},(_,cb)=>cb({cancel:true}));
  await win.loadFile(path.resolve(__dirname,'../src/renderer/index.html'));
  const shot=async name=>{
    await wait(900);
    await wc.capturePage();
    await wait(400);
    fs.writeFileSync(path.resolve(__dirname,'../website/assets/'+name+'.png'),(await wc.capturePage()).toPNG());
  };
  await wait(250);
  for(const url of ['https://youtu.be/QtjS8Fg7h3M','https://soundcloud.com/studio/session']){
    await run(`document.getElementById('url-input').value='${url}'; document.getElementById('btn-quick-dl').click()`);
    await wait(200);
  }
  await run("document.getElementById('url-input').value='https://vimeo.com/18273645';document.getElementById('btn-fetch').click()");
  await wait(5900);
  await shot('quality');
  await run("document.querySelector('[data-nav=streams]').click();document.getElementById('stream-url').value='https://example.org/alpine/master.m3u8';document.getElementById('stream-find').click()");
  await shot('streams');
  await run("document.querySelector('[data-nav=hist]').click()");
  await shot('library');
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
