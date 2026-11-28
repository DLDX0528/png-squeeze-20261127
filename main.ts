// png-squeeze-01 entry v6: colour-type reduction + per-row filter screening (minsum/pairs/brute)
// + hand-written DEFLATE: hash-chain LZ77 with a second (near) match candidate per position,
//   optimal-parse DP with Huffman-cost iteration (best of 4), 256 KiB blocks.
// v6 change over v5: nice 160 -> 258 for small (single-byte-per-pixel) filtered data
// (palette/grey, 922,320 bytes); larger data keeps nice 160.
// Own implementation of the PNG codec (spec), no kit code copied.
import { deflateSync, inflateSync } from 'node:zlib';
import { constants } from 'node:zlib';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const W = 1280, H = 720;

// ---------- CRC32 / chunks ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(bytes, start = 0, end = bytes.length) {
  let c = -1;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
const ascii = (s) => Uint8Array.from(s, (ch) => ch.charCodeAt(0));
function pngOf(chunks) {
  let size = 8;
  for (const [, d] of chunks) size += 12 + d.length;
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  out.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  let at = 8;
  for (const [type, data] of chunks) {
    v.setUint32(at, data.length);
    out.set(ascii(type), at + 4);
    out.set(data, at + 8);
    v.setUint32(at + 8 + data.length, crc32(out, at + 4, at + 8 + data.length));
    at += 12 + data.length;
  }
  return out;
}
function ihdrOf(width, height, ct) {
  const d = new Uint8Array(13);
  new DataView(d.buffer).setUint32(0, width);
  new DataView(d.buffer).setUint32(4, height);
  d[8] = 8; d[9] = ct;
  return d;
}

// ---------- decode ----------
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}
function decodePng(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8, header = null, palette = null, trns = null;
  const idat = [];
  while (at < bytes.length) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    const data = bytes.subarray(at + 8, at + 8 + len);
    at += 12 + len;
    if (type === 'IHDR') {
      const dv = new DataView(data.buffer, data.byteOffset, 13);
      header = { width: dv.getUint32(0), height: dv.getUint32(4), colourType: data[9] };
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }
  const { width, height, colourType } = header;
  const bpp = CHANNELS[colourType];
  const stride = width * bpp;
  const raw = inflateSync(idat.length === 1 ? idat[0] : Buffer.concat(idat));
  const samples = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const ft = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1, o = y * stride, p = o - stride;
    if (ft === 0) samples.set(raw.subarray(src, src + stride), o);
    else if (ft === 1) { for (let i = 0; i < stride; i++) samples[o + i] = raw[src + i] + (i >= bpp ? samples[o + i - bpp] : 0); }
    else if (ft === 2) { for (let i = 0; i < stride; i++) samples[o + i] = raw[src + i] + (y > 0 ? samples[p + i] : 0); }
    else if (ft === 3) { for (let i = 0; i < stride; i++) samples[o + i] = raw[src + i] + (((i >= bpp ? samples[o + i - bpp] : 0) + (y > 0 ? samples[p + i] : 0)) >> 1); }
    else { for (let i = 0; i < stride; i++) { const a = i >= bpp ? samples[o + i - bpp] : 0, b = y > 0 ? samples[p + i] : 0, c = y > 0 && i >= bpp ? samples[p + i - bpp] : 0; samples[o + i] = raw[src + i] + paeth(a, b, c); } }
  }
  const n = width * height;
  const rgba = new Uint8Array(n * 4);
  if (colourType === 6) rgba.set(samples);
  else if (colourType === 2) {
    const key = trns === null ? -1 : (trns[1] << 16) | (trns[3] << 8) | trns[5];
    for (let i = 0, s = 0, d = 0; i < n; i++, s += 3, d += 4) {
      rgba[d] = samples[s]; rgba[d + 1] = samples[s + 1]; rgba[d + 2] = samples[s + 2];
      rgba[d + 3] = ((samples[s] << 16) | (samples[s + 1] << 8) | samples[s + 2]) === key ? 0 : 255;
    }
  } else if (colourType === 0) {
    const key = trns === null ? -1 : trns[1];
    for (let i = 0, d = 0; i < n; i++, d += 4) { const g = samples[i]; rgba[d] = rgba[d + 1] = rgba[d + 2] = g; rgba[d + 3] = g === key ? 0 : 255; }
  } else if (colourType === 4) {
    for (let i = 0, s = 0, d = 0; i < n; i++, s += 2, d += 4) { rgba[d] = rgba[d + 1] = rgba[d + 2] = samples[s]; rgba[d + 3] = samples[s + 1]; }
  } else {
    const entries = palette.length / 3;
    const lut = new Uint8Array(entries * 4);
    for (let e = 0; e < entries; e++) { lut[e * 4] = palette[e * 3]; lut[e * 4 + 1] = palette[e * 3 + 1]; lut[e * 4 + 2] = palette[e * 3 + 2]; lut[e * 4 + 3] = trns !== null && e < trns.length ? trns[e] : 255; }
    for (let i = 0, d = 0; i < n; i++, d += 4) { const e = samples[i]; rgba[d] = lut[e * 4]; rgba[d + 1] = lut[e * 4 + 1]; rgba[d + 2] = lut[e * 4 + 2]; rgba[d + 3] = lut[e * 4 + 3]; }
  }
  return { width, height, rgba };
}

// ---------- analysis / forms ----------
function analyse(rgba) {
  const n = rgba.length >>> 2;
  const u32 = new Uint32Array(rgba.buffer, rgba.byteOffset, n);
  let opaque = true, grey = true;
  const counts = new Map();
  let many = false;
  for (let i = 0, d = 0; i < n; i++, d += 4) {
    if (rgba[d + 3] !== 255) opaque = false;
    if (rgba[d] !== rgba[d + 1] || rgba[d] !== rgba[d + 2]) grey = false;
    if (!many) {
      const c = u32[i];
      const k = counts.get(c);
      if (k === undefined) { if (counts.size === 256) many = true; else counts.set(c, 1); }
      else counts.set(c, k + 1);
    }
  }
  const colours = many ? null : [...counts.keys()].map((c) => {
    const b = new Uint8Array(Uint32Array.of(c).buffer);
    return { rgba: [b[0], b[1], b[2], b[3]], word: c, count: counts.get(c) };
  });
  return { opaque, grey, colours };
}
function transparentKey(rgba, grey) {
  let key = -1;
  for (let d = 0; d < rgba.length; d += 4) {
    const a = rgba[d + 3];
    if (a === 255) continue;
    if (a !== 0) return null;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (key === -1) key = v; else if (key !== v) return null;
  }
  if (key === -1) return null;
  for (let d = 0; d < rgba.length; d += 4) {
    if (rgba[d + 3] !== 255) continue;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (v === key) return null;
  }
  return key;
}
function samplesOf(rgba, ct) {
  const n = rgba.length >>> 2;
  if (ct === 6) return rgba;
  const ch = ct === 0 ? 1 : ct === 4 ? 2 : 3;
  const out = new Uint8Array(n * ch);
  for (let i = 0, d = 0, s = 0; i < n; i++, d += 4, s += ch) {
    if (ct === 0) out[s] = rgba[d];
    else if (ct === 4) { out[s] = rgba[d]; out[s + 1] = rgba[d + 3]; }
    else { out[s] = rgba[d]; out[s + 1] = rgba[d + 1]; out[s + 2] = rgba[d + 2]; }
  }
  return out;
}
function paletteForm(rgba, colours, order) {
  const lum = (c) => 299 * c.rgba[0] + 587 * c.rgba[1] + 114 * c.rgba[2];
  const entries = [...colours].sort((x, y) => {
    const ta = x.rgba[3] === 255 ? 1 : 0, tb = y.rgba[3] === 255 ? 1 : 0;
    if (ta !== tb) return ta - tb;
    if (ta === 0 && x.rgba[3] !== y.rgba[3]) return x.rgba[3] - y.rgba[3];
    if (order === 'luminance') return lum(x) - lum(y) || x.word - y.word;
    return y.count - x.count || x.word - y.word;
  });
  const index = new Map(entries.map((c, i) => [c.word, i]));
  const plte = new Uint8Array(entries.length * 3);
  let transparent = 0;
  entries.forEach((c, i) => {
    plte[i * 3] = c.rgba[0]; plte[i * 3 + 1] = c.rgba[1]; plte[i * 3 + 2] = c.rgba[2];
    if (c.rgba[3] !== 255) transparent = i + 1;
  });
  const trns = transparent === 0 ? null : Uint8Array.from(entries.slice(0, transparent), (c) => c.rgba[3]);
  const n = rgba.length >>> 2;
  const u32 = new Uint32Array(rgba.buffer, rgba.byteOffset, n);
  const indices = new Uint8Array(n);
  for (let i = 0; i < n; i++) indices[i] = index.get(u32[i]);
  return { plte, trns, indices };
}
function formsOf(rgba) {
  const { opaque, grey, colours } = analyse(rgba);
  const forms = [];
  if (colours !== null) {
    for (const order of ['count', 'luminance']) {
      const p = paletteForm(rgba, colours, order);
      forms.push({ colourType: 3, bpp: 1, samples: p.indices, plte: p.plte, trns: p.trns, filters: order === 'count' ? [0] : [0, 'minsum', 'brute'] });
    }
    if (!grey) return forms;
  }
  const key = opaque ? null : transparentKey(rgba, grey);
  let ct, trns = null;
  if (grey) { ct = opaque || key !== null ? 0 : 4; if (key !== null) trns = Uint8Array.of(0, key); }
  else { ct = opaque || key !== null ? 2 : 6; if (key !== null) trns = Uint8Array.of(0, key >>> 16, 0, (key >>> 8) & 0xff, 0, key & 0xff); }
  const bpp = { 0: 1, 2: 3, 4: 2, 6: 4 }[ct];
  forms.push({ colourType: ct, bpp, samples: samplesOf(rgba, ct), plte: null, trns, filters: [0, 1, 2, 3, 4, 'minsum', 'pairs', 'brute'] });
  return forms;
}

// ---------- filters ----------
function filterRow(type, cur, prev, bpp, out) {
  const n = cur.length;
  if (type === 0) out.set(cur);
  else if (type === 1) { for (let i = 0; i < n; i++) out[i] = cur[i] - (i >= bpp ? cur[i - bpp] : 0); }
  else if (type === 2) { for (let i = 0; i < n; i++) out[i] = cur[i] - (prev === null ? 0 : prev[i]); }
  else if (type === 3) { for (let i = 0; i < n; i++) out[i] = cur[i] - (((i >= bpp ? cur[i - bpp] : 0) + (prev === null ? 0 : prev[i])) >> 1); }
  else { for (let i = 0; i < n; i++) { const a = i >= bpp ? cur[i - bpp] : 0, b = prev === null ? 0 : prev[i], c = prev !== null && i >= bpp ? prev[i - bpp] : 0; out[i] = cur[i] - paeth(a, b, c); } }
}
function signedSum(row) {
  let s = 0;
  for (let i = 0; i < row.length; i++) { const v = row[i]; s += v < 128 ? v : 256 - v; }
  return s;
}
const BRUTE_CONTEXT = 32768;
function pairsOf(row, seen, stamp) {
  let n = 0;
  for (let i = 1; i < row.length; i++) { const pair = (row[i - 1] << 8) | row[i]; if (seen[pair] !== stamp) { seen[pair] = stamp; n++; } }
  return n;
}
function filtered(samples, width, height, bpp, choice, raw = new Uint8Array(height * (width * bpp + 1))) {
  const stride = width * bpp;
  const trial = Array.from({ length: 5 }, (_, t) => { const row = new Uint8Array(stride + 1); row[0] = t; return row; });
  const seen = new Uint32Array(65536);
  let stamp = 0;
  for (let y = 0; y < height; y++) {
    const cur = samples.subarray(y * stride, (y + 1) * stride);
    const prev = y === 0 ? null : samples.subarray((y - 1) * stride, y * stride);
    const at = y * (stride + 1);
    if (typeof choice === 'number') {
      raw[at] = choice;
      filterRow(choice, cur, prev, bpp, raw.subarray(at + 1, at + 1 + stride));
      continue;
    }
    const before = raw.subarray(Math.max(0, at - BRUTE_CONTEXT), at);
    let type = 0, best = Infinity;
    for (let t = 0; t < 5; t++) {
      filterRow(t, cur, prev, bpp, trial[t].subarray(1));
      let cost;
      if (choice === 'minsum') cost = signedSum(trial[t].subarray(1));
      else if (choice === 'pairs') cost = pairsOf(trial[t].subarray(1), seen, ++stamp);
      else cost = deflateSync(trial[t], before.length === 0 ? { level: 4, memLevel: 9 } : { level: 4, memLevel: 9, dictionary: before }).length;
      if (cost < best) { best = cost; type = t; }
    }
    raw.set(trial[type], at);
  }
  return raw;
}


// ---------- DEFLATE tables ----------
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

function lenCode(len) {
  // binary search over LEN_BASE
  let lo = 0, hi = 28;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (LEN_BASE[mid] <= len) lo = mid; else hi = mid - 1; }
  return lo; // symbol = 257 + lo
}
function distCode(dist) {
  let lo = 0, hi = 29;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (DIST_BASE[mid] <= dist) lo = mid; else hi = mid - 1; }
  return lo;
}

// fixed Huffman lengths (RFC 1951)
const FIXED_LIT_LEN = new Uint8Array(288);
const FIXED_DIST_LEN = new Uint8Array(30);
for (let i = 0; i < 288; i++) FIXED_LIT_LEN[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
for (let i = 0; i < 30; i++) FIXED_DIST_LEN[i] = 5;

// ---------- Huffman: lengths from frequencies (heap Huffman + overflow fix) ----------
function huffmanLengths(freqs, maxBits) {
  const n = freqs.length;
  const lengths = new Uint8Array(n);
  // collect symbols with freq > 0
  let syms = [];
  for (let i = 0; i < n; i++) if (freqs[i] > 0) syms.push(i);
  if (syms.length === 0) return lengths;
  if (syms.length === 1) {
    lengths[syms[0]] = 1;
    // add a dummy second symbol so the code is complete
    const dummy = syms[0] === 0 ? 1 : 0;
    if (dummy < n) lengths[dummy] = 1;
    return lengths;
  }
  // build Huffman tree with a simple binary heap of nodes {freq, syms[]}
  // two-queue method on sorted frequencies is faster; n <= 288 so a heap is fine.
  const heap = syms.map((s) => ({ f: freqs[s], s }));
  heap.sort((a, b) => a.f - b.f);
  // use array as priority queue via sorted insert (small n)
  const tree = heap.slice();
  const nodes = [];
  for (let i = 0; i < syms.length; i++) nodes.push({ f: freqs[syms[i]], sym: syms[i], left: -1, right: -1 });
  let next = nodes.length;
  const pq = nodes.map((nd, i) => i);
  pq.sort((a, b) => nodes[a].f - nodes[b].f);
  const pop = () => pq.shift();
  const push = (idx) => {
    // insert keeping ascending order
    let lo = 0, hi = pq.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (nodes[pq[mid]].f <= nodes[idx].f) lo = mid + 1; else hi = mid; }
    pq.splice(lo, 0, idx);
  };
  while (pq.length > 1) {
    const a = pop(), b = pop();
    nodes.push({ f: nodes[a].f + nodes[b].f, sym: -1, left: a, right: b });
    push(next++);
  }
  const root = pq[0];
  const depth = new Int16Array(nodes.length);
  const stack = [root];
  depth[root] = 0;
  let maxLen = 0;
  while (stack.length) {
    const nd = stack.pop();
    const d = depth[nd];
    if (nodes[nd].sym >= 0) { lengths[nodes[nd].sym] = d; if (d > maxLen) maxLen = d; }
    else {
      if (nodes[nd].left >= 0) { depth[nodes[nd].left] = d + 1; stack.push(nodes[nd].left); }
      if (nodes[nd].right >= 0) { depth[nodes[nd].right] = d + 1; stack.push(nodes[nd].right); }
    }
  }
  if (maxLen <= maxBits) return lengths;
  // Overflow fix: cap lengths at maxBits when counting, then rebalance by Kraft
  // excess. Each move (one code from level `bits` down, two codes up to `bits+1`,
  // one code off maxBits) reduces the Kraft sum by exactly 2^-maxBits, so
  // repeating it `excess` times makes the code complete (Kraft == 1).
  const blCount = new Int32Array(maxBits + 1);
  for (let i = 0; i < n; i++) {
    if (lengths[i] > 0) {
      if (lengths[i] > maxBits) blCount[maxBits]++;
      else blCount[lengths[i]]++;
    }
  }
  let kraftNum = 0; // Kraft sum in units of 2^-maxBits; complete code == 2^maxBits
  for (let b = 1; b <= maxBits; b++) kraftNum += blCount[b] << (maxBits - b);
  let excess = kraftNum - (1 << maxBits);
  while (excess > 0) {
    let bits = maxBits - 1;
    while (bits > 0 && blCount[bits] === 0) bits--;
    if (bits === 0) break;
    blCount[bits]--; blCount[bits + 1] += 2; blCount[maxBits]--; excess -= 1;
  }
  // reassign lengths: least frequent symbols get the longest lengths
  const order = syms.slice().sort((a, b) => freqs[a] - freqs[b] || a - b);
  lengths.fill(0);
  let k = 0;
  for (let b = maxBits; b >= 1; b--) {
    for (let c = 0; c < blCount[b] && k < order.length; c++) lengths[order[k++]] = b;
  }
  return lengths;
}

function codesFromLengths(lengths) {
  const n = lengths.length;
  const codes = new Uint16Array(n);
  const blCount = new Int32Array(16);
  for (let i = 0; i < n; i++) if (lengths[i] > 0) blCount[lengths[i]]++;
  const nextCode = new Int32Array(16);
  let code = 0;
  for (let b = 1; b <= 15; b++) { code = (code + blCount[b - 1]) << 1; nextCode[b] = code; }
  for (let i = 0; i < n; i++) {
    const l = lengths[i];
    if (l > 0) codes[i] = nextCode[l]++;
  }
  return codes;
}

// reverse bits for Huffman code output (DEFLATE writes codes MSB-first within the code)
function reverseBits(code, len) {
  let r = 0;
  for (let i = 0; i < len; i++) { r = (r << 1) | (code & 1); code >>>= 1; }
  return r;
}

// ---------- bit writer ----------
class BitWriter {
  constructor(capacity) {
    this.buf = new Uint8Array(capacity);
    this.pos = 0;
    this.acc = 0;
    this.nbits = 0;
  }
  writeBits(value, len) {
    this.acc |= (value & ((1 << len) - 1)) << this.nbits;
    this.nbits += len;
    while (this.nbits >= 8) {
      this.buf[this.pos++] = this.acc & 0xff;
      this.acc >>>= 8;
      this.nbits -= 8;
    }
  }
  writeCode(code, len) { // code given MSB-first; emit reversed (LSB-first per DEFLATE)
    this.writeBits(reverseBits(code, len), len);
  }
  align() {
    if (this.nbits > 0) { this.buf[this.pos++] = this.acc & 0xff; this.acc = 0; this.nbits = 0; }
  }
  result() { return this.buf.subarray(0, this.pos); }
}

// ---------- match finder (hash chains) ----------
const HASH_BITS = 15;
const HASH_SIZE = 1 << HASH_BITS;
const HASH_MASK = HASH_SIZE - 1;
const MIN_MATCH = 3;
const MAX_MATCH = 258;
const WINDOW = 32768;

class Matcher {
  constructor(data) {
    this.data = data;
    this.dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    this.head = new Int32Array(HASH_SIZE).fill(-1);
    this.prev = new Int32Array(data.length).fill(-1);
    this.n = data.length;
  }
  hashAt(i) {
    const d = this.data;
    const h = (d[i] * 65536 + d[i + 1] * 256 + d[i + 2]) | 0;
    return (Math.imul(h, 2654435761) >>> (32 - HASH_BITS)) & HASH_MASK;
  }
  insert(i) {
    if (i > this.n - MIN_MATCH) return;
    const h = this.hashAt(i);
    this.prev[i] = this.head[h];
    this.head[h] = i;
  }
  // match length between pos and cand, capped at maxLen, using 4-byte compares
  matchLen(pos, cand, maxLen) {
    const d = this.data, dv = this.dv;
    let len = 0;
    while (len + 4 <= maxLen) {
      if (dv.getUint32(pos + len, true) !== dv.getUint32(cand + len, true)) break;
      len += 4;
    }
    while (len < maxLen && d[pos + len] === d[cand + len]) len++;
    return len;
  }
  // longest match at pos; returns [len, dist, nearLen, nearDist]. minLen: only interested in matches > minLen.
  // inserted: true if pos was just inserted into the table (chain starts at prev[pos], skipping self);
  // false if pos is not in the table yet (chain starts at head[hash]).
  // near = best match with dist <= 4096; tracked alongside the overall best.
  longest(pos, maxLen, maxChain, minLen, inserted, nice = 128) {
    const d = this.data, n = this.n;
    if (pos > n - MIN_MATCH) return [0, 0, 0, 0];
    const limit = Math.max(0, pos - WINDOW);
    let bestLen = minLen, bestDist = 0;
    let nearLen = minLen, nearDist = 0;
    let cand = inserted ? this.prev[pos] : this.head[this.hashAt(pos)];
    let chain = 0;
    let postNice = 0;
    // quick reject uses nearLen (the smaller threshold): a candidate that cannot beat
    // nearLen improves neither tracker.
    while (cand >= limit && chain < maxChain) {
      chain++;
      const dist = pos - cand;
      if (d[cand + nearLen] !== d[pos + nearLen]) { cand = this.prev[cand]; continue; }
      // A far candidate that cannot beat bestLen is useless for both trackers
      // (it can never become the near match either). Skip its matchLen call, but
      // still run the nice-break check exactly as the original would, so the walk
      // breaks at the same point and the result is bit-identical (verified).
      if (dist > 4096 && d[cand + bestLen] !== d[pos + bestLen]) {
        if (bestLen >= nice) {
          if (nearLen >= 8) break;
          if (++postNice > 128) break;
        }
        cand = this.prev[cand]; continue;
      }
      const len = this.matchLen(pos, cand, maxLen);
      if (len > bestLen) {
        bestLen = len; bestDist = dist;
        if (len >= maxLen) break;
      }
      if (dist <= 4096 && len > nearLen) {
        nearLen = len; nearDist = dist;
      }
      if (bestLen >= nice) {
        if (nearLen >= 8) break; // good enough overall + near
        if (++postNice > 128) break; // bounded extra search for a near match
      }
      cand = this.prev[cand];
    }
    return [bestLen, bestDist, nearLen, nearDist];
  }
}

// ---------- lazy parse ----------
function lazyParse(data, maxChain, opts = {}) {
  const n = data.length;
  const m = new Matcher(data);
  const syms = [];   // literal byte (0..255) or length-code symbol (257..285)
  const lens = [];   // literal value or match length
  const dists = [];  // 0 for literal, else distance
  const litFreq = new Int32Array(288);
  const distFreq = new Int32Array(30);
  let i = 0;
  const GOOD = opts.good ?? 258;
  const NICE = opts.nice ?? 258;
  while (i < n) {
    m.insert(i);
    if (i > n - MIN_MATCH) {
      for (; i < n; i++) { syms.push(data[i]); lens.push(data[i]); dists.push(0); litFreq[data[i]]++; }
      break;
    }
    const maxLen = Math.min(MAX_MATCH, n - i);
    const chain = maxChain;
    const [len, dist] = m.longest(i, maxLen, chain, 2, true, NICE);
    if (len >= MIN_MATCH) {
      let take = true;
      if (len < GOOD) {
        // lazy: is there a longer match at i+1? (i+1 not inserted yet)
        const [len2] = m.longest(i + 1, Math.min(MAX_MATCH, n - i - 1), chain, len, false, NICE);
        if (len2 > len) take = false;
      }
      if (take) {
        const lc = lenCode(len);
        syms.push(257 + lc); lens.push(len); dists.push(dist);
        litFreq[257 + lc]++; distFreq[distCode(dist)]++;
        // insert the skipped positions
        for (let k = 1; k < len; k++) m.insert(i + k);
        i += len;
        continue;
      }
    }
    syms.push(data[i]); lens.push(data[i]); dists.push(0); litFreq[data[i]]++;
    i++;
  }
  // end-of-block symbol
  syms.push(256); lens.push(256); dists.push(0); litFreq[256]++;
  return { syms, lens, dists, litFreq, distFreq };
}

// ---------- emit one block ----------
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function emitDynamicBlock(w, syms, lens, dists, litFreq, distFreq, isFinal) {
  const litLen = huffmanLengths(litFreq, 15);
  const distLen = huffmanLengths(distFreq, 15);
  const litCodes = codesFromLengths(litLen);
  const distCodes = codesFromLengths(distLen);
  // trim HLIT/HDIST
  let hlit = 288;
  while (hlit > 257 && litLen[hlit - 1] === 0) hlit--;
  let hdist = 30;
  while (hdist > 1 && distLen[hdist - 1] === 0) hdist--;
  // build code-length sequence
  const seq = [];
  for (let i = 0; i < hlit; i++) seq.push(litLen[i]);
  for (let i = 0; i < hdist; i++) seq.push(distLen[i]);
  // RLE the sequence
  const clSyms = [];
  const clFreq = new Int32Array(19);
  let k = 0;
  while (k < seq.length) {
    const v = seq[k];
    if (v === 0) {
      let run = 0;
      while (k + run < seq.length && seq[k + run] === 0 && run < 138) run++;
      if (run >= 11) { clSyms.push(18); clSyms.push(run - 11); clFreq[18]++; k += run; }
      else if (run >= 3) { clSyms.push(17); clSyms.push(run - 3); clFreq[17]++; k += run; }
      else { for (let j = 0; j < run; j++) { clSyms.push(0); clFreq[0]++; } k += run; }
    } else {
      clSyms.push(v); clFreq[v]++;
      let run = 0;
      while (k + 1 + run < seq.length && seq[k + 1 + run] === v && run < 5) run++;
      if (run >= 3) { clSyms.push(16); clSyms.push(run - 3); clFreq[16]++; k += 1 + run; }
      else k++;
    }
  }
  const clLen = huffmanLengths(clFreq, 7);
  const clCode = codesFromLengths(clLen);
  let hclen = 19;
  while (hclen > 4 && clLen[CL_ORDER[hclen - 1]] === 0) hclen--;
  w.writeBits(isFinal ? 1 : 0, 1);
  w.writeBits(2, 2); // dynamic
  w.writeBits(hlit - 257, 5);
  w.writeBits(hdist - 1, 5);
  w.writeBits(hclen - 4, 4);
  for (let i = 0; i < hclen; i++) w.writeBits(clLen[CL_ORDER[i]], 3);
  // emit the RLE sequence
  let p = 0;
  while (p < clSyms.length) {
    const s = clSyms[p++];
    w.writeCode(clCode[s], clLen[s]);
    if (s === 16) w.writeBits(clSyms[p++], 2);
    else if (s === 17) w.writeBits(clSyms[p++], 3);
    else if (s === 18) w.writeBits(clSyms[p++], 7);
  }
  emitBody(w, syms, lens, dists, litLen, litCodes, distLen, distCodes);
}

function emitFixedBlock(w, syms, lens, dists, isFinal) {
  w.writeBits(isFinal ? 1 : 0, 1);
  w.writeBits(1, 2); // fixed
  const litCodes = codesFromLengths(FIXED_LIT_LEN);
  const distCodes = codesFromLengths(FIXED_DIST_LEN);
  emitBody(w, syms, lens, dists, FIXED_LIT_LEN, litCodes, FIXED_DIST_LEN, distCodes);
}

function emitBody(w, syms, lens, dists, litLen, litCodes, distLen, distCodes) {
  for (let t = 0; t < syms.length; t++) {
    const s = syms[t];
    if (s < 256) {
      w.writeCode(litCodes[s], litLen[s]);
    } else if (s === 256) {
      w.writeCode(litCodes[256], litLen[256]);
    } else {
      const lc = s - 257;
      w.writeCode(litCodes[s], litLen[s]);
      const len = lens[t];
      const extra = len - LEN_BASE[lc];
      if (LEN_EXTRA[lc] > 0) w.writeBits(extra, LEN_EXTRA[lc]);
      const dc = distCode(dists[t]);
      w.writeCode(distCodes[dc], distLen[dc]);
      const dextra = dists[t] - DIST_BASE[dc];
      if (DIST_EXTRA[dc] > 0) w.writeBits(dextra, DIST_EXTRA[dc]);
    }
  }
}

function emitStoredBlock(w, data, isFinal) {
  w.align();
  const n = data.length;
  let at = 0;
  let first = true;
  while (at < n || (first && n === 0)) {
    const chunk = Math.min(65535, n - at);
    const final = isFinal && at + chunk >= n;
    w.writeBits(final ? 1 : 0, 1);
    w.writeBits(0, 2);
    w.align();
    w.buf[w.pos++] = chunk & 0xff;
    w.buf[w.pos++] = (chunk >> 8) & 0xff;
    w.buf[w.pos++] = (~chunk) & 0xff;
    w.buf[w.pos++] = ((~chunk) >> 8) & 0xff;
    w.buf.set(data.subarray(at, at + chunk), w.pos);
    w.pos += chunk;
    at += chunk;
    first = false;
  }
}

// ---------- size estimation helpers ----------
function blockBitSize(syms, lens, dists, litFreq, distFreq) {
  // dynamic header estimate + body bits (approximate: use code lengths)
  const litLen = huffmanLengths(litFreq, 15);
  const distLen = huffmanLengths(distFreq, 15);
  let bits = 3 + 5 + 5 + 4 + 19 * 3; // header upper bound
  // code-length code: rough estimate 3 bits per symbol + RLE savings ignored
  bits += (288 + 30) * 2;
  for (let t = 0; t < syms.length; t++) {
    const s = syms[t];
    if (s < 257) bits += litLen[s];
    else {
      const lc = s - 257;
      bits += litLen[s] + LEN_EXTRA[lc];
      const dc = distCode(dists[t]);
      bits += distLen[dc] + DIST_EXTRA[dc];
    }
  }
  return bits;
}
function fixedBitSize(syms, lens, dists) {
  let bits = 3;
  for (let t = 0; t < syms.length; t++) {
    const s = syms[t];
    if (s < 257) bits += FIXED_LIT_LEN[s];
    else {
      const lc = s - 257;
      bits += FIXED_LIT_LEN[s] + LEN_EXTRA[lc];
      const dc = distCode(dists[t]);
      bits += FIXED_DIST_LEN[dc] + DIST_EXTRA[dc];
    }
  }
  return bits;
}


// ---------- optimal parse (DP shortest path) ----------
// Longest length in each DEFLATE length-code range (within a code, longer is always
// at least as good: same bits, more coverage). DP only tries these + the full longest length.
const BOUNDARIES = [3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 18, 22, 26, 30, 34, 42, 50, 58, 66, 82, 98, 114, 130, 162, 194, 226, 257, 258];

function computeMatches(data, maxChain, nice = 258) {
  const n = data.length;
  const m = new Matcher(data);
  const mLen = new Uint16Array(n);
  const mDist = new Uint32Array(n);
  const mLenN = new Uint16Array(n);
  const mDistN = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    m.insert(i);
    if (i > n - MIN_MATCH) break;
    const maxLen = Math.min(MAX_MATCH, n - i);
    const [len, dist, nlen, ndist] = m.longest(i, maxLen, maxChain, 2, true, nice);
    mLen[i] = len; mDist[i] = dist;
    mLenN[i] = nlen; mDistN[i] = ndist;
  }
  return { mLen, mDist, mLenN, mDistN };
}

function dpParse(data, mLen, mDist, litLen, distLen, mLenN = null, mDistN = null) {
  const n = data.length;
  // precompute match-length bit costs (length code + extra bits) for lengths 3..258
  const lenCost = new Float64Array(259);
  for (let L = 3; L <= 258; L++) {
    const lc = lenCode(L);
    lenCost[L] = litLen[257 + lc] + LEN_EXTRA[lc];
  }
  const INF = 1e18;
  const cost = new Float64Array(n + 1).fill(INF);
  const prev = new Int32Array(n + 1).fill(-1);
  const choice = new Int32Array(n + 1).fill(0);
  const choiceDist = new Int32Array(n + 1).fill(0);
  cost[0] = 0;
  for (let i = 0; i < n; i++) {
    const c = cost[i];
    if (c === INF) continue;
    const lc = c + litLen[data[i]];
    if (lc < cost[i + 1]) { cost[i + 1] = lc; prev[i + 1] = i; choice[i + 1] = 0; }
    const ml = mLen[i];
    if (ml >= 3) {
      const dist = mDist[i];
      const dc = distCode(dist);
      const dcost = distLen[dc] + DIST_EXTRA[dc];
      const base = c + dcost;
      let lastB = 0;
      for (let k = 0; k < 29; k++) {
        const b = BOUNDARIES[k];
        if (b > ml) break;
        if (b === lastB) continue;
        lastB = b;
        const mc = base + lenCost[b];
        if (mc < cost[i + b]) { cost[i + b] = mc; prev[i + b] = i; choice[i + b] = b; choiceDist[i + b] = dist; }
      }
      if (ml !== lastB) {
        const mc = base + lenCost[ml];
        if (mc < cost[i + ml]) { cost[i + ml] = mc; prev[i + ml] = i; choice[i + ml] = ml; choiceDist[i + ml] = dist; }
      }
      // second candidate: a shorter but much nearer match can beat a far longest match
      // (only worth trying when the overall match's distance is expensive)
      if (mLenN !== null && dc >= 18) {
        const nl = mLenN[i], nd = mDistN[i];
        if (nl >= 3 && nd !== dist && nd > 0) {
          const ndc = distCode(nd);
          const nbase = c + distLen[ndc] + DIST_EXTRA[ndc];
          let lastB2 = 0;
          for (let k = 0; k < 29; k++) {
            const b = BOUNDARIES[k];
            if (b > nl) break;
            if (b === lastB2) continue;
            lastB2 = b;
            const mc = nbase + lenCost[b];
            if (mc < cost[i + b]) { cost[i + b] = mc; prev[i + b] = i; choice[i + b] = b; choiceDist[i + b] = nd; }
          }
          if (nl !== lastB2) {
            const mc = nbase + lenCost[nl];
            if (mc < cost[i + nl]) { cost[i + nl] = mc; prev[i + nl] = i; choice[i + nl] = nl; choiceDist[i + nl] = nd; }
          }
        }
      }
    }
  }
  const syms = [], lens = [], dists = [];
  const litFreq = new Int32Array(288), distFreq = new Int32Array(30);
  let i = n;
  const toks = [];
  while (i > 0) {
    const p = prev[i];
    const ch = choice[i];
    if (ch === 0) toks.push(data[p]);
    // push (dist, -len): the global reverse below turns it into (-len, dist)
    else toks.push(choiceDist[i], -ch);
    i = p;
  }
  toks.reverse();
  for (let t = 0; t < toks.length; t++) {
    const v = toks[t];
    if (v >= 0) { syms.push(v); lens.push(v); dists.push(0); litFreq[v]++; }
    else {
      const len = -v, dist = toks[++t];
      const lc = lenCode(len);
      syms.push(257 + lc); lens.push(len); dists.push(dist);
      litFreq[257 + lc]++; distFreq[distCode(dist)]++;
    }
  }
  syms.push(256); lens.push(256); dists.push(0); litFreq[256]++;
  return { syms, lens, dists, litFreq, distFreq, cost: cost[n] };
}

// Full DP parse with Huffman-cost iteration. Returns the same shape as lazyParse.
function bodyBits(parse, litLen, distLen) {
  let bits = 0;
  const { syms, lens, dists } = parse;
  for (let t = 0; t < syms.length; t++) {
    const s = syms[t];
    if (s < 257) bits += litLen[s];
    else {
      const lc = s - 257;
      bits += litLen[s] + LEN_EXTRA[lc];
      const dc = distCode(dists[t]);
      bits += distLen[dc] + DIST_EXTRA[dc];
    }
  }
  return bits;
}
function dpParseFull(data, maxChain, iterations, nice) {
  const { mLen, mDist, mLenN, mDistN } = computeMatches(data, maxChain, nice ?? 258);
  let litLen = FIXED_LIT_LEN, distLen = FIXED_DIST_LEN;
  let parse = null, bestParse = null, bestCost = Infinity;
  for (let it = 0; it < iterations; it++) {
    parse = dpParse(data, mLen, mDist, litLen, distLen, mLenN, mDistN);
    const nl = huffmanLengths(parse.litFreq, 15);
    const nd = huffmanLengths(parse.distFreq, 15);
    const self = bodyBits(parse, nl, nd);
    if (self < bestCost) { bestCost = self; bestParse = parse; }
    litLen = nl; distLen = nd;
  }
  return bestParse;
}

// ---------- main entry: deflate a whole stream ----------
// opts: { maxChain=1024, blockSize=0 (0 = single block) }
function deflateLite(data, opts = {}) {
  const maxChain = opts.maxChain ?? 4096;
  const blockSize = opts.blockSize ?? 131072;
  const force = opts.force ?? null;
  const n = data.length;
  if (n === 0) {
    const w = new BitWriter(16);
    w.writeBits(1, 1); w.writeBits(1, 2);
    w.writeCode(codesFromLengths(FIXED_LIT_LEN)[256], FIXED_LIT_LEN[256]);
    w.align();
    return zlibWrap(w.result(), data);
  }
  const parseMode = opts.parse ?? 'lazy';
  const parsed = parseMode === 'dp'
    ? dpParseFull(data, maxChain, opts.dpIter ?? 2, opts.nice)
    : lazyParse(data, maxChain, opts);
  const { syms, lens, dists, litFreq, distFreq } = parsed;
  // split into blocks at token boundaries
  const blocks = [];
  if (blockSize > 0) {
    const tokLen = (t) => syms[t] === 256 ? 0 : (syms[t] < 257 ? 1 : lens[t]);
    let inputOff = 0;
    let cur = { syms: [], lens: [], dists: [], litFreq: new Int32Array(288), distFreq: new Int32Array(30), inputLen: 0, _start: 0 };
    const pushTok = (t) => {
      cur.syms.push(syms[t]); cur.lens.push(lens[t]); cur.dists.push(dists[t]);
      if (syms[t] < 257) cur.litFreq[syms[t]]++;
      else { cur.litFreq[syms[t]]++; cur.distFreq[distCode(dists[t])]++; }
      cur.inputLen += tokLen(t);
    };
    for (let t = 0; t < syms.length; t++) {
      if (cur.inputLen > 0 && cur.inputLen + tokLen(t) > blockSize) {
        // every DEFLATE block needs its own end-of-block symbol (256)
        cur.syms.push(256); cur.lens.push(256); cur.dists.push(0); cur.litFreq[256]++;
        blocks.push(cur);
        inputOff += cur.inputLen;
        cur = { syms: [], lens: [], dists: [], litFreq: new Int32Array(288), distFreq: new Int32Array(30), inputLen: 0, _start: inputOff };
      }
      pushTok(t);
    }
    if (cur.syms.length > 0) blocks.push(cur);
    // ensure the end-of-block token is in the last block (it is, syms includes 256 at end)
  } else {
    blocks.push({ syms, lens, dists, litFreq, distFreq, inputLen: n, _start: 0 });
  }
  // capacity estimate: worst case stored + overhead
  const cap = n + blocks.length * 600 + 1024;
  const w = new BitWriter(cap);
  for (let b = 0; b < blocks.length; b++) {
    const blk = blocks[b];
    const isFinal = b === blocks.length - 1;
    const dynBits = blockBitSize(blk.syms, blk.lens, blk.dists, blk.litFreq, blk.distFreq);
    const fixBits = fixedBitSize(blk.syms, blk.lens, blk.dists);
    const storedBytes = Math.ceil(blk.inputLen / 65535) * 5 + blk.inputLen;
    const dynBytes = Math.ceil(dynBits / 8);
    const fixBytes = Math.ceil(fixBits / 8);
    if (force === 'fixed') { emitFixedBlock(w, blk.syms, blk.lens, blk.dists, isFinal); continue; }
    if (force === 'dynamic') { emitDynamicBlock(w, blk.syms, blk.lens, blk.dists, blk.litFreq, blk.distFreq, isFinal); continue; }
    if (force === 'stored') { emitStoredBlockRange(w, data, blk, isFinal); continue; }
    if (storedBytes <= dynBytes && storedBytes <= fixBytes) {
      // stored block needs the raw bytes: reconstruct from the parse is not possible; use slice of input
      // we stored inputLen per block; track the input offset
      // (handled below via blockInput ranges)
      emitStoredBlockRange(w, data, blk, isFinal);
    } else if (fixBytes <= dynBytes) {
      emitFixedBlock(w, blk.syms, blk.lens, blk.dists, isFinal);
    } else {
      emitDynamicBlock(w, blk.syms, blk.lens, blk.dists, blk.litFreq, blk.distFreq, isFinal);
    }
  }
  w.align();
  return zlibWrap(w.result(), data);
}

// stored blocks need raw input ranges; compute them from block input lengths
let _blockOffsets = null;
function emitStoredBlockRange(w, data, blk, isFinal) {
  // blk has _start set by caller when blockSize splitting is used
  const start = blk._start ?? 0;
  const bytes = data.subarray(start, start + blk.inputLen);
  emitStoredBlock(w, bytes, isFinal);
}

function adler32(data) {
  let a = 1, b = 0;
  const MOD = 65521;
  let i = 0;
  const n = data.length;
  while (i < n) {
    const chunk = Math.min(n - i, 5552);
    for (let k = 0; k < chunk; k++) { a += data[i++]; b += a; }
    a %= MOD; b %= MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function zlibWrap(deflateBytes, data) {
  const out = new Uint8Array(deflateBytes.length + 6);
  out[0] = 0x78; out[1] = 0xda;
  out.set(deflateBytes, 2);
  const ad = adler32(data);
  out[out.length - 4] = (ad >>> 24) & 0xff;
  out[out.length - 3] = (ad >>> 16) & 0xff;
  out[out.length - 2] = (ad >>> 8) & 0xff;
  out[out.length - 1] = ad & 0xff;
  return out;
}




// ---------- v2 encode: level-6 selection, then lazy + DP optimal parse, keep the smaller ----------
const chunkBytes = (form) => (form.plte === null ? 0 : 12 + form.plte.length) + (form.trns === null ? 0 : 12 + form.trns.length);
function pngOfForm(width, height, form, idat) {
  const chunks = [['IHDR', ihdrOf(width, height, form.colourType)]];
  if (form.plte !== null) chunks.push(['PLTE', form.plte]);
  if (form.trns !== null) chunks.push(['tRNS', form.trns]);
  chunks.push(['IDAT', idat]);
  chunks.push(['IEND', new Uint8Array(0)]);
  return pngOf(chunks);
}
// v6: small (single-byte-per-pixel) data gets the deepest match search (nice 258):
// its matcher is cheap (922,320 bytes) and longer matches pay off most there
// (practice: +3,027 over nice 160 on those images, i005 -406B, i008 -232B, i001 -81B,
// i004 ~unchanged). Larger data keeps nice 160: nice 192 there gains only ~+700
// for ~+3s and is content-dependent, not worth the wall budget.
function encode(rgba, width, height) {
  const cands = [];
  for (const form of formsOf(rgba)) {
    const chunks = chunkBytes(form);
    for (const choice of form.filters) {
      const data = filtered(form.samples, width, height, form.bpp, choice);
      const zlib = deflateSync(data, { level: 6, memLevel: 9, strategy: constants.Z_DEFAULT_STRATEGY });
      cands.push({ form, bytes: zlib.length + chunks, data });
    }
  }
  cands.sort((a, b) => a.bytes - b.bytes);
  const best = cands[0];
  const dpOpts = { parse: 'dp', dpIter: 4, maxChain: 1024, nice: best.data.length <= 1200000 ? 258 : 160, blockSize: 262144 };
  return pngOfForm(width, height, best.form, deflateLite(best.data, dpOpts));
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const image = decodePng(new Uint8Array(readFileSync(join(I, id, 'image.png'))));
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'image.png'), encode(image.rgba, image.width, image.height));
}
