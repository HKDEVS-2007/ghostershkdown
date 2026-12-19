'use strict';

// Hold only the last successful inspection. Never persist signed media URLs here.
let recent;
let expiry;
function remember(key, info, response) {
  if (info.is_live || info.entries || !info.formats?.length || info.live_status === 'is_upcoming') return;
  const json = JSON.stringify(info);
  if (Buffer.byteLength(json) > 8 * 1024 * 1024) return;
  clearTimeout(expiry);
  recent = { key, json, response, time: Date.now() };
  expiry = setTimeout(() => { recent = null; }, 60000);
  expiry.unref();
}

function lookup(key, maxAge = 60000) {
  if (recent?.key === key && Date.now() - recent.time < maxAge) return recent;
}

function forget(key) {
  if (recent?.key === key) recent = null;
}

function transferArgs(setting, running, progressDelta) {
  const count = Number(setting) || Math.max(4, Math.floor(16 / (1 + running)));
  const args = ['--concurrent-fragments', String(Math.min(24, Math.max(1, count))),
    '--buffer-size', '256K'];
  if (progressDelta) args.push('--progress-delta', '0.2');
  return args;
}

module.exports = { remember, lookup, forget, transferArgs };
