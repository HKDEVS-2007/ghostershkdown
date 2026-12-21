'use strict';
const fs = require('node:fs');
const path = require('node:path');

function availableName(dir, title, active) {
  const base = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(title) ? '_' + title : title;
  const claimed = new Set(active.filter(item => path.resolve(item.dlDir).toLowerCase() === path.resolve(dir).toLowerCase())
    .map(item => item.outputName?.toLowerCase()));
  for (let i = 1; i <= 10000; i++) {
    const name = i === 1 ? base : base + ' (' + i + ')';
    if (claimed.has(name.toLowerCase())) continue;
    if (!['mp4','webm','mkv','mov','m4v','mp3','m4a','opus','ogg','aac','flac','wav','ts','avi'].some(ext =>
      fs.existsSync(path.join(dir, name + '.' + ext)))) return name;
  }
  throw Error('Too many files with the same name. Choose another folder.');
}

function savedFile(dir, reported, name, extension) {
  const file = reported ? path.resolve(dir, reported) : path.join(dir, name + '.' + extension);
  try {
    const stat = fs.statSync(file);
    if (stat.isFile() && stat.size > 0 && !/\.(?:part|ytdl|tmp|temp)$/i.test(file)) return {file,size:stat.size};
  } catch {}
  return null;
}

function folderMessage(err) {
  const text = String(err?.code || err || '');
  if (/ENOSPC|no space left|disk full|not enough space/i.test(text)) return 'The drive is full. Free up space or choose another folder.';
  if (/EACCES|EPERM|ENOTDIR|EROFS|ENOENT|permission denied|access is denied|read-only file system/i.test(text)) {
    return 'Cannot save to this folder. Choose a writable folder such as Downloads.';
  }
  return '';
}
module.exports = { availableName, savedFile, folderMessage };
