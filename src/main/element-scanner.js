'use strict';

const { identify } = require('../stream-source');

const dataSources = /^(?:data-(?:src|video|video-src|video-url|stream|stream-url|hls|hls-url|dash|dash-url|manifest|playlist|file|lazy-src|embed-url))$/;
const mediaTags = new Set(['video', 'source', 'iframe', 'embed', 'object']);
const videoMeta = /^(?:og:video(?::url|:secure_url)?|twitter:player(?::stream)?|contenturl|embedurl)$/i;

function inspectTree(root, page, report) {
  // DevTools represents iframe documents and shadow roots separately from children.
  const stack = [{ node: root, base: page, from: page }];
  while (stack.length) {
    let { node, base, from } = stack.pop();
    if (node.nodeType === 9) {
      if (/^https?:/i.test(node.documentURL)) from = node.documentURL;
      if (/^https?:/i.test(node.baseURL)) base = node.baseURL;
      else base = from;
    }
    if (node.contentDocument) stack.push({ node: node.contentDocument, base, from });
    for (const child of node.shadowRoots || []) {
      if (child.shadowRootType !== 'user-agent') stack.push({node:child,base,from});
    }
    for (const child of node.children || []) stack.push({node:child,base,from});
    const tag = node.localName;
    const attrs = node.attributes;
    if (!attrs?.length || !tag || ['img','input','script','style'].includes(tag)) continue;
    const values = Object.create(null);
    for (let i=0;i<attrs.length;i+=2) values[attrs[i]]=attrs[i+1];
    for (const [name, raw] of Object.entries(values)) {
      const meta = tag === 'meta' && name === 'content' &&
        videoMeta.test(values.property || values.name || values.itemprop);
      const src = mediaTags.has(tag) && (name === 'src' || (tag === 'object' && name === 'data'));
      const link = tag === 'link' && name === 'href' &&
        (values.as === 'video' || videoMeta.test(values.itemprop) || /mpegurl|dash\+xml/i.test(values.type));
      if (!src && !meta && !link && !dataSources.test(name)) continue;
      const value = raw.trim();
      if (!value || value.length > 16384 || /^[#{\[]/.test(value)) continue;
      let url;
      try { url = new URL(value,base).href; } catch { continue; }
      const type = src || link ? values.type : name.startsWith('data-hls') ? 'application/x-mpegurl'
        : name.startsWith('data-dash') ? 'application/dash+xml' : undefined;
      let kind = identify(url,type);
      // A video element can point at an extensionless HTTP endpoint.
      if (!kind && tag === 'video' && src && /^https?:/i.test(url)) {
        kind = identify(url,'video/mp4');
      }
      if (!kind || kind === 'image') continue;
      report(url,kind,from,'Elements · <'+tag+'> '+name);
    }
  }
}

// Scope the DevTools session to this disposable stream window only. Never log
// or persist DOM data. Refresh on player changes instead of polling whole pages.
function watchElements(wc, report) {
  const cdp = wc.debugger;
  let closed=false, running, timer, attached=false, generation=0;
  function schedule(delay = 900) {
    if (closed || timer) return;
    timer = setTimeout(()=>{ timer=null; scan().catch(()=>{}); },delay);
  }
  function message(_evt, method, p) {
    if (method === 'DOM.documentUpdated') {
      generation++;
      schedule(180);
    } else if (method === 'DOM.shadowRootPushed' ||
        (method === 'DOM.childNodeInserted' && p.node?.nodeType === 1) ||
        (method === 'DOM.attributeModified' && (['src','content','data','href'].includes(p.name) || dataSources.test(p.name)))) {
      schedule();
    }
  }
  async function read() {
    if (closed || wc.isDestroyed()) return [];
    if (!attached) {
      cdp.attach('1.3');
      attached=true;
      await cdp.sendCommand('DOM.enable');
    }
    const revision = generation;
    const page = wc.getURL();
    const {root} = await cdp.sendCommand('DOM.getDocument',{depth:-1,pierce:true});
    if (closed || wc.isDestroyed() || revision !== generation || wc.getURL() !== page) return [];
    const found=new Map();
    inspectTree(root,page,(url,...rest)=>{
      if (found.size < 100 && !found.has(url)) found.set(url,[url,...rest]);
    });
    return [...found.values()];
  }
  async function scan(manual=false) {
    if (!running) running=read().finally(()=>{running=null;});
    const sources=await running;
    if (!closed) for (const source of sources) report(...source,manual);
    return sources.length;
  }
  const ready=()=>schedule(120);
  const detached=()=>{attached=false;};
  wc.on('dom-ready',ready);
  cdp.on('message',message);
  cdp.on('detach',detached);
  return {
    scan,
    stop(){
      closed=true;
      clearTimeout(timer);
      wc.removeListener('dom-ready',ready);
      cdp.removeListener('message',message);
      cdp.removeListener('detach',detached);
      if (!wc.isDestroyed() && attached && cdp.isAttached()) cdp.detach();
    }
  };
}

module.exports = { watchElements, inspectTree };
