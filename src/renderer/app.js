'use strict';

(() => {
  // ── State ─────────────────────────────────────────────────────────────────
  const state = {
    cfg: {},
    page: 'dl',
    filter: 'all',
    histType: 'all',
    histView: 'grid',
    videoInfo: null,
    inspectorMode: 'video',
    selectedFormat: null,
    downloads: new Map(), // id -> dl object
    history: [],
    pendingResume: [],
    speedHistory: new Array(30).fill(0),
    selectedFFOpt: 'auto',
    ffmpegSetupActive: false,
    lastFetchUrl: '',
    isFetching: false
  };

  // ── SVG Icon Templates (1.8px Crisp Stroke) ───────────────────────────────
  const ICONS = {
    play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>',
    stop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    film: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><polygon points="10 9 15 12 10 15 10 9"/></svg>',
    music: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
    inbox: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>',
    maxIcon: '<rect x="4" y="4" width="16" height="16" rx="2"/>',
    restoreIcon: '<rect x="7" y="3" width="14" height="14" rx="2"/><path d="M3 7v12a2 2 0 0 0 2 2h12"/>'
  };

  // ── Utilities ─────────────────────────────────────────────────────────────
  const $ = (id) => document.getElementById(id);

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatSpeed(bps) {
    if (!bps || bps <= 0) return '0.0 B/s';
    const units = ['B/s', 'KB/s', 'MB/s', 'GB/s'];
    let i = 0;
    let v = bps;
    while (v >= 1024 && i < units.length - 1) {
      v /= 1024;
      i++;
    }
    return (v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)) + ' ' + units[i];
  }

  function formatViews(num) {
    if (!num || !isFinite(num)) return null;
    if (num >= 1e9) return (num / 1e9).toFixed(1) + 'B views';
    if (num >= 1e6) return (num / 1e6).toFixed(1) + 'M views';
    if (num >= 1e3) return (num / 1e3).toFixed(1) + 'K views';
    return num + ' views';
  }

  function detectPlatform(url) {
    if (!url || !/^https?:\/\//i.test(url)) return null;
    try {
      const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
      if (host.includes('youtube.com') || host === 'youtu.be') return 'YouTube';
      if (host.includes('tiktok.com')) return 'TikTok';
      if (host.includes('instagram.com')) return 'Instagram';
      if (host.includes('twitter.com') || host === 'x.com') return 'X / Twitter';
      if (host.includes('facebook.com') || host === 'fb.watch') return 'Facebook';
      if (host.includes('reddit.com') || host === 'redd.it') return 'Reddit';
      if (host.includes('twitch.tv')) return 'Twitch';
      if (host.includes('vimeo.com')) return 'Vimeo';
      if (host.includes('soundcloud.com')) return 'SoundCloud';
      if (host.includes('dailymotion.com')) return 'Dailymotion';
      if (host.includes('bilibili.com')) return 'Bilibili';
      if (host.includes('snapchat.com')) return 'Snapchat';
      if (host.includes('pinterest.')) return 'Pinterest';
      return host.split('.').slice(-2, -1)[0]?.toUpperCase() || 'WEB';
    } catch (_) {
      return null;
    }
  }

  function toast(message, kind = 'info') {
    const container = $('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'toast' + (kind !== 'info' ? ' ' + kind : '');
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      el.style.transition = 'all 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 3800);
  }

  // ── Settings & Engine Status Hydration ────────────────────────────────────
  function applySettingsUI(cfg) {
    state.cfg = cfg || {};
    const ver = 'v' + (cfg.version || '2.0.0');
    $('app-version').textContent = ver;
    $('about-title').textContent = 'HK Downloader ' + ver;

    $('set-dl-dir').textContent = cfg.downloadDir || '—';
    displayFolder(cfg.downloadDir);
    $('set-max-concurrent').value = String(cfg.maxConcurrent || 3);
    $('set-fragments').value = String(cfg.fragments ?? 0);
    $('set-cookies-browser').value = cfg.cookiesBrowser || 'none';
    const cookieSelect = $('stream-cookies');
    const configured = Array.from(cookieSelect.options).find(o => o.value === (cfg.cookiesBrowser || 'none'));
    cookieSelect.options[0].textContent = 'Settings (' + (configured?.textContent || 'Off') + ')';
    $('set-auto-paste').checked = Boolean(cfg.autoPaste);

    // yt-dlp status
    $('set-ytdlp-path').textContent = cfg.ytDlpPath || '—';
    if (cfg.ytDlpInstalled) {
      const yv = cfg.ytDlpVersion || 'Ready';
      $('set-ytdlp-status').textContent = 'Core extractor binary is installed and active.';
      $('set-ytdlp-badge').className = 'badge-ok';
      $('set-ytdlp-badge').textContent = yv;
      $('dock-ytdlp-dot').className = 'status-dot ok';
      $('dock-ytdlp-val').textContent = yv;
      $('tb-engine-dot').className = 'status-dot ok';
      $('tb-engine-text').textContent = 'yt-dlp ' + yv;
    } else {
      $('set-ytdlp-status').textContent = 'Will download automatically on first fetch or click Update.';
      $('set-ytdlp-badge').className = 'badge-warn';
      $('set-ytdlp-badge').textContent = 'Pending';
      $('dock-ytdlp-dot').className = 'status-dot warn';
      $('dock-ytdlp-val').textContent = 'Pending';
    }

    // FFmpeg status
    $('set-ff-path').textContent = cfg.ffmpegExe || '—';
    if (cfg.ffmpegBundled) {
      const fv = cfg.ffmpegVersion ? cfg.ffmpegVersion.split('-')[0] : 'Installed';
      $('set-ff-status').textContent = 'Ready for lossless 1080p/4K merging and MP3 transcoding.';
      $('set-ff-badge').className = 'badge-ok';
      $('set-ff-badge').textContent = fv;
      $('btn-set-ff-setup').style.display = 'none';
      $('dock-ff-dot').className = 'status-dot ok';
      $('dock-ff-val').textContent = fv;
    } else {
      $('set-ff-status').textContent = 'Not installed — high-resolution merging and MP3 conversion disabled.';
      $('set-ff-badge').className = 'badge-warn';
      $('set-ff-badge').textContent = 'Missing';
      $('btn-set-ff-setup').style.display = 'inline-flex';
      $('dock-ff-dot').className = 'status-dot warn';
      $('dock-ff-val').textContent = 'Missing';
    }

    // JS Runtime (YouTube EJS)
    const runtimes = Array.isArray(cfg.jsRuntimes) ? cfg.jsRuntimes : [];
    if (runtimes.length > 0) {
      const primary = runtimes[0];
      $('set-js-status').textContent = 'Modern YouTube EJS challenge solver is armed.';
      $('set-js-path').textContent = runtimes.map((r) => `${r.name}: ${r.path}`).join(' · ');
      $('set-js-badge').className = 'badge-ok';
      $('set-js-badge').textContent = primary.name.toUpperCase();
      $('dock-js-dot').className = 'status-dot ok';
      $('dock-js-val').textContent = primary.name;
    } else {
      $('set-js-status').textContent = 'No Deno or Node.js runtime found in PATH. Some YouTube formats may be limited.';
      $('set-js-path').textContent = 'Install Deno (deno.land) or Node.js for full YouTube 4K support.';
      $('set-js-badge').className = 'badge-warn';
      $('set-js-badge').textContent = 'Not found';
      $('dock-js-dot').className = 'status-dot warn';
      $('dock-js-val').textContent = 'None';
    }
  }

  // ── Navigation & Filtering ────────────────────────────────────────────────
  function switchPage(page) {
    state.page = page;
    document.querySelectorAll('[data-nav]').forEach((el) => {
      el.classList.toggle('active', el.dataset.nav === page);
    });
    document.querySelectorAll('.page').forEach((el) => {
      el.classList.toggle('active', el.id === 'page-' + page);
    });
    if (page === 'hist') refreshHistory();
    if (page === 'set') {
      window.hk.getSettings().then(applySettingsUI);
    }
  }

  function setFilter(filter) {
    state.filter = filter;
    document.querySelectorAll('[data-filter]').forEach((el) => {
      el.classList.toggle('active', el.dataset.filter === filter);
    });
    const titles = {
      all: 'All Transfers',
      active: 'Active Transfers',
      video: 'Video Downloads',
      audio: 'Audio Downloads',
      complete: 'Completed Transfers'
    };
    $('queue-title').textContent = titles[filter] || 'Transfers';
    if (state.page !== 'dl') switchPage('dl');
    renderQueue();
  }

  // ── URL Input & Platform Detection ────────────────────────────────────────
  function updateUrlInputUI() {
    const val = $('url-input').value.trim();
    const chip = $('platform-chip');
    const clearBtn = $('btn-clear-url');
    clearBtn.style.display = val ? 'inline-flex' : 'none';
    const plat = detectPlatform(val);
    if (plat) {
      chip.textContent = plat;
      chip.classList.add('show');
    } else {
      chip.classList.remove('show');
    }
  }

  function hideFetchError() {
    $('fetch-error').classList.remove('show');
    $('fetch-error-raw').classList.remove('show');
  }

  function showFetchError(res, stream = false) {
    const box = $('fetch-error');
    $('fetch-error-msg').textContent = res.error || 'Could not extract video metadata from this URL.';
    const actions = $('fetch-error-actions');
    actions.innerHTML = '';
    const kind = streamSource.identify($(stream ? 'stream-url' : 'url-input').value.trim());
    if (kind === 'image') {
      box.classList.add('show');
      return;
    }
    if (stream && streamSource.isPlayer(kind)) {
      const browser = document.createElement('button');
      browser.className = 'btn btn-secondary btn-sm';
      browser.textContent = 'Open stream browser';
      browser.addEventListener('click', () => doFetch({stream:true, scan:true}));
      actions.appendChild(browser);
    }
    const scan = document.createElement('button');
    scan.className = 'btn btn-primary btn-sm';
    scan.textContent = stream ? 'Try again' : 'Find stream in browser';
    scan.addEventListener('click', () => {
      if (!stream) {
        $('stream-url').value = $('url-input').value;
        switchPage('streams');
      }
      if (!stream) {
        updateStreamUI();
        doFetch({stream:true, scan:true});
      } else findStream();
    });
    actions.appendChild(scan);

    // 1-click Retry with Browser Cookies if site demands auth/bot check
    if (res.needsCookies) {
      const browsers = ['firefox', 'chrome', 'edge', 'brave'];
      browsers.forEach((b) => {
        const btn = document.createElement('button');
        btn.className = 'btn btn-secondary btn-sm';
        btn.textContent = `Retry with ${b.charAt(0).toUpperCase() + b.slice(1)} Cookies`;
        btn.addEventListener('click', () => {
          if (stream) $('stream-cookies').value = b;
          doFetch({ stream, scan: stream && !kind, cookiesBrowser: b });
        });
        actions.appendChild(btn);
      });
    } else if (!stream) {
      const retryBtn = document.createElement('button');
      retryBtn.className = 'btn btn-secondary btn-sm';
      retryBtn.textContent = 'Retry';
      retryBtn.addEventListener('click', () => doFetch());
      actions.appendChild(retryBtn);
    }

    const rawPre = $('fetch-error-raw');
    rawPre.classList.remove('show');
    rawPre.textContent = res.rawError || '';

    if (res.rawError) {
      const logBtn = document.createElement('button');
      logBtn.className = 'btn btn-ghost btn-sm';
      logBtn.textContent = 'Show technical log';
      logBtn.addEventListener('click', () => {
        const shown = rawPre.classList.toggle('show');
        logBtn.textContent = shown ? 'Hide technical log' : 'Show technical log';
      });
      actions.appendChild(logBtn);
    }

    box.classList.add('show');
  }

  function displayFolder(dir) {
    const label = dir || 'Downloads';
    $('ins-dir-label').textContent = label;
    $('set-dl-dir').textContent = label;
    $('save-label').textContent = label.split(/[\\/]/).filter(Boolean).pop() || label;
    $('save-folder').title = 'Change download folder • ' + label;
  }

  async function chooseFolder() {
    try {
      const dir = await window.hk.chooseDir();
      if (!dir) return false;
      state.cfg.downloadDir = dir;
      displayFolder(dir);
      toast('New downloads will save to ' + dir, 'ok');
      return true;
    } catch {
      toast('Could not open the folder picker. Try again.', 'err');
      return false;
    }
  }

  function clearOldResult(input) {
    if (!input.closest('.page').contains($('inspector'))) return;
    hideFetchError();
    $('inspector').classList.remove('show');
    state.videoInfo = null;
    state.selectedFormat = null;
  }

  async function pasteLink(input) {
    let text;
    try { text = (await window.hk.readClipboard() || '').trim(); }
    catch { toast('Press Ctrl+V to paste the link.', 'warn'); return; }
    if (!text) return toast('Copy a video link first, then click Paste.', 'warn');
    input.value = streamSource.readLink(text).url || text;
    input.dispatchEvent(new Event('input'));
    input.focus();
    if (state.cfg.autoPaste && !state.isFetching) {
      if (input.id === 'stream-url') findStream();
      else doFetch();
    }
  }

  // ── Fetch & Media Inspector ───────────────────────────────────────────────
  function updateStreamUI() {
    const raw = $('stream-url').value.trim();
    const kind = streamSource.identify(streamSource.readLink(raw).url || raw);
    const direct = kind && kind !== 'image';
    $('stream-find').textContent = !direct ? 'Find stream' : streamSource.isPlayer(kind)
      ? 'Inspect ' + kind : kind === 'Video' ? 'Inspect video' : 'Inspect playlist';
    $('stream-help').textContent = kind === 'image' ? streamSource.imageHelp : direct
      ? 'Check available formats directly. Keep the entire URL, including any query parameters.'
      : 'Paste the page URL from the address bar. If the browser opens, play the video and select Inspect.';
    return kind;
  }

  function findStream() {
    const kind = updateStreamUI();
    return doFetch({ stream: true, scan: !kind });
  }

  async function doFetch(opts = {}) {
    if (opts.stream && opts.cookiesBrowser === undefined) {
      opts.cookiesBrowser = $('stream-cookies').value || state.cfg.cookiesBrowser;
    }
    const input = $(opts.stream ? 'stream-url' : 'url-input');
    if (state.isFetching) return;
    const { url, error } = streamSource.readLink(input.value);
    if (error) {
      clearOldResult(input);
      input.closest('.capture-box').after($('fetch-error'));
      $('fetch-error-msg').textContent = error;
      $('fetch-error-actions').replaceChildren();
      $('fetch-error-raw').textContent = '';
      $('fetch-error').classList.add('show');
      input.focus();
      input.select();
      return;
    }
    input.value = url;
    if (!opts.stream) updateUrlInputUI();

    state.isFetching = true;
    const capture = input.closest('.capture-box');
    capture.after($('fetch-loading'), $('fetch-error'), $('inspector'));
    $('stream-find').disabled = true;
    $('stream-elements').disabled = true;
    $('stream-cookies').disabled = true;
    state.lastFetchUrl = url;
    hideFetchError();
    $('inspector').classList.remove('show');
    $('fetch-loading').classList.add('show');
    $('btn-fetch').disabled = true;
    $('btn-quick-dl').disabled = true;

    const plat = detectPlatform(url);
    $('fetch-loading-text').textContent = plat
      ? `Inspecting ${plat} stream formats...`
      : 'Inspecting media streams...';

    try {
      if (opts.scan) $('fetch-loading-text').textContent = 'Scanning Elements and network requests. Play the video and press Ctrl+Shift+E to rescan.';
      const res = await window.hk.fetchInfo(url, opts);
      if (input.value.trim() !== url) return;
      if (!res || !res.success) {
        showFetchError(res || { error: 'Unknown fetch error.' }, opts.stream);
        return null;
      }

      state.videoInfo = { ...res, cookiesBrowser: res.cookiesBrowser ?? opts.cookiesBrowser };
      if (opts.quickGrab) {
        const bestVid = res.formats?.find((f) => f.type === 'video') || res.formats?.[0];
        if (bestVid) {
          setFilter('all');
          await enqueueDownload({
            url: res.url,
            title: res.title,
            thumbnail: res.thumbnail,
            platform: res.platform,
            duration: res.duration,
            format: bestVid,
            useGeneric: res.useGeneric,
            cookiesBrowser: state.videoInfo.cookiesBrowser
          });
        } else showFetchError({error:'No downloadable formats were found. Try the original video page.'}, opts.stream);
        return res;
      }

      renderInspector(state.videoInfo);
      return res;
    } catch (err) {
      showFetchError({ error: err.message || 'Failed to communicate with download engine.' }, opts.stream);
      return null;
    } finally {
      state.isFetching = false;
      $('fetch-loading').classList.remove('show');
      $('btn-fetch').disabled = false;
      $('btn-quick-dl').disabled = false;
      $('stream-find').disabled = false;
      $('stream-elements').disabled = false;
      $('stream-cookies').disabled = false;
    }
  }

  function renderInspector(info) {
    $('ins-title').textContent = info.title || 'Untitled Media';

    const subParts = [];
    if (info.uploader) subParts.push(info.uploader);
    if (info.platform) subParts.push(info.platform);
    const views = formatViews(info.viewCount);
    if (views) subParts.push(views);
    if (info.isLive) subParts.push('LIVE');
    $('ins-sub').textContent = subParts.join('  ·  ');

    const thumbEl = $('ins-thumb');
    thumbEl.innerHTML = '';
    if (info.thumbnail) {
      const img = document.createElement('img');
      img.src = info.thumbnail;
      img.alt = '';
      img.onerror = () => {
        img.remove();
        thumbEl.insertAdjacentHTML('afterbegin', `<div class="thumb-placeholder">${ICONS.film}</div>`);
      };
      thumbEl.appendChild(img);
    } else {
      thumbEl.innerHTML = `<div class="thumb-placeholder">${ICONS.film}</div>`;
    }

    if (info.platform) {
      const pBadge = document.createElement('span');
      pBadge.className = 'thumb-platform';
      pBadge.textContent = info.platform;
      thumbEl.appendChild(pBadge);
    }
    if (info.duration) {
      const dBadge = document.createElement('span');
      dBadge.className = 'thumb-duration';
      dBadge.textContent = info.duration;
      thumbEl.appendChild(dBadge);
    }

    state.inspectorMode = 'video';
    updateInspectorModeButtons();
    renderInspectorFormats();
    $('inspector').classList.add('show');
  }

  function updateInspectorModeButtons() {
    document.querySelectorAll('#ins-mode-switch .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === state.inspectorMode);
    });
  }

  function renderInspectorFormats() {
    const grid = $('ins-formats');
    grid.innerHTML = '';
    state.selectedFormat = null;
    $('btn-start-dl').disabled = true;

    const allFmts = (state.videoInfo && state.videoInfo.formats) || [];
    const filtered = allFmts.filter((f) => f.type === state.inspectorMode);
    const list = filtered.length > 0 ? filtered : allFmts;

    list.forEach((fmt, idx) => {
      const btn = document.createElement('button');
      btn.className = 'fmt-tile' + (fmt.type === 'audio' ? ' audio' : '');
      const badges = [fmt.tag, fmt.fps, fmt.hdr].filter(Boolean).join(' ');
      const size = state.videoInfo.isLive ? 'Live · No fixed size'
        : fmt.sizeLabel ? (fmt.estimated ? '≈ ' : '') + fmt.sizeLabel : 'Size unavailable';
      const subText = size + ' · ' + fmt.ext.toUpperCase();
      if (fmt.estimated && fmt.sizeLabel) btn.title = 'Estimated size. The final file may vary.';

      btn.innerHTML = `
        <div class="fmt-tile-top">
          <span class="fmt-res">${esc(fmt.label)}</span>
          ${badges ? `<span class="fmt-tag">${esc(badges)}</span>` : ''}
        </div>
        <span class="fmt-sub">${esc(subText)}</span>
      `;
      btn.addEventListener('click', () => {
        state.selectedFormat = fmt;
        grid.querySelectorAll('.fmt-tile').forEach((t) => t.classList.remove('selected'));
        btn.classList.add('selected');
        $('btn-start-dl').disabled = false;
      });
      grid.appendChild(btn);

      if (idx === 0) {
        btn.click();
      }
    });
  }

  // ── Download Queue Operations ─────────────────────────────────────────────
  async function enqueueDownload(opts) {
    const duplicate = [...state.downloads.values()].find(d => d.url === opts.url &&
      d.format?.id === opts.format?.id && d.format?.ext === opts.format?.ext &&
      d.format?.label === opts.format?.label && ['queued','downloading','merging','paused'].includes(d.status));
    if (duplicate) {
      setFilter('all');
      document.querySelector(`[data-dl-id="${CSS.escape(duplicate.id)}"]`)?.scrollIntoView({block:'nearest'});
      toast(duplicate.status === 'paused' ? 'This download is paused. Select Resume to continue.' : 'This download is already in your queue.', 'info');
      return;
    }
    const id = 'dl_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const dl = {
      id,
      url: opts.url,
      title: opts.title || 'Media Download',
      thumbnail: opts.thumbnail || null,
      platform: opts.platform || detectPlatform(opts.url) || 'Web',
      duration: opts.duration || null,
      format: opts.format,
      useGeneric: Boolean(opts.useGeneric),
      cookiesBrowser: opts.cookiesBrowser,
      status: 'queued',
      phase: 'queued',
      percent: 0,
      size: opts.format?.sizeLabel || null,
      downloadedLabel: null,
      speed: null,
      speedBytes: 0,
      eta: null,
      filePath: null,
      errMsg: null,
      needsCookies: false
    };

    state.downloads.set(id, dl);
    renderQueue();
    updateSidebarCounts();

    let res;
    try {
      res = await window.hk.startDownload({
      resumeId: opts.id,
      id: dl.id,
      url: dl.url,
      title: dl.title,
      thumbnail: dl.thumbnail,
      platform: dl.platform,
      duration: dl.duration,
      format: dl.format,
      useGeneric: dl.useGeneric,
      cookiesBrowser: dl.cookiesBrowser,
      outputDir: state.cfg.downloadDir
      });
    } catch {
      res = {success:false, error:'Could not start the download. Retry when the download engine is ready.'};
    }
    if (res?.cancelled) return;
    if (!res || !res.success) {
      dl.status = 'error';
      dl.needsFolder = !!res?.needsFolder;
      dl.errMsg = (res && res.error) || 'Failed to start download.';
      renderQueue();
      updateSidebarCounts();
      toast(dl.errMsg, 'err');
    } else {
      toast(`Added to queue: ${dl.title}`, 'info');
    }
  }

  function getFilteredDownloads() {
    const list = Array.from(state.downloads.values()).reverse();
    switch (state.filter) {
      case 'active':
        return list.filter((d) => ['downloading', 'merging', 'queued', 'paused'].includes(d.status));
      case 'video':
        return list.filter((d) => !d.format || d.format.type !== 'audio');
      case 'audio':
        return list.filter((d) => d.format && d.format.type === 'audio');
      case 'complete':
        return list.filter((d) => d.status === 'complete');
      default:
        return list;
    }
  }

  function updateSidebarCounts() {
    const all = Array.from(state.downloads.values());
    const active = all.filter((d) => ['downloading', 'merging', 'queued', 'paused'].includes(d.status)).length;
    const video = all.filter((d) => !d.format || d.format.type !== 'audio').length;
    const audio = all.filter((d) => d.format && d.format.type === 'audio').length;
    const complete = all.filter((d) => d.status === 'complete').length;

    $('nav-active-badge').textContent = String(active);
    $('flt-all').textContent = String(all.length);
    $('flt-active').textContent = String(active);
    $('flt-video').textContent = String(video);
    $('flt-audio').textContent = String(audio);
    $('flt-complete').textContent = String(complete);

    const visible = getFilteredDownloads().length;
    $('queue-count').textContent = `${visible} item${visible !== 1 ? 's' : ''}${active ? ` · ${active} active` : ''}`;
  }

  function buildDownloadParts(dl) {
    const s = dl.status;
    const pct = Math.min(100, Math.max(0, Number(dl.percent) || 0));

    const statusLabels = {
      queued: 'Queued',
      downloading: 'Downloading',
      merging: dl.phase === 'converting' ? 'Converting' : 'Merging',
      paused: 'Paused',
      complete: 'Complete',
      error: 'Failed',
      cancelled: 'Cancelled'
    };

    const metaParts = [];
    if (dl.platform) metaParts.push(`<span>${esc(dl.platform)}</span>`);
    if (dl.format && dl.format.label) metaParts.push(`<span><strong>${esc(dl.format.label)}</strong></span>`);
    if (s === 'downloading') {
      if (dl.downloadedLabel && dl.size) {
        metaParts.push(`<span><strong>${esc(dl.downloadedLabel)}</strong> / ${esc(dl.size)}</span>`);
      } else if (dl.size) {
        metaParts.push(`<span>${esc(dl.size)}</span>`);
      }
      if (dl.speed) metaParts.push(`<span class="speed-hi">${esc(dl.speed)}</span>`);
      if (dl.eta) metaParts.push(`<span>ETA <strong>${esc(dl.eta)}</strong></span>`);
    } else if (s === 'merging') {
      metaParts.push(`<span style="color:#D8B4FE">${dl.phase === 'converting' ? 'Transcoding audio via FFmpeg...' : 'Muxing video + audio via FFmpeg...'}</span>`);
    } else if (dl.size) {
      metaParts.push(`<span>${esc(dl.size)}</span>`);
    }

    const actions = [];
    if (s === 'downloading' || s === 'queued') {
      actions.push(`<button class="icon-btn warn" data-action="pause" data-id="${esc(dl.id)}" title="Pause">${ICONS.pause}</button>`);
      actions.push(`<button class="icon-btn danger" data-action="cancel" data-id="${esc(dl.id)}" title="Cancel">${ICONS.stop}</button>`);
    } else if (s === 'merging') {
      actions.push(`<button class="icon-btn danger" data-action="cancel" data-id="${esc(dl.id)}" title="Cancel">${ICONS.stop}</button>`);
    } else if (s === 'paused') {
      actions.push(`<button class="icon-btn ok" data-action="resume" data-id="${esc(dl.id)}" title="Resume">${ICONS.play}</button>`);
      actions.push(`<button class="icon-btn danger" data-action="cancel" data-id="${esc(dl.id)}" title="Cancel">${ICONS.stop}</button>`);
    } else if (s === 'complete') {
      actions.push(`<button class="icon-btn ok" data-action="open" data-id="${esc(dl.id)}" title="Play file">${ICONS.play}</button>`);
      actions.push(`<button class="icon-btn" data-action="folder" data-id="${esc(dl.id)}" title="Show in folder">${ICONS.folder}</button>`);
      actions.push(`<button class="icon-btn" data-action="retry" data-id="${esc(dl.id)}" title="Download again">${ICONS.refresh}</button>`);
    } else {
      actions.push(`<button class="icon-btn ok" data-action="retry" data-id="${esc(dl.id)}" title="Retry download">${ICONS.refresh}</button>`);
    }
    actions.push(`<button class="icon-btn danger" data-action="remove" data-id="${esc(dl.id)}" title="Remove from list">${ICONS.trash}</button>`);

    const errHTML = dl.needsFolder && s === 'error'
      ? `<span>${esc(dl.errMsg)}</span> <button class="btn btn-secondary btn-sm" data-action="choose-folder" data-id="${esc(dl.id)}">Change folder &amp; retry</button>`
      : s === 'error' && dl.errMsg
      ? `<span>${esc(dl.errMsg)}</span>${dl.needsCookies ? `<div class="cookie-retries">${['Chrome','Firefox','Edge','Brave'].map(name =>
        `<button class="btn btn-secondary btn-sm" data-action="retry-cookies" data-browser="${name.toLowerCase()}" data-id="${esc(dl.id)}">Retry with ${name} Cookies</button>`).join('')}</div>` : ''}`
      : '';

    return {
      status: s,
      pct,
      pctText: s === 'merging' ? '99%' : Math.round(pct) + '%',
      statusLabel: statusLabels[s] || s,
      metaHTML: metaParts.join(''),
      actionsHTML: actions.join(''),
      errHTML
    };
  }

  function renderDownloadCardHTML(dl, animate = false) {
    const ext = (dl.format && dl.format.ext) || 'mp4';
    const isAudio = dl.format && dl.format.type === 'audio';
    const p = buildDownloadParts(dl);

    const thumbInner = dl.thumbnail
      ? `<img src="${esc(dl.thumbnail)}" alt="" onerror="this.style.display='none'" /><span class="dl-ext-tag">${esc(ext)}</span>`
      : `${isAudio ? ICONS.music : ICONS.film}<span class="dl-ext-tag">${esc(ext)}</span>`;

    return `
      <div class="dl-card is-${esc(p.status)}${animate ? ' dl-enter' : ''}" data-dl-id="${esc(dl.id)}" data-status="${esc(p.status)}" data-phase="${esc(dl.phase || '')}">
        <div class="dl-thumb">${thumbInner}</div>
        <div class="dl-info">
          <div class="dl-title-row">
            <span class="dl-title" title="${esc(dl.title)}">${esc(dl.title)}</span>
          </div>
          <div class="dl-meta">${p.metaHTML}</div>
          <div class="dl-err-line" style="${p.errHTML ? '' : 'display:none'}">${p.errHTML}</div>
        </div>
        <div class="dl-actions">${p.actionsHTML}</div>
        <div class="dl-progress-row">
          <div class="progress-track">
            <div class="progress-fill ${esc(p.status)}" style="width:${p.pct.toFixed(1)}%"></div>
          </div>
          <span class="dl-pct">${esc(p.pctText)}</span>
          <span class="status-pill ${esc(p.status)}">${esc(p.statusLabel)}</span>
        </div>
      </div>
    `;
  }

  function renderQueue() {
    const container = $('queue-list');
    const items = getFilteredDownloads();
    updateSidebarCounts();

    if (items.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">${ICONS.inbox}</div>
          <div class="empty-title">${state.downloads.size === 0 ? 'No transfers yet' : 'No transfers in this filter'}</div>
          <div class="empty-sub">${state.downloads.size === 0 ? 'Your progress will appear here. For an embedded video, open Stream Downloads and paste the page link.' : 'Switch back to All Transfers to view your other items.'}</div>
        </div>
      `;
      return;
    }

    container.innerHTML = items.map((dl) => renderDownloadCardHTML(dl, false)).join('');
  }

  function updateSingleDownloadCard(id) {
    const dl = state.downloads.get(id);
    if (!dl) return;
    const existing = document.querySelector(`.dl-card[data-dl-id="${CSS.escape(id)}"]`);
    if (!existing) {
      renderQueue();
      return;
    }

    // Patch DOM in-place (zero node destruction, zero thumbnail reload, zero animation replay!)
    const p = buildDownloadParts(dl);
    const prevStatus = existing.dataset.status;
    const prevPhase = existing.dataset.phase;

    const metaEl = existing.querySelector('.dl-meta');
    if (metaEl) metaEl.innerHTML = p.metaHTML;

    const fillEl = existing.querySelector('.progress-fill');
    if (fillEl) {
      fillEl.style.width = p.pct.toFixed(1) + '%';
      if (prevStatus !== p.status) {
        fillEl.className = 'progress-fill ' + p.status;
      }
    }

    const pctEl = existing.querySelector('.dl-pct');
    if (pctEl) pctEl.textContent = p.pctText;

    // Only touch card status classes, pill, actions, and error block when status/phase changes
    if (prevStatus !== p.status || prevPhase !== (dl.phase || '')) {
      if (state.filter === 'active' || state.filter === 'complete') {
        const stillMatches = getFilteredDownloads().some((item) => item.id === id);
        if (!stillMatches) {
          renderQueue();
          return;
        }
      }

      existing.dataset.status = p.status;
      existing.dataset.phase = dl.phase || '';
      existing.className = 'dl-card is-' + p.status;

      const actionsEl = existing.querySelector('.dl-actions');
      if (actionsEl) actionsEl.innerHTML = p.actionsHTML;

      const pillEl = existing.querySelector('.status-pill');
      if (pillEl) {
        pillEl.className = 'status-pill ' + p.status;
        pillEl.textContent = p.statusLabel;
      }

      const errEl = existing.querySelector('.dl-err-line');
      if (errEl) {
        errEl.innerHTML = p.errHTML;
        errEl.style.display = p.errHTML ? '' : 'none';
      }

      updateSidebarCounts();
    }
  }

  // ── Aggregate Throughput Telemetry Sparkline ──────────────────────────────
  function tickSpeedTelemetry() {
    let totalBps = 0;
    for (const dl of state.downloads.values()) {
      if (dl.status === 'downloading' && dl.speedBytes > 0) {
        totalBps += dl.speedBytes;
      }
    }

    state.speedHistory.push(totalBps);
    if (state.speedHistory.length > 30) state.speedHistory.shift();

    const formatted = formatSpeed(totalBps);
    $('tb-speed-val').textContent = formatted;
    $('tb-speed').title = (totalBps * 8 / 1000000).toFixed(2) + ' Mbps across all downloads';
    $('dock-speed').textContent = formatted;
    $('tb-speed').classList.toggle('active', totalBps > 0);

    // Draw minimal SVG sparkline
    const maxVal = Math.max(1024 * 512, ...state.speedHistory);
    const w = 180;
    const h = 32;
    const step = w / (state.speedHistory.length - 1);
    const pts = state.speedHistory.map((v, i) => {
      const x = (i * step).toFixed(1);
      const y = (h - (v / maxVal) * (h - 4) + 1).toFixed(1);
      return `${x},${y}`;
    });
    $('spark-line').setAttribute('points', pts.join(' '));
    $('spark-area').setAttribute('d', `M 0,${h + 2} L ${pts.join(' L ')} L ${w},${h + 2} Z`);
  }

  // ── Library / History ─────────────────────────────────────────────────────
  async function refreshHistory() {
    state.history = (await window.hk.getHistory()) || [];
    $('nav-hist-badge').textContent = String(state.history.length);
    renderHistory();
  }

  function renderHistory() {
    const grid = $('hist-grid');
    grid.classList.toggle('list-view', state.histView === 'list');
    const q = ($('hist-search').value || '').toLowerCase().trim();

    const items = state.history.filter((h) => {
      if (state.histType === 'video' && h.format?.type === 'audio') return false;
      if (state.histType === 'audio' && h.format?.type !== 'audio') return false;
      if (q) {
        const hay = `${h.title || ''} ${h.platform || ''} ${h.format?.label || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (items.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1">
          <div class="empty-icon">${ICONS.inbox}</div>
          <div class="empty-title">${state.history.length === 0 ? 'Your library is empty' : 'No matching downloads'}</div>
          <div class="empty-sub">Completed video and audio transfers will appear here for quick playback and re-downloading.</div>
        </div>
      `;
      return;
    }

    grid.innerHTML = items
      .map((h) => {
        const dateStr = h.date ? new Date(h.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
        const fmtLabel = h.format?.label || '';
        const isAudio = h.format?.type === 'audio';
        const metaRight = [h.fileSize, dateStr].filter(Boolean).join(' · ');

        return `
          <div class="h-card" data-hid="${esc(h.id)}">
            <div class="h-thumb">
              ${h.thumbnail ? `<img src="${esc(h.thumbnail)}" alt="" onerror="this.style.display='none'" />` : (isAudio ? ICONS.music : ICONS.film)}
              <div class="h-overlay">
                <button class="icon-btn ok" data-haction="open" data-hid="${esc(h.id)}" title="Play">${ICONS.play}</button>
                <button class="icon-btn" data-haction="folder" data-hid="${esc(h.id)}" title="Show in folder">${ICONS.folder}</button>
              </div>
            </div>
            <div class="h-body">
              <div class="h-title" title="${esc(h.title)}">${esc(h.title || 'Untitled')}</div>
              <div class="h-meta">
                <span>${esc([h.platform, fmtLabel].filter(Boolean).join(' · '))}</span>
                <span>${esc(metaRight)}</span>
              </div>
            </div>
            <div class="h-foot">
              ${state.histView === 'list' ? `<button class="icon-btn ok" data-haction="open" data-hid="${esc(h.id)}" title="Play">${ICONS.play}</button><button class="icon-btn" data-haction="folder" data-hid="${esc(h.id)}" title="Show in folder">${ICONS.folder}</button>` : ''}
              <button class="btn btn-secondary btn-sm" style="flex:1;height:28px" data-haction="redl" data-hid="${esc(h.id)}">Re-download</button>
              <button class="icon-btn" data-haction="copy" data-hid="${esc(h.id)}" title="Copy URL">${ICONS.copy}</button>
              <button class="icon-btn danger" data-haction="del" data-hid="${esc(h.id)}" title="Remove">${ICONS.trash}</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // ── Crash Resume Banner ───────────────────────────────────────────────────
  function renderResumeBanner(entries) {
    state.pendingResume = entries || [];
    const banner = $('resume-banner');
    const list = $('resume-list');
    if (state.pendingResume.length === 0) {
      banner.classList.remove('show');
      list.innerHTML = '';
      return;
    }

    list.innerHTML = state.pendingResume
      .map(
        (e, i) => `
          <div class="resume-row" data-ridx="${i}">
            <span class="resume-row-title">${esc(e.title || e.url)}</span>
            <button class="btn btn-emerald btn-sm" data-raction="resume" data-ridx="${i}">Resume</button>
            <button class="icon-btn" data-raction="drop" data-ridx="${i}" title="Dismiss">${ICONS.stop}</button>
          </div>
        `
      )
      .join('');
    banner.classList.add('show');
  }

  // ── FFmpeg Modal & Progress Dock ──────────────────────────────────────────
  function openFFmpegModal() {
    state.selectedFFOpt = 'auto';
    document.querySelectorAll('.ff-option').forEach((el) => {
      el.classList.toggle('selected', el.dataset.ffopt === 'auto');
    });
    $('ffmpeg-modal').classList.add('show');
  }

  function closeFFmpegModal() {
    $('ffmpeg-modal').classList.remove('show');
    window.hk.dismissFFmpegPrompt();
  }

  function startFFmpegSetup() {
    closeFFmpegModal();
    if (state.selectedFFOpt !== 'auto') {
      switchPage('set');
      return;
    }
    state.ffmpegSetupActive = true;
    $('ffmpeg-bar').classList.add('show');
    $('ff-bar-status').textContent = 'Connecting to GitHub...';
    $('ff-bar-pct').textContent = '0%';
    $('ff-bar-fill').style.width = '0%';
    $('ff-bar-details').textContent = 'Preparing FFmpeg download...';
    window.hk.startFFmpegSetup().catch(() => {});
  }

  // ── Bind All UI Events (Zero Inline Handlers) ─────────────────────────────
  function bindEvents() {
    // Window controls
    $('win-min').addEventListener('click', () => window.hk.minimize());
    $('win-max').addEventListener('click', () => window.hk.maximize());
    $('win-close').addEventListener('click', () => window.hk.close());

    // Sidebar navigation & filters
    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => switchPage(btn.dataset.nav));
    });
    document.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => setFilter(btn.dataset.filter));
    });

    $('btn-open-dl-folder').addEventListener('click', () => window.hk.openFolder(state.cfg.downloadDir));
    $('btn-engine-pill').addEventListener('click', async () => {
      toast('Checking for yt-dlp updates...', 'info');
      const res = await window.hk.checkYtDlpUpdate();
      const cfg = await window.hk.getSettings();
      applySettingsUI(cfg);
      if (res?.skipped) toast(res.reason, 'warn');
      else if (res?.error) toast('Update check failed: ' + res.error, 'err');
      else toast(res?.updated ? `Updated yt-dlp to ${res.version}` : `yt-dlp is up to date (${res?.version || ''})`, 'ok');
    });

    // URL capture bar
    const urlInput = $('url-input');
    const streamInput = $('stream-url');
    streamInput.addEventListener('input', () => { clearOldResult(streamInput); updateStreamUI(); });
    streamInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') findStream();
    });
    $('stream-find').addEventListener('click', findStream);
    $('stream-elements').addEventListener('click', () => doFetch({stream:true,scan:true}));
    $('stream-paste').addEventListener('click', () => pasteLink(streamInput));
    urlInput.addEventListener('input', () => { clearOldResult(urlInput); updateUrlInputUI(); });
    urlInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doFetch();
    });

    $('btn-paste').addEventListener('click', () => pasteLink(urlInput));

    $('btn-clear-url').addEventListener('click', () => {
      urlInput.value = '';
      updateUrlInputUI();
      if (!$('page-dl').contains($('inspector'))) return urlInput.focus();
      hideFetchError();
      $('inspector').classList.remove('show');
      state.videoInfo = null;
      state.selectedFormat = null;
      urlInput.focus();
    });

    $('btn-fetch').addEventListener('click', () => doFetch());
    $('btn-quick-dl').addEventListener('click', () => doFetch({ quickGrab: true }));
    $('btn-close-fetch-err').addEventListener('click', hideFetchError);
    $('btn-close-inspector').addEventListener('click', () => {
      $('inspector').classList.remove('show');
    });

    // Inspector mode switch
    document.querySelectorAll('#ins-mode-switch .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.inspectorMode = btn.dataset.mode;
        updateInspectorModeButtons();
        renderInspectorFormats();
      });
    });

    $('btn-ins-dir').addEventListener('click', chooseFolder);
    $('save-folder').addEventListener('click', chooseFolder);

    $('btn-start-dl').addEventListener('click', () => {
      if (!state.videoInfo || !state.selectedFormat) return;
      enqueueDownload({
        url: state.videoInfo.url,
        title: state.videoInfo.title,
        thumbnail: state.videoInfo.thumbnail,
        platform: state.videoInfo.platform,
        duration: state.videoInfo.duration,
        format: state.selectedFormat,
        useGeneric: state.videoInfo.useGeneric,
        cookiesBrowser: state.videoInfo.cookiesBrowser
      });
      setFilter('all');
    });

    // Queue toolbar actions
    $('btn-pause-all').addEventListener('click', () => window.hk.pauseAll());
    $('btn-resume-all').addEventListener('click', () => window.hk.resumeAll());
    $('btn-clear-finished').addEventListener('click', () => {
      let removed = 0;
      for (const [id, dl] of state.downloads.entries()) {
        if (['complete', 'cancelled', 'error'].includes(dl.status)) {
          state.downloads.delete(id);
          removed++;
        }
      }
      if (removed > 0) {
        renderQueue();
        toast(`Cleared ${removed} finished transfer${removed > 1 ? 's' : ''}.`, 'info');
      }
    });

    // Delegated queue card actions
    $('queue-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const id = btn.dataset.id;
      const dl = state.downloads.get(id);
      if (!dl) return;

      if (action === 'pause') window.hk.pauseDl(id);
      else if (action === 'resume') window.hk.resumeDl(id);
      else if (action === 'cancel') window.hk.cancelDl(id);
      else if (action === 'open' && dl.filePath) window.hk.openFile(dl.filePath);
      else if (action === 'folder' && dl.filePath) window.hk.showInFolder(dl.filePath);
      else if (action === 'choose-folder') {
        chooseFolder().then(changed => {
          if (changed) enqueueDownload({ ...dl, id: undefined });
        });
      } else if (action === 'retry') {
        enqueueDownload({
          id: dl.id,
          url: dl.url,
          title: dl.title,
          thumbnail: dl.thumbnail,
          platform: dl.platform,
          duration: dl.duration,
          format: dl.format,
          useGeneric: dl.useGeneric,
          cookiesBrowser: dl.cookiesBrowser
        });
      } else if (action === 'retry-cookies') {
        enqueueDownload({
          id: dl.id,
          url: dl.url,
          title: dl.title,
          thumbnail: dl.thumbnail,
          platform: dl.platform,
          duration: dl.duration,
          format: dl.format,
          useGeneric: dl.useGeneric,
          cookiesBrowser: btn.dataset.browser
        });
      } else if (action === 'remove') {
        if (['downloading', 'merging', 'queued', 'paused'].includes(dl.status)) {
          window.hk.cancelDl(id);
        }
        state.downloads.delete(id);
        renderQueue();
      }
    });

    // Resume banner actions
    $('btn-resume-all-crashed').addEventListener('click', () => {
      const entries = [...state.pendingResume];
      renderResumeBanner([]);
      window.hk.dismissResume();
      entries.forEach((e) => enqueueDownload(e));
    });

    $('btn-dismiss-resume').addEventListener('click', () => {
      renderResumeBanner([]);
      window.hk.dismissResume();
    });

    $('resume-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-raction]');
      if (!btn) return;
      const idx = parseInt(btn.dataset.ridx, 10);
      const entry = state.pendingResume[idx];
      if (!entry) return;
      if (btn.dataset.raction === 'resume') enqueueDownload(entry);
      state.pendingResume.splice(idx, 1);
      renderResumeBanner(state.pendingResume);
      if (state.pendingResume.length === 0) window.hk.dismissResume();
    });

    // History page controls
    $('hist-search').addEventListener('input', renderHistory);
    document.querySelectorAll('#hist-type-filter .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.histType = btn.dataset.htype;
        document.querySelectorAll('#hist-type-filter .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderHistory();
      });
    });
    document.querySelectorAll('#hist-view-toggle .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.histView = btn.dataset.hview;
        document.querySelectorAll('#hist-view-toggle .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderHistory();
      });
    });

    $('btn-clear-hist').addEventListener('click', async () => {
      if (state.history.length === 0) return;
      if (!confirm('Clear all download history? (Downloaded files on disk will not be deleted.)')) return;
      await window.hk.clearHistory();
      refreshHistory();
      toast('Library history cleared.', 'info');
    });

    $('hist-grid').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-haction]');
      if (!btn) return;
      const action = btn.dataset.haction;
      const item = state.history.find((h) => h.id === btn.dataset.hid);
      if (!item) return;

      if (action === 'open' && item.filePath) window.hk.openFile(item.filePath);
      else if (action === 'folder' && item.filePath) window.hk.showInFolder(item.filePath);
      else if (action === 'copy' && item.url) {
        try {
          await navigator.clipboard.writeText(item.url);
          toast('Source URL copied to clipboard.', 'ok');
        } catch (_) {}
      } else if (action === 'redl') {
        switchPage('dl');
        enqueueDownload({
          url: item.url,
          title: item.title,
          thumbnail: item.thumbnail,
          platform: item.platform,
          duration: item.duration,
          format: item.format || { id: 'bestvideo+bestaudio/best', label: 'Best Quality', ext: 'mp4', type: 'video' }
        });
      } else if (action === 'del') {
        await window.hk.delHistory(item.id);
        refreshHistory();
        toast('Removed from library.', 'info');
      }
    });

    // Settings controls
    $('btn-set-choose-dir').addEventListener('click', async () => {
      const dir = await window.hk.chooseDir();
      if (dir) {
        state.cfg.downloadDir = dir;
        $('set-dl-dir').textContent = dir;
        $('ins-dir-label').textContent = dir;
        toast('Download folder updated.', 'ok');
      }
    });
    $('btn-set-open-dir').addEventListener('click', () => window.hk.openFolder(state.cfg.downloadDir));
    $('btn-open-userdata').addEventListener('click', () => window.hk.openFolder(state.cfg.userData));

    $('set-max-concurrent').addEventListener('change', async (e) => {
      const cfg = await window.hk.updateSettings({ maxConcurrent: parseInt(e.target.value, 10) });
      applySettingsUI(cfg);
      toast('Max concurrent transfers updated.', 'ok');
    });

    $('set-fragments').addEventListener('change', async (e) => {
      const cfg = await window.hk.updateSettings({ fragments: parseInt(e.target.value, 10) });
      applySettingsUI(cfg);
      toast('Fragment concurrency updated.', 'ok');
    });

    $('set-cookies-browser').addEventListener('change', async (e) => {
      const cfg = await window.hk.updateSettings({ cookiesBrowser: e.target.value });
      applySettingsUI(cfg);
      toast('Browser cookie source updated.', 'ok');
    });

    $('set-auto-paste').addEventListener('change', async (e) => {
      const cfg = await window.hk.updateSettings({ autoPaste: e.target.checked });
      applySettingsUI(cfg);
    });

    $('btn-check-ytdlp').addEventListener('click', async () => {
      const btn = $('btn-check-ytdlp');
      btn.disabled = true;
      btn.textContent = 'Checking...';
      try {
        const res = await window.hk.checkYtDlpUpdate();
        const cfg = await window.hk.getSettings();
        applySettingsUI(cfg);
        if (res?.skipped) toast(res.reason, 'warn');
        else if (res?.error) toast('Update failed: ' + res.error, 'err');
        else toast(res?.updated ? `Updated yt-dlp to ${res.version}` : `yt-dlp is up to date (${res?.version || ''})`, 'ok');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Update';
      }
    });

    $('btn-set-ff-setup').addEventListener('click', openFFmpegModal);

    // FFmpeg Modal
    document.querySelectorAll('.ff-option').forEach((el) => {
      el.addEventListener('click', () => {
        state.selectedFFOpt = el.dataset.ffopt;
        document.querySelectorAll('.ff-option').forEach((o) => o.classList.toggle('selected', o === el));
      });
    });
    $('btn-ff-modal-skip').addEventListener('click', closeFFmpegModal);
    $('btn-ff-modal-start').addEventListener('click', startFFmpegSetup);
    $('btn-ff-cancel').addEventListener('click', () => {
      if (confirm('Cancel FFmpeg installation?')) {
        window.hk.cancelFFmpegSetup();
        state.ffmpegSetupActive = false;
        $('ffmpeg-bar').classList.remove('show');
        toast('FFmpeg setup cancelled.', 'warn');
      }
    });
  }

  // ── IPC Event Subscriptions ───────────────────────────────────────────────
  function bindIPC() {
    window.hk.on('win-maximized', (isMax) => {
      $('win-max-icon').innerHTML = isMax ? ICONS.restoreIcon : ICONS.maxIcon;
    });

    window.hk.on('ytdlp-status', (payload) => {
      const info = typeof payload === 'string' ? { state: 'ready', text: payload } : payload || {};
      $('tb-engine-text').textContent = info.text || 'Engine ready';
      const dotClass = info.state === 'updating' ? 'busy' : info.state === 'error' ? 'err' : 'ok';
      $('tb-engine-dot').className = 'status-dot ' + dotClass;
      if (info.version) {
        $('dock-ytdlp-dot').className = 'status-dot ok';
        $('dock-ytdlp-val').textContent = info.version;
      }
    });

    window.hk.on('dl-started', ({ id }) => {
      const dl = state.downloads.get(id);
      if (!dl) return;
      dl.status = 'downloading';
      dl.phase = 'downloading';
      updateSingleDownloadCard(id);
    });

    window.hk.on('dl-progress', (d) => {
      const dl = state.downloads.get(d.id);
      if (!dl || dl.status === 'cancelled' || dl.status === 'paused') return;
      dl.phase = d.phase || 'downloading';
      dl.status = d.phase === 'merging' || d.phase === 'converting' ? 'merging' : 'downloading';
      if (typeof d.percent === 'number') dl.percent = d.percent;
      if (d.size) dl.size = d.size;
      if (d.downloadedLabel) dl.downloadedLabel = d.downloadedLabel;
      dl.speed = d.speed || null;
      dl.speedBytes = d.speedBytes || 0;
      dl.eta = d.eta || null;
      updateSingleDownloadCard(d.id);
    });

    window.hk.on('dl-complete', (d) => {
      const dl = state.downloads.get(d.id);
      if (!dl) return;
      dl.status = 'complete';
      dl.phase = 'complete';
      dl.percent = 100;
      dl.filePath = d.filePath || dl.filePath;
      if (d.fileSize) dl.size = d.fileSize;
      dl.speed = null;
      dl.speedBytes = 0;
      dl.eta = null;
      updateSingleDownloadCard(d.id);
      refreshHistory();
      toast(`Completed: ${dl.title}`, 'ok');
    });

    window.hk.on('dl-error', (d) => {
      const dl = state.downloads.get(d.id);
      if (!dl || dl.status === 'cancelled') return;
      dl.status = 'error';
      dl.errMsg = d.error || 'Download failed.';
      dl.needsCookies = Boolean(d.needsCookies);
      dl.needsFolder = Boolean(d.needsFolder);
      dl.speed = null;
      dl.speedBytes = 0;
      dl.eta = null;
      updateSingleDownloadCard(d.id);
      toast(dl.errMsg, 'err');
    });

    window.hk.on('dl-paused', ({ id }) => {
      const dl = state.downloads.get(id);
      if (!dl) return;
      dl.status = 'paused';
      dl.speed = null;
      dl.speedBytes = 0;
      dl.eta = null;
      updateSingleDownloadCard(id);
    });

    window.hk.on('dl-resumed', ({ id }) => {
      const dl = state.downloads.get(id);
      if (!dl) return;
      dl.status = 'queued';
      updateSingleDownloadCard(id);
    });

    window.hk.on('dl-cancelled', ({ id, cleanupError }) => {
      if (cleanupError) toast('Cancelled, but could not remove temporary files in ' + cleanupError, 'warn');
      const dl = state.downloads.get(id);
      if (!dl) return;
      dl.status = 'cancelled';
      dl.speed = null;
      dl.speedBytes = 0;
      dl.eta = null;
      updateSingleDownloadCard(id);
    });

    window.hk.on('resume-interrupted', (entries) => {
      if (Array.isArray(entries) && entries.length > 0) {
        renderResumeBanner(entries);
      }
    });

    // FFmpeg setup events
    window.hk.on('ffmpeg-setup-status', (status) => {
      if (!state.ffmpegSetupActive) return;
      $('ff-bar-status').textContent = status;
      if (status.includes('Extracting')) {
        $('ff-bar-pct').textContent = '92%';
        $('ff-bar-fill').style.width = '92%';
        $('ff-bar-details').textContent = 'Extracting binaries...';
      } else if (status.includes('Installing')) {
        $('ff-bar-pct').textContent = '97%';
        $('ff-bar-fill').style.width = '97%';
        $('ff-bar-details').textContent = 'Finalizing FFmpeg installation...';
      }
    });

    window.hk.on('ffmpeg-setup-progress', (p) => {
      if (!state.ffmpegSetupActive) return;
      const overall = Math.round(Math.min(100, Math.max(0, p.percent || 0)) * 0.9);
      $('ff-bar-pct').textContent = overall + '%';
      $('ff-bar-fill').style.width = overall + '%';
      const dlMB = ((p.downloaded || 0) / 1048576).toFixed(1);
      const totMB = ((p.total || 0) / 1048576).toFixed(1);
      const spd = (p.speed || 0).toFixed(1);
      $('ff-bar-details').textContent = `${dlMB} MB / ${totMB} MB @ ${spd} MB/s`;
    });

    window.hk.on('ffmpeg-setup-complete', async () => {
      state.ffmpegSetupActive = false;
      $('ff-bar-status').textContent = 'FFmpeg installed';
      $('ff-bar-pct').textContent = '100%';
      $('ff-bar-fill').style.width = '100%';
      $('ff-bar-details').textContent = 'Ready for 4K muxing and MP3 audio.';
      const cfg = await window.hk.getSettings();
      applySettingsUI(cfg);
      toast('FFmpeg installation complete.', 'ok');
      setTimeout(() => $('ffmpeg-bar').classList.remove('show'), 2500);
    });

    window.hk.on('ffmpeg-setup-error', (err) => {
      state.ffmpegSetupActive = false;
      $('ffmpeg-bar').classList.remove('show');
      toast('FFmpeg setup failed: ' + err, 'err');
    });
  }

  // ── Bootstrap ─────────────────────────────────────────────────────────────
  async function init() {
    bindEvents();
    bindIPC();
    renderQueue();
    setInterval(tickSpeedTelemetry, 1000);

    try {
      const cfg = await window.hk.getSettings();
      applySettingsUI(cfg);
      if (!cfg.ffmpegBundled && !cfg.ffmpegPromptDismissed) {
        openFFmpegModal();
      }
    } catch (err) {
      toast('Failed to load settings: ' + err.message, 'err');
    }

    refreshHistory();
  }

  init();
})();
