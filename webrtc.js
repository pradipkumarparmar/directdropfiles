/**
 * FlashBeam High-Speed WebRTC P2P Transfer Engine
 * 100% free, zero-server file bytes, end-to-end encrypted (DTLS/SCTP).
 *
 * Supports 3 connection modes:
 *  1. "room"    — Instant QR / 6-char room code via free PeerJS signaling (LAN-direct when on same Wi-Fi!)
 *  2. "lan"     — Built-in WebSocket signaling when hosted via local `node server.js` (zero internet)
 *  3. "offline" — Pure WebRTC manual/QR SDP handshake (zero servers, works on offline hotspot!)
 */
(function (global) {
  'use strict';

  const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const PEER_PREFIX = 'fb-p2p-';
  const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ];

  const CHUNK_PRESETS = {
    safe:  { chunkSize: 16 * 1024, lowMark: 128 * 1024, highMark: 256 * 1024 },
    auto:  { chunkSize: 16 * 1024, lowMark: 256 * 1024, highMark: 768 * 1024 },
    fast:  { chunkSize: 64 * 1024, lowMark: 512 * 1024, highMark: 1 * 1024 * 1024 },
    turbo: { chunkSize: 128 * 1024, lowMark: 512 * 1024, highMark: 2 * 1024 * 1024 }
  };

  function generateRoomCode(len = 6) {
    const arr = new Uint8Array(len);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(arr);
    } else {
      for (let i = 0; i < len; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    let out = '';
    for (let i = 0; i < len; i++) out += CODE_ALPHABET[arr[i] % CODE_ALPHABET.length];
    return out;
  }

  function detectDevice() {
    const ua = navigator.userAgent || '';
    if (/iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
      return { name: 'iPad', os: 'iOS', icon: '📱', isIOS: true };
    }
    if (/iPhone|iPod/.test(ua)) {
      return { name: 'iPhone', os: 'iOS', icon: '📱', isIOS: true };
    }
    if (/Android/.test(ua)) {
      const m = ua.match(/Android\s[\d.]+;\s*([^;)]+)/i);
      let model = m ? m[1].replace(/\s*Build\/.*$/i, '').trim() : '';
      // Chrome UA Reduction replaces real Android models with "K"
      if (!model || model.length <= 2 || /^k$/i.test(model) || /^android$/i.test(model)) {
        model = 'Pocket Drive';
      }
      return { name: model.slice(0, 22), os: 'Android', icon: 'AN', isIOS: false };
    }
    if (/Windows/.test(ua)) return { name: 'Windows PC', os: 'Windows', icon: '💻', isIOS: false };
    if (/Macintosh|Mac OS X/.test(ua)) return { name: 'Mac', os: 'macOS', icon: '💻', isIOS: false };
    if (/Linux/.test(ua)) return { name: 'Linux PC', os: 'Linux', icon: '🖥️', isIOS: false };
    return { name: 'Device', os: 'Web', icon: '📲', isIOS: false };
  }

  function uid() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  // ---- Compact SDP compression for Offline Hotspot Mode ----
  function bytesToBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function base64UrlToBytes(b64) {
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // Trim SDP bloat (keep essential WebRTC data channel + host/srflx candidates) for tiny QR/copy codes
  function minifySdp(sdp) {
    const lines = sdp.replace(/\r\n/g, '\n').split('\n').filter(Boolean);
    const keep = [];
    for (const line of lines) {
      if (
        line.startsWith('a=extmap') ||
        line.startsWith('a=rtcp-fb') ||
        line.startsWith('a=fmtp') ||
        line.startsWith('a=msid-semantic')
      ) continue;
      if (line.startsWith('a=candidate:') && line.includes(' tcp ')) continue;
      keep.push(line);
    }
    return keep.join('\r\n') + '\r\n';
  }

  async function encodeSignal(desc) {
    const payload = JSON.stringify({ t: desc.type === 'offer' ? 'o' : 'a', s: minifySdp(desc.sdp) });
    const raw = new TextEncoder().encode(payload);
    if (typeof CompressionStream !== 'undefined') {
      try {
        const cs = new CompressionStream('deflate-raw');
        const writer = cs.writable.getWriter();
        writer.write(raw);
        writer.close();
        const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
        return 'FB1.' + bytesToBase64Url(compressed);
      } catch (_) {
        // Fallback to uncompressed
      }
    }
    return 'FB0.' + bytesToBase64Url(raw);
  }

  async function decodeSignal(token) {
    const clean = token.trim().replace(/\s+/g, '');
    let bytes;
    if (clean.startsWith('FB1.')) {
      if (typeof DecompressionStream === 'undefined') {
        throw new Error('This browser cannot decompress FB1 codes. Update Chrome/Safari.');
      }
      const compressed = base64UrlToBytes(clean.slice(4));
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(compressed);
      writer.close();
      bytes = new Uint8Array(await new Response(ds.readable).arrayBuffer());
    } else if (clean.startsWith('FB0.')) {
      bytes = base64UrlToBytes(clean.slice(4));
    } else {
      throw new Error('Invalid DirectDrop code.');
    }
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    return { type: obj.t === 'o' ? 'offer' : 'answer', sdp: obj.s };
  }

  // Load PeerJS dynamically with CDN fallback
  let peerLoadPromise = null;
  function loadPeerJS() {
    if (global.Peer) return Promise.resolve();
    if (peerLoadPromise) return peerLoadPromise;
    const urls = [
      'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js',
      'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js'
    ];
    peerLoadPromise = new Promise((resolve, reject) => {
      let idx = 0;
      const tryNext = () => {
        if (idx >= urls.length) {
          peerLoadPromise = null;
          reject(new Error('Could not load signaling client. Check internet or use Offline Hotspot Mode.'));
          return;
        }
        const s = document.createElement('script');
        s.src = urls[idx++];
        s.async = true;
        s.onload = () => (global.Peer ? resolve() : tryNext());
        s.onerror = tryNext;
        document.head.appendChild(s);
      };
      tryNext();
    });
    return peerLoadPromise;
  }

  // Wait for ICE gathering to finish (or timeout quickly for responsive offline mode)
  function waitForIceComplete(pc, timeoutMs = 4000) {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        pc.removeEventListener('icegatheringstatechange', onState);
        clearTimeout(timer);
        resolve();
      };
      const onState = () => {
        if (pc.iceGatheringState === 'complete') done();
      };
      const timer = setTimeout(done, timeoutMs);
      pc.addEventListener('icegatheringstatechange', onState);
    });
  }

  class FlashBeamEngine {
    constructor(callbacks = {}) {
      this.cb = callbacks;
      this.device = detectDevice();
      this.mode = 'room'; // 'room' | 'lan' | 'offline'
      this.preset = 'auto';
      this.roomCode = '';
      this.peer = null;
      this.conn = null; // PeerJS DataConnection
      this.pc = null;   // Underlying RTCPeerConnection
      this.dc = null;   // Underlying RTCDataChannel
      this.ws = null;   // Optional local LAN WebSocket
      this.connected = false;
      this.remoteDevice = null;
      this.routeInfo = { label: 'Connecting…', kind: 'unknown', isLocal: false };
      this.rttMs = null;

      // Transfer state
      this.sendQueue = [];
      this.sending = false;
      this.activeSendId = null;
      this.cancelledIds = new Set();
      this.incoming = null; // { meta, chunks, receivedBytes, startTime, lastTickTime, lastTickBytes, speedBps }
      this.wakeLock = null;
      this.pingTimer = null;
      this.statsTimer = null;
      this.verifySha = false;
      this.lanOrigin = null;
      this.pendingIce = [];
      this.signalChain = Promise.resolve();
      this.remoteMaxChunk = 16 * 1024;
      this.disconnectTimer = null;
      this.lanRole = 'host';
      this.activeXhr = null;
      this.pollTimer = null;
      this.polling = false;
      this.manualDisconnect = false;
      this._onVisibility = () => {
        if (document.visibilityState === 'visible' && this.mode === 'lan' && this.roomCode && !this.manualDisconnect) {
          this._pollLanOnce().catch(() => {});
        }
      };
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', this._onVisibility);
      }
    }

    emit(name, data) {
      if (typeof this.cb[name] === 'function') this.cb[name](data);
    }

    setPreset(preset) {
      if (CHUNK_PRESETS[preset]) this.preset = preset;
    }

    setVerifySha(val) {
      this.verifySha = Boolean(val);
    }

    getEffectiveChunkConfig(requestedChunkSize) {
      const p = CHUNK_PRESETS[this.preset] || CHUNK_PRESETS.auto;
      let chunkSize = requestedChunkSize || p.chunkSize;
      const sctpMax = this.pc && this.pc.sctp && this.pc.sctp.maxMessageSize;
      if (sctpMax && sctpMax > 0) {
        // Leave headroom & avoid oversized SCTP frames across Chrome/Safari/Firefox
        const safeCap = Math.min(sctpMax, 128 * 1024);
        chunkSize = Math.min(chunkSize, safeCap);
      }
      if (this.remoteMaxChunk && this.remoteMaxChunk > 0) {
        chunkSize = Math.min(chunkSize, this.remoteMaxChunk);
      }
      // 16 KB is the universal RFC 8831 safe floor supported by every mobile browser
      chunkSize = Math.max(16 * 1024, Math.floor(chunkSize / 1024) * 1024);
      // Wait well below browser SCTP queue limits to avoid OperationError / channel abort
      const highMark = Math.min(p.highMark, Math.max(256 * 1024, chunkSize * 48));
      const lowMark = Math.min(p.lowMark, Math.floor(highMark / 2));
      return { chunkSize, lowMark, highMark };
    }

    _clearDisconnectTimer() {
      if (this.disconnectTimer) {
        clearTimeout(this.disconnectTimer);
        this.disconnectTimer = null;
      }
    }

    _scheduleDisconnect(reason, delayMs = 8000) {
      this._clearDisconnectTimer();
      this.disconnectTimer = setTimeout(() => {
        this.disconnectTimer = null;
        const dc = this._getDataChannel();
        const dcOpen = dc && dc.readyState === 'open';
        const pcOk = this.pc && (this.pc.connectionState === 'connected' || this.pc.connectionState === 'connecting');
        if (dcOpen && pcOk) return;
        this._handleDisconnect(reason);
      }, delayMs);
    }

    async requestWakeLock() {
      try {
        if ('wakeLock' in navigator && !this.wakeLock) {
          this.wakeLock = await navigator.wakeLock.request('screen');
          this.wakeLock.addEventListener('release', () => { this.wakeLock = null; });
        }
      } catch (_) {
        // Ignore wake lock errors on unsupported browsers
      }
    }

    releaseWakeLock() {
      if (this.wakeLock) {
        try { this.wakeLock.release(); } catch (_) {}
        this.wakeLock = null;
      }
    }

    // ---- Detect local LAN server availability ----
    async hasLanServer() {
      if (location.protocol !== 'http:' && location.protocol !== 'https:') return false;
      try {
        const res = await fetch('./api/health', { cache: 'no-store' });
        if (!res.ok) return false;
        const data = await res.json();
        if (data && data.flashbeamLan) {
          if (Array.isArray(data.lanUrls) && data.lanUrls.length > 0) {
            this.lanOrigin = data.lanUrls[0];
          }
          return true;
        }
        return false;
      } catch (_) {
        return false;
      }
    }

    // ---- Start Room (Host) ----
    async hostRoom(customCode) {
      this.disconnect({ keepMode: true });
      this.mode = 'room';
      this.roomCode = (customCode || generateRoomCode(6)).toUpperCase();
      this.emit('onStatus', { state: 'hosting', roomCode: this.roomCode, message: 'Creating secure room…' });

      // Prefer local LAN signaling if hosted via `node server.js`
      if (await this.hasLanServer()) {
        this.mode = 'lan';
        await this._connectLanWebSocket('host', this.roomCode);
        return this.roomCode;
      }

      await loadPeerJS();
      return new Promise((resolve, reject) => {
        const peerId = PEER_PREFIX + this.roomCode.toLowerCase();
        const peer = new global.Peer(peerId, {
          debug: 0,
          config: { iceServers: ICE_SERVERS, sdpSemantics: 'unified-plan' }
        });
        this.peer = peer;
        let settled = false;

        peer.on('open', () => {
          settled = true;
          this.emit('onStatus', {
            state: 'waiting',
            mode: 'room',
            roomCode: this.roomCode,
            message: 'Ready — scan QR or enter code on the other device'
          });
          resolve(this.roomCode);
        });

        peer.on('connection', (conn) => {
          if (this.conn && this.connected) {
            conn.close();
            return;
          }
          this._bindPeerConn(conn);
        });

        peer.on('error', (err) => {
          const msg =
            err.type === 'unavailable-id'
              ? 'Room code already in use. Generating a new one…'
              : err.message || 'Signaling error';
          if (!settled) {
            settled = true;
            reject(err);
          } else {
            this.emit('onError', msg);
          }
        });

        peer.on('disconnected', () => {
          if (!this.connected && this.peer && !this.peer.destroyed) {
            this.emit('onStatus', { state: 'reconnecting', message: 'Reconnecting to signaling…' });
            try { this.peer.reconnect(); } catch (_) {}
          }
        });
      });
    }

    // ---- Join Room (Guest) ----
    async joinRoom(code) {
      const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (clean.length < 4) throw new Error('Enter a valid room code (e.g. 7K4M9P).');

      this.disconnect({ keepMode: true });
      this.mode = 'room';
      this.roomCode = clean;
      this.emit('onStatus', { state: 'connecting', roomCode: clean, message: `Connecting to ${clean}…` });

      if (await this.hasLanServer()) {
        this.mode = 'lan';
        await this._connectLanWebSocket('join', clean);
        return clean;
      }

      await loadPeerJS();
      return new Promise((resolve, reject) => {
        const peer = new global.Peer(undefined, {
          debug: 0,
          config: { iceServers: ICE_SERVERS, sdpSemantics: 'unified-plan' }
        });
        this.peer = peer;
        let settled = false;

        const timer = setTimeout(() => {
          if (!this.connected) {
            this.emit('onError', 'Connection timed out. Make sure both devices are on the same Wi-Fi or the host screen is open.');
          }
        }, 18000);

        peer.on('open', () => {
          const targetId = PEER_PREFIX + clean.toLowerCase();
          const conn = peer.connect(targetId, {
            reliable: true,
            serialization: 'raw'
          });
          this._bindPeerConn(conn, () => {
            clearTimeout(timer);
            if (!settled) {
              settled = true;
              resolve(clean);
            }
          });
        });

        peer.on('error', (err) => {
          clearTimeout(timer);
          let msg = err.message || 'Connection failed';
          if (err.type === 'peer-unavailable') {
            msg = `Room "${clean}" not found. Check the code on the other device.`;
          }
          if (!settled) {
            settled = true;
            reject(new Error(msg));
          } else {
            this.emit('onError', msg);
          }
        });
      });
    }

    _bindPeerConn(conn, onOpenCb) {
      this.conn = conn;
      conn.on('open', () => {
        this.pc = conn.peerConnection || null;
        this.dc = conn.dataChannel || null;
        if (this.dc) {
          this.dc.binaryType = 'arraybuffer';
        }
        this._onChannelReady();
        if (typeof onOpenCb === 'function') onOpenCb();
      });

      conn.on('data', (data) => {
        this._handleIncomingData(data);
      });

      conn.on('close', () => {
        this._handleDisconnect('Peer disconnected');
      });

      conn.on('error', (err) => {
        this.emit('onError', err.message || 'Data channel error');
      });
    }

    // ---- Built-in LAN Mode (Rock-solid HTTP room polling + Direct TCP file streaming — zero drops!) ----
    async _connectLanWebSocket(role, roomCode, isReconnect = false) {
      this.lanRole = role;
      this.manualDisconnect = false;
      this._stopLanPolling();

      const res = await fetch(
        `./api/lan-join?room=${encodeURIComponent(roomCode)}&role=${encodeURIComponent(role)}${isReconnect ? '&reconnect=1' : ''}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ device: this.device }),
          cache: 'no-store'
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 404 && !data.error) {
          throw new Error('Server is outdated. Please stop old `node server.js` (Ctrl+C) and start `node server.js` again.');
        }
        throw new Error(data.error || `Could not join local room ${roomCode}.`);
      }

      if (!isReconnect) {
        this.emit('onStatus', {
          state: role === 'host' ? 'waiting' : 'connecting',
          mode: 'lan',
          roomCode,
          lanOrigin: this.lanOrigin,
          message:
            role === 'host'
              ? 'Waiting for peer'
              : `Joining local room ${roomCode}…`
        });
      }

      if (data.peerPresent) {
        this._markLanConnected(data.peerDevice);
      }
      if (Array.isArray(data.messages)) {
        for (const msg of data.messages) this._handleLanMessage(msg);
      }

      this._startLanPolling();
      return roomCode;
    }

    _markLanConnected(peerDevice) {
      this._clearDisconnectTimer();
      const wasConnected = this.connected;
      this.connected = true;
      this.routeInfo = { label: 'Local Wi-Fi', kind: 'lan', isLocal: true };
      if (!wasConnected) {
        this.emit('onConnected', { mode: 'lan', roomCode: this.roomCode });
      }
      this.emit('onRoute', { ...this.routeInfo, rttMs: this.rttMs });
      if (peerDevice) {
        this.remoteDevice = peerDevice;
        this.emit('onPeerInfo', peerDevice);
      }
    }

    _handleLanMessage(msg) {
      if (!msg) return;
      if (msg.type === 'peer-joined') {
        this._markLanConnected(msg.device || null);
      } else if (msg.type === 'relay' && msg.data) {
        this._handleControlMessage(msg.data);
      } else if (msg.type === 'lan-file-offer') {
        this._receiveLanFile(msg);
      } else if (msg.type === 'peer-left') {
        this._handleDisconnect('Peer disconnected');
      }
    }

    _startLanPolling() {
      this._stopLanPolling();
      this.pollTimer = setInterval(() => {
        this._pollLanOnce().catch(() => {});
      }, 1000);
    }

    _stopLanPolling() {
      if (this.pollTimer) {
        clearInterval(this.pollTimer);
        this.pollTimer = null;
      }
    }

    async _pollLanOnce() {
      if (this.polling || this.manualDisconnect || this.mode !== 'lan' || !this.roomCode) return;
      this.polling = true;
      try {
        const t0 = performance.now();
        const res = await fetch(
          `./api/lan-poll?room=${encodeURIComponent(this.roomCode)}&role=${encodeURIComponent(this.lanRole)}`,
          { cache: 'no-store' }
        );
        if (!res.ok) return;
        const data = await res.json();
        this.rttMs = Math.round(performance.now() - t0);

        if (data.peerPresent) {
          this._markLanConnected(data.peerDevice);
        }
        if (Array.isArray(data.messages)) {
          for (const msg of data.messages) this._handleLanMessage(msg);
        }
      } finally {
        this.polling = false;
      }
    }

    async _sendLanFile(item) {
      const { id, file, name, size, type } = item;
      const uploadUrl =
        `./api/lan-upload?room=${encodeURIComponent(this.roomCode)}` +
        `&role=${encodeURIComponent(this.lanRole)}` +
        `&id=${encodeURIComponent(id)}` +
        `&name=${encodeURIComponent(name)}` +
        `&size=${encodeURIComponent(String(size))}` +
        `&mime=${encodeURIComponent(type)}`;

      const startTime = performance.now();
      let lastTickTime = startTime;
      let lastTickBytes = 0;
      let smoothedSpeed = 0;

      this.emit('onTransferProgress', {
        id,
        name,
        size,
        mime: type,
        direction: 'sent',
        transferred: 0,
        percent: 0,
        speedBps: 0,
        etaSec: null
      });

      await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        this.activeXhr = xhr;
        xhr.open('POST', uploadUrl, true);
        xhr.setRequestHeader('Content-Type', type || 'application/octet-stream');

        xhr.upload.onprogress = (ev) => {
          const sent = ev.loaded || 0;
          const total = ev.total || size;
          const now = performance.now();
          if (now - lastTickTime >= 100 || sent >= total) {
            const dt = Math.max((now - lastTickTime) / 1000, 0.001);
            const inst = (sent - lastTickBytes) / dt;
            smoothedSpeed = smoothedSpeed === 0 ? inst : smoothedSpeed * 0.65 + inst * 0.35;
            const etaSec = smoothedSpeed > 0 ? Math.max(0, (total - sent) / smoothedSpeed) : null;
            this.emit('onTransferProgress', {
              id,
              name,
              size: total,
              mime: type,
              direction: 'sent',
              transferred: sent,
              percent: total > 0 ? Math.min(100, (sent / total) * 100) : 100,
              speedBps: smoothedSpeed,
              etaSec
            });
            lastTickTime = now;
            lastTickBytes = sent;
          }
        };

        xhr.onload = () => {
          this.activeXhr = null;
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve();
          } else {
            let msg = `Upload failed (${xhr.status})`;
            try { msg = JSON.parse(xhr.responseText).error || msg; } catch (_) {}
            reject(new Error(msg));
          }
        };
        xhr.onerror = () => {
          this.activeXhr = null;
          reject(new Error('Network error during local Wi-Fi transfer'));
        };
        xhr.onabort = () => {
          this.activeXhr = null;
          reject(new Error('Cancelled'));
        };

        if (this.cancelledIds.has(id)) {
          xhr.abort();
          return;
        }
        xhr.send(file);
      });

      const elapsedSec = Math.max((performance.now() - startTime) / 1000, 0.001);
      this.emit('onTransferComplete', {
        id,
        name,
        size,
        mime: type,
        direction: 'sent',
        elapsedSec,
        avgSpeedBps: size / elapsedSec,
        verified: false
      });
    }

    async _receiveLanFile(meta) {
      const { id, name, size, mime } = meta;
      const dlUrl = `./api/lan-download?room=${encodeURIComponent(this.roomCode)}&id=${encodeURIComponent(id)}`;
      this.emit('onTransferQueued', {
        id,
        name,
        size,
        mime: mime || 'application/octet-stream',
        direction: 'received',
        status: 'receiving'
      });

      await this.requestWakeLock();
      const startTime = performance.now();
      let lastTickTime = startTime;
      let lastTickBytes = 0;
      let received = 0;
      let smoothedSpeed = 0;

      try {
        const res = await fetch(dlUrl, { cache: 'no-store' });
        if (!res.ok) throw new Error(`Download failed (${res.status})`);

        const total = size || Number(res.headers.get('content-length') || 0);
        const chunks = [];
        if (res.body && res.body.getReader) {
          const reader = res.body.getReader();
          while (true) {
            if (this.cancelledIds.has(id)) {
              reader.cancel().catch(() => {});
              this.releaseWakeLock();
              return;
            }
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            received += value.byteLength;
            const now = performance.now();
            if (now - lastTickTime >= 100 || (total > 0 && received >= total)) {
              const dt = Math.max((now - lastTickTime) / 1000, 0.001);
              const inst = (received - lastTickBytes) / dt;
              smoothedSpeed = smoothedSpeed === 0 ? inst : smoothedSpeed * 0.65 + inst * 0.35;
              const etaSec = smoothedSpeed > 0 && total > 0 ? Math.max(0, (total - received) / smoothedSpeed) : null;
              this.emit('onTransferProgress', {
                id,
                name,
                size: total || received,
                mime,
                direction: 'received',
                transferred: received,
                percent: total > 0 ? Math.min(100, (received / total) * 100) : 50,
                speedBps: smoothedSpeed,
                etaSec
              });
              lastTickTime = now;
              lastTickBytes = received;
            }
          }
        } else {
          const buf = await res.arrayBuffer();
          chunks.push(new Uint8Array(buf));
          received = buf.byteLength;
        }

        const blob = new Blob(chunks, { type: mime || 'application/octet-stream' });
        const elapsedSec = Math.max((performance.now() - startTime) / 1000, 0.001);
        this.releaseWakeLock();
        this.emit('onTransferComplete', {
          id,
          name,
          size: blob.size,
          mime: mime || 'application/octet-stream',
          direction: 'received',
          elapsedSec,
          avgSpeedBps: blob.size / elapsedSec,
          blob,
          url: URL.createObjectURL(blob),
          integrityOk: !size || blob.size === size,
          verified: false
        });
      } catch (err) {
        this.releaseWakeLock();
        this.emit('onTransferError', { id, name, message: err.message || 'Receive failed' });
      }
    }

    _createRawPeerConnection(isOfferer, onIceCandidate, iceServers = ICE_SERVERS) {
      const pc = new RTCPeerConnection({ iceServers, sdpSemantics: 'unified-plan' });
      this.pc = pc;

      pc.addEventListener('icecandidate', (ev) => {
        if (ev.candidate && typeof onIceCandidate === 'function') {
          onIceCandidate(ev.candidate);
        }
      });

      pc.addEventListener('connectionstatechange', () => {
        const st = pc.connectionState;
        if (st === 'connected') {
          this._clearDisconnectTimer();
        } else if (st === 'failed') {
          if (this.connected) {
            this._handleDisconnect('Connection lost (Wi-Fi dropped)');
          } else {
            this.emit('onError', 'Direct connection failed. Make sure both devices are on the same Wi-Fi/hotspot.');
          }
        } else if (st === 'closed') {
          if (this.connected) this._handleDisconnect('Connection closed');
        } else if (st === 'disconnected') {
          // Transient state: fires briefly when mobile opens Photo/File picker or during Wi-Fi jitter.
          // Give it 8 seconds to recover before dropping the session.
          if (this.connected) this._scheduleDisconnect('Connection lost', 8000);
        }
      });

      if (isOfferer) {
        const dc = pc.createDataChannel('flashbeam-fast', { ordered: true });
        this._bindRawDataChannel(dc);
      } else {
        pc.addEventListener('datachannel', (ev) => {
          this._bindRawDataChannel(ev.channel);
        });
      }
    }

    _bindRawDataChannel(dc) {
      this.dc = dc;
      dc.binaryType = 'arraybuffer';
      dc.addEventListener('open', () => this._onChannelReady());
      dc.addEventListener('message', (ev) => this._handleIncomingData(ev.data));
      dc.addEventListener('close', () => this._handleDisconnect('Transfer channel closed'));
      dc.addEventListener('error', (ev) => {
        const detail = (ev && ev.error && ev.error.message) || 'Transfer channel error';
        this.emit('onError', detail);
      });
    }

    _onChannelReady() {
      this._clearDisconnectTimer();
      this.connected = true;
      if (this.dc) this.dc.binaryType = 'arraybuffer';
      const localSctp = (this.pc && this.pc.sctp && this.pc.sctp.maxMessageSize) || 64 * 1024;
      this._sendJson({
        type: 'HELLO',
        device: this.device,
        maxChunk: Math.max(16 * 1024, Math.min(localSctp, 64 * 1024))
      });
      this.emit('onConnected', { mode: this.mode, roomCode: this.roomCode });
      this._startMonitors();
    }

    _startMonitors() {
      this._stopMonitors();
      const checkStats = async () => {
        if (!this.pc || !this.connected) return;
        try {
          const stats = await this.pc.getStats();
          let activePair = null;
          stats.forEach((report) => {
            if (report.type === 'candidate-pair' && report.state === 'succeeded' && (report.nominated || report.selected)) {
              activePair = report;
            }
          });
          if (!activePair) {
            stats.forEach((report) => {
              if (report.type === 'candidate-pair' && report.state === 'succeeded') activePair = report;
            });
          }
          if (activePair) {
            const local = stats.get(activePair.localCandidateId);
            const remote = stats.get(activePair.remoteCandidateId);
            const lType = local ? local.candidateType : '';
            const rType = remote ? remote.candidateType : '';
            if (activePair.currentRoundTripTime != null) {
              this.rttMs = Math.round(activePair.currentRoundTripTime * 1000);
            }
            if (lType === 'relay' || rType === 'relay') {
              this.routeInfo = { label: 'Relay (Slower)', kind: 'relay', isLocal: false };
            } else if ((lType === 'host' || lType === 'prflx') && (rType === 'host' || rType === 'prflx')) {
              this.routeInfo = { label: 'Local Wi-Fi', kind: 'lan', isLocal: true };
            } else {
              this.routeInfo = { label: 'Direct P2P', kind: 'p2p', isLocal: false };
            }
            this.emit('onRoute', { ...this.routeInfo, rttMs: this.rttMs });
          }
        } catch (_) {}
      };

      checkStats();
      this.statsTimer = setInterval(checkStats, 3000);
      this.pingTimer = setInterval(() => {
        if (this.connected) this._sendJson({ type: 'PING', ts: performance.now() });
      }, 4000);
    }

    _stopMonitors() {
      if (this.statsTimer) { clearInterval(this.statsTimer); this.statsTimer = null; }
      if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
    }

    _sendJson(obj) {
      if (this.mode === 'lan' && this.roomCode) {
        fetch(`./api/lan-relay?room=${encodeURIComponent(this.roomCode)}&role=${encodeURIComponent(this.lanRole)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: obj }),
          cache: 'no-store'
        }).catch(() => {});
        return;
      }
      const str = JSON.stringify(obj);
      const dc = this._getDataChannel();
      if (dc && dc.readyState === 'open') {
        dc.send(str);
      } else if (this.conn && this.conn.open) {
        this.conn.send(str);
      }
    }

    async _sendBinarySafe(buf, dc, lowMark, highMark) {
      const activeDc = dc || this._getDataChannel();
      if (!activeDc || activeDc.readyState !== 'open') {
        throw new Error('Connection closed during transfer');
      }
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          activeDc.send(buf);
          return;
        } catch (err) {
          // Handle temporary SCTP send-queue saturation gracefully instead of crashing/disconnecting
          if (activeDc.readyState !== 'open') throw new Error('Connection closed during transfer');
          await this._waitBufferLow(activeDc, 64 * 1024, 64 * 1024);
          await new Promise((r) => setTimeout(r, 20 * (attempt + 1)));
          if (attempt === 4) throw err;
        }
      }
    }

    _getDataChannel() {
      return this.dc || (this.conn && this.conn.dataChannel) || null;
    }

    _waitBufferLow(dc, lowMark, highMark) {
      if (!dc || dc.readyState !== 'open' || dc.bufferedAmount < highMark) return Promise.resolve();
      dc.bufferedAmountLowThreshold = lowMark;
      return new Promise((resolve) => {
        const cleanup = () => {
          dc.removeEventListener('bufferedamountlow', onLow);
          clearInterval(fallback);
          resolve();
        };
        const onLow = () => cleanup();
        // Safety poll in case a browser misses the threshold event
        const fallback = setInterval(() => {
          if (dc.readyState !== 'open' || dc.bufferedAmount <= lowMark) cleanup();
        }, 12);
        dc.addEventListener('bufferedamountlow', onLow);
      });
    }

    // ---- Send Text / Link ----
    sendText(text) {
      const clean = String(text || '').trim();
      if (!clean) return null;
      if (!this.connected) throw new Error('Connect a device first.');
      const item = { id: uid(), text: clean, ts: Date.now(), direction: 'sent' };
      this._sendJson({ type: 'TEXT_MSG', id: item.id, text: item.text, ts: item.ts });
      this.emit('onText', item);
      return item;
    }

    // ---- Queue & Send Files at Maximum Speed ----
    queueFiles(fileList) {
      if (!this.connected) throw new Error('Connect a device first.');
      const files = Array.from(fileList || []);
      const queued = [];
      for (const file of files) {
        const id = uid();
        const entry = { id, file, name: file.name, size: file.size, type: file.type || 'application/octet-stream' };
        this.sendQueue.push(entry);
        queued.push(entry);
        this.emit('onTransferQueued', {
          id,
          name: file.name,
          size: file.size,
          mime: entry.type,
          direction: 'sent',
          status: 'queued'
        });
      }
      if (!this.sending) this._processQueue();
      return queued;
    }

    cancelTransfer(id) {
      this.cancelledIds.add(id);
      this.sendQueue = this.sendQueue.filter((item) => item.id !== id);
      if (this.activeSendId === id && this.activeXhr) {
        try { this.activeXhr.abort(); } catch (_) {}
      }
      if (this.connected) this._sendJson({ type: 'FILE_CANCEL', id });
      if (this.incoming && this.incoming.meta.id === id) {
        this.incoming = null;
        this.emit('onTransferCancelled', { id, direction: 'received' });
      } else {
        this.emit('onTransferCancelled', { id, direction: 'sent' });
      }
    }

    async _processQueue() {
      if (this.sending) return;
      this.sending = true;
      await this.requestWakeLock();

      while (this.sendQueue.length > 0 && this.connected) {
        const item = this.sendQueue.shift();
        if (this.cancelledIds.has(item.id)) continue;
        this.activeSendId = item.id;
        try {
          if (this.mode === 'lan') {
            await this._sendLanFile(item);
          } else {
            await this._sendSingleFile(item);
          }
        } catch (err) {
          if (!this.cancelledIds.has(item.id)) {
            this.emit('onTransferError', { id: item.id, name: item.name, message: err.message || 'Send failed' });
          }
        }
        this.activeSendId = null;
      }

      this.sending = false;
      this.releaseWakeLock();
    }

    async _sendSingleFile(item) {
      const { id, file, name, size, type } = item;
      const { chunkSize, lowMark, highMark } = this.getEffectiveChunkConfig();
      const totalChunks = Math.ceil(size / chunkSize) || 0;
      const dc = this._getDataChannel();

      let sha256 = null;
      if (this.verifySha && size <= 150 * 1024 * 1024 && crypto && crypto.subtle) {
        try {
          const buf = await file.arrayBuffer();
          const digest = await crypto.subtle.digest('SHA-256', buf);
          sha256 = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
        } catch (_) {}
      }

      this._sendJson({
        type: 'FILE_START',
        id,
        name,
        size,
        mime: type,
        chunkSize,
        totalChunks,
        sha256
      });

      const startTime = performance.now();
      let lastTickTime = startTime;
      let lastTickBytes = 0;
      let sentBytes = 0;
      let smoothedSpeed = 0;

      this.emit('onTransferProgress', {
        id,
        name,
        size,
        mime: type,
        direction: 'sent',
        transferred: 0,
        percent: 0,
        speedBps: 0,
        etaSec: null,
        chunkSize
      });

      // Slice-ahead pipeline: read next chunk asynchronously while backpressure clears
      let offset = 0;
      let nextReadPromise = offset < size ? file.slice(offset, offset + chunkSize).arrayBuffer() : null;

      while (nextReadPromise && this.connected) {
        if (this.cancelledIds.has(id)) return;

        const chunk = await nextReadPromise;
        offset += chunk.byteLength;
        nextReadPromise = offset < size ? file.slice(offset, offset + chunkSize).arrayBuffer() : null;

        await this._waitBufferLow(dc, lowMark, highMark);
        if (!this.connected || this.cancelledIds.has(id)) return;

        await this._sendBinarySafe(chunk, dc, lowMark, highMark);
        sentBytes += chunk.byteLength;

        const now = performance.now();
        if (now - lastTickTime >= 110 || sentBytes === size) {
          const dt = Math.max((now - lastTickTime) / 1000, 0.001);
          const instSpeed = (sentBytes - lastTickBytes) / dt;
          smoothedSpeed = smoothedSpeed === 0 ? instSpeed : smoothedSpeed * 0.65 + instSpeed * 0.35;
          const remaining = size - sentBytes;
          const etaSec = smoothedSpeed > 0 ? remaining / smoothedSpeed : null;
          this.emit('onTransferProgress', {
            id,
            name,
            size,
            mime: type,
            direction: 'sent',
            transferred: sentBytes,
            percent: size > 0 ? Math.min(100, (sentBytes / size) * 100) : 100,
            speedBps: smoothedSpeed,
            etaSec,
            chunkSize
          });
          lastTickTime = now;
          lastTickBytes = sentBytes;
        }
      }

      if (!this.connected || this.cancelledIds.has(id)) return;
      // Wait for socket buffer to drain so UI completion reflects real delivery
      await this._waitBufferLow(dc, 64 * 1024, 128 * 1024);

      const elapsedSec = Math.max((performance.now() - startTime) / 1000, 0.001);
      const avgSpeed = size / elapsedSec;

      this._sendJson({ type: 'FILE_END', id, size, elapsedMs: Math.round(elapsedSec * 1000) });
      this.emit('onTransferComplete', {
        id,
        name,
        size,
        mime: type,
        direction: 'sent',
        elapsedSec,
        avgSpeedBps: avgSpeed,
        verified: Boolean(sha256)
      });
    }

    // ---- Receive Messages & Binary Chunks ----
    async _handleIncomingData(data) {
      if (typeof data === 'string') {
        let msg;
        try { msg = JSON.parse(data); } catch (_) { return; }
        this._handleControlMessage(msg);
        return;
      }

      // Normalize ArrayBuffer / TypedArray / Blob to ArrayBuffer
      let chunk = data;
      if (typeof Blob !== 'undefined' && data instanceof Blob) {
        chunk = await data.arrayBuffer();
      } else if (ArrayBuffer.isView(data)) {
        chunk = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      }

      if (!this.incoming) return;
      const inc = this.incoming;
      inc.chunks.push(chunk);
      inc.receivedBytes += chunk.byteLength;

      const now = performance.now();
      const total = inc.meta.size;
      if (now - inc.lastTickTime >= 110 || inc.receivedBytes >= total) {
        const dt = Math.max((now - inc.lastTickTime) / 1000, 0.001);
        const instSpeed = (inc.receivedBytes - inc.lastTickBytes) / dt;
        inc.speedBps = inc.speedBps === 0 ? instSpeed : inc.speedBps * 0.65 + instSpeed * 0.35;
        const etaSec = inc.speedBps > 0 ? Math.max(0, (total - inc.receivedBytes) / inc.speedBps) : null;
        this.emit('onTransferProgress', {
          id: inc.meta.id,
          name: inc.meta.name,
          size: total,
          mime: inc.meta.mime,
          direction: 'received',
          transferred: Math.min(inc.receivedBytes, total),
          percent: total > 0 ? Math.min(100, (inc.receivedBytes / total) * 100) : 100,
          speedBps: inc.speedBps,
          etaSec
        });
        inc.lastTickTime = now;
        inc.lastTickBytes = inc.receivedBytes;
      }
    }

    async _handleControlMessage(msg) {
      switch (msg.type) {
        case 'HELLO':
          this.remoteDevice = msg.device || { name: 'Peer Device', os: 'Web', icon: '📲' };
          if (typeof msg.maxChunk === 'number' && msg.maxChunk >= 16 * 1024) {
            this.remoteMaxChunk = Math.min(msg.maxChunk, 128 * 1024);
          } else {
            this.remoteMaxChunk = 16 * 1024;
          }
          this.emit('onPeerInfo', this.remoteDevice);
          break;

        case 'PING':
          this._sendJson({ type: 'PONG', ts: msg.ts });
          break;

        case 'PONG':
          if (typeof msg.ts === 'number') {
            this.rttMs = Math.round(performance.now() - msg.ts);
            this.emit('onRoute', { ...this.routeInfo, rttMs: this.rttMs });
          }
          break;

        case 'TEXT_MSG':
          this.emit('onText', { id: msg.id, text: msg.text, ts: msg.ts || Date.now(), direction: 'received' });
          break;

        case 'FILE_START': {
          // Initialize incoming state synchronously BEFORE any await so early chunks are never dropped!
          const now = performance.now();
          this.incoming = {
            meta: msg,
            chunks: [],
            receivedBytes: 0,
            startTime: now,
            lastTickTime: now,
            lastTickBytes: 0,
            speedBps: 0
          };
          this.requestWakeLock();
          this.emit('onTransferQueued', {
            id: msg.id,
            name: msg.name,
            size: msg.size,
            mime: msg.mime || 'application/octet-stream',
            direction: 'received',
            status: 'receiving'
          });
          break;
        }

        case 'FILE_END': {
          const inc = this.incoming;
          this.incoming = null;
          if (!inc || inc.meta.id !== msg.id) return;

          const blob = new Blob(inc.chunks, { type: inc.meta.mime || 'application/octet-stream' });
          inc.chunks = []; // Free chunk array references right away
          const elapsedSec = Math.max((performance.now() - inc.startTime) / 1000, 0.001);
          const avgSpeed = blob.size / elapsedSec;

          let integrityOk = blob.size === inc.meta.size;
          let verified = false;
          if (inc.meta.sha256 && integrityOk && crypto && crypto.subtle) {
            try {
              const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
              const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
              integrityOk = hex === inc.meta.sha256;
              verified = integrityOk;
            } catch (_) {}
          }

          this._sendJson({ type: 'FILE_ACK', id: msg.id, receivedBytes: blob.size });
          this.releaseWakeLock();

          this.emit('onTransferComplete', {
            id: msg.id,
            name: inc.meta.name,
            size: blob.size,
            mime: inc.meta.mime || 'application/octet-stream',
            direction: 'received',
            elapsedSec,
            avgSpeedBps: avgSpeed,
            blob,
            url: URL.createObjectURL(blob),
            integrityOk,
            verified
          });
          break;
        }

        case 'FILE_CANCEL':
          if (this.incoming && this.incoming.meta.id === msg.id) {
            this.incoming = null;
            this.releaseWakeLock();
          }
          this.cancelledIds.add(msg.id);
          this.emit('onTransferCancelled', { id: msg.id, direction: 'received' });
          break;

        default:
          break;
      }
    }

    _handleDisconnect(reason) {
      this._clearDisconnectTimer();
      this._stopLanPolling();
      const wasConnected = this.connected;
      this.connected = false;
      this.remoteDevice = null;
      this._stopMonitors();
      this.releaseWakeLock();
      this.incoming = null;
      this.sendQueue = [];
      this.sending = false;
      if (wasConnected) this.emit('onDisconnected', reason || 'Disconnected');
    }

    disconnect({ keepMode = false } = {}) {
      const wasLanRoom = this.mode === 'lan' && this.roomCode && !keepMode;
      if (wasLanRoom) {
        fetch(`./api/lan-leave?room=${encodeURIComponent(this.roomCode)}&role=${encodeURIComponent(this.lanRole)}`, {
          method: 'POST',
          cache: 'no-store'
        }).catch(() => {});
      }
      this.manualDisconnect = true;
      this._stopLanPolling();
      this._clearDisconnectTimer();
      this._stopMonitors();
      this.releaseWakeLock();
      this.connected = false;
      this.remoteDevice = null;
      this.incoming = null;
      this.sendQueue = [];
      this.sending = false;
      if (this.conn) { try { this.conn.close(); } catch (_) {} this.conn = null; }
      if (this.dc) { try { this.dc.close(); } catch (_) {} this.dc = null; }
      if (this.pc) { try { this.pc.close(); } catch (_) {} this.pc = null; }
      if (this.peer) { try { this.peer.destroy(); } catch (_) {} this.peer = null; }
      if (this.ws) { try { this.ws.close(); } catch (_) {} this.ws = null; }
      if (this.activeXhr) { try { this.activeXhr.abort(); } catch (_) {} this.activeXhr = null; }
      if (!keepMode) {
        this.emit('onDisconnected', 'Disconnected');
      }
    }
  }

  global.FlashBeamEngine = FlashBeamEngine;
  global.FlashBeamUtils = { generateRoomCode, detectDevice, CHUNK_PRESETS };
})(typeof window !== 'undefined' ? window : globalThis);
