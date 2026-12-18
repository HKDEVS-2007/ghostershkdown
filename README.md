# HK Downloader v2.0.0

Pro desktop media & video download manager — **Electron + Node.js + yt-dlp + FFmpeg**.

---

## Quick Start

```bash
cd hk-downloader
npm install
npm start
```

`yt-dlp` is managed automatically in your user data directory (`%APPDATA%\hk-downloader`) and updates safely in the background without hitting GitHub API rate limits.

---

## What's Fixed & Upgraded in v2.0.0

### Core Engine Fixes (Fetching & Downloading)
- **Fixed broken global headers (`siteArgs`)**: Removed hardcoded Chrome/124 and legacy iOS TikTok `User-Agent`/`Referer` overrides that broke YouTube, TikTok, and Instagram extraction.
- **Fixed Windows Chrome/Edge cookie crash**: Stopped forcing `--cookies-from-browser chrome` on TikTok (which failed on Chrome/Edge v127+ App-Bound Encryption). Browser cookies are now an optional setting (`Off` by default) with automatic lock-error fallback and 1-click retry when a site requires authentication.
- **Added Modern YouTube EJS Support**: Automatically detects system **Deno** or **Node.js** runtimes and passes `--js-runtimes` + `--remote-components ejs:github` (capability-checked against `yt-dlp --help`).
- **Fixed missing `killProc` / `suspendProc` / `resumeProc` crashes**: Implemented proper Windows process-tree termination (`taskkill /F /T /PID`) and clean pause/resume using `.part` files + `--continue`.
- **Fixed silent fetch & download errors**: Surfaces exact human-readable diagnostics parsed from `yt-dlp` stderr with an expandable technical log.
- **Fixed `yt-dlp` race conditions & GitHub API 403 rate limits**: Added a singleton download lock, direct GitHub release downloads, and atomic `yt-dlp -U` updates with a 24-hour cooldown.
- **Fixed progress bar, merging status, and MP3 file paths**: Uses structured `--progress-template` (`HKPROG|...`) and `--print after_move:HKFINAL|...` so progress, speeds, ETA, FFmpeg merging/transcoding states, and "Open / Show in Folder" paths are always accurate.
- **Fixed renderer startup crash (`#ff-setup-path` null TypeError)** and eliminated inline `onclick` string-escaping bugs on titles/paths containing apostrophes.

### Pro IDM Redesign
- **Obsidian Studio UI**: Custom frameless titlebar with live aggregate throughput, structured left navigation rail with queue category filters (`All`, `Active`, `Video`, `Audio`, `Completed`), and a live SVG speed sparkline dock.
- **Smart Capture & Media Inspector**: Automatic platform detection, 1-click clipboard Paste, **Quick Grab** instant download, segmented Video/Audio selector with resolution badges (`4K`, `2K`, `FHD`, `60fps`, `HDR`) and estimated file sizes.
- **Concurrency Queue Manager**: Configurable concurrent transfers (`1`–`5`), fragment threads (`4`–`16`), Pause All / Resume All / Clear Finished.
- **Library View**: Search, Video/Audio filtering, Grid & List view toggle, Copy URL, Play, Show in Folder, and Re-download.

---

## Project Structure

```
hk-downloader/
├── assets/
│   ├── icon.ico / icon.png / icon.svg / tray.png
├── ffmpeg/
│   └── bin/
│       └── ffmpeg.exe
├── src/
│   ├── main/
│   │   ├── main.js         ← Main process, yt-dlp/FFmpeg engine, concurrency queue
│   │   └── preload.js      ← Allowlisted Electron contextBridge API
│   └── renderer/
│       ├── index.html      ← Application layout
│       ├── styles.css      ← Obsidian Studio design system
│       └── app.js          ← Delegated UI controller & live telemetry
├── package.json
└── README.md
```

---

## Build Windows Installer

```bash
npm run build
# Output: dist/HK Downloader Setup 2.0.0.exe
```
