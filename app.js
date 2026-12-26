/**
 * FlashBeam App Controller
 * Connects the mobile-first PWA UI to the WebRTC P2P engine and offline QR generator.
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  // Elements
  const statusPill = $('statusPill');
  const statusPillText = $('statusPillText');
  const installBtn = $('installBtn');
  const settingsBtn = $('settingsBtn');

  const connectView = $('connectView');
  const transferView = $('transferView');

  const hostQrBox = $('hostQrBox');
  const qrUrlDisplay = $('qrUrlDisplay');
  const roomCodeDisplay = $('roomCodeDisplay');
  const hostStatusMsg = $('hostStatusMsg');
  const copyCodeBtn = $('copyCodeBtn');
  const newRoomBtn = $('newRoomBtn');
  const shareLinkBtn = $('shareLinkBtn');
  const openJoinQuickBtn = $('openJoinQuickBtn');

  const joinCodeInput = $('joinCodeInput');
  const joinConnectBtn = $('joinConnectBtn');
  const pasteCodeBtn = $('pasteCodeBtn');
  const joinStatusMsg = $('joinStatusMsg');

  const peerIcon = $('peerIcon');
  const peerName = $('peerName');
  const peerOsBadge = $('peerOsBadge');
  const routeBadge = $('routeBadge');
  const rttBadge = $('rttBadge');
  const relayTip = $('relayTip');
  const disconnectBtn = $('disconnectBtn');

  const dropZone = $('dropZone');
  const pickFilesBtn = $('pickFilesBtn');
  const fileInput = $('fileInput');

  const textForm = $('textForm');
  const textInput = $('textInput');
  const textList = $('textList');

  const transferList = $('transferList');
  const transferCount = $('transferCount');
  const pickFolderBtn = $('pickFolderBtn');
  const saveFolderNote = $('saveFolderNote');
  const grantFolderBtn = $('grantFolderBtn');
  const downloadZipBtn = $('downloadZipBtn');
  const saveAllBtn = $('saveAllBtn');
  const clearDoneBtn = $('clearDoneBtn');
  const iosHint = $('iosHint');
  const deviceLabel = $('deviceLabel');

  const deviceNameInput = $('deviceNameInput');
  const presetSelect = $('presetSelect');
  const autoDownloadToggle = $('autoDownloadToggle');
  const shaToggle = $('shaToggle');
  const saveFolderSetting = $('saveFolderSetting');
  const settingsPickFolderBtn = $('settingsPickFolderBtn');
  const settingsResetFolderBtn = $('settingsResetFolderBtn');
  const settingsFolderLabel = $('settingsFolderLabel');

  const toastContainer = $('toastContainer');

  // State
  const transfers = new Map(); // id -> transfer UI record
  const localDevice = window.FlashBeamUtils.detectDevice();
  try {
    const savedName = (localStorage.getItem('directdrop_device_name') || localStorage.getItem('pkj_device_name') || '').trim();
    if (savedName) localDevice.name = savedName.slice(0, 24);
  } catch (_) {}
  let autoDownload = !localDevice.isIOS; // Safer default for iOS Safari
  let deferredPrompt = null;
  let hostStarting = false;
  let saveDirHandle = null; // Persisted custom folder (File System Access API)
  const canPickFolder = typeof window.showDirectoryPicker === 'function';
  const PREFS_DB = 'directdrop-prefs';
  const PREFS_STORE = 'kv';

  function openPrefsDb() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('No IndexedDB'));
      const req = indexedDB.open(PREFS_DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(PREFS_STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(key) {
    try {
      const db = await openPrefsDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(PREFS_STORE, 'readonly');
        const r = tx.objectStore(PREFS_STORE).get(key);
        r.onsuccess = () => resolve(r.result || null);
        r.onerror = () => reject(r.error);
      });
    } catch (_) {
      return null;
    }
  }

  async function idbSet(key, value) {
    try {
      const db = await openPrefsDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(PREFS_STORE, 'readwrite');
        if (value == null) tx.objectStore(PREFS_STORE).delete(key);
        else tx.objectStore(PREFS_STORE).put(value, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {}
  }

  async function restoreSavedFolder() {
    if (!canPickFolder) return;
    const handle = await idbGet('saveDirHandle');
    if (!handle) return;
    saveDirHandle = handle;
    const hasPerm = await ensureDirPermission(handle, false);
    grantFolderBtn.classList.toggle('hidden', hasPerm);
    updateFolderUi();
  }

  async function ensureDirPermission(handle, ask = false) {
    if (!handle || typeof handle.queryPermission !== 'function') return Boolean(handle);
    try {
      if ((await handle.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
      if (ask && (await handle.requestPermission({ mode: 'readwrite' })) === 'granted') return true;
    } catch (_) {}
    return false;
  }

  async function getUniqueFileHandle(dir, rawName) {
    const clean = String(rawName || 'file').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'file';
    const dot = clean.lastIndexOf('.');
    const base = dot > 0 ? clean.slice(0, dot) : clean;
    const ext = dot > 0 ? clean.slice(dot) : '';
    for (let i = 0; i < 100; i++) {
      const candidate = i === 0 ? clean : `${base} (${i})${ext}`;
      try {
        await dir.getFileHandle(candidate, { create: false });
        // Already exists — try next number
      } catch (err) {
        if (err && err.name === 'NotFoundError') {
          return { handle: await dir.getFileHandle(candidate, { create: true }), name: candidate };
        }
        throw err;
      }
    }
    const fallback = `${base} (${Date.now()})${ext}`;
    return { handle: await dir.getFileHandle(fallback, { create: true }), name: fallback };
  }

  function updateFolderUi() {
    if (canPickFolder) {
      pickFolderBtn.classList.remove('hidden');
      if (saveDirHandle) {
        pickFolderBtn.textContent = `Folder: ${saveDirHandle.name}`;
        saveFolderNote.textContent = `Saving to: ${saveDirHandle.name}`;
        saveFolderNote.classList.remove('hidden');
        settingsFolderLabel.textContent = `Saving to: ${saveDirHandle.name}`;
        settingsResetFolderBtn.classList.remove('hidden');
      } else {
        pickFolderBtn.textContent = 'Save folder';
        saveFolderNote.classList.add('hidden');
        settingsFolderLabel.textContent = 'Default Downloads folder';
        settingsResetFolderBtn.classList.add('hidden');
      }
    } else {
      pickFolderBtn.classList.add('hidden');
      saveFolderNote.classList.add('hidden');
      settingsPickFolderBtn.disabled = true;
      settingsResetFolderBtn.classList.add('hidden');
      settingsFolderLabel.textContent = 'Set in Browser Settings → Downloads (direct folder picker needs Chrome/Edge on localhost or HTTPS).';
    }
  }

  async function chooseSaveFolder() {
    if (!canPickFolder) {
      toast('Set save folder in Browser Settings → Downloads.', true);
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      saveDirHandle = handle;
      grantFolderBtn.classList.add('hidden');
      await idbSet('saveDirHandle', handle);
      updateFolderUi();
      toast(`Save folder: ${handle.name}`);
    } catch (err) {
      if (err && err.name !== 'AbortError') {
        toast('Could not open folder picker.', true);
      }
    }
  }

  async function saveBlobToCustomFolder(blob, filename, askPermission = false) {
    if (!saveDirHandle || !blob) return { ok: false, name: filename };
    try {
      const granted = await ensureDirPermission(saveDirHandle, askPermission);
      if (!granted) return { ok: false, name: filename, needsPermission: true };
      const { handle, name } = await getUniqueFileHandle(saveDirHandle, filename);
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return { ok: true, name };
    } catch (_) {
      return { ok: false, name: filename };
    }
  }

  // Helpers
  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    const val = bytes / Math.pow(1024, i);
    return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
  }

  function formatSpeed(bps) {
    if (!bps || bps <= 0) return '—';
    return `${formatBytes(bps)}/s`;
  }

  function formatEta(sec) {
    if (sec == null || !isFinite(sec) || sec < 0) return '';
    if (sec < 1) return '<1s left';
    if (sec < 60) return `${Math.ceil(sec)}s left`;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}m ${s}s left`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fileIconFor(mime, name) {
    const ext = (name || '').split('.').pop().toLowerCase();
    if (ext && ext.length <= 4 && ext !== (name || '').toLowerCase()) return ext.toUpperCase();
    if ((mime || '').startsWith('image/')) return 'IMG';
    if ((mime || '').startsWith('video/')) return 'VID';
    if ((mime || '').startsWith('audio/')) return 'AUD';
    return 'FILE';
  }

  function toast(message, isError = false) {
    const el = document.createElement('div');
    el.className = 'toast' + (isError ? ' toast-error' : '');
    el.textContent = message;
    toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  async function copyText(text, okMsg = 'Copied!') {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMsg);
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast(okMsg);
    }
  }

  function setStatusPill(kind, label) {
    statusPill.className = `status-pill status-${kind}`;
    statusPillText.textContent = label;
  }

  function buildJoinUrl(roomCode) {
    const isLocalHost = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    const base = isLocalHost && engine.lanOrigin ? `${engine.lanOrigin}/` : location.href;
    const url = new URL(base);
    url.search = '';
    url.hash = '';
    url.searchParams.set('room', roomCode);
    return url.toString();
  }

  function renderQr(container, text, waitingForLan = false) {
    if (waitingForLan) {
      container.innerHTML = '<div class="qr-loading">Getting Wi-Fi link…</div>';
      if (qrUrlDisplay) qrUrlDisplay.textContent = 'Detecting your Wi-Fi IP…';
      return;
    }
    if (qrUrlDisplay) qrUrlDisplay.textContent = text;
    try {
      if (window.FlashQR && typeof window.FlashQR.toCanvas === 'function') {
        const canvas = document.createElement('canvas');
        window.FlashQR.toCanvas(canvas, text, { ecLevel: 'M', margin: 4, size: 560, dark: '#000000', light: '#ffffff' });
        container.innerHTML = '';
        container.appendChild(canvas);
      } else {
        container.innerHTML = window.FlashQR.toSVG(text, { ecLevel: 'M', margin: 4, dark: '#000000', light: '#ffffff' });
      }
    } catch (err) {
      container.innerHTML = `<div class="qr-loading">Code: ${escapeHtml(text)}</div>`;
    }
  }

  function switchTab(name) {
    document.querySelectorAll('.tab').forEach((btn) => {
      const active = btn.dataset.tab === name;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${name}`);
    });
  }

  function openModal(id) {
    $(id).classList.remove('hidden');
  }
  function closeModal(id) {
    $(id).classList.add('hidden');
  }

  // Sequential auto-download queue so browsers don't drop rapid multi-file downloads
  const downloadQueue = [];
  let drainingDownloads = false;

  function enqueueDownload(url, filename) {
    if (!url) return;
    downloadQueue.push({ url, filename });
    if (drainingDownloads) return;
    drainingDownloads = true;
    const step = () => {
      const next = downloadQueue.shift();
      if (!next) {
        drainingDownloads = false;
        return;
      }
      triggerDownload(next.url, next.filename);
      setTimeout(step, 350);
    };
    step();
  }

  function triggerDownload(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'download';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // ---- Initialize Engine ----
  const engine = new window.FlashBeamEngine({
    onStatus({ state, roomCode, message }) {
      if (roomCode) {
        roomCodeDisplay.textContent = roomCode;
        const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
        const waitLan = state === 'hosting' && isLocal && !engine.lanOrigin;
        renderQr(hostQrBox, buildJoinUrl(roomCode), waitLan);
      }
      if (state === 'waiting') {
        setStatusPill('waiting', 'Waiting…');
        hostStatusMsg.textContent = message || 'Ready to connect!';
      } else if (state === 'hosting') {
        setStatusPill('waiting', 'Starting…');
        hostStatusMsg.textContent = message || 'Creating room…';
      } else if (state === 'connecting' || state === 'reconnecting') {
        setStatusPill('waiting', 'Connecting…');
        joinStatusMsg.textContent = message || 'Connecting…';
      } else if (state === 'idle') {
        setStatusPill('idle', 'Offline');
        if (message) joinStatusMsg.textContent = message;
      }
    },

    onConnected({ mode }) {
      setStatusPill('connected', 'Connected');
      connectView.classList.add('hidden');
      transferView.classList.remove('hidden');
      if (localDevice.isIOS) iosHint.classList.remove('hidden');
      routeBadge.textContent = mode === 'lan' ? 'Local Wi-Fi' : 'Direct P2P';
      toast('Connected');
    },

    onPeerInfo(info) {
      const isMobile = info.isIOS || /android|ios/i.test(info.os || '');
      peerIcon.innerHTML = isMobile
        ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>'
        : '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><line x1="2" y1="20" x2="22" y2="20"/></svg>';
      peerName.textContent = info.name || 'Device';
      peerOsBadge.textContent = info.os || 'Web';
    },

    onRoute(route) {
      routeBadge.textContent = route.label;
      routeBadge.classList.toggle('route-relay', route.kind === 'relay');
      relayTip.classList.toggle('hidden', route.kind !== 'relay');
      if (route.rttMs != null) rttBadge.textContent = `${route.rttMs} ms`;
    },

    onDisconnected(reason) {
      setStatusPill('idle', 'Offline');
      transferView.classList.add('hidden');
      connectView.classList.remove('hidden');
      relayTip.classList.add('hidden');
      if (reason && reason !== 'Disconnected') toast(reason, true);
      startHostRoom();
    },

    onError(msg) {
      setStatusPill('error', 'Error');
      hostStatusMsg.textContent = msg;
      joinStatusMsg.textContent = msg;
      toast(msg, true);
    },

    onText(item) {
      renderTextItem(item);
      if (item.direction === 'received') toast('Received text beam!');
    },

    onTransferQueued(info) {
      transfers.set(info.id, {
        ...info,
        transferred: 0,
        percent: 0,
        speedBps: 0,
        etaSec: null
      });
      renderTransferList();
    },

    onTransferProgress(info) {
      const prev = transfers.get(info.id) || {};
      transfers.set(info.id, {
        ...prev,
        ...info,
        status: info.direction === 'sent' ? 'sending' : 'receiving'
      });
      updateTransferCard(info.id);
    },

    onTransferComplete(info) {
      const prev = transfers.get(info.id) || {};
      transfers.set(info.id, {
        ...prev,
        ...info,
        transferred: info.size,
        percent: 100,
        status: 'done'
      });
      renderTransferList();

      if (info.direction === 'received') {
        const msg = `Received ${info.name} (${formatSpeed(info.avgSpeedBps)})`;
        if (autoDownload && saveDirHandle && info.blob) {
          saveBlobToCustomFolder(info.blob, info.name, false).then((res) => {
            if (res.ok) {
              grantFolderBtn.classList.add('hidden');
              toast(`Saved ${res.name} → ${saveDirHandle.name}`);
            } else if (res.needsPermission) {
              grantFolderBtn.classList.remove('hidden');
              toast(`Click "Enable auto-save to selected folder" above`, true);
            } else if (info.url) {
              enqueueDownload(info.url, info.name);
              toast(`Saved ${info.name} to Downloads`);
            }
          });
        } else {
          toast(info.integrityOk === false ? `Warning: ${info.name} size mismatch` : msg, info.integrityOk === false);
          if (autoDownload && info.url) {
            enqueueDownload(info.url, info.name);
          }
        }
      } else {
        toast(`Sent ${info.name} · ${formatSpeed(info.avgSpeedBps)}`);
      }
    },

    onTransferCancelled(info) {
      const rec = transfers.get(info.id);
      if (rec) {
        rec.status = 'cancelled';
        renderTransferList();
      }
    },

    onTransferError(info) {
      const rec = transfers.get(info.id);
      if (rec) {
        rec.status = 'error';
        rec.error = info.message;
        renderTransferList();
      }
      toast(`${info.name}: ${info.message}`, true);
    }
  });

  // ---- Start Hosting Automatically ----
  async function startHostRoom(retries = 2) {
    if (hostStarting || engine.connected) return;
    hostStarting = true;
    try {
      await engine.hostRoom();
    } catch (err) {
      if (err && err.type === 'unavailable-id' && retries > 0) {
        hostStarting = false;
        return startHostRoom(retries - 1);
      }
      hostStatusMsg.textContent =
        (err && err.message) || 'Could not reach signaling server.';
      if (engine.roomCode) {
        renderQr(hostQrBox, buildJoinUrl(engine.roomCode), false);
      }
      setStatusPill('idle', 'Offline');
    } finally {
      hostStarting = false;
    }
  }

  // ---- Render Text Items ----
  function renderTextItem(item) {
    const isUrl = /^https?:\/\/\S+$/i.test(item.text);
    const el = document.createElement('div');
    el.className = `text-item ${item.direction}`;
    const bodyHtml = isUrl
      ? `<a href="${escapeHtml(item.text)}" target="_blank" rel="noopener noreferrer" style="color:#7dd3fc">${escapeHtml(item.text)}</a>`
      : escapeHtml(item.text);
    el.innerHTML = `
      <div class="text-item-body">
        <span class="text-item-meta">${item.direction === 'sent' ? 'Sent' : 'Received'}</span>
        ${bodyHtml}
      </div>
      <button class="chip-btn" type="button">Copy</button>
    `;
    el.querySelector('button').addEventListener('click', () => copyText(item.text, 'Copied text!'));
    textList.prepend(el);
  }

  // ---- Render Transfers ----
  function buildMetaLine(rec) {
    const arrow = rec.direction === 'sent' ? '↑' : '↓';
    if (rec.status === 'done') {
      const check = rec.verified ? ' · SHA-256 ✓' : '';
      return `<span>${arrow} ${formatBytes(rec.size)}</span><span class="done-tag">Done · ${formatSpeed(rec.avgSpeedBps)}${check}</span>`;
    }
    if (rec.status === 'error') {
      return `<span>${arrow} ${formatBytes(rec.size)}</span><span class="err-tag">${escapeHtml(rec.error || 'Failed')}</span>`;
    }
    if (rec.status === 'cancelled') {
      return `<span>${arrow} ${formatBytes(rec.size)}</span><span class="err-tag">Cancelled</span>`;
    }
    if (rec.status === 'queued') {
      return `<span>${arrow} ${formatBytes(rec.size)}</span><span>Waiting in queue…</span>`;
    }
    const eta = formatEta(rec.etaSec);
    return `<span>${arrow} ${formatBytes(rec.transferred)} / ${formatBytes(rec.size)}</span><span class="speed-tag">${formatSpeed(rec.speedBps)}</span>${eta ? `<span>· ${eta}</span>` : ''}`;
  }

  function updateTransferCard(id) {
    const el = document.querySelector(`[data-tid="${id}"]`);
    const rec = transfers.get(id);
    if (!el || !rec) return renderTransferList();
    const metaEl = el.querySelector('.file-meta');
    const barEl = el.querySelector('.progress-fill');
    if (metaEl) metaEl.innerHTML = buildMetaLine(rec);
    if (barEl) barEl.style.width = `${Math.max(2, rec.percent || 0).toFixed(1)}%`;
  }

  function renderTransferList() {
    const list = Array.from(transfers.values()).reverse();
    transferCount.textContent = String(list.length);

    const receivedDone = list.filter((r) => r.direction === 'received' && r.status === 'done' && r.url);
    const anyDone = list.some((r) => r.status === 'done' || r.status === 'error' || r.status === 'cancelled');
    downloadZipBtn.classList.toggle('hidden', receivedDone.length < 2);
    saveAllBtn.classList.toggle('hidden', receivedDone.length < 2);
    clearDoneBtn.classList.toggle('hidden', !anyDone);

    if (list.length === 0) {
      transferList.innerHTML = '<div class="empty-state">No transfers yet</div>';
      return;
    }

    transferList.innerHTML = '';
    for (const rec of list) {
      const card = document.createElement('div');
      card.className = 'transfer-item';
      card.dataset.tid = rec.id;

      const isImagePreview = rec.status === 'done' && rec.url && (rec.mime || '').startsWith('image/');
      const thumbHtml = isImagePreview
        ? `<img src="${rec.url}" alt="${escapeHtml(rec.name)}">`
        : fileIconFor(rec.mime, rec.name);

      let actionHtml = '';
      if (rec.status === 'sending' || rec.status === 'receiving' || rec.status === 'queued') {
        actionHtml = `<button class="chip-btn" type="button" data-action="cancel">Cancel</button>`;
      } else if (rec.status === 'done' && rec.direction === 'received' && rec.url) {
        actionHtml = saveDirHandle && rec.blob
          ? `<button class="btn btn-success btn-sm" type="button" data-action="save-folder">Save</button>`
          : `<a class="btn btn-success btn-sm" href="${rec.url}" download="${escapeHtml(rec.name)}">Save</a>`;
      }

      const barClass = rec.status === 'done' ? 'done' : rec.status === 'error' || rec.status === 'cancelled' ? 'err' : '';

      card.innerHTML = `
        <div class="transfer-top">
          <div class="file-thumb">${thumbHtml}</div>
          <div class="file-info">
            <div class="file-name" title="${escapeHtml(rec.name)}">${escapeHtml(rec.name)}</div>
            <div class="file-meta">${buildMetaLine(rec)}</div>
          </div>
          ${actionHtml}
        </div>
        <div class="progress-track">
          <div class="progress-fill ${barClass}" style="width:${Math.max(rec.status === 'done' ? 100 : 2, rec.percent || 0).toFixed(1)}%"></div>
        </div>
      `;

      const cancelBtn = card.querySelector('[data-action="cancel"]');
      if (cancelBtn) {
        cancelBtn.addEventListener('click', () => engine.cancelTransfer(rec.id));
      }
      const saveFolderFileBtn = card.querySelector('[data-action="save-folder"]');
      if (saveFolderFileBtn) {
        saveFolderFileBtn.addEventListener('click', async () => {
          const res = await saveBlobToCustomFolder(rec.blob, rec.name, true);
          if (res.ok) {
            toast(`Saved ${res.name} → ${saveDirHandle.name}`);
          } else {
            triggerDownload(rec.url, rec.name);
            toast(`Saved ${rec.name} to Downloads`);
          }
        });
      }
      transferList.appendChild(card);
    }
  }

  async function connectToRoom(code) {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean) {
      toast('Enter the 6-character room code first.', true);
      return;
    }
    joinConnectBtn.disabled = true;
    joinConnectBtn.textContent = 'Connecting…';
    try {
      await engine.joinRoom(clean);
    } catch (err) {
      joinStatusMsg.textContent = err.message || 'Connection failed.';
      toast(err.message || 'Connection failed.', true);
      setStatusPill('error', 'Failed');
    } finally {
      joinConnectBtn.disabled = false;
      joinConnectBtn.textContent = 'Connect Now';
    }
  }

  // ---- Wire UI Events ----
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  openJoinQuickBtn.addEventListener('click', () => {
    switchTab('join');
    joinCodeInput.focus();
  });

  copyCodeBtn.addEventListener('click', () => {
    if (engine.roomCode) copyText(engine.roomCode, `Copied code: ${engine.roomCode}`);
  });

  newRoomBtn.addEventListener('click', () => {
    engine.disconnect({ keepMode: true });
    startHostRoom();
  });

  shareLinkBtn.addEventListener('click', async () => {
    if (!engine.roomCode) return;
    const url = buildJoinUrl(engine.roomCode);
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'DirectDrop',
          text: `Join my DirectDrop room (${engine.roomCode}):`,
          url
        });
        return;
      } catch (_) {}
    }
    copyText(url, 'Invite link copied!');
  });

  joinConnectBtn.addEventListener('click', () => connectToRoom(joinCodeInput.value));
  joinCodeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') connectToRoom(joinCodeInput.value);
  });
  pasteCodeBtn.addEventListener('click', async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) return toast('Clipboard is empty.', true);
      let room = text;
      try {
        const u = new URL(text);
        if (u.searchParams.get('room')) room = u.searchParams.get('room');
      } catch (_) {}
      room = room.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      if (!room) return toast('No room code found in clipboard.', true);
      joinCodeInput.value = room;
      connectToRoom(room);
    } catch (_) {
      joinCodeInput.focus();
      toast('Long-press the box above and tap Paste.', true);
    }
  });

  // Transfer View Events
  disconnectBtn.addEventListener('click', () => engine.disconnect());

  pickFilesBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });
  dropZone.addEventListener('click', () => fileInput.click());

  const handleSelectedFiles = (files) => {
    if (!files || files.length === 0) return;
    try {
      engine.queueFiles(files);
      toast(`Queued ${files.length} file${files.length > 1 ? 's' : ''}`);
    } catch (err) {
      toast(err.message, true);
    }
  };
  fileInput.addEventListener('click', (e) => { e.stopPropagation(); fileInput.value = ''; });
  fileInput.addEventListener('change', () => {
    handleSelectedFiles(fileInput.files);
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropZone.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropZone.classList.remove('dragover');
    });
  });
  dropZone.addEventListener('drop', (e) => {
    if (e.dataTransfer && e.dataTransfer.files) handleSelectedFiles(e.dataTransfer.files);
  });

  textForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = textInput.value.trim();
    if (!val) return;
    try {
      engine.sendText(val);
      textInput.value = '';
    } catch (err) {
      toast(err.message, true);
    }
  });

  downloadZipBtn.addEventListener('click', async () => {
    const done = Array.from(transfers.values()).filter(
      (r) => r.direction === 'received' && r.status === 'done' && r.blob
    );
    if (done.length === 0) return;
    downloadZipBtn.disabled = true;
    const orig = downloadZipBtn.textContent;
    downloadZipBtn.textContent = 'Zipping…';
    try {
      const zipBlob = await window.FastZip.buildZipBlob(done);
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const zipName = `DirectDrop-${stamp}.zip`;
      if (saveDirHandle) {
        const res = await saveBlobToCustomFolder(zipBlob, zipName, true);
        if (res.ok) {
          toast(`Saved ${res.name} → ${saveDirHandle.name}`);
          return;
        }
      }
      const zipUrl = URL.createObjectURL(zipBlob);
      triggerDownload(zipUrl, zipName);
      setTimeout(() => URL.revokeObjectURL(zipUrl), 15000);
      toast(`Downloaded ${done.length} files as 1 ZIP`);
    } catch (_) {
      toast('Could not create ZIP file.', true);
    } finally {
      downloadZipBtn.disabled = false;
      downloadZipBtn.textContent = orig;
    }
  });

  grantFolderBtn.addEventListener('click', async () => {
    if (!saveDirHandle) return chooseSaveFolder();
    const ok = await ensureDirPermission(saveDirHandle, true);
    if (!ok) {
      toast('Folder permission denied.', true);
      return;
    }
    grantFolderBtn.classList.add('hidden');
    toast(`Auto-save enabled → ${saveDirHandle.name}`);
    // Immediately save any already-received files into the folder!
    const done = Array.from(transfers.values()).filter(
      (r) => r.direction === 'received' && r.status === 'done' && r.blob && !r.savedToFolder
    );
    let count = 0;
    for (const rec of done) {
      const res = await saveBlobToCustomFolder(rec.blob, rec.name, false);
      if (res.ok) {
        rec.savedToFolder = true;
        count++;
      }
    }
    if (count > 0) toast(`Saved ${count} file${count > 1 ? 's' : ''} → ${saveDirHandle.name}`);
  });

  saveAllBtn.addEventListener('click', async () => {
    const done = Array.from(transfers.values()).filter(
      (r) => r.direction === 'received' && r.status === 'done' && r.url
    );
    if (saveDirHandle) {
      let savedCount = 0;
      for (const rec of done) {
        const res = await saveBlobToCustomFolder(rec.blob, rec.name, true);
        if (res.ok) savedCount++;
        else triggerDownload(rec.url, rec.name);
      }
      toast(`Saved ${savedCount}/${done.length} to ${saveDirHandle.name}`);
      return;
    }
    done.forEach((rec, idx) => {
      setTimeout(() => triggerDownload(rec.url, rec.name), idx * 250);
    });
  });

  clearDoneBtn.addEventListener('click', () => {
    for (const [id, rec] of transfers.entries()) {
      if (rec.status === 'done' || rec.status === 'error' || rec.status === 'cancelled') {
        if (rec.url) URL.revokeObjectURL(rec.url);
        transfers.delete(id);
      }
    }
    renderTransferList();
  });

  // Settings Modal
  settingsBtn.addEventListener('click', () => openModal('settingsModal'));
  document.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', () => closeModal(el.dataset.close));
  });

  presetSelect.addEventListener('change', () => {
    engine.setPreset(presetSelect.value);
    toast(`Speed profile: ${presetSelect.value.toUpperCase()}`);
  });
  autoDownloadToggle.checked = autoDownload;
  autoDownloadToggle.addEventListener('change', () => {
    autoDownload = autoDownloadToggle.checked;
  });
  shaToggle.addEventListener('change', () => {
    engine.setVerifySha(shaToggle.checked);
  });
  pickFolderBtn.addEventListener('click', chooseSaveFolder);
  settingsPickFolderBtn.addEventListener('click', chooseSaveFolder);
  settingsResetFolderBtn.addEventListener('click', async () => {
    saveDirHandle = null;
    grantFolderBtn.classList.add('hidden');
    await idbSet('saveDirHandle', null);
    updateFolderUi();
    toast('Switched to default Downloads folder');
  });
  updateFolderUi();
  restoreSavedFolder();

  // PWA Install Prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    installBtn.classList.remove('hidden');
  });
  installBtn.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    installBtn.classList.add('hidden');
  });

  // Register Service Worker
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // Boot
  engine.device = localDevice;
  deviceNameInput.value = localDevice.name;
  deviceNameInput.addEventListener('change', () => {
    const clean = deviceNameInput.value.trim().slice(0, 24) || window.FlashBeamUtils.detectDevice().name;
    localDevice.name = clean;
    engine.device = localDevice;
    deviceNameInput.value = clean;
    deviceLabel.textContent = `${localDevice.name} (${localDevice.os})`;
    try { localStorage.setItem('directdrop_device_name', clean); } catch (_) {}
    if (engine.connected) engine._sendJson({ type: 'HELLO', device: localDevice });
    toast(`Device name: ${clean}`);
  });
  deviceLabel.textContent = `${localDevice.name} (${localDevice.os})`;
  const params = new URLSearchParams(location.search);
  const autoRoom = params.get('room');
  if (autoRoom) {
    switchTab('join');
    joinCodeInput.value = autoRoom.toUpperCase();
    connectToRoom(autoRoom);
  } else {
    startHostRoom();
  }
})();
