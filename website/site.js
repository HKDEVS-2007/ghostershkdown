'use strict';
const one = selector=>document.querySelector(selector);
const all = selector=>[...document.querySelectorAll(selector)];
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const repo='HKDEVS-2007/HK-DOWN';
const releases='https://github.com/'+repo+'/releases/';
const local=location.protocol==='file:';
const localFile='HK Downloader Setup 2.0.7.exe';
const localUrl='../dist/HK%20Downloader%20Setup%202.0.7.exe';
const fallbackDirectUrl=releases+'download/v2.0.7/HK-Downloader-Setup-2.0.7.exe';
const knownZip=releases+'download/HkDownloaderByHKUKO%28ELECTRON%2BNODE.js%29/hkdown.zip';
let resolvedHref=null;
let statusNote='v2.0.7  ·  Windows x64  ·  241 MB';
let feedbackTimer=null;
let releaseTask=null;
function useRelease(href,note,filename){
  resolvedHref=href;
  statusNote=note;
  for(const link of all('[data-download]')){
    link.href=href;
    if(filename)link.download=filename;
    else link.removeAttribute('download');
    link.title=note;
  }
  all('[data-spec]').forEach(label=>label.textContent=note);
}
function showDownloadFeedback(text,reset=false){
  clearTimeout(feedbackTimer);
  all('[data-spec]').forEach(label=>label.textContent=text);
  if(reset) feedbackTimer=setTimeout(()=>{
    all('[data-spec]').forEach(label=>label.textContent=statusNote);
  },5000);
}
function startDirectDownload(href,filename){
  const a=document.createElement('a');
  a.href=href;
  if(filename) a.download=filename;
  a.rel='noopener';
  a.hidden=true;
  document.body.append(a);
  a.click();
  a.remove();
  showDownloadFeedback('Download started — check your browser downloads.',true);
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
      showDownloadFeedback('Download started — check your browser downloads.',true);
      return;
    }
    e.preventDefault();
    if(resolvedHref){
      startDirectDownload(resolvedHref);
      return;
    }
    showDownloadFeedback('Starting download…');
    const href=(await releaseTask)||fallbackDirectUrl;
    startDirectDownload(href);
  });
}
async function findRelease(){
  const result=await fetch('https://api.github.com/repos/'+repo+'/releases/latest',{signal:AbortSignal.timeout(5500)});
  if(!result.ok) throw Error();
  const data=await result.json();
  const assets=data.assets.filter(a=>a.browser_download_url.startsWith(releases+'download/')&&!/arm64|ia32|uninstall/i.test(a.name));
  const file=assets.find(a=>/setup.*\.exe$/i.test(a.name)) || assets.find(a=>/\.exe$/i.test(a.name)) || assets.find(a=>/\.zip$/i.test(a.name));
  if(!file) throw Error();
  if(decodeURIComponent(file.browser_download_url)===decodeURIComponent(knownZip)){
    useRelease(knownZip,'Windows ZIP · v1.0.2 · 436 MB');
    one('.eyebrow [data-build]').textContent='v2.0.7 preview';
    return knownZip;
  }
  const version=(file.name.match(/\d+\.\d+\.\d+/)||data.tag_name.match(/\d+\.\d+\.\d+/))?.[0];
  const label=version?'v'+version:'Latest release';
  const type=/\.zip$/i.test(file.name)?'ZIP':'EXE';
  useRelease(file.browser_download_url,label+'  ·  Windows '+type+'  ·  '+Math.round(file.size/1e6)+' MB');
  one('.eyebrow [data-build]').textContent=label;
  if(version && version.localeCompare('2.0.6', 'en', {numeric:true}) >= 0) {
    one('[data-preview]')?.remove();
    one('[data-view="streams"] small').textContent='Inspect Vimeo player links, HLS and DASH manifests, and direct video files with optional browser cookies.';
  }
  if(version && !all('.versions summary').some(s=>s.firstChild.textContent.trim()===label)){
    const details=document.createElement('details'),summary=document.createElement('summary'),title=document.createElement('span'),notes=document.createElement('p');
    title.textContent=data.name||'Latest release';
    notes.textContent=(data.body||'See GitHub for full release notes.').slice(0,600);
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
const captions=[shot.alt,'HLS playlist in the Stream Downloads tab','Offline Library with sample saved videos'];
buttons.forEach((button,i)=>button.addEventListener('click',()=>{
  buttons.forEach(el=>el.setAttribute('aria-pressed',String(el===button)));
  shot.src='assets/'+button.dataset.view+'.png';
  shot.alt=captions[i];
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
