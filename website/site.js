'use strict';
const one = selector=>document.querySelector(selector);
const all = selector=>[...document.querySelectorAll(selector)];
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const repo='HKDEVS-2007/ghostershkdown';
const releases='https://github.com/'+repo+'/releases/';
const releasesPageUrl='https://github.com/'+repo+'/releases';
const apiUrl='https://api.github.com/repos/'+repo+'/releases/latest';
const local=location.protocol==='file:';
const localFile='HK Downloader Setup 2.0.7.exe';
const localUrl='../dist/HK%20Downloader%20Setup%202.0.7.exe';
const fallbackDirectUrl=releases+'download/v2.0.7/HK.Downloader.Setup.2.0.7.exe';
const knownZip=releases+'download/HkDownloaderByHKUKO%28ELECTRON%2BNODE.js%29/hkdown.zip';
const ALLOWED_VIEWS=Object.freeze({
  quality:'Video quality selection and download queue with sample transfers',
  streams:'HLS playlist in the Stream Downloads tab',
  library:'Offline Library with sample saved videos'
});
const hasOwn=Object.prototype.hasOwnProperty;
let resolvedHref=null;
let statusNote='v2.0.7  ·  Windows x64  ·  241 MB';
let releaseTask=null;
let downloadCooldown=false;

function cleanText(value,max=600){
  return typeof value==='string'?value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'').trim().slice(0,max):'';
}
function isSafeReleaseUrl(raw){
  if(typeof raw!=='string'||!raw||raw.length>2048||/[\u0000-\u001f\u007f\s\\]/.test(raw)) return false;
  let rawDecoded;
  try{rawDecoded=decodeURIComponent(raw);}catch{return false;}
  if(raw.includes('..')||rawDecoded.includes('..')||rawDecoded.includes('\\')||/[\u0000-\u001f\u007f]/.test(rawDecoded)) return false;
  let parsed;
  try{parsed=new URL(raw);}catch{return false;}
  if(parsed.protocol!=='https:'||parsed.origin!=='https://github.com') return false;
  if(parsed.username||parsed.password||parsed.search||parsed.hash) return false;
  const prefix='/'+repo+'/releases/download/';
  if(!parsed.pathname.startsWith(prefix)) return false;
  const segments=parsed.pathname.slice(prefix.length).split('/');
  if(segments.length!==2||segments.some(s=>!s||s==='.'||s==='..')) return false;
  if(/%2f|%5c|%2e/i.test(parsed.pathname)) return false;
  return true;
}
function isSafeFilename(name){
  return typeof name==='string'&&name.length>0&&name.length<=200&&!/[\\/:*?"<>|\u0000-\u001f\u007f]/.test(name)&&!name.includes('..');
}
async function fetchJsonWithTimeout(url,ms){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),ms);
  try{
    const result=await fetch(url,{
      method:'GET',
      mode:'cors',
      credentials:'omit',
      cache:'no-store',
      referrerPolicy:'no-referrer',
      headers:{Accept:'application/vnd.github+json'},
      signal:controller.signal
    });
    if(!result.ok) throw Error('bad-status');
    if(result.url && result.url!==url) throw Error('unexpected-redirect');
    const ctype=result.headers?.get?.('content-type')||'';
    if(ctype && !/application\/json/i.test(ctype)) throw Error('bad-content-type');
    return await result.json();
  }finally{
    clearTimeout(timer);
  }
}
function useRelease(href,note,filename){
  const allowed=isSafeReleaseUrl(href)||(local&&href===localUrl);
  if(!allowed) return;
  resolvedHref=href;
  statusNote=note;
  for(const link of all('[data-download]')){
    link.href=href;
    if(filename&&isSafeFilename(filename))link.download=filename;
    else link.removeAttribute('download');
    link.rel='noopener noreferrer';
    link.title=note;
  }
  all('[data-spec]').forEach(label=>{label.textContent=note;});
}
function showDownloadFeedback(text,withManual=false){
  all('[data-spec]').forEach(label=>{
    label.textContent='';
    label.append(text);
    if(withManual){
      const manual=document.createElement('a');
      manual.className='manual-dl';
      manual.href=releasesPageUrl;
      manual.rel='noopener noreferrer';
      manual.textContent='Download manually';
      label.append(manual);
    }
  });
}
function startDirectDownload(href,filename){
  const safeUrl=isSafeReleaseUrl(href)?href:fallbackDirectUrl;
  const a=document.createElement('a');
  a.href=safeUrl;
  if(filename&&isSafeFilename(filename)) a.download=filename;
  a.rel='noopener noreferrer';
  a.hidden=true;
  document.body.append(a);
  a.click();
  a.remove();
  showDownloadFeedback('Download started. Didn’t start? ',true);
}
if(local){
  one('.eyebrow [data-build]').textContent='v2.0.7';
  useRelease(localUrl,'v2.0.7  ·  Windows x64  ·  241 MB',localFile);
}else{
  releaseTask=findRelease().catch(()=>{
    useRelease(fallbackDirectUrl,'v2.0.7  ·  Windows EXE  ·  241 MB');
    return fallbackDirectUrl;
  });
}
for(const link of all('[data-download]')){
  link.addEventListener('click',async e=>{
    if(local){
      showDownloadFeedback('Download started. Didn’t start? ',true);
      return;
    }
    e.preventDefault();
    if(downloadCooldown) return;
    downloadCooldown=true;
    setTimeout(()=>{downloadCooldown=false;},1500);
    if(resolvedHref&&isSafeReleaseUrl(resolvedHref)){
      startDirectDownload(resolvedHref);
      return;
    }
    showDownloadFeedback('Starting download…');
    const href=(await releaseTask)||fallbackDirectUrl;
    startDirectDownload(href);
  });
}
async function findRelease(){
  const data=await fetchJsonWithTimeout(apiUrl,5500);
  if(!data||!Array.isArray(data.assets)) throw Error('invalid-payload');
  const assets=data.assets.filter(a=>
    a && typeof a.name==='string' && typeof a.browser_download_url==='string' &&
    isSafeReleaseUrl(a.browser_download_url) &&
    !/arm64|ia32|uninstall/i.test(a.name)
  );
  const file=assets.find(a=>/setup.*\.exe$/i.test(a.name)) || assets.find(a=>/\.exe$/i.test(a.name)) || assets.find(a=>/\.zip$/i.test(a.name));
  if(!file) throw Error('no-asset');
  if(decodeURIComponent(file.browser_download_url)===decodeURIComponent(knownZip)){
    useRelease(knownZip,'Windows ZIP · v1.0.2 · 436 MB');
    one('.eyebrow [data-build]').textContent='v2.0.7 preview';
    return knownZip;
  }
  const tagName=typeof data.tag_name==='string'?data.tag_name:'';
  const version=(file.name.match(/\d+\.\d+\.\d+/)||tagName.match(/\d+\.\d+\.\d+/))?.[0];
  const label=version?'v'+version:'Latest release';
  const type=/\.zip$/i.test(file.name)?'ZIP':'EXE';
  const sizeMb=Number.isFinite(file.size)&&file.size>0?'  ·  '+Math.round(file.size/1e6)+' MB':'';
  useRelease(file.browser_download_url,label+'  ·  Windows '+type+sizeMb);
  one('.eyebrow [data-build]').textContent=label;
  if(version && version.localeCompare('2.0.6', 'en', {numeric:true}) >= 0) {
    one('[data-preview]')?.remove();
    one('[data-view="streams"] small').textContent='Inspect Vimeo player links, HLS and DASH manifests, and direct video files with optional browser cookies.';
  }
  if(version && !all('.versions summary').some(s=>s.firstChild?.textContent?.trim()===label)){
    const details=document.createElement('details'),summary=document.createElement('summary'),title=document.createElement('span'),notes=document.createElement('p');
    title.textContent=cleanText(data.name,120)||'Latest release';
    notes.textContent=cleanText(data.body,600)||'See GitHub for full release notes.';
    summary.append(label,title);
    details.append(summary,notes);
    one('.versions').prepend(details);
  }
  return file.browser_download_url;
}
const menu=one('.menu'),nav=one('nav');
function toggle(open){
  menu.setAttribute('aria-expanded',String(open));
  nav.classList.toggle('open',open);
}
menu.addEventListener('click',()=>toggle(!nav.classList.contains('open')));
document.addEventListener('click',e=>{if(!menu.contains(e.target))toggle(false)});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&nav.classList.contains('open')){toggle(false);menu.focus()}});
const links=all('nav a');
function highlight(){
  const current=['#changelog','#features','#platforms'].find(id=>one(id).getBoundingClientRect().top<innerHeight*.34)||'#top';
  for(const link of links){
    if(link.hash===current)link.setAttribute('aria-current','location');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('scroll',highlight,{passive:true});
highlight();
if(!reduced.matches && 'IntersectionObserver' in window){
  const observer=new IntersectionObserver(entries=>{
    for(const entry of entries)if(entry.isIntersecting){
      entry.target.classList.remove('wait');
      observer.unobserve(entry.target);
    }
  },{rootMargin:'0px 0px -3% 0px'});
  for(const section of all('.reveal')){
    if(section.getBoundingClientRect().top>innerHeight)section.classList.add('wait');
    section.addEventListener('focusin',()=>section.classList.remove('wait'));
    observer.observe(section);
  }
}
const shot=one('#shot'), buttons=all('[data-view]'), dialog=one('dialog');
buttons.forEach(button=>button.addEventListener('click',()=>{
  const view=button.dataset.view;
  if(!hasOwn.call(ALLOWED_VIEWS,view)) return;
  buttons.forEach(el=>el.setAttribute('aria-pressed',String(el===button)));
  shot.src='assets/'+view+'.png';
  shot.alt=ALLOWED_VIEWS[view];
  if(!reduced.matches)shot.animate([{opacity:.5,transform:'translateY(6px)'},{opacity:1,transform:'none'}],{duration:380});
}));
one('.expand').addEventListener('click',()=>{
  one('dialog img').src=shot.src;
  one('dialog img').alt=shot.alt;
  dialog.showModal();
  dialog.scrollLeft=0;
});
dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});
if(!reduced.matches || location.search.includes('poster')){
  const script=document.createElement('script');
  script.src='assets/sculpture.js';
  document.head.append(script);
}
