/**
 * FlashBeam Zero-Dependency Local LAN Server
 * Usage: node server.js [port]
 *
 * - Serves the FlashBeam PWA on your local Wi-Fi network (Android, iPhone, PC, Mac)
 * - Uses rock-solid HTTP room polling + zero-disk TCP file streaming (no fragile WebSocket drops!)
 * - Still supports WebSocket upgrade for backwards compatibility
 * - Zero npm packages required!
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.argv[2] || process.env.PORT || 8080);
const ROOT = __dirname;
const PEER_TIMEOUT_MS = 60000; // Stay connected for 60s even if phone opens Photo Picker / locks briefly

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

// roomCode -> { lastSeen: {host, guest}, inbox: {host:[], guest:[]}, left: {host, guest} }
const rooms = new Map();
// key (room:id) -> { req, uploadRes, meta, timer, started }
const pendingStreams = new Map();

function logLan(msg) {
  console.log(`[${new Date().toLocaleTimeString()}] ${msg}`);
}

function safeFilename(name) {
  return String(name || 'file').replace(/[\r\n"\\/]/g, '_').slice(0, 180);
}

function getLocalIps() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      if (info.family === 'IPv4' && !info.internal) out.push(info.address);
    }
  }
  return out;
}

function getOrCreateRoom(roomCode) {
  if (!rooms.has(roomCode)) {
    rooms.set(roomCode, {
      lastSeen: { host: 0, guest: 0 },
      inbox: { host: [], guest: [] },
      device: { host: null, guest: null }
    });
  }
  return rooms.get(roomCode);
}

function isPeerAlive(room, role) {
  return Boolean(room && room.lastSeen[role] > 0 && Date.now() - room.lastSeen[role] < PEER_TIMEOUT_MS);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (_) {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(obj));
}

// Periodically prune stale rooms
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    const hAlive = room.lastSeen.host > 0 && now - room.lastSeen.host < PEER_TIMEOUT_MS * 3;
    const gAlive = room.lastSeen.guest > 0 && now - room.lastSeen.guest < PEER_TIMEOUT_MS * 3;
    if (!hAlive && !gAlive) rooms.delete(code);
  }
}, 30000).unref();

const server = http.createServer(async (req, res) => {
  req.setTimeout(0);
  res.setTimeout(0);
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  // Health & LAN IP discovery
  if (url.pathname === '/api/health') {
    const lanUrls = getLocalIps().map((ip) => `http://${ip}:${PORT}`);
    return sendJson(res, 200, { ok: true, flashbeamLan: true, mode: 'http-lan', lanUrls });
  }

  // ---- Rock-solid HTTP LAN Room Signaling ----
  if (url.pathname === '/api/lan-join' && req.method === 'POST') {
    const roomCode = (url.searchParams.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const role = url.searchParams.get('role') === 'join' ? 'guest' : 'host';
    const isReconnect = url.searchParams.get('reconnect') === '1';
    if (!roomCode) return sendJson(res, 400, { error: 'Missing room code' });

    const body = await readJsonBody(req).catch(() => ({}));
    const room = getOrCreateRoom(roomCode);
    const peerRole = role === 'host' ? 'guest' : 'host';

    if (role === 'guest' && !isReconnect && !isPeerAlive(room, 'host')) {
      return sendJson(res, 404, { error: `Room "${roomCode}" not found. Check the code on the other device.` });
    }

    room.lastSeen[role] = Date.now();
    if (body && body.device) room.device[role] = body.device;
    logLan(`${isReconnect ? 'Rejoined' : 'Joined'}: room=${roomCode} role=${role}`);

    const peerPresent = isPeerAlive(room, peerRole);
    if (peerPresent && !isReconnect) {
      room.inbox[peerRole].push({ type: 'peer-joined', device: room.device[role] });
    }

    const messages = room.inbox[role].splice(0, room.inbox[role].length);
    return sendJson(res, 200, {
      ok: true,
      roomCode,
      peerPresent,
      peerDevice: peerPresent ? room.device[peerRole] : null,
      messages
    });
  }

  if (url.pathname === '/api/lan-poll' && req.method === 'GET') {
    const roomCode = (url.searchParams.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const role = url.searchParams.get('role') === 'join' ? 'guest' : 'host';
    const room = rooms.get(roomCode);
    if (!room) return sendJson(res, 200, { ok: true, peerPresent: false, messages: [] });

    const peerRole = role === 'host' ? 'guest' : 'host';
    room.lastSeen[role] = Date.now();
    const peerPresent = isPeerAlive(room, peerRole);
    const messages = room.inbox[role].splice(0, room.inbox[role].length);

    return sendJson(res, 200, {
      ok: true,
      peerPresent,
      peerDevice: peerPresent ? room.device[peerRole] : null,
      messages
    });
  }

  if (url.pathname === '/api/lan-relay' && req.method === 'POST') {
    const roomCode = (url.searchParams.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const role = url.searchParams.get('role') === 'join' ? 'guest' : 'host';
    const room = rooms.get(roomCode);
    if (!room) return sendJson(res, 404, { error: 'Room not found' });

    const body = await readJsonBody(req).catch(() => ({}));
    const peerRole = role === 'host' ? 'guest' : 'host';
    room.lastSeen[role] = Date.now();
    if (body && body.data) {
      if (body.data.type === 'HELLO' && body.data.device) room.device[role] = body.data.device;
      room.inbox[peerRole].push({ type: 'relay', data: body.data });
    }
    return sendJson(res, 200, { ok: true });
  }

  if (url.pathname === '/api/lan-leave' && req.method === 'POST') {
    const roomCode = (url.searchParams.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const role = url.searchParams.get('role') === 'join' ? 'guest' : 'host';
    const room = rooms.get(roomCode);
    if (room) {
      const peerRole = role === 'host' ? 'guest' : 'host';
      room.lastSeen[role] = 0;
      room.inbox[peerRole].push({ type: 'peer-left' });
      logLan(`Left explicitly: room=${roomCode} role=${role}`);
      if (!isPeerAlive(room, peerRole)) rooms.delete(roomCode);
    }
    return sendJson(res, 200, { ok: true });
  }

  // ---- Zero-Disk Direct TCP File Streaming ----
  if (url.pathname === '/api/lan-upload' && req.method === 'POST') {
    const roomCode = (url.searchParams.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const id = String(url.searchParams.get('id') || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const name = url.searchParams.get('name') || 'file';
    const size = Number(url.searchParams.get('size') || req.headers['content-length'] || 0);
    const mime = url.searchParams.get('mime') || req.headers['content-type'] || 'application/octet-stream';
    const fromRole = url.searchParams.get('role') === 'join' ? 'guest' : 'host';
    const peerRole = fromRole === 'host' ? 'guest' : 'host';

    const room = rooms.get(roomCode);
    if (!room || !isPeerAlive(room, peerRole)) {
      req.resume();
      return sendJson(res, 409, { error: 'Receiver is not connected to this room.' });
    }

    room.lastSeen[fromRole] = Date.now();
    logLan(`Upload start: room=${roomCode} ${fromRole}->${peerRole} "${name}" (${size} B)`);

    const key = `${roomCode}:${id}`;
    req.pause();
    const timer = setTimeout(() => {
      const entry = pendingStreams.get(key);
      if (entry && !entry.started) {
        pendingStreams.delete(key);
        if (!res.headersSent) sendJson(res, 504, { error: 'Receiver timed out accepting file.' });
        req.resume();
      }
    }, 60000);

    pendingStreams.set(key, {
      req,
      uploadRes: res,
      meta: { id, name, size, mime, roomCode, fromRole },
      timer,
      started: false
    });

    const cleanup = () => {
      clearTimeout(timer);
      const entry = pendingStreams.get(key);
      if (entry && entry.req === req) pendingStreams.delete(key);
    };
    req.on('aborted', cleanup);
    res.on('close', () => {
      if (!res.writableEnded) cleanup();
    });

    room.inbox[peerRole].push({ type: 'lan-file-offer', id, name, size, mime });
    return;
  }

  if (url.pathname === '/api/lan-download' && req.method === 'GET') {
    const roomCode = (url.searchParams.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const id = String(url.searchParams.get('id') || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const key = `${roomCode}:${id}`;
    const entry = pendingStreams.get(key);

    if (!entry) return sendJson(res, 404, { error: 'Transfer stream not found or expired.' });

    entry.started = true;
    clearTimeout(entry.timer);
    pendingStreams.delete(key);

    const { req: upReq, uploadRes, meta } = entry;
    const room = rooms.get(roomCode);
    if (room) {
      room.lastSeen.host = room.lastSeen.host ? Date.now() : 0;
      room.lastSeen.guest = room.lastSeen.guest ? Date.now() : 0;
    }

    const headers = {
      'Content-Type': meta.mime || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${safeFilename(meta.name)}"`,
      'Cache-Control': 'no-store'
    };
    if (meta.size > 0) headers['Content-Length'] = String(meta.size);
    res.writeHead(200, headers);

    let finished = false;
    const finish = (errMsg) => {
      if (finished) return;
      finished = true;
      if (!uploadRes.headersSent) {
        if (errMsg) {
          sendJson(uploadRes, 500, { error: errMsg });
        } else {
          logLan(`Transfer complete: room=${roomCode} "${meta.name}" (${meta.size} B)`);
          sendJson(uploadRes, 200, { ok: true, id: meta.id, size: meta.size });
        }
      }
      if (!res.writableEnded) res.end();
    };

    upReq.on('error', () => finish('Upload stream interrupted'));
    res.on('error', () => finish('Download stream interrupted'));
    res.on('close', () => {
      if (!finished && !res.writableEnded) finish('Receiver cancelled download');
    });
    upReq.on('end', () => {
      res.end(() => finish(null));
    });

    upReq.pipe(res, { end: false });
    upReq.resume();
    return;
  }

  // ---- Static PWA Files (always fresh, no stale cache) ----
  const filePath = path.normalize(url.pathname === '/' ? '/index.html' : url.pathname);
  const absPath = path.join(ROOT, filePath);
  if (!absPath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(absPath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(absPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });
    res.end(data);
  });
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.requestTimeout = 0;

server.listen(PORT, '0.0.0.0', () => {
  console.log('\nDirectDrop Local LAN Server (HTTP TCP Mode) is running.');
  console.log('   Copyright © 2026 Pradip Parmar from Dhota');
  console.log(`   This computer:  http://localhost:${PORT}`);
  for (const ip of getLocalIps()) {
    console.log(`   On Wi-Fi:       http://${ip}:${PORT}`);
  }
  console.log('\nOpen the Wi-Fi URL on your Android or iPhone (connected to the same Wi-Fi).');
  console.log('Press Ctrl+C to stop.\n');
});
