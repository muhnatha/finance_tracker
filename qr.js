// Draws a link as a QR code. Only what that needs: bytes, error correction level L,
// versions 1 to 6 (up to 134 characters) and always mask 0.
(function (root) {
  'use strict';
  // For each version: blocks, data bytes per block, correction bytes per block.
  const SIZES = [null, [1, 19, 7], [1, 34, 10], [1, 55, 15], [1, 80, 20], [1, 108, 26], [2, 68, 18]];
  const FORMAT = 0b111011111000100; // level L, mask 0

  const EXP = [], LOG = [];
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x > 255) x ^= 0x11d; }
  const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

  function correction(data, n) {
    let gen = [1];
    for (let i = 0; i < n; i++) {
      const next = Array(gen.length + 1).fill(0);
      gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= mul(g, EXP[i]); });
      gen = next;
    }
    const rest = [...data, ...Array(n).fill(0)];
    for (let i = 0; i < data.length; i++) { const f = rest[i]; gen.forEach((g, j) => { rest[i + j] ^= mul(g, f); }); }
    return rest.slice(data.length);
  }

  // Rows of true (dark) and false.
  function qr(text) {
    const bytes = [...new TextEncoder().encode(text)];
    const version = SIZES.findIndex(s => s && s[0] * s[1] >= bytes.length + 2);
    if (version < 0) throw new Error('Too long for this QR code');
    const [blocks, size, ec] = SIZES[version], n = version * 4 + 17;

    const bits = [4, ...[bytes.length >> 4, bytes.length & 15], ...bytes.flatMap(b => [b >> 4, b & 15]), 0]; // in fours
    const data = [];
    for (let i = 0; i < bits.length; i += 2) data.push((bits[i] << 4) | bits[i + 1]);
    for (let pad = 0xec; data.length < blocks * size; pad ^= 0xec ^ 0x11) data.push(pad);
    const parts = Array.from({ length: blocks }, (_, i) => data.slice(i * size, (i + 1) * size));
    const checks = parts.map(p => correction(p, ec));
    const stream = [];
    for (let i = 0; i < size; i++) for (const p of parts) stream.push(p[i]);
    for (let i = 0; i < ec; i++) for (const c of checks) stream.push(c[i]);

    const grid = Array.from({ length: n }, () => Array(n).fill(null));
    const set = (r, c, v) => { if (r >= 0 && c >= 0 && r < n && c < n) grid[r][c] = !!v; };
    for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
      for (let r = -1; r < 8; r++) for (let c = -1; c < 8; c++) {
        const d = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        set(r0 + r, c0 + c, d !== 2 && d !== 4);
      }
    }
    if (version > 1) for (let r = -2; r < 3; r++) for (let c = -2; c < 3; c++) set(n - 7 + r, n - 7 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
    for (let i = 8; i < n - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    for (let i = 0; i < 15; i++) {
      const bit = (FORMAT >> i) & 1;
      if (i < 6) set(i, 8, bit); else if (i < 8) set(i + 1, 8, bit); else set(n - 15 + i, 8, bit);
      if (i < 8) set(8, n - 1 - i, bit); else if (i < 9) set(8, 7, bit); else set(8, 14 - i, bit);
    }
    set(n - 8, 8, true);

    let at = 0;
    for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
      if (right === 6) right--;
      for (let i = 0; i < n; i++) for (const c of [right, right - 1]) {
        const r = up ? n - 1 - i : i;
        if (grid[r][c] !== null) continue;
        const bit = at < stream.length * 8 ? (stream[at >> 3] >> (7 - (at & 7))) & 1 : 0;
        at++;
        grid[r][c] = !!(bit ^ ((r + c) % 2 === 0));
      }
    }
    return grid;
  }

  function svg(text) {
    const g = qr(text), n = g.length + 8;
    const path = g.map((row, r) => row.map((on, c) => (on ? `M${c + 4} ${r + 4}h1v1h-1z` : '')).join('')).join('');
    return `<svg class="qr" viewBox="0 0 ${n} ${n}" role="img" aria-label="QR code" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path fill="#000" d="${path}"/></svg>`;
  }

  const api = { qr, svg };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.QR = api;
})(globalThis);
