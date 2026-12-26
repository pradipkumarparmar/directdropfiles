/**
 * DirectDrop — Zero-Dependency Fast ZIP Bundler (STORE method)
 * Bundles multiple received files into one standard .zip at memory speed
 * with lossless original quality (opens natively on Windows, Mac, Android & iPhone).
 */
(function (global) {
  'use strict';

  const CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC_TABLE[i] = c >>> 0;
  }

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function toDosDateTime(date) {
    const d = date instanceof Date ? date : new Date();
    const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
    const day = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
    return { time, day };
  }

  function uniqueName(rawName, used) {
    const clean = String(rawName || 'file').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || 'file';
    if (!used.has(clean.toLowerCase())) {
      used.add(clean.toLowerCase());
      return clean;
    }
    const dot = clean.lastIndexOf('.');
    const base = dot > 0 ? clean.slice(0, dot) : clean;
    const ext = dot > 0 ? clean.slice(dot) : '';
    for (let i = 1; i < 1000; i++) {
      const candidate = `${base} (${i})${ext}`;
      if (!used.has(candidate.toLowerCase())) {
        used.add(candidate.toLowerCase());
        return candidate;
      }
    }
    return `${base} (${Date.now()})${ext}`;
  }

  async function buildZipBlob(entries) {
    const encoder = new TextEncoder();
    const { time, day } = toDosDateTime(new Date());
    const parts = [];
    const centralParts = [];
    const usedNames = new Set();
    let offset = 0;

    for (const entry of entries) {
      if (!entry || !entry.blob) continue;
      const fileName = uniqueName(entry.name, usedNames);
      const nameBytes = encoder.encode(fileName);
      const data = new Uint8Array(await entry.blob.arrayBuffer());
      const crc = crc32(data);
      const size = data.byteLength;

      // Local file header (30 bytes + filename)
      const lh = new ArrayBuffer(30);
      const lv = new DataView(lh);
      lv.setUint32(0, 0x04034b50, true); // signature
      lv.setUint16(4, 20, true);         // version needed
      lv.setUint16(6, 0x0800, true);     // UTF-8 flag
      lv.setUint16(8, 0, true);          // method: STORE
      lv.setUint16(10, time, true);
      lv.setUint16(12, day, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);

      parts.push(new Uint8Array(lh), nameBytes, data);

      // Central directory header (46 bytes + filename)
      const ch = new ArrayBuffer(46);
      const cv = new DataView(ch);
      cv.setUint32(0, 0x02014b50, true); // signature
      cv.setUint16(4, 20, true);         // version made by
      cv.setUint16(6, 20, true);         // version needed
      cv.setUint16(8, 0x0800, true);     // UTF-8 flag
      cv.setUint16(10, 0, true);         // method: STORE
      cv.setUint16(12, time, true);
      cv.setUint16(14, day, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);         // extra len
      cv.setUint16(32, 0, true);         // comment len
      cv.setUint16(34, 0, true);         // disk number
      cv.setUint16(36, 0, true);         // internal attr
      cv.setUint32(38, 0, true);         // external attr
      cv.setUint32(42, offset, true);    // local header offset

      centralParts.push(new Uint8Array(ch), nameBytes);
      offset += 30 + nameBytes.length + size;
    }

    const centralStart = offset;
    let centralSize = 0;
    for (const cp of centralParts) {
      parts.push(cp);
      centralSize += cp.byteLength;
    }

    // End of central directory record (22 bytes)
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, usedNames.size, true);
    ev.setUint16(10, usedNames.size, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, centralStart, true);
    ev.setUint16(20, 0, true);
    parts.push(new Uint8Array(eocd));

    return new Blob(parts, { type: 'application/zip' });
  }

  global.FastZip = { buildZipBlob };
})(typeof window !== 'undefined' ? window : globalThis);
