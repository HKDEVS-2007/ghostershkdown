'use strict';

const axios = require('axios');

function sizeOf(format, duration) {
  if (!format) return 0;
  const bytes = Number(format.filesize) || Number(format.filesize_approx);
  if (bytes > 0) return bytes;
  const seconds = Number(format.duration) || Number(duration);
  const kbps = Number(format.tbr) || (Number(format.vbr) || 0) + (Number(format.abr) || 0);
  return seconds > 0 && kbps > 0 ? Math.round(seconds * kbps * 125) : 0;
}

function playlistDuration(text) {
  if (typeof text !== 'string' || !text.startsWith('#EXTM3U') || !/^#EXT-X-ENDLIST\s*$/m.test(text)) return 0;
  let seconds = 0;
  for (const match of text.matchAll(/^#EXTINF:([\d.]+)/gm)) seconds += Number(match[1]);
  return seconds || 0;
}

// Renditions of the same VOD share a timeline. Read one media manifest only.
async function fillDuration(info) {
  if (info.is_live || info.duration > 0) return;
  const track = [...(info.formats || []), info].find(f =>
    /^https?:\/\//i.test(f.url) && (/^m3u8/.test(f.protocol) || /\.m3u8(?:[?#]|$)/i.test(f.url))
    && !f.filesize && !f.filesize_approx && (f.tbr || f.vbr || f.abr));
  if (!track) return;
  try {
    const { data } = await axios.get(track.url, {
      responseType: 'text', timeout: 4000, maxContentLength: 2097152, maxRedirects: 3,
      signal: AbortSignal.timeout(5000)
    });
    const seconds = playlistDuration(data);
    if (seconds) info.duration = seconds;
  } catch {
    // Size lookup is optional and must never prevent a download.
  }
}

module.exports = { sizeOf, playlistDuration, fillDuration };
