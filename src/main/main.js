'use strict';

const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  Tray,
  nativeImage,
  Menu,
  clipboard
} = require('electron');

const path = require('path');
const fs = require('fs-extra');
const Store = require('electron-store');
const cp = require('child_process');
const { spawn, spawnSync } = cp;
const os = require('os');
const axios = require('axios');
const transfer = require('./transfer');
const { openParts, outputArgs, cleanParts } = require('./download-parts');
const { availableName, savedFile, folderMessage } = require('./download-target');
const inspectHls = require('./hls-inspect');
const { identify, imageHelp } = require('../stream-source');
const inspectionKey = (bin, url, browser, referrer) => JSON.stringify([bin, url, browser ?? store.get('cookiesBrowser'), referrer]);

const store = new Store({
  defaults: {
    downloadDir: app.getPath('downloads'),
    maxConcurrent: 3,
    fragments: 0,
    cookiesBrowser: 'none',
    autoPaste: false,
    ffmpegPromptDismissed: false,
    lastYtDlpUpdateCheck: 0,
    history: []
  }
});

// ── Paths & Platform Constants ────────────────────────────────────────────────
const IS_WIN = process.platform === 'win32';
const appDir = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '../../');
const ASSETS = path.join(appDir, 'assets');
const userData = app.getPath('userData');
const ytDlpName = IS_WIN ? 'yt-dlp.exe' : 'yt-dlp';
const managedYtDlpPath = path.join(userData, ytDlpName);
const ffmpegBinName = IS_WIN ? 'ffmpeg.exe' : 'ffmpeg';
const iconPng = path.join(ASSETS, 'icon.png');
const iconIco = path.join(ASSETS, 'icon.ico');
const resumeFile = path.join(userData, 'resume.json');

const USER_AGENT_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ── Runtime State ─────────────────────────────────────────────────────────────
let mainWindow = null;
let tray = null;
let isQuitting = false;
let ytDlpInitPromise = null;
let activeFetchCount = 0;
let ffmpegSetupCancelToken = null;
let cachedCapabilities = { bin: null, jsRuntimes: false, remoteComponents: false };
let cachedJsRuntimes = null;

/** @type {Record<string, any>} */
const activeDownloads = {};
/** @type {string[]} */
const downloadQueue = [];

// ── Helpers ───────────────────────────────────────────────────────────────────
function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
    mainWindow.webContents.send(channel, payload);
  }
}

function sanitizeFilename(name) {
  return String(name || 'download')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim()
    .substring(0, 120) || 'download';
}

function formatBytes(bytes) {
  if (!bytes || !isFinite(bytes) || bytes <= 0) return null;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = Number(bytes);
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return (val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)) + ' ' + units[idx];
}

function parseSpeedToBytes(speedStr) {
  if (!speedStr) return 0;
  const m = String(speedStr).trim().match(/^([\d.]+)\s*([KMGTP]?i?B)\/s$/i);
  if (!m) return 0;
  const num = parseFloat(m[1]);
  if (isNaN(num)) return 0;
  const unit = m[2].toUpperCase();
  const mults = {
    B: 1,
    KB: 1e3, KIB: 1024,
    MB: 1e6, MIB: 1024 ** 2,
    GB: 1e9, GIB: 1024 ** 3,
    TB: 1e12, TIB: 1024 ** 4
  };
  return Math.round(num * (mults[unit] || 1));
}

function formatDuration(sec) {
  if (!sec || !isFinite(sec) || sec <= 0) return null;
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}

// ── Process Tree Management ───────────────────────────────────────────────────
function killProc(proc) {
  if (!proc || !proc.pid) return;
  try {
    if (IS_WIN) {
      // Kill entire process tree (yt-dlp + child ffmpeg processes)
      spawn('taskkill', ['/F', '/T', '/PID', String(proc.pid)], {
        windowsHide: true,
        stdio: 'ignore'
      });
    } else {
      try {
        process.kill(-proc.pid, 'SIGKILL');
      } catch (_) {
        proc.kill('SIGKILL');
      }
    }
  } catch (_) {
    try {
      proc.kill('SIGKILL');
    } catch (__) {}
  }
}

// ── Binary & Runtime Discovery ────────────────────────────────────────────────
function isExecutableBinary(filePath, testArg = '--version') {
  if (!filePath) return false;
  try {
    if (!fs.existsSync(filePath)) return false;
    const r = spawnSync(filePath, [testArg], { encoding: 'utf8', windowsHide: true, timeout: 4000 });
    return !r.error && r.status === 0;
  } catch (_) {
    return false;
  }
}

function findSystemBinary(name, extraPaths = [], testArg = '--version') {
  const candidates = [];
  for (const p of extraPaths) {
    if (p) candidates.push(p);
  }
  try {
    const cmd = IS_WIN ? 'where' : 'which';
    const r = spawnSync(cmd, [name], { encoding: 'utf8', windowsHide: true, timeout: 4000 });
    if (r.status === 0 && r.stdout) {
      r.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .forEach((c) => candidates.push(c));
    }
  } catch (_) {}

  const seen = new Set();
  for (const c of candidates) {
    const key = c.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (isExecutableBinary(c, testArg)) return c;
  }
  return null;
}

function resolveFFmpeg() {
  const candidates = [
    path.join(userData, 'ffmpeg', 'bin', ffmpegBinName),
    path.join(appDir, 'ffmpeg', 'bin', ffmpegBinName),
    path.join(appDir, 'ffmpeg', ffmpegBinName)
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return { found: true, exe: c, dir: path.dirname(c) };
    }
  }
  const sys = findSystemBinary(ffmpegBinName, [], '-version');
  if (sys) {
    return { found: true, exe: sys, dir: path.dirname(sys) };
  }
  const preferredDir = app.isPackaged
    ? path.join(userData, 'ffmpeg', 'bin')
    : path.join(appDir, 'ffmpeg', 'bin');
  return { found: false, exe: path.join(preferredDir, ffmpegBinName), dir: preferredDir };
}

function getFFmpegVersion() {
  const ff = resolveFFmpeg();
  if (!ff.found) return null;
  try {
    const r = spawnSync(ff.exe, ['-version'], { encoding: 'utf8', windowsHide: true, timeout: 4000 });
    if (r.stdout) {
      const firstLine = r.stdout.split(/\r?\n/)[0] || '';
      const m = firstLine.match(/ffmpeg version\s+(\S+)/i);
      return m ? m[1] : firstLine.slice(0, 48);
    }
  } catch (_) {}
  return 'Installed';
}

function detectJsRuntimes(forceRefresh = false) {
  if (cachedJsRuntimes && !forceRefresh) return cachedJsRuntimes;

  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');

  const denoPath = findSystemBinary(IS_WIN ? 'deno.exe' : 'deno', [
    path.join(home, '.deno', 'bin', IS_WIN ? 'deno.exe' : 'deno'),
    path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'deno.exe')
  ]);

  const nodePath = findSystemBinary(IS_WIN ? 'node.exe' : 'node', IS_WIN
    ? [
        'C:\\Program Files\\nodejs\\node.exe',
        'C:\\Program Files (x86)\\nodejs\\node.exe',
        path.join(localAppData, 'Programs', 'nodejs', 'node.exe')
      ]
    : ['/usr/local/bin/node', '/usr/bin/node']);

  const runtimes = [];
  if (denoPath) runtimes.push({ name: 'deno', path: denoPath });
  if (nodePath) runtimes.push({ name: 'node', path: nodePath });

  cachedJsRuntimes = runtimes;
  return runtimes;
}

const execEngine = require('node:util').promisify(cp.execFile);
const engineVersions = new Map();
async function getYtDlpVersion(binPath) {
  if (!binPath || !fs.existsSync(binPath)) return null;
  try {
    const stamp = fs.statSync(binPath).mtimeMs;
    const previous = engineVersions.get(binPath);
    if (previous?.stamp === stamp) return previous.version;
    const version = execEngine(binPath, ['--version'], { windowsHide: true, timeout: 8000 })
      .then(r => r.stdout.trim()).catch(() => { engineVersions.delete(binPath); return null; });
    engineVersions.set(binPath, { stamp, version });
    return version;
  } catch (_) {
    return null;
  }
}

let pendingProbe;
function prepareEngine(binPath) {
  if (cachedCapabilities.bin === binPath) return Promise.resolve(cachedCapabilities);
  if (pendingProbe?.bin === binPath) return pendingProbe.promise;
  const promise = probeEngine(binPath).finally(() => {
    if (pendingProbe?.promise === promise) pendingProbe = null;
  });
  pendingProbe = { bin: binPath, promise };
  return promise;
}

async function probeEngine(binPath) {
  if (cachedCapabilities.bin === binPath) return cachedCapabilities;
  let jsRuntimes = false;
  let remoteComponents = false;
  try {
    const r = await execEngine(binPath, ['--help'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000,
      maxBuffer: 4 * 1024 * 1024
    });
    const help = (r.stdout || '') + (r.stderr || '');
    jsRuntimes = help.includes('--js-runtimes');
    remoteComponents = help.includes('--remote-components');
    cachedCapabilities = { bin: binPath, jsRuntimes, remoteComponents, progressDelta: help.includes('--progress-delta') };
    return cachedCapabilities;
  } catch (_) {}
  cachedCapabilities = { bin: binPath, jsRuntimes, remoteComponents };
  return cachedCapabilities;
}

function getActiveYtDlpBin() {
  if (fs.existsSync(managedYtDlpPath)) {
    try {
      const stat = fs.statSync(managedYtDlpPath);
      if (stat.size > 1024 * 500) return managedYtDlpPath;
    } catch (_) {}
  }
  return findSystemBinary(ytDlpName, IS_WIN
    ? [path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'yt-dlp.exe')]
    : []);
}

// ── yt-dlp Download & Auto-Update (Rate-Limit-Free & Race-Safe) ───────────────
async function downloadBinaryDirect(urls, destPath) {
  let lastError = null;
  for (const url of urls) {
    const tempPath = destPath + '.tmp.' + Date.now();
    try {
      const response = await axios({
        method: 'get',
        url,
        responseType: 'stream',
        timeout: 45000,
        maxRedirects: 8,
        headers: { 'User-Agent': USER_AGENT_CHROME }
      });

      await new Promise((resolve, reject) => {
        const writer = fs.createWriteStream(tempPath);
        response.data.pipe(writer);
        writer.on('finish', resolve);
        writer.on('error', reject);
        response.data.on('error', reject);
      });

      const stat = await fs.stat(tempPath);
      if (stat.size < 1024 * 1024) {
        throw new Error('Downloaded binary appears incomplete (' + stat.size + ' bytes)');
      }

      if (!IS_WIN) {
        await fs.chmod(tempPath, 0o755);
      }

      if (fs.existsSync(destPath)) {
        await fs.remove(destPath);
      }
      await fs.move(tempPath, destPath, { overwrite: true });
      cachedCapabilities = { bin: null, jsRuntimes: false, remoteComponents: false };
      return destPath;
    } catch (err) {
      lastError = err;
      try {
        if (fs.existsSync(tempPath)) await fs.remove(tempPath);
      } catch (_) {}
    }
  }
  throw lastError || new Error('Failed to download yt-dlp engine.');
}

function ensureYtDlp() {
  const existing = getActiveYtDlpBin();
  if (existing) return Promise.resolve(existing);

  if (ytDlpInitPromise) return ytDlpInitPromise;

  sendToRenderer('ytdlp-status', { state: 'updating', text: 'Downloading yt-dlp engine...' });
  const urls = [
    `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${ytDlpName}`,
    `https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/latest/download/${ytDlpName}`
  ];

  ytDlpInitPromise = downloadBinaryDirect(urls, managedYtDlpPath)
    .then(async (bin) => {
      const ver = await getYtDlpVersion(bin);
      sendToRenderer('ytdlp-status', {
        state: 'ready',
        text: ver ? `yt-dlp ${ver}` : 'Engine ready',
        version: ver
      });
      return bin;
    })
    .catch((err) => {
      sendToRenderer('ytdlp-status', { state: 'error', text: 'Engine download failed' });
      throw err;
    })
    .finally(() => {
      ytDlpInitPromise = null;
    });

  return ytDlpInitPromise;
}

function hasBusyOperations() {
  if (activeFetchCount > 0) return true;
  return Object.values(activeDownloads).some((d) => d.status === 'downloading' || d.status === 'merging');
}

async function updateYtDlp(force = false) {
  if (hasBusyOperations()) {
    return { updated: false, skipped: true, reason: 'Busy with active transfers' };
  }

  const now = Date.now();
  const lastCheck = store.get('lastYtDlpUpdateCheck') || 0;
  const ONE_DAY = 24 * 60 * 60 * 1000;

  if (!force && fs.existsSync(managedYtDlpPath) && now - lastCheck < ONE_DAY) {
    const ver = await getYtDlpVersion(managedYtDlpPath);
    sendToRenderer('ytdlp-status', {
      state: 'ready',
      text: ver ? `yt-dlp ${ver}` : 'Engine ready',
      version: ver
    });
    return { updated: false, version: ver };
  }

  sendToRenderer('ytdlp-status', { state: 'updating', text: 'Checking yt-dlp updates...' });

  try {
    if (!fs.existsSync(managedYtDlpPath)) {
      const bin = await ensureYtDlp();
      store.set('lastYtDlpUpdateCheck', Date.now());
      return { updated: true, version: await getYtDlpVersion(bin) };
    }

    // Use yt-dlp's built-in atomic self-updater first
    const result = await new Promise((resolve) => {
      let out = '';
      let err = '';
      const p = spawn(managedYtDlpPath, ['-U'], { windowsHide: true });
      p.stdout.on('data', (d) => (out += d.toString()));
      p.stderr.on('data', (d) => (err += d.toString()));
      p.on('close', (code) => resolve({ code, out, err }));
      p.on('error', (e) => resolve({ code: -1, out, err: e.message }));
      setTimeout(() => {
        killProc(p);
        resolve({ code: -1, out, err: 'Update timed out' });
      }, 45000);
    });

    if (result.code !== 0 && force) {
      // Fallback to direct download if forced update failed
      await downloadBinaryDirect(
        [
          `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${ytDlpName}`,
          `https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/latest/download/${ytDlpName}`
        ],
        managedYtDlpPath
      );
    }

    cachedCapabilities = { bin: null, jsRuntimes: false, remoteComponents: false };
    store.set('lastYtDlpUpdateCheck', Date.now());
    const ver = await getYtDlpVersion(managedYtDlpPath);
    sendToRenderer('ytdlp-status', {
      state: 'ready',
      text: ver ? `yt-dlp ${ver}` : 'Engine ready',
      version: ver
    });
    return {
      updated: /Updated yt-dlp/i.test(result.out),
      version: ver,
      message: result.out.trim() || 'Up to date'
    };
  } catch (err) {
    const ver = await getYtDlpVersion(getActiveYtDlpBin());
    sendToRenderer('ytdlp-status', {
      state: ver ? 'ready' : 'error',
      text: ver ? `yt-dlp ${ver}` : 'Engine offline',
      version: ver
    });
    return { updated: false, error: err.message, version: ver };
  }
}

// ── FFmpeg Auto-Setup ─────────────────────────────────────────────────────────
function downloadFileWithProgress(url, dest, onProgress) {
  const CancelToken = axios.CancelToken;
  ffmpegSetupCancelToken = CancelToken.source();

  return axios({
    method: 'get',
    url,
    responseType: 'stream',
    cancelToken: ffmpegSetupCancelToken.token,
    timeout: 60000,
    headers: { 'User-Agent': USER_AGENT_CHROME }
  }).then((response) => {
    return new Promise((resolve, reject) => {
      const total = parseInt(response.headers['content-length'], 10) || 0;
      let downloaded = 0;
      let lastReportTime = Date.now();
      let lastReportBytes = 0;

      const tmp = dest + '.tmp';
      const writer = fs.createWriteStream(tmp);
      response.data.pipe(writer);

      response.data.on('data', (chunk) => {
        downloaded += chunk.length;
        const now = Date.now();
        const elapsed = now - lastReportTime;
        if (elapsed > 250 || (total > 0 && downloaded >= total)) {
          const speed = elapsed > 0 ? ((downloaded - lastReportBytes) / 1024 / 1024) / (elapsed / 1000) : 0;
          onProgress({
            percent: total > 0 ? (downloaded / total) * 100 : 0,
            downloaded,
            total,
            speed
          });
          lastReportTime = now;
          lastReportBytes = downloaded;
        }
      });

      writer.on('finish', () => {
        try {
          if (fs.existsSync(dest)) fs.removeSync(dest);
          fs.renameSync(tmp, dest);
          resolve(dest);
        } catch (e) {
          reject(e);
        }
      });

      const onErr = (err) => {
        try {
          if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
        } catch (_) {}
        reject(err);
      };
      writer.on('error', onErr);
      response.data.on('error', onErr);
    });
  });
}

ipcMain.handle('start-ffmpeg-setup', async () => {
  if (!IS_WIN) {
    throw new Error('Auto-setup is currently supported on Windows. Install FFmpeg via your package manager.');
  }

  sendToRenderer('ffmpeg-setup-status', 'Fetching latest FFmpeg release...');

  const zipPath = path.join(userData, 'ffmpeg_setup.zip');
  const destDir = path.join(userData, 'ffmpeg_setup_extracted');

  try {
    const res = await axios.get('https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/latest', {
      timeout: 15000,
      headers: { 'User-Agent': USER_AGENT_CHROME }
    });

    const latestTag = res.data.tag_name;
    const asset = (res.data.assets || []).find((a) => a.name.includes('win64-gpl.zip'));
    if (!asset) {
      throw new Error('No compatible Windows 64-bit FFmpeg build found.');
    }

    sendToRenderer('ffmpeg-setup-status', 'Downloading FFmpeg...');
    if (fs.existsSync(destDir)) fs.removeSync(destDir);

    await downloadFileWithProgress(asset.browser_download_url, zipPath, (progress) => {
      sendToRenderer('ffmpeg-setup-progress', progress);
    });

    sendToRenderer('ffmpeg-setup-status', 'Extracting FFmpeg archive...');
    const psCmd =
      `$ProgressPreference = "SilentlyContinue"; ` +
      `Expand-Archive -Path "${zipPath}" -DestinationPath "${destDir}" -Force;`;

    await new Promise((resolve, reject) => {
      const p = spawn('powershell', ['-NoProfile', '-Command', psCmd], { windowsHide: true });
      p.on('close', (code) => {
        try {
          if (fs.existsSync(zipPath)) fs.removeSync(zipPath);
        } catch (_) {}
        if (code === 0) resolve();
        else reject(new Error('Extraction failed with exit code ' + code));
      });
      p.on('error', reject);
    });

    sendToRenderer('ffmpeg-setup-status', 'Installing binaries...');
    const subDirs = fs.readdirSync(destDir);
    const rootDir = subDirs.find((d) => d.toLowerCase().includes('ffmpeg'));
    if (!rootDir) {
      throw new Error('FFmpeg binaries were not found in the extracted archive.');
    }

    const sourceDir = path.join(destDir, rootDir);
    // Write to userData/ffmpeg in packaged builds (Program Files is read-only), or appDir/ffmpeg in dev
    const targetFFmpegDir = app.isPackaged ? path.join(userData, 'ffmpeg') : path.join(appDir, 'ffmpeg');
    fs.ensureDirSync(targetFFmpegDir);
    fs.copySync(sourceDir, targetFFmpegDir, { overwrite: true });

    try {
      fs.writeFileSync(path.join(targetFFmpegDir, 'version.txt'), latestTag, 'utf8');
    } catch (_) {}

    if (fs.existsSync(destDir)) fs.removeSync(destDir);

    const ff = resolveFFmpeg();
    const version = getFFmpegVersion();
    sendToRenderer('ffmpeg-setup-complete', { ffmpegExe: ff.exe, version });
    return { success: true, ffmpegExe: ff.exe, version };
  } catch (err) {
    sendToRenderer('ffmpeg-setup-error', err.message || 'FFmpeg setup failed');
    try {
      if (fs.existsSync(zipPath)) fs.removeSync(zipPath);
      if (fs.existsSync(destDir)) fs.removeSync(destDir);
    } catch (_) {}
    throw err;
  }
});

ipcMain.on('cancel-ffmpeg-setup', () => {
  if (ffmpegSetupCancelToken) {
    ffmpegSetupCancelToken.cancel('Cancelled by user');
    ffmpegSetupCancelToken = null;
  }
  try {
    const zipPath = path.join(userData, 'ffmpeg_setup.zip');
    const destDir = path.join(userData, 'ffmpeg_setup_extracted');
    if (fs.existsSync(zipPath)) fs.removeSync(zipPath);
    if (fs.existsSync(zipPath + '.tmp')) fs.removeSync(zipPath + '.tmp');
    if (fs.existsSync(destDir)) fs.removeSync(destDir);
  } catch (_) {}
});

// ── Crash Resume Persistence ──────────────────────────────────────────────────
function loadResume() {
  try {
    const entries = JSON.parse(fs.readFileSync(resumeFile, 'utf8'));
    return Array.isArray(entries) ? entries.filter(entry => entry?.id) : [];
  } catch (_) {
    return [];
  }
}

function saveResume(arr) {
  try {
    fs.writeFileSync(resumeFile, JSON.stringify(arr, null, 2), 'utf8');
  } catch (_) {}
}

function syncResumeFile() {
  const arr = Object.values(activeDownloads)
    .filter((d) => ['downloading', 'merging', 'queued', 'paused'].includes(d.status))
    .map((d) => ({
      id: d.id,
      url: d.url,
      title: d.title,
      thumbnail: d.thumbnail,
      format: d.format,
      dlDir: d.dlDir,
      partsName: d.parts.name,
      outputName: d.outputName,
      cookiesBrowser: d.cookiesBrowser,
      platform: d.platform,
      duration: d.duration
    }));
  saveResume(arr);
}

// ── yt-dlp Argument Builders ──────────────────────────────────────────────────
function buildRuntimeArgs(binPath) {
  const args = [];
  const caps = cachedCapabilities.bin === binPath ? cachedCapabilities : {};
  if (caps.jsRuntimes) {
    const runtimes = detectJsRuntimes();
    for (const rt of runtimes) {
      args.push('--js-runtimes', `${rt.name}:${rt.path}`);
    }
  }
  if (caps.remoteComponents) {
    args.push('--remote-components', 'ejs:github');
  }
  return args;
}

function buildCookieArgs(browserOverride) {
  const browser = browserOverride !== undefined ? browserOverride : store.get('cookiesBrowser');
  if (!browser || browser === 'none') return [];
  if (!['firefox', 'chrome', 'edge', 'brave'].includes(browser)) throw new Error('Choose a supported browser for cookies.');
  return ['--cookies-from-browser', browser];
}

function buildFetchArgs(binPath, { generic = false, url = '', cookiesBrowser, referrer } = {}) {
  const args = [
    '--dump-single-json',
    '--no-playlist',
    '--no-warnings',
    '--socket-timeout', '25',
    '--extractor-retries', '3',
    '--retry-sleep', '1'
  ];

  const ff = resolveFFmpeg();
  if (ff.found) args.push('--ffmpeg-location', ff.dir);

  args.push(...buildRuntimeArgs(binPath));
  args.push(...buildCookieArgs(cookiesBrowser));
  if (referrer) args.push('--referer', referrer);

  if (generic) {
    args.push('--force-generic-extractor');
    args.push('--user-agent', USER_AGENT_CHROME);
    try {
      const origin = new URL(url).origin;
      if (!referrer && origin) args.push('--add-header', `Referer:${origin}/`);
    } catch (_) {}
  }

  return args;
}

function buildDownloadArgs(binPath, dl) {
  const ff = resolveFFmpeg();
  const caps = cachedCapabilities.bin === binPath ? cachedCapabilities : {};
  const safeName = dl.outputName;

  const args = [
    '--newline',
    '--progress',
    '--no-simulate',
    '--no-playlist',
    '--no-warnings',
    '--continue',
    ...transfer.transferArgs(store.get('fragments'), getRunningCount(), caps.progressDelta),
    '--fragment-retries', '15',
    '--retries', '10',
    '--extractor-retries', '5',
    '--retry-sleep', '1',
    '--socket-timeout', '30',
    '--progress-template',
    'download:HKPROG|%(progress._percent_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress._speed_str)s|%(progress._eta_str)s|%(info.ext)s',
    '--print',
    'after_move:HKFINAL|%(filepath)s',
    ...outputArgs(dl.parts, safeName)
  ];

  if (ff.found) {
    args.push('--ffmpeg-location', ff.dir);
  }

  args.push(...buildRuntimeArgs(binPath));
  args.push(...buildCookieArgs(dl.cookiesBrowser));

  const fmt = dl.format || {};
  if (fmt.referrer) args.push('--referer', fmt.referrer);
  if (fmt.type === 'audio') {
    const audioExt = fmt.ext === 'm4a' ? 'm4a' : 'mp3';
    if (audioExt === 'mp3' && ff.found) {
      args.push('-f', 'bestaudio/best', '-x', '--audio-format', 'mp3', '--audio-quality', '0');
    } else if (audioExt === 'm4a') {
      if (ff.found) {
        args.push('-f', 'bestaudio[ext=m4a]/bestaudio/best', '-x', '--audio-format', 'm4a', '--audio-quality', '0');
      } else {
        args.push('-f', 'bestaudio[ext=m4a]/bestaudio/best');
      }
    } else {
      args.push('-f', 'bestaudio/best');
    }
  } else {
    const selector = fmt.id || (ff.found
      ? 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best'
      : 'best[ext=mp4]/best');
    args.push('-f', selector);
    if (ff.found) {
      args.push('--merge-output-format', 'mp4');
    }
  }

  if (dl.useGeneric) {
    args.push('--force-generic-extractor', '--user-agent', USER_AGENT_CHROME);
    try {
      const origin = new URL(dl.url).origin;
      if (!fmt.referrer && origin) args.push('--add-header', `Referer:${origin}/`);
    } catch (_) {}
  }

  args.push(dl.url);
  return args;
}

// ── Human-Readable Error Formatting ───────────────────────────────────────────
function parseYtDlpError(rawErr) {
  const err = String(rawErr || '').trim();
  const lower = err.toLowerCase();

  let needsCookies = false;
  let message = 'Could not fetch or download this URL.';

  if (!err) {
    return { message: 'The engine exited without output. Check your internet connection and URL.', rawError: '', needsCookies: false };
  }

  if (lower.includes('could not copy') && lower.includes('cookie')) {
    needsCookies = true;
    message = 'The browser cookie database is locked. Fully close the selected browser and retry, or choose another signed-in browser.';
  } else if (/could not find.*cookie|failed to decrypt|dpapi|no such profile/i.test(err)) {
    needsCookies = true;
    message = 'The selected browser profile could not be read. Choose another browser where you can play this video.';
  } else if (lower.includes('[vimeo]') && /logged.in|login|cookies/i.test(err)) {
    needsCookies = true;
    message = 'Vimeo requires a signed-in session. Sign in and verify this video plays in your browser, then retry with that browser’s cookies.';
  } else if (lower.includes('sign in to confirm') || lower.includes('not a bot') || lower.includes('login required') || lower.includes('cookies')) {
    needsCookies = true;
    message = 'This site requires authentication or anti-bot verification. Select a logged-in browser in Settings → Browser Cookies and retry.';
  } else if (lower.includes('private video')) {
    needsCookies = true;
    message = 'This video is private. Enable Browser Cookies in Settings with a logged-in account to access it.';
  } else if (lower.includes('age-restricted') || lower.includes('confirm your age')) {
    needsCookies = true;
    message = 'This video is age-restricted. Enable Browser Cookies in Settings to download it.';
  } else if (lower.includes('video unavailable') || lower.includes('not available')) {
    message = 'This video is unavailable, deleted, or blocked in your region.';
  } else if (lower.includes('drm') || lower.includes('widevine')) {
    message = 'This stream is DRM-protected and cannot be downloaded.';
  } else if (lower.includes('unsupported url')) {
    message = 'Unsupported URL. Make sure you pasted a direct video page link (not a homepage or search page).';
  } else if (lower.includes('http error 403') || lower.includes('403: forbidden')) {
    needsCookies = true;
    message = 'Access forbidden (HTTP 403). Try updating yt-dlp in Settings or retrying with Browser Cookies.';
  } else if (lower.includes('http error 404')) {
    message = 'Video not found (HTTP 404). Please verify the URL is correct.';
  } else if (lower.includes('timed out') || lower.includes('unable to download webpage') || lower.includes('getaddrinfo') || lower.includes('connection')) {
    message = 'Network error or request timed out. Check your internet connection or VPN and try again.';
  } else if (lower.includes('requested format is not available')) {
    message = 'Selected quality is unavailable for this video. Try selecting "Best Quality" instead.';
  } else {
    // Extract the cleanest ERROR: line from yt-dlp stderr
    const errLine = err
      .split(/\r?\n/)
      .reverse()
      .find((l) => /^ERROR:/i.test(l.trim()));
    message = errLine
      ? errLine.replace(/^ERROR:\s*/i, '').replace(/^\[[^\]]+\]\s*[^:]+:\s*/i, '').trim()
      : err.split(/\r?\n/).filter(Boolean).pop() || message;
  }

  return {
    message: message.slice(0, 260),
    rawError: err.slice(-600),
    needsCookies
  };
}

// ── Fetch Video Metadata ──────────────────────────────────────────────────────
function runFetchProcess(bin, url, args, timeoutMs = 45000) {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let settled = false;

    const proc = spawn(bin, [...args, url], { windowsHide: true });
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        killProc(proc);
        resolve({ ok: false, info: null, stderr: 'Timed out while fetching video metadata.' });
      }
    }, timeoutMs);

    proc.stdout.on('data', (d) => {
      out += d.toString();
    });
    proc.stderr.on('data', (d) => {
      err += d.toString();
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (code === 0 && out.trim()) {
        try {
          const jsonLines = out
            .trim()
            .split(/\r?\n/)
            .filter((l) => l.trimStart().startsWith('{'));
          if (jsonLines.length > 0) {
            resolve({ ok: true, info: JSON.parse(jsonLines[jsonLines.length - 1]), stderr: err });
            return;
          }
        } catch (parseErr) {
          resolve({ ok: false, info: null, stderr: 'Failed to parse video metadata: ' + parseErr.message });
          return;
        }
      }
      resolve({ ok: false, info: null, stderr: err });
    });

    proc.on('error', (e) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      resolve({ ok: false, info: null, stderr: e.message });
    });
  });
}

const { sizeOf, fillDuration } = require('./media-size');

async function buildMediaResponse(info, originalUrl, useGeneric = false) {
  await fillDuration(info);
  const duration = info.is_live ? 0 : info.duration;
  const ff = resolveFFmpeg();
  const formats = [];
  const rawFormats = Array.isArray(info.formats) ? info.formats : [];

  // Estimate best audio size for combined video+audio filesize calculation
  const audioFormats = rawFormats.filter(
    (f) => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none')
  );
  audioFormats.sort((a, b) => (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0));
  const audio = audioFormats.find(f => f.ext === 'm4a') || audioFormats[0];
  const bestAudioBytes = sizeOf(audio, duration);

  // Group video formats by height, picking the highest bitrate/fps candidate per resolution
  const videoByHeight = new Map();
  for (const f of rawFormats) {
    const hasVideo = f.vcodec !== 'none';
    const h = Number(f.height) || 0;
    if (!hasVideo || h <= 0) continue;

    // Without FFmpeg, prefer formats that already include audio
    const hasAudio = f.acodec !== 'none';
    if (!ff.found && !hasAudio) continue;

    const existing = videoByHeight.get(h);
    const score = (f.ext === 'mp4' ? 1000 : 0) + (f.fps || 0) * 5 + (f.tbr || f.vbr || 0);
    if (!existing || score > existing.score) {
      videoByHeight.set(h, { format: f, score });
    }
  }

  const sortedHeights = Array.from(videoByHeight.keys()).sort((a, b) => b - a);

  for (const h of sortedHeights) {
    if (formats.length >= 7) break;
    const f = videoByHeight.get(h).format;
    const separate = f.acodec === 'none' && !!audio;
    const vBytes = sizeOf(f, duration);
    const estBytes = separate ? (vBytes && bestAudioBytes ? vBytes + bestAudioBytes : 0) : vBytes;

    let tag = '';
    if (h >= 2160) tag = '4K';
    else if (h >= 1440) tag = '2K';
    else if (h >= 1080) tag = 'FHD';
    else if (h >= 720) tag = 'HD';

    const fps = f.fps && f.fps >= 50 ? `${Math.round(f.fps)}fps` : null;
    const hdr = f.dynamic_range && f.dynamic_range !== 'SDR' ? f.dynamic_range : null;

    const fallback = ff.found
      ? `bestvideo[height<=${h}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${h}]+bestaudio/best[height<=${h}]/best`
      : `best[height<=${h}][ext=mp4]/best[height<=${h}]/best`;

    // Keep the download aligned with the rendition used for the size calculation.
    const ids = separate ? [f.format_id, audio.format_id] : [f.format_id];
    const selector = ids.every(id => id && /^[\w.-]+$/.test(id)) && (separate || f.acodec !== 'none')
      ? ids.join('+') + '/' + fallback : fallback;
    formats.push({
      id: selector,
      label: `${h}p`,
      tag,
      fps,
      hdr,
      ext: 'mp4',
      type: 'video',
      height: h,
      sizeBytes: estBytes,
      estimated: separate || !f.filesize || selector === fallback,
      sizeLabel: formatBytes(estBytes)
    });
  }

  if (formats.length === 0) {
    const estSize = sizeOf(info, duration) || sizeOf(rawFormats.at(-1), duration);
    formats.push({
      id: ff.found ? 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best' : 'best[ext=mp4]/best',
      label: 'Best Quality',
      tag: 'AUTO',
      fps: null,
      hdr: null,
      ext: 'mp4',
      type: 'video',
      height: 0,
      sizeBytes: estSize,
      estimated: !info.filesize,
      sizeLabel: formatBytes(estSize)
    });
  }

  // Audio extraction options
  const mp3Bytes = sizeOf({ abr: 320 }, duration);
  formats.push({
    id: 'bestaudio/best',
    label: 'MP3 320k',
    tag: 'AUDIO',
    fps: null,
    hdr: null,
    ext: 'mp3',
    type: 'audio',
    height: 0,
    sizeBytes: mp3Bytes,
    estimated: true,
    sizeLabel: formatBytes(mp3Bytes),
    requiresFFmpeg: true
  });

  formats.push({
    id: 'bestaudio[ext=m4a]/bestaudio/best',
    label: 'M4A Native',
    tag: 'AUDIO',
    fps: null,
    hdr: null,
    ext: 'm4a',
    type: 'audio',
    height: 0,
    sizeBytes: bestAudioBytes,
    estimated: true,
    sizeLabel: formatBytes(bestAudioBytes)
  });

  let thumbnail = info.thumbnail || null;
  if (!thumbnail && Array.isArray(info.thumbnails) && info.thumbnails.length > 0) {
    thumbnail = info.thumbnails[info.thumbnails.length - 1].url;
  }

  let platform = info.extractor_key || info.extractor || 'Web';
  if (platform.toLowerCase() === 'generic') {
    try {
      platform = new URL(originalUrl).hostname.replace(/^www\./, '');
    } catch (_) {
      platform = 'Direct';
    }
  }

  return {
    success: true,
    title: info.title || info.fulltitle || 'Untitled Media',
    thumbnail,
    duration: formatDuration(info.duration) || info.duration_string || null,
    durationSeconds: info.duration || 0,
    uploader: info.uploader || info.channel || info.creator || null,
    viewCount: info.view_count || null,
    uploadDate: info.upload_date || null,
    platform,
    isLive: Boolean(info.is_live),
    formats,
    url: originalUrl,
    useGeneric
  };
}

ipcMain.handle('fetch-info', async (evt, url, opts = {}) => {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) {
    return { success: false, error: 'Please enter a valid http:// or https:// URL.' };
  }

  if (identify(cleanUrl) === 'image') return { success: false, error: imageHelp };
  activeFetchCount++;
  try {
    if (opts.scan) {
      const result = await require('./stream-picker')(mainWindow, cleanUrl, (candidate, referrer, cookiesBrowser) =>
        inspectSource(candidate, { ...opts, cookiesBrowser }, referrer), opts.cookiesBrowser ?? store.get('cookiesBrowser'));
      return result || { success: false, error: 'Stream search closed. Try the video page, player link, or a direct media URL.' };
    }
    return await inspectSource(cleanUrl, opts);
  } catch (err) {
    return { success: false, error: err.message || 'Unexpected error while fetching video.' };
  } finally {
    activeFetchCount = Math.max(0, activeFetchCount - 1);
  }
});

async function inspectSource(cleanUrl, opts, referrer) {
  try {
    const bin = await ensureYtDlp();
    const cookiesBrowser = opts.cookiesBrowser !== undefined ? opts.cookiesBrowser : store.get('cookiesBrowser');
    const key = inspectionKey(bin, cleanUrl, cookiesBrowser, referrer);
    const recent = transfer.lookup(key, 15000);
    if (recent && !opts.scan) return recent.response;
    async function finishInspection(info, generic) {
      if (opts.stream && (info.entries || ['jpg','jpeg','png','webp','avif'].includes(info.ext))) {
        return { success: false, error: info.entries ? 'Choose a single video or embedded player.' : imageHelp };
      }
      const response = await buildMediaResponse(info, cleanUrl, generic);
      response.cookiesBrowser = cookiesBrowser;
      if (referrer) for (const format of response.formats) format.referrer = referrer;
      transfer.remember(key, info, response);
      return response;
    }

    if (!referrer && cookiesBrowser === 'none') {
      const manifest = await inspectHls(cleanUrl);
      if (manifest) return await finishInspection(manifest, false);
    }
    // Attempt 1: Native extractor
    await prepareEngine(bin);
    let res = await runFetchProcess(bin, cleanUrl, buildFetchArgs(bin, { url: cleanUrl, cookiesBrowser, referrer }), 45000);

    if (res.ok && res.info) {
      return await finishInspection(res.info, false);
    }

    // Attempt 2: Generic extractor fallback only when URL isn't natively recognized
    if (/unsupported url/i.test(res.stderr || '')) {
      const genRes = await runFetchProcess(
        bin,
        cleanUrl,
        buildFetchArgs(bin, { generic: true, url: cleanUrl, cookiesBrowser, referrer }),
        30000
      );
      if (genRes.ok && genRes.info) {
        return await finishInspection(genRes.info, true);
      }
      if (genRes.stderr) res = genRes;
    }

    const parsed = parseYtDlpError(res.stderr);
    return {
      success: false,
      error: parsed.message,
      rawError: parsed.rawError,
      needsCookies: parsed.needsCookies
    };
  } catch (err) {
    return { success: false, error: err.message || 'Unexpected error while fetching video.' };
  }
}

// ── Download Manager & Concurrency Queue ──────────────────────────────────────
function getRunningCount() {
  return Object.values(activeDownloads).filter((d) => d.status === 'downloading' || d.status === 'merging').length;
}

function processQueue() {
  const maxConcurrent = Math.min(8, Math.max(1, Number(store.get('maxConcurrent')) || 3));
  while (downloadQueue.length > 0 && getRunningCount() < maxConcurrent) {
    const nextId = downloadQueue.shift();
    const dl = activeDownloads[nextId];
    if (dl && dl.status === 'queued' && !dl.cancelled && !dl.paused) {
      spawnDownloadProcess(dl);
    }
  }
}

function spawnDownloadProcess(dl) {
  const args = buildDownloadArgs(dl.bin, dl);
  const key = inspectionKey(dl.bin, dl.url, dl.cookiesBrowser, dl.format?.referrer);
  let cached = !dl.triedMetadata && transfer.lookup(key);
  const usedCache = Boolean(cached);
  if (cached) {
    dl.triedMetadata = true;
    args.pop(); // Replace the final URL with the already extracted metadata.
    args.push('--load-info-json', '-');
  }
  dl.status = 'downloading';
  dl.killedForPause = false;
  dl.stderrLines = [];

  sendToRenderer('dl-started', { id: dl.id });

  const proc = spawn(dl.bin, args, {
    cwd: dl.dlDir,
    detached: false,
    windowsHide: true
  });
  dl.proc = proc;
  if (cached) {
    proc.stdin.on('error', () => {}); // Early engine exit is handled on close.
    proc.stdin.end(cached.json);
    cached = null;
  }
  syncResumeFile();

  let stdoutBuf = '';

  const processLine = (rawLine) => {
    const line = rawLine.trim();
    if (!line) return;

    // 1. Machine-readable final path after post-processing/merging
    if (line.startsWith('HKFINAL|')) {
      const fp = line.slice('HKFINAL|'.length).trim();
      if (fp) dl.filePath = path.resolve(dl.dlDir, fp);
      return;
    }

    // 2. Machine-readable structured progress template
    if (line.startsWith('HKPROG|')) {
      const parts = line.split('|');
      const pctStr = (parts[1] || '').replace('%', '').trim();
      const downloadedBytes = parseInt(parts[2], 10) || 0;
      const totalBytes = parseInt(parts[3], 10) || parseInt(parts[4], 10) || 0;
      const speedRaw = (parts[5] || '').trim();
      const etaRaw = (parts[6] || '').trim();

      let pct = parseFloat(pctStr);
      if (isNaN(pct) && totalBytes > 0) {
        pct = (downloadedBytes / totalBytes) * 100;
      }
      if (!isNaN(pct)) {
        pct = Math.min(100, Math.max(0, pct));
      } else {
        pct = dl.lastPercent || 0;
      }
      dl.lastPercent = pct;
      const now = Date.now();
      if (pct < 100 && dl.lastProgressEmit && now - dl.lastProgressEmit < 100) {
        return;
      }
      dl.lastProgressEmit = now;

      const cleanSpeed = speedRaw && !/^(NA|None|Unknown)/i.test(speedRaw) ? speedRaw : null;
      const cleanEta = etaRaw && !/^(NA|None|Unknown)/i.test(etaRaw) ? etaRaw : null;
      const sizeText = totalBytes > 0
        ? formatBytes(totalBytes)
        : downloadedBytes > 0
          ? formatBytes(downloadedBytes)
          : null;

      sendToRenderer('dl-progress', {
        id: dl.id,
        phase: 'downloading',
        percent: pct,
        downloadedBytes,
        totalBytes,
        downloadedLabel: formatBytes(downloadedBytes),
        size: sizeText,
        speed: cleanSpeed,
        speedBytes: parseSpeedToBytes(cleanSpeed),
        eta: cleanEta
      });
      return;
    }

    // 3. Fallback standard [download] progress parsing
    const stdMatch = line.match(
      /\[download\]\s+([\d.]+)%\s+of\s+~?\s*(\S+)\s+at\s+(.+?)\s+ETA\s+(\S+)/
    );
    if (stdMatch) {
      const pct = Math.min(100, Math.max(0, parseFloat(stdMatch[1])));
      const spd = stdMatch[3].trim();
      const cleanSpd = /unknown/i.test(spd) ? null : spd;
      const cleanEta = /unknown/i.test(stdMatch[4]) ? null : stdMatch[4];
      if (!isNaN(pct)) {
        dl.lastPercent = pct;
        sendToRenderer('dl-progress', {
          id: dl.id,
          phase: 'downloading',
          percent: pct,
          size: stdMatch[2],
          speed: cleanSpd,
          speedBytes: parseSpeedToBytes(cleanSpd),
          eta: cleanEta
        });
      }
      return;
    }

    // 4. Merging / Audio conversion phases
    if (line.startsWith('[Merger]') || line.startsWith('[Fixup')) {
      dl.status = 'merging';
      const mergeMatch = line.match(/Merging formats into "(.+)"/);
      if (mergeMatch) dl.filePath = mergeMatch[1].trim();
      sendToRenderer('dl-progress', {
        id: dl.id,
        phase: 'merging',
        percent: 99,
        speed: null,
        speedBytes: 0,
        eta: null
      });
      return;
    }

    if (line.startsWith('[ExtractAudio]')) {
      dl.status = 'merging';
      const extMatch = line.match(/\[ExtractAudio\] Destination:\s*(.+)/);
      if (extMatch) dl.filePath = extMatch[1].trim();
      sendToRenderer('dl-progress', {
        id: dl.id,
        phase: 'converting',
        percent: 99,
        speed: null,
        speedBytes: 0,
        eta: null
      });
      return;
    }

    // 5. File path fallback captures
    const destMatch = line.match(/\[download\] Destination:\s*(.+)/);
    if (destMatch) {
      dl.filePath = destMatch[1].trim();
      return;
    }
    const moveMatch = line.match(/\[MoveFiles\] Moving ".+" to "(.+)"/);
    if (moveMatch) {
      dl.filePath = moveMatch[1].trim();
      return;
    }
    const alreadyMatch = line.match(/\[download\]\s+(.+)\s+has already been downloaded/);
    if (alreadyMatch) {
      dl.filePath = alreadyMatch[1].trim();
      sendToRenderer('dl-progress', {
        id: dl.id,
        phase: 'downloading',
        percent: 100,
        speed: null,
        speedBytes: 0,
        eta: '00:00'
      });
    }
  };

  proc.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString();
    const lines = stdoutBuf.split(/\r?\n/);
    stdoutBuf = lines.pop() || '';
    lines.forEach(processLine);
  });

  proc.stderr.on('data', (chunk) => {
    const text = chunk.toString();
    text.split(/\r?\n/).forEach((l) => {
      const trimmed = l.trim();
      if (!trimmed) return;
      if (/^(frame=|size=|time=|bitrate=)/.test(trimmed)) return;
      dl.stderrLines.push(trimmed);
      if (dl.stderrLines.length > 40) dl.stderrLines.shift();
    });
  });

  proc.on('close', (code) => {
    if (stdoutBuf.trim()) processLine(stdoutBuf);

    dl.proc = null;
    if (dl.cancelled) {
      finishCancellation(dl);
      return;
    }
    // A quick resume must wait for the old writer to exit.
    if (dl.killedForPause || dl.paused) {
      dl.killedForPause = false;
      if (!dl.paused && !downloadQueue.includes(dl.id)) downloadQueue.push(dl.id);
      syncResumeFile();
      processQueue();
      return;
    }

    if (usedCache && code !== 0 && !dl.lastPercent && activeDownloads[dl.id] === dl) {
      transfer.forget(key);
      spawnDownloadProcess(dl);
      return;
    }
    delete activeDownloads[dl.id];
    syncResumeFile();
    // Keep failed transfers available to Retry, including their partial bytes.
    if (code !== 0) interrupted.set(dl.id, { dlDir: dl.dlDir, partsName: dl.parts.name, outputName: dl.outputName });
    else cleanParts(dl.parts, false).catch(() => {});

    if (code === 0) {
      const finalExt = dl.format && dl.format.type === 'audio' ? (dl.format.ext || 'mp3') : 'mp4';
      const output = savedFile(dl.dlDir, dl.filePath, dl.outputName, finalExt);
      if (!output) {
        sendToRenderer('dl-error', { id: dl.id, error: 'No finished file was found. Check the save folder and retry.', needsFolder:true });
        processQueue();
        return;
      }
      dl.filePath = output.file;
      const fileSize = formatBytes(output.size);

      sendToRenderer('dl-complete', {
        id: dl.id,
        filePath: dl.filePath,
        fileSize
      });

      const hist = store.get('history') || [];
      const entry = {
        id: dl.id,
        url: dl.url,
        title: dl.title,
        thumbnail: dl.thumbnail,
        filePath: dl.filePath,
        fileSize,
        platform: dl.platform || null,
        duration: dl.duration || null,
        format: dl.format,
        date: new Date().toISOString()
      };
      const idx = hist.findIndex((h) => h.id === dl.id);
      if (idx >= 0) hist[idx] = entry;
      else hist.unshift(entry);
      store.set('history', hist.slice(0, 300));
    } else {
      const parsed = parseYtDlpError(dl.stderrLines.join('\n'));
      const folderError = folderMessage(parsed.rawError);
      sendToRenderer('dl-error', {
        id: dl.id,
        error: folderError || parsed.message,
        needsFolder: Boolean(folderError),
        rawError: parsed.rawError,
        needsCookies: parsed.needsCookies
      });
    }

    processQueue();
  });

  proc.on('error', (err) => {
    if (dl.killedForPause || dl.cancelled) return;
    delete activeDownloads[dl.id];
    syncResumeFile();
    sendToRenderer('dl-error', { id: dl.id, error: err.message || 'Failed to launch yt-dlp process.' });
    processQueue();
  });
}

const starting = new Map();
const interrupted = new Map();
ipcMain.handle('start-download', async (evt, opts) => {
  const pending = { cancelled: false };
  starting.set(opts.id, pending);
  try {
    const bin = await ensureYtDlp();
    if (!transfer.lookup(inspectionKey(bin, opts.url, opts.cookiesBrowser, opts.format?.referrer))) await prepareEngine(bin);
    if (pending.cancelled) return { success: true, cancelled: true };
    const previous = interrupted.get(opts.resumeId);
    const dlDir = previous?.dlDir || opts.outputDir || store.get('downloadDir');
    let parts, outputName;
    try {
      fs.ensureDirSync(dlDir);
      const base = sanitizeFilename(previous?.outputName || opts.title || 'Download');
      outputName = availableName(dlDir, base, Object.values(activeDownloads));
      parts = openParts(dlDir, previous?.partsName);
    } catch (err) {
      return { success:false, needsFolder:true, error:folderMessage(err) || 'Could not prepare this folder. Choose another save location.' };
    }
    interrupted.delete(opts.resumeId);

    const dl = {
      id: opts.id,
      url: opts.url,
      title: opts.title || 'Download',
      thumbnail: opts.thumbnail || null,
      platform: opts.platform || null,
      duration: opts.duration || null,
      format: opts.format || { id: 'bestvideo+bestaudio/best', label: 'Best Quality', ext: 'mp4', type: 'video' },
      dlDir,
      parts,
      outputName,
      useGeneric: Boolean(opts.useGeneric),
      cookiesBrowser: opts.cookiesBrowser,
      bin,
      proc: null,
      status: 'queued',
      paused: false,
      cancelled: false,
      killedForPause: false,
      filePath: null,
      lastPercent: 0,
      stderrLines: []
    };

    activeDownloads[dl.id] = dl;
    downloadQueue.push(dl.id);
    syncResumeFile();
    processQueue();

    return { success: true, queued: dl.status === 'queued' };
  } catch (err) {
    return { success: false, error: err.message || 'Could not initialize download engine.' };
  } finally {
    starting.delete(opts.id);
  }
});

// ── Pause / Resume / Cancel Controls ──────────────────────────────────────────
function pauseOne(id) {
  const dl = activeDownloads[id];
  if (!dl || dl.paused || dl.cancelled) return;
  dl.paused = true;
  dl.status = 'paused';
  if (dl.proc) {
    dl.killedForPause = true;
    killProc(dl.proc);
  } else {
    const qIdx = downloadQueue.indexOf(id);
    if (qIdx >= 0) downloadQueue.splice(qIdx, 1);
  }
  syncResumeFile();
  sendToRenderer('dl-paused', { id });
}

function resumeOne(id) {
  const dl = activeDownloads[id];
  if (!dl || !dl.paused || dl.cancelled) return;
  dl.paused = false;
  dl.status = 'queued';
  if (!dl.proc && !downloadQueue.includes(id)) downloadQueue.push(id);
  sendToRenderer('dl-resumed', { id });
  processQueue();
}

async function finishCancellation(dl) {
  delete activeDownloads[dl.id];
  syncResumeFile();
  processQueue();
  try {
    await cleanParts(dl.parts, true);
    sendToRenderer('dl-cancelled', { id: dl.id });
  } catch {
    sendToRenderer('dl-cancelled', { id: dl.id, cleanupError: dl.parts.folder });
  }
}

function cancelOne(id) {
  const dl = activeDownloads[id];
  if (!dl) {
    const pending = starting.get(id);
    if (pending) {
      pending.cancelled = true;
      sendToRenderer('dl-cancelled', { id });
    }
    return;
  }
  if (dl.cancelled) return;
  const qIdx = downloadQueue.indexOf(id);
  if (qIdx >= 0) downloadQueue.splice(qIdx, 1);
  dl.cancelled = true;
  dl.status = 'cancelling';
  syncResumeFile();
  if (dl.proc && !dl.killedForPause) killProc(dl.proc);
  else if (dl.proc) return; // Pause already requested termination. Close will clean up.
  else finishCancellation(dl);
}

ipcMain.on('dl-pause', (evt, id) => pauseOne(id));
ipcMain.on('dl-resume', (evt, id) => resumeOne(id));
ipcMain.on('dl-cancel', (evt, id) => cancelOne(id));
ipcMain.on('dl-pause-all', () => {
  Object.keys(activeDownloads).forEach((id) => pauseOne(id));
});
ipcMain.on('dl-resume-all', () => {
  Object.keys(activeDownloads).forEach((id) => resumeOne(id));
});

// ── Window & Tray ─────────────────────────────────────────────────────────────
function createWindow() {
  let iconPath = IS_WIN ? iconIco : iconPng;
  if (!fs.existsSync(iconPath)) {
    iconPath = fs.existsSync(iconPng) ? iconPng : undefined;
  }
  const winIcon = iconPath ? nativeImage.createFromPath(iconPath) : undefined;

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 980,
    minHeight: 640,
    frame: false,
    backgroundColor: '#090A0C',
    icon: winIcon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));

  mainWindow.on('maximize', () => sendToRenderer('win-maximized', true));
  mainWindow.on('unmaximize', () => sendToRenderer('win-maximized', false));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function createTray() {
  try {
    let ti;
    if (fs.existsSync(path.join(ASSETS, 'tray.png'))) {
      ti = nativeImage.createFromPath(path.join(ASSETS, 'tray.png'));
    } else if (fs.existsSync(iconPng)) {
      ti = nativeImage.createFromPath(iconPng).resize({ width: 16 });
    } else {
      ti = nativeImage.createEmpty();
    }
    tray = new Tray(ti);
    tray.setToolTip('HK Downloader');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: 'Open HK Downloader',
          click: () => {
            if (mainWindow) {
              if (mainWindow.isMinimized()) mainWindow.restore();
              mainWindow.show();
              mainWindow.focus();
            }
          }
        },
        { type: 'separator' },
        {
          label: 'Quit',
          click: () => {
            isQuitting = true;
            shutdownAllProcesses();
            app.quit();
          }
        }
      ])
    );
    tray.on('double-click', () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    });
  } catch (_) {}
}

function shutdownAllProcesses() {
  for (const id of Object.keys(activeDownloads)) {
    const dl = activeDownloads[id];
    if (dl && dl.proc) killProc(dl.proc);
  }
}

// ── Single Instance & App Lifecycle ───────────────────────────────────────────
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    if (IS_WIN && app.isPackaged) app.setAppUserModelId('com.hk.downloader');
    fs.ensureDirSync(userData);
    createWindow();
    createTray();

    // Background engine check (non-blocking & rate-limit safe)
    setTimeout(() => {
      updateYtDlp(false).catch((e) => console.error('[HK] engine init:', e.message));
    }, 1200);

    // Snapshot before a new transfer can overwrite the resume file.
    const list = loadResume();
    for (const entry of list) interrupted.set(entry.id, entry);
    setTimeout(() => {
      if (list.length > 0) {
        sendToRenderer('resume-interrupted', list);
      }
    }, 2200);

    app.on('activate', () => {
      if (!BrowserWindow.getAllWindows().length) createWindow();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    shutdownAllProcesses();
  });

  app.on('window-all-closed', () => {
    shutdownAllProcesses();
    app.quit();
  });
}

// ── Window Controls ───────────────────────────────────────────────────────────
ipcMain.on('win-min', () => {
  if (mainWindow) mainWindow.minimize();
});
ipcMain.on('win-max', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on('win-close', () => {
  shutdownAllProcesses();
  if (mainWindow) mainWindow.close();
});

// ── Settings & Diagnostics IPC ────────────────────────────────────────────────
async function buildSettingsSnapshot() {
  const ff = resolveFFmpeg();
  const ytBin = getActiveYtDlpBin();
  if (ytBin) prepareEngine(ytBin);
  const runtimes = detectJsRuntimes();
  return {
    version: app.getVersion(),
    downloadDir: store.get('downloadDir'),
    maxConcurrent: store.get('maxConcurrent'),
    fragments: store.get('fragments'),
    cookiesBrowser: store.get('cookiesBrowser'),
    autoPaste: store.get('autoPaste'),
    ffmpegPromptDismissed: store.get('ffmpegPromptDismissed'),
    ffmpegBundled: ff.found,
    ffmpegExe: ff.exe,
    ffmpegVersion: ff.found ? getFFmpegVersion() : null,
    ytDlpInstalled: Boolean(ytBin),
    ytDlpPath: ytBin || managedYtDlpPath,
    ytDlpVersion: ytBin ? await getYtDlpVersion(ytBin) : null,
    jsRuntimes: runtimes,
    appDir,
    userData
  };
}

ipcMain.handle('get-settings', () => buildSettingsSnapshot());

ipcMain.handle('update-settings', (evt, patch) => {
  if (!patch || typeof patch !== 'object') return buildSettingsSnapshot();
  const allowed = ['downloadDir', 'maxConcurrent', 'fragments', 'cookiesBrowser', 'autoPaste', 'ffmpegPromptDismissed'];
  for (const key of allowed) {
    if (patch[key] !== undefined) {
      store.set(key, patch[key]);
    }
  }
  if (patch.maxConcurrent !== undefined) {
    processQueue();
  }
  return buildSettingsSnapshot();
});

ipcMain.handle('choose-dir', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
    defaultPath: store.get('downloadDir')
  });
  if (!res.canceled && res.filePaths[0]) {
    store.set('downloadDir', res.filePaths[0]);
    return res.filePaths[0];
  }
  return null;
});

ipcMain.handle('dismiss-ffmpeg-prompt', () => {
  store.set('ffmpegPromptDismissed', true);
  return true;
});

ipcMain.handle('check-ytdlp-update', () => updateYtDlp(true));

ipcMain.handle('read-clipboard', () => {
  try {
    return clipboard.readText() || '';
  } catch (_) {
    return '';
  }
});

ipcMain.handle('dismiss-resume', () => {
  saveResume([]);
  return true;
});

// ── History IPC ───────────────────────────────────────────────────────────────
ipcMain.handle('get-history', () => store.get('history') || []);
ipcMain.handle('del-history', (evt, id) => {
  store.set('history', (store.get('history') || []).filter((h) => h.id !== id));
  return true;
});
ipcMain.handle('clear-history', () => {
  store.set('history', []);
  return true;
});

// ── File & Shell Actions ──────────────────────────────────────────────────────
ipcMain.on('open-file', (evt, p) => {
  if (!p) return;
  try {
    shell.openPath(p);
  } catch (_) {}
});

ipcMain.on('show-in-folder', (evt, p) => {
  if (!p) return;
  try {
    if (fs.existsSync(p)) shell.showItemInFolder(p);
    else if (fs.existsSync(path.dirname(p))) shell.openPath(path.dirname(p));
  } catch (_) {}
});

ipcMain.on('open-folder', (evt, p) => {
  const target = p || store.get('downloadDir');
  if (!target) return;
  try {
    fs.ensureDirSync(target);
    shell.openPath(target);
  } catch (_) {}
});

ipcMain.on('open-external', (evt, url) => {
  if (url && /^https?:\/\//i.test(url)) {
    shell.openExternal(url);
  }
});
