'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

function openParts(directory, previous) {
  const root = fs.realpathSync(directory);
  const name = previous || '.hk-parts-' + randomUUID();
  if (!/^\.hk-parts-[a-f0-9-]{36}$/.test(name)) throw Error('Invalid temporary folder');
  const folder = path.join(root, name);
  if (!previous || !fs.existsSync(folder)) fs.mkdirSync(folder, { mode: 0o700 });
  const stat = fs.lstatSync(folder, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Unsafe temporary folder');
  return { root, name, folder, ino: stat.ino, dev: stat.dev };
}

function outputArgs(parts, title) {
  // yt-dlp ignores --paths temp when the output template is absolute.
  return ['--paths', 'temp:' + parts.name, '-o', title.replaceAll('%', '%%') + '.%(ext)s'];
}

async function cleanParts(parts, cancelled) {
  if (!parts) return;
  const { root, name, folder, ino, dev } = parts;
  if (path.dirname(folder) !== root || path.basename(folder) !== name || !name.startsWith('.hk-parts-')) {
    throw Error('Invalid temporary path');
  }
  for (let attempt = 0; ; attempt++) {
    try {
      const stat = await fs.promises.lstat(folder, { bigint: true });
      if (!stat.isDirectory() || stat.isSymbolicLink() || stat.ino !== ino || stat.dev !== dev ||
          await fs.promises.realpath(folder) !== folder) throw Error('Temporary folder changed');
      if (cancelled) {
        for (const entry of await fs.promises.readdir(folder, { withFileTypes: true })) {
          if (!entry.isFile()) throw Error('Unexpected temporary directory entry');
          await fs.promises.unlink(path.join(folder, entry.name));
        }
      }
      await fs.promises.rmdir(folder);
      return;
    } catch (err) {
      if (err.code === 'ENOENT' && !fs.existsSync(folder)) return;
      if (attempt >= 6 || !['EPERM','EACCES','EBUSY','ENOTEMPTY','ENOENT'].includes(err.code)) throw err;
      await delay(75 * 2 ** attempt);
    }
  }
}

module.exports = { openParts, outputArgs, cleanParts };
