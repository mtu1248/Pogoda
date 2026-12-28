// Minimalny dekoder GIF: pierwsza klatka -> { width, height, data RGBA }. Bez zależności, dla map oblodzenia IMGW.
export function decodeGif(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf), u16 = i => b[i] | b[i + 1] << 8;
  if (String.fromCharCode(...b.slice(0, 3)) !== 'GIF') throw new Error('to nie jest GIF');
  const width = u16(6), height = u16(8), table = (at, n) => b.subarray(at, at + 3 * n);
  let p = 13, colors = null, clear = -1;
  if (b[10] & 0x80) { const n = 2 << (b[10] & 7); colors = table(p, n); p += 3 * n; }
  const data = new Uint8ClampedArray(width * height * 4);
  while (p < b.length) {
    const kind = b[p++];
    if (kind === 0x21) { if (b[p] === 0xF9 && b[p + 2] & 1) clear = b[p + 5]; p++; while (b[p]) p += b[p] + 1; p++; continue; }
    if (kind !== 0x2C) break;
    const x0 = u16(p), y0 = u16(p + 2), w = u16(p + 4), h = u16(p + 6), flags = b[p + 8]; p += 9;
    if (flags & 0x80) { const n = 2 << (flags & 7); colors = table(p, n); p += 3 * n; }
    const min = b[p++], parts = []; while (b[p]) { parts.push(b.subarray(p + 1, p + 1 + b[p])); p += b[p] + 1; }
    const px = lzw(Buffer.concat(parts), min, w * h);
    const rows = flags & 0x40 ? [[0, 8], [4, 8], [2, 4], [1, 2]].flatMap(([s, d]) => Array.from({ length: Math.max(0, Math.ceil((h - s) / d)) }, (_, i) => s + i * d)) : null;
    for (let i = 0; i < w * h; i++) {
      const row = Math.floor(i / w), x = x0 + i % w, y = y0 + (rows ? rows[row] : row), c = px[i];
      if (c === clear || x >= width || y >= height) continue;
      const k = 4 * (y * width + x); data[k] = colors[3 * c]; data[k + 1] = colors[3 * c + 1]; data[k + 2] = colors[3 * c + 2]; data[k + 3] = 255;
    }
    return { width, height, data };
  }
  throw new Error('GIF bez obrazu');
}

function lzw(src, min, total) {
  const CLEAR = 1 << min, END = CLEAR + 1, prev = new Int16Array(4096), last = new Uint8Array(4096), out = new Uint8Array(total), stack = [];
  for (let i = 0; i < CLEAR; i++) last[i] = i;
  let size = min + 1, next = END + 1, old = -1, first = 0, bits = 0, n = 0, at = 0;
  for (const byte of src) {
    bits |= byte << n; n += 8;
    while (n >= size) {
      const code = bits & (1 << size) - 1; bits >>>= size; n -= size;
      if (code === CLEAR) { size = min + 1; next = END + 1; old = -1; continue; }
      if (code === END || at >= total) return done();
      let c = code;
      if (old < 0) { out[at++] = first = code; old = code; continue; }
      if (code >= next) { if (code > next) throw new Error('uszkodzony GIF'); stack.push(first); c = old; }
      while (c >= CLEAR) { stack.push(last[c]); c = prev[c]; }
      stack.push(first = c); while (stack.length && at < total) out[at++] = stack.pop(); stack.length = 0;
      if (next < 4096) { prev[next] = old; last[next++] = first; if (next === 1 << size && size < 12) size++; }
      old = code;
    }
  }
  return done();
  function done() { if (at < total) throw new Error('niepełny GIF'); return out; }
}
