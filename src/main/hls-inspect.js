'use strict';
const axios = require('axios');
const { playlistDuration } = require('./media-size');

// Fast path for simple on-demand HLS. Leave alternate tracks, live and
// nonstandard manifests to the full extractor.
async function inspectHls(url) {
  if (!/\.m3u8(?:[?#]|$)/i.test(url)) return null;
  try {
    const root = new URL(url);
    if (root.username || root.password) return null;
    const signal = AbortSignal.timeout(2500);
    const read = async address => {
      const { data } = await axios.get(address, {
        signal, maxContentLength: 2097152, maxRedirects: 0, responseType: 'text'
      });
      if (!data.startsWith('#EXTM3U') || /^#EXT-X-(?:MEDIA:|SESSION-KEY|KEY:|DEFINE:|I-FRAME)/m.test(data)) throw Error();
      return data;
    };
    const master = await read(url);
    const lines = master.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const formats = [];
    for (const [index, line] of lines.entries()) {
      if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
      const resolution = /[:,]RESOLUTION=(\d+)x(\d+)/.exec(line);
      const rate = /[:,]AVERAGE-BANDWIDTH=(\d+)/.exec(line) || /[:,]BANDWIDTH=(\d+)/.exec(line);
      const path = lines[index + 1];
      if (!resolution || !rate || !path || path.startsWith('#') || /[:,](?:VIDEO|AUDIO|SUBTITLES)=/.test(line)) return null;
      const variant = new URL(path, root);
      if (variant.origin !== root.origin || variant.username || variant.password) return null;
      const height = Number(resolution[2]);
      if (!height || formats.some(f => f.height === height)) return null;
      formats.push({ format_id: 'hls-' + height, url: variant.href, manifest_url: url,
        protocol: 'm3u8_native', ext: 'mp4', width: Number(resolution[1]), height,
        tbr: Number(rate[1]) / 1000, fps: Number(/[:,]FRAME-RATE=([\d.]+)/.exec(line)?.[1]) || null });
    }
    if (!formats.length) return null;
    formats.sort((a,b) => a.height - b.height);
    const duration = playlistDuration(await read(formats.at(-1).url));
    if (!duration) return null;
    const id = root.pathname.split('/').pop().replace(/\.m3u8$/i, '') || 'stream';
    return { id, title: id, webpage_url: url, original_url: url, extractor: 'generic',
      extractor_key: 'Generic', duration, formats };
  } catch { return null; }
}

module.exports = inspectHls;
