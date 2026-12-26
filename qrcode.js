/**
 * FlashBeam Offline QR Code Generator (Zero Dependencies)
 * ISO/IEC 18004 compliant Byte-mode QR generator supporting Versions 1–20 (Level L & M).
 * Renders crisp SVG or Canvas so QR codes always work instantly—even completely offline.
 */
(function (global) {
  'use strict';

  // GF(256) tables with primitive polynomial 0x11D
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function polyMul(p, q) {
    const out = new Uint8Array(p.length + q.length - 1);
    for (let i = 0; i < p.length; i++) {
      for (let j = 0; j < q.length; j++) {
        out[i + j] ^= gfMul(p[i], q[j]);
      }
    }
    return out;
  }

  function rsGenerator(degree) {
    let g = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
      g = polyMul(g, new Uint8Array([1, EXP[i]]));
    }
    return g;
  }

  function rsEncode(data, ecCount) {
    const gen = rsGenerator(ecCount);
    const msg = new Uint8Array(data.length + ecCount);
    msg.set(data, 0);
    for (let i = 0; i < data.length; i++) {
      const factor = msg[i];
      if (factor !== 0) {
        for (let j = 1; j < gen.length; j++) {
          msg[i + j] ^= gfMul(gen[j], factor);
        }
      }
    }
    return msg.slice(data.length);
  }

  // Standard QR version tables for EC Level L (format bits: 01) and M (format bits: 00)
  // Entry: [totalDataCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data]
  const RS_TABLE = {
    L: [
      null,
      [19, 7, 1, 19, 0, 0],       // v1
      [34, 10, 1, 34, 0, 0],      // v2
      [55, 15, 1, 55, 0, 0],      // v3
      [80, 20, 1, 80, 0, 0],      // v4
      [108, 26, 1, 108, 0, 0],    // v5
      [136, 18, 2, 68, 0, 0],     // v6
      [156, 20, 2, 78, 0, 0],     // v7
      [194, 24, 2, 97, 0, 0],     // v8
      [232, 30, 2, 116, 0, 0],    // v9
      [274, 18, 2, 68, 2, 69],    // v10
      [324, 20, 4, 81, 0, 0],     // v11
      [370, 24, 2, 92, 2, 93],    // v12
      [428, 26, 4, 107, 0, 0],    // v13
      [461, 30, 3, 115, 1, 116],  // v14
      [523, 22, 5, 87, 1, 88],    // v15
      [589, 24, 5, 98, 1, 99],    // v16
      [647, 28, 1, 107, 5, 108],  // v17
      [721, 30, 5, 120, 1, 121],  // v18
      [795, 28, 3, 113, 4, 114],  // v19
      [861, 28, 3, 107, 5, 108]   // v20
    ],
    M: [
      null,
      [16, 10, 1, 16, 0, 0],      // v1
      [28, 16, 1, 28, 0, 0],      // v2
      [44, 26, 1, 44, 0, 0],      // v3
      [64, 18, 2, 32, 0, 0],      // v4
      [86, 24, 2, 43, 0, 0],      // v5
      [108, 16, 4, 27, 0, 0],     // v6
      [124, 18, 4, 31, 0, 0],     // v7
      [154, 22, 2, 38, 2, 39],    // v8
      [182, 22, 3, 36, 2, 37],    // v9
      [216, 26, 4, 43, 1, 44],    // v10
      [254, 30, 1, 50, 4, 51],    // v11
      [290, 22, 6, 36, 2, 37],    // v12
      [334, 22, 8, 37, 1, 38],    // v13
      [365, 24, 4, 40, 5, 41],    // v14
      [415, 24, 5, 41, 5, 42],    // v15
      [453, 28, 7, 45, 3, 46],    // v16
      [507, 28, 10, 46, 1, 47],   // v17
      [563, 26, 9, 43, 4, 44],    // v18
      [627, 26, 3, 44, 11, 45],   // v19
      [669, 26, 3, 41, 13, 42]    // v20
    ]
  };

  // Alignment pattern center coordinates (versions 1–20)
  const ALIGN_POS = [
    null,
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
    [6, 30, 54],
    [6, 32, 58],
    [6, 34, 62],
    [6, 26, 46, 66],
    [6, 26, 48, 70],
    [6, 26, 50, 74],
    [6, 30, 54, 78],
    [6, 30, 56, 82],
    [6, 30, 58, 86],
    [6, 34, 62, 90]
  ];

  // UTF-8 byte encoding
  function toUtf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str);
    }
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return new Uint8Array(out);
  }

  function pickVersion(byteLen, ecLevel) {
    const table = RS_TABLE[ecLevel];
    for (let v = 1; v <= 20; v++) {
      const totalData = table[v][0];
      const countBits = v <= 9 ? 8 : 16;
      const neededBits = 4 + countBits + byteLen * 8;
      if (neededBits <= totalData * 8) return v;
    }
    throw new Error(`Payload too large for QR code (${byteLen} bytes)`);
  }

  function encodeData(bytes, version, ecLevel) {
    const [totalData, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data] = RS_TABLE[ecLevel][version];
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    // Byte mode indicator (0100)
    pushBits(0b0100, 4);
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

    const capacityBits = totalData * 8;
    const termLen = Math.min(4, capacityBits - bits.length);
    pushBits(0, termLen);
    while (bits.length % 8 !== 0) bits.push(0);

    const data = new Uint8Array(totalData);
    for (let i = 0; i < bits.length / 8; i++) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
      data[i] = b;
    }

    const pads = [0xec, 0x11];
    for (let i = bits.length / 8, p = 0; i < totalData; i++, p = (p + 1) & 1) {
      data[i] = pads[p];
    }

    // Split into blocks & compute RS error correction
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let i = 0; i < g1Blocks; i++) {
      const blk = data.slice(offset, offset + g1Data);
      offset += g1Data;
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecPerBlock));
    }
    for (let i = 0; i < g2Blocks; i++) {
      const blk = data.slice(offset, offset + g2Data);
      offset += g2Data;
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecPerBlock));
    }

    // Interleave data then EC codewords
    const finalBytes = [];
    const maxDataLen = Math.max(g1Data, g2Data);
    for (let i = 0; i < maxDataLen; i++) {
      for (let b = 0; b < dataBlocks.length; b++) {
        if (i < dataBlocks[b].length) finalBytes.push(dataBlocks[b][i]);
      }
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (let b = 0; b < ecBlocks.length; b++) {
        finalBytes.push(ecBlocks[b][i]);
      }
    }
    return new Uint8Array(finalBytes);
  }

  function bchFormat(ecLevel, mask) {
    const ecBits = ecLevel === 'L' ? 0b01 : 0b00; // M = 00, L = 01
    const data = (ecBits << 3) | mask;
    let d = data << 10;
    const g = 0x537;
    for (let i = 14; i >= 10; i--) {
      if ((d >>> i) & 1) d ^= g << (i - 10);
    }
    return ((data << 10) | d) ^ 0x5412;
  }

  function bchVersion(version) {
    let d = version << 12;
    const g = 0x1f25;
    for (let i = 17; i >= 12; i--) {
      if ((d >>> i) & 1) d ^= g << (i - 12);
    }
    return (version << 12) | d;
  }

  function createMatrix(size) {
    return Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  }

  function drawFinder(m, row, col) {
    const size = m.length;
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = row + r;
        const cc = col + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const isBorder = inOuter && (r === 0 || r === 6 || c === 0 || c === 6);
        const isCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        m[rr][cc] = isBorder || isCenter ? 1 : 0;
      }
    }
  }

  function drawAlignment(m, r, c) {
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const val = Math.max(Math.abs(dr), Math.abs(dc)) === 1 ? 0 : 1;
        m[r + dr][c + dc] = val;
      }
    }
  }

  function reserveFormatAndVersion(m, version) {
    const size = m.length;
    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      const bit = i % 2 === 0 ? 1 : 0;
      if (m[6][i] === -1) m[6][i] = bit;
      if (m[i][6] === -1) m[i][6] = bit;
    }
    // Dark module
    m[size - 8][8] = 1;

    // Reserve format areas (mark as 2 temporarily so data avoids them)
    for (let i = 0; i <= 8; i++) {
      if (m[8][i] === -1) m[8][i] = 2;
      if (m[i][8] === -1) m[i][8] = 2;
    }
    for (let i = 0; i < 8; i++) {
      if (m[8][size - 1 - i] === -1) m[8][size - 1 - i] = 2;
      if (m[size - 1 - i][8] === -1) m[size - 1 - i][8] = 2;
    }

    // Reserve version info areas (v7+)
    if (version >= 7) {
      for (let i = 0; i < 6; i++) {
        for (let j = 0; j < 3; j++) {
          m[i][size - 11 + j] = 2;
          m[size - 11 + j][i] = 2;
        }
      }
    }
  }

  function writeFormatAndVersion(m, version, ecLevel, mask) {
    const size = m.length;
    const fmt = bchFormat(ecLevel, mask);
    const bit = (i) => (fmt >>> i) & 1;

    // Top-left format strip (ISO/IEC 18004)
    for (let i = 0; i <= 5; i++) m[8][i] = bit(14 - i);
    m[8][7] = bit(8);
    m[8][8] = bit(7);
    m[7][8] = bit(6);
    for (let i = 0; i <= 5; i++) m[i][8] = bit(i);

    // Bottom-left & top-right format strips
    for (let i = 0; i < 7; i++) m[size - 1 - i][8] = bit(14 - i);
    for (let i = 0; i < 8; i++) m[8][size - 8 + i] = bit(7 - i);

    if (version >= 7) {
      const ver = bchVersion(version);
      for (let i = 0; i < 18; i++) {
        const b = (ver >>> i) & 1;
        const r = Math.floor(i / 3);
        const c = size - 11 + (i % 3);
        m[r][c] = b;
        m[c][r] = b;
      }
    }
  }

  const MASKS = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
  ];

  function penaltyScore(m) {
    const n = m.length;
    let score = 0;

    // Rule 1: consecutive same-color modules
    for (let r = 0; r < n; r++) {
      let run = 1;
      for (let c = 1; c < n; c++) {
        if (m[r][c] === m[r][c - 1]) {
          run++;
        } else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let c = 0; c < n; c++) {
      let run = 1;
      for (let r = 1; r < n; r++) {
        if (m[r][c] === m[r - 1][c]) {
          run++;
        } else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }

    // Rule 2: 2x2 blocks
    for (let r = 0; r < n - 1; r++) {
      for (let c = 0; c < n - 1; c++) {
        const v = m[r][c];
        if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) {
          score += 3;
        }
      }
    }

    // Rule 3: finder-like patterns
    const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c <= n - 11; c++) {
        let m1 = true, m2 = true, m3 = true, m4 = true;
        for (let k = 0; k < 11; k++) {
          if (m[r][c + k] !== p1[k]) m1 = false;
          if (m[r][c + k] !== p2[k]) m2 = false;
          if (m[c + k][r] !== p1[k]) m3 = false;
          if (m[c + k][r] !== p2[k]) m4 = false;
        }
        if (m1 || m2) score += 40;
        if (m3 || m4) score += 40;
      }
    }

    // Rule 4: dark ratio
    let dark = 0;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) if (m[r][c] === 1) dark++;
    }
    const pct = (dark * 100) / (n * n);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function generateMatrix(text, ecLevel = 'M') {
    const bytes = toUtf8Bytes(String(text));
    const version = pickVersion(bytes.length, ecLevel);
    const codewords = encodeData(bytes, version, ecLevel);
    const size = version * 4 + 17;

    const base = createMatrix(size);
    drawFinder(base, 0, 0);
    drawFinder(base, 0, size - 7);
    drawFinder(base, size - 7, 0);

    const aligns = ALIGN_POS[version];
    for (const r of aligns) {
      for (const c of aligns) {
        if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) {
          continue;
        }
        drawAlignment(base, r, c);
      }
    }
    reserveFormatAndVersion(base, version);

    // Precompute zig-zag data positions
    const coords = [];
    let up = true;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let i = 0; i < size; i++) {
        const row = up ? size - 1 - i : i;
        for (let dc = 0; dc < 2; dc++) {
          const cc = col - dc;
          if (base[row][cc] === -1) coords.push([row, cc]);
        }
      }
      up = !up;
    }

    let bestMatrix = null;
    let bestScore = Infinity;

    for (let mask = 0; mask < 8; mask++) {
      const m = base.map((row) => new Int8Array(row));
      const fn = MASKS[mask];
      for (let i = 0; i < coords.length; i++) {
        const [r, c] = coords[i];
        const byteIdx = i >>> 3;
        let bit = byteIdx < codewords.length ? (codewords[byteIdx] >>> (7 - (i & 7))) & 1 : 0;
        if (fn(r, c)) bit ^= 1;
        m[r][c] = bit;
      }
      writeFormatAndVersion(m, version, ecLevel, mask);
      const sc = penaltyScore(m);
      if (sc < bestScore) {
        bestScore = sc;
        bestMatrix = m;
      }
    }

    return { matrix: bestMatrix, size, version };
  }

  function toSVG(text, opts = {}) {
    const ecLevel = opts.ecLevel || 'M';
    const margin = opts.margin != null ? opts.margin : 4;
    const dark = opts.dark || '#000000';
    const light = opts.light || '#ffffff';
    const { matrix, size } = generateMatrix(text, ecLevel);
    const total = size + margin * 2;
    let rects = '';
    for (let r = 0; r < size; r++) {
      // Merge horizontal runs into single rects to eliminate hairline gaps on mobile screens
      let c = 0;
      while (c < size) {
        if (matrix[r][c] === 1) {
          const start = c;
          while (c < size && matrix[r][c] === 1) c++;
          rects += `<rect x="${start + margin}" y="${r + margin}" width="${c - start}" height="1"/>`;
        } else {
          c++;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="${total}" height="${total}" fill="${light}"/><g fill="${dark}">${rects}</g></svg>`;
  }

  function toCanvas(canvas, text, opts = {}) {
    const ecLevel = opts.ecLevel || 'M';
    const margin = opts.margin != null ? opts.margin : 4;
    const dark = opts.dark || '#000000';
    const light = opts.light || '#ffffff';
    const minPx = opts.size || 512;
    const { matrix, size } = generateMatrix(text, ecLevel);
    const total = size + margin * 2;
    const scale = Math.max(4, Math.ceil(minPx / total));
    canvas.width = total * scale;
    canvas.height = total * scale;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = dark;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (matrix[r][c] === 1) {
          ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
        }
      }
    }
    return canvas;
  }

  global.FlashQR = {
    generateMatrix,
    toSVG,
    toCanvas
  };
})(typeof window !== 'undefined' ? window : globalThis);
