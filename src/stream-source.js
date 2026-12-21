'use strict';

// Shared by the renderer (pasted links) and the isolated browser (DOM and network).
const streamSource = (() => {
  function identify(url, mime = '') {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return '';
    let parsed;
    try { parsed = new URL(url); } catch { return ''; }
    const { hostname, pathname, username, password } = parsed;
    if (username || password) return '';
    const type = mime.split(';')[0].trim().toLowerCase();
    if (hostname === 'i.vimeocdn.com' || type.startsWith('image/') ||
        /\.(avif|gif|webp|png|jpe?g|svg)$/i.test(pathname)) return 'image';
    if (/\.(m4s|ts|cmfv|cmfa|m4a|vtt|aac|key|jpg\.json)$/i.test(pathname)) return '';
    if (/mpegurl/.test(type)) return 'HLS';
    if (type === 'application/dash+xml') return 'DASH';
    if (!type || /octet-stream|text\/plain|application\/xml|text\/xml/.test(type)) {
      if (/\.m3u8$/i.test(pathname)) return 'HLS';
      if (/\.mpd$/i.test(pathname)) return 'DASH';
    }
    if (/(^|\.)vimeo\.com$/.test(hostname) &&
        /\/\d+(?:\/[a-z0-9]+)?\/?$/i.test(pathname) && !/\/config\/?$/i.test(pathname)) return 'Vimeo';
    if (/^(?:www\.)?(youtube(?:-nocookie)?\.com|youtu\.be)$/.test(hostname) &&
        (hostname === 'youtu.be' || /^\/(?:watch|embed|shorts|live)(?:\/|$)/.test(pathname))) return 'YouTube';
    if (/^(?:www\.|player\.)?dailymotion\.com$/.test(hostname) && /\/video\//.test(pathname)) return 'Dailymotion';
    if (/^(?:fast\.)?wistia\.(?:net|com)$/.test(hostname) && /\/embed\/iframe\//.test(pathname)) return 'Wistia';
    // Fragmented players also send video/mp4 for individual chunks and init files.
    if (/(?:^|\/)(?:init(?:ialization)?|segment|frag(?:ment)?|chunk|part)(?:[-_.\d]|$)/i.test(pathname) ||
        /\/(?:segments?|chunks?|fragments?)\//i.test(pathname) ||
        /^(audio\/|text\/html|application\/json)/.test(type)) return '';
    if (/\.(mp4|m4v|webm|mov|mkv|ogv)$/i.test(pathname) ||
        /^video\/(?:mp4|webm|quicktime|x-m4v|x-matroska|ogg)$/.test(type)) return 'Video';
    return '';
  }
  const isPlayer = kind => ['Vimeo','YouTube','Wistia','Dailymotion'].includes(kind);
  const imageHelp = 'This is a thumbnail image. Paste the video page from the browser address bar or the embedded player URL.';
  function readLink(text) {
    const raw = String(text || '').trim();
    if (!raw) return {error:'Paste a video link first.'};
    if (/^blob:/i.test(raw)) return {error:'This link only works inside the player. Copy the page address and use Stream Downloads.'};
    const links = raw.match(/https?:\/\/[^\s<>"`]+/gi) || [];
    if (links.length > 1) return {error:'Paste one video link at a time.'};
    let url = links[0] || raw;
    if (!links.length && /^(?:[\w-]+\.)+[a-z]{2,}(?:[/?#]|$)/i.test(raw)) url = 'https://' + raw;
    if (links.length && raw !== url) {
      if (raw.includes('(' + url) && url.endsWith(')')) url = url.slice(0,-1);
      if (/^<.*>/.test(raw)) url = url.replace(/&amp;/gi,'&');
    }
    try {
      const parsed = new URL(url);
      if (!/^https?:\/\//i.test(url) || parsed.username || parsed.password || !parsed.hostname) throw Error();
    } catch { return {error:'Copy the full video page link from your browser’s address bar.'}; }
    if (identify(url) === 'image') return {error:imageHelp};
    return {url};
  }
  return { identify, isPlayer, imageHelp, readLink };
})();
if (typeof module !== 'undefined') module.exports = streamSource;
