/* 二维码：邀请码的显示和识别，全部在手机上完成。
   只用字节模式和 M 级纠错（盖掉约 15% 也能恢复，中间才放得下爪爪），版本 1–20（最多 666 字节）；识别时也只认这一种，别的二维码当作没看到 */
const QR = (() => {
  const EC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26], NB = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];
  const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = x << 1 ^ (x & 128 ? 0x11d : 0); }
  const mul = (a, b) => a && b ? EXP[LOG[a] + LOG[b]] : 0, inv = a => EXP[255 - LOG[a]];
  const bch = (v, g, n) => { let r = v << n; const top = 31 - Math.clz32(g); for (let i = 31 - Math.clz32(r); r && i >= top; i = 31 - Math.clz32(r)) r ^= g << i - top; return v << n | r; };
  const FMT = [...Array(8)].map((_, m) => bch(m, 0x537, 10) ^ 0x5412); // M 级是 00
  const MASK = [(y, x) => (y + x) % 2, y => y % 2, (y, x) => x % 3, (y, x) => (y + x) % 3, (y, x) => ((y >> 1) + (x / 3 | 0)) % 2, (y, x) => y * x % 2 + y * x % 3, (y, x) => (y * x % 2 + y * x % 3) % 2, (y, x) => ((y + x) % 2 + y * x % 3) % 2];
  const aligns = v => { if (v == 1) return []; const n = (v / 7 | 0) + 2, step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2, r = [6]; for (let p = v * 4 + 10; r.length < n; p -= step) r.splice(1, 0, p); return r; };
  const FPOS = n => [[...Array(15)].map((_, i) => i < 6 ? [i, 8] : i < 8 ? [i + 1, 8] : i == 8 ? [8, 7] : [8, 14 - i]), [...Array(15)].map((_, i) => i < 8 ? [8, n - 1 - i] : [n - 15 + i, 8])];

  /* 固定图案。fn 标出不放数据的格子 */
  const cache = {};
  const base = v => cache[v] ||= (() => {
    const n = v * 4 + 17, m = new Uint8Array(n * n), fn = new Uint8Array(n * n), set = (y, x, b) => { if (y >= 0 && x >= 0 && y < n && x < n) { m[y * n + x] = b ? 1 : 0; fn[y * n + x] = 1; } };
    for (let i = 0; i < n; i++) { set(6, i, i % 2 == 0); set(i, 6, i % 2 == 0); }
    for (const [cy, cx] of [[3, 3], [3, n - 4], [n - 4, 3]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(y), Math.abs(x)); set(cy + y, cx + x, d != 2 && d != 4); }
    const a = aligns(v), e = a.length - 1;
    a.forEach((cy, i) => a.forEach((cx, j) => { if (i == 0 && j == 0 || i == 0 && j == e || i == e && j == 0) return; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cy + y, cx + x, Math.max(Math.abs(y), Math.abs(x)) != 1); }));
    for (const l of FPOS(n)) for (const [y, x] of l) set(y, x, 0);
    set(n - 8, 8, 1);
    if (v > 6) { const b = bch(v, 0x1f25, 12); for (let i = 0; i < 18; i++) { const r = i / 3 | 0, c = n - 11 + i % 3; set(r, c, b >> i & 1); set(c, r, b >> i & 1); } }
    const path = []; for (let r = n - 1, up = true; r > 0; r -= 2, up = !up) { if (r == 6) r = 5; for (let k = 0; k < n; k++) { const y = up ? n - 1 - k : k; for (const x of [r, r - 1]) if (!fn[y * n + x]) path.push(y * n + x); } }
    const total = path.length >> 3, nb = NB[v], short = nb - total % nb, len = (total / nb | 0) - EC[v];
    return { n, m, fn, path, total, ec: EC[v], data: total - nb * EC[v], blocks: [...Array(nb)].map((_, i) => len + (i >= short ? 1 : 0)) };
  })();
  /* 交错排列的顺序：第 k 个码字属于哪一块的第几个 */
  const order = q => { const r = [], mx = Math.max(...q.blocks); for (let i = 0; i < mx; i++) q.blocks.forEach((l, b) => { if (i < l) r.push([b, i]); }); for (let i = 0; i < q.ec; i++) q.blocks.forEach((l, b) => r.push([b, l + i])); return r; };

  function encode(text) {
    const d = new TextEncoder().encode(text); let v = 1; while (v <= 20 && base(v).data * 8 < 4 + (v < 10 ? 8 : 16) + d.length * 8) v++; if (v > 20) return null;
    const q = base(v), n = q.n, bits = [], push = (x, l) => { for (let i = l - 1; i >= 0; i--) bits.push(x >> i & 1); };
    push(4, 4); push(d.length, v < 10 ? 8 : 16); d.forEach(x => push(x, 8)); push(0, Math.min(4, q.data * 8 - bits.length)); while (bits.length % 8) bits.push(0);
    const cw = []; for (let i = 0; i < bits.length; i += 8) cw.push(parseInt(bits.slice(i, i + 8).join(''), 2)); for (let p = 0xec; cw.length < q.data; p ^= 0xfd) cw.push(p);
    let g = [1]; for (let i = 0; i < q.ec; i++) { const h = [...g, 0]; for (let j = 0; j < g.length; j++) h[j + 1] ^= mul(g[j], EXP[i]); g = h; }
    let at = 0; const bl = q.blocks.map(l => { const b = cw.slice(at, at += l), r = [...b, ...Array(q.ec).fill(0)]; for (let i = 0; i < l; i++) { const c = r[i]; if (c) for (let j = 1; j < g.length; j++) r[i + j] ^= mul(g[j], c); } return [...b, ...r.slice(l)]; });
    const out = order(q).map(([b, i]) => bl[b][i]); let best = null, low = Infinity;
    for (let k = 0; k < 8; k++) {
      const m = q.m.slice(); q.path.forEach((p, i) => { m[p] = (i >> 3 < q.total ? out[i >> 3] >> 7 - (i & 7) & 1 : 0) ^ (MASK[k](p / n | 0, p % n) == 0 ? 1 : 0); });
      for (const l of FPOS(n)) l.forEach(([y, x], i) => { m[y * n + x] = FMT[k] >> i & 1; }); m[(n - 8) * n + 8] = 1;
      const s = score(m, n); if (s < low) { low = s; best = m; }
    }
    return { n, m: best };
  }
  function score(m, n) {
    let s = 0, dark = 0;
    for (const f of [(a, b) => m[a * n + b], (a, b) => m[b * n + a]]) for (let a = 0; a < n; a++) { let run = 0, last = -1, h = 0; for (let b = 0; b < n; b++) { const c = f(a, b); if (c == last) { if (++run == 5) s += 3; else if (run > 5) s++; } else { run = 1; last = c; } h = (h << 1 | c) & 2047; if (b > 9 && (h == 0b10111010000 || h == 0b00001011101)) s += 40; } }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const c = m[y * n + x]; dark += c; if (y && x && c == m[y * n + x - 1] && c == m[(y - 1) * n + x] && c == m[(y - 1) * n + x - 1]) s += 3; }
    return s + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
  }
  /* 画成 SVG，四周留 4 格白边；深色模式下也保持白底黑格，不然有的相机不认 */
  function svg(text, pic) {
    const q = encode(text); if (!q) return ''; let d = '';
    for (let y = 0; y < q.n; y++) for (let x = 0, w; x < q.n; x += w || 1) { w = 0; while (x + w < q.n && q.m[y * q.n + x + w]) w++; if (w) d += `M${x + 4} ${y + 4}h${w}v1h-${w}z`; }
    return `<svg viewBox="0 0 ${q.n + 8} ${q.n + 8}" shape-rendering="crispEdges" role="img" aria-label="邀请二维码"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/>${pic ? `<circle cx="${q.n / 2 + 4}" cy="${q.n / 2 + 4}" r="${q.n * .115}" fill="#fff"/><image href="${pic}" x="${q.n * .4 + 4}" y="${q.n * .4 + 4}" width="${q.n * .2}" height="${q.n * .2}"/>` : ''}</svg>`;
  }

  /* ---------- 识别 ---------- */
  /* 纠错：改不回来就返回 null */
  function fix(c, ec) {
    const n = c.length, S = []; let bad = false; for (let i = 0; i < ec; i++) { let s = 0; for (const x of c) s = mul(s, EXP[i]) ^ x; S.push(s); if (s) bad = true; } if (!bad) return c;
    let C = [1], B = [1], L = 0, m = 1, b = 1;
    for (let i = 0; i < ec; i++) { let d = S[i]; for (let j = 1; j <= L; j++) d ^= mul(C[j] || 0, S[i - j]); if (!d) { m++; continue; } const T = C.slice(), k = mul(d, inv(b)); for (let j = 0; j < B.length; j++) C[j + m] = (C[j + m] || 0) ^ mul(k, B[j]); if (2 * L <= i) { L = i + 1 - L; B = T; b = d; m = 1; } else m++; }
    if (L * 2 > ec) return null; const O = []; for (let i = 0; i < ec; i++) { let s = 0; for (let j = 0; j <= Math.min(i, L); j++) s ^= mul(C[j] || 0, S[i - j]); O.push(s); }
    const r = c.slice(); let found = 0;
    for (let p = 0; p < n; p++) { const X = EXP[p % 255], Xi = inv(X); let v = 0; for (let j = L; j >= 0; j--) v = mul(v, Xi) ^ (C[j] || 0); if (v) continue; found++; let num = 0, den = 0; for (let j = ec - 1; j >= 0; j--) num = mul(num, Xi) ^ O[j]; for (let j = 1, w = 1; j <= L; j += 2) { den ^= mul(C[j] || 0, w); w = mul(w, mul(Xi, Xi)); } if (!den) return null; r[n - 1 - p] ^= mul(X, mul(num, inv(den))); }
    if (found != L) return null; for (let i = 0; i < ec; i++) { let s = 0; for (const x of r) s = mul(s, EXP[i]) ^ x; if (s) return null; } return r;
  }
  const ones = x => { let c = 0; for (; x; x &= x - 1) c++; return c; };
  function read(m, v) {
    const q = base(v), n = q.n; let k = -1, low = 4;
    for (const l of FPOS(n)) { let f = 0; l.forEach(([y, x], i) => { f |= m[y * n + x] << i; }); FMT.forEach((z, i) => { const d = ones(z ^ f); if (d < low) { low = d; k = i; } }); } if (k < 0) return null;
    const cw = new Uint8Array(q.total); for (let i = 0; i < q.total * 8; i++) { const p = q.path[i]; cw[i >> 3] |= (m[p] ^ (MASK[k](p / n | 0, p % n) == 0 ? 1 : 0)) << 7 - (i & 7); }
    const bl = q.blocks.map(l => Array(l + q.ec).fill(0)); order(q).forEach(([b, i], j) => { bl[b][i] = cw[j]; });
    const d = []; for (let b = 0; b < bl.length; b++) { const r = fix(bl[b], q.ec); if (!r) return null; d.push(...r.slice(0, q.blocks[b])); }
    if (d[0] >> 4 != 4) return null; const h = v < 10 ? 1 : 2, len = h == 1 ? (d[0] & 15) << 4 | d[1] >> 4 : (d[0] & 15) << 12 | d[1] << 4 | d[2] >> 4; if (len > d.length - h - 1 || d[h + len] & 15) return null;
    const o = new Uint8Array(len); for (let i = 0; i < len; i++) o[i] = (d[i + h] & 15) << 4 | d[i + h + 1] >> 4; try { return new TextDecoder('utf-8', { fatal: true }).decode(o); } catch { return null; }
  }
  /* 四点透视：把码里的格子坐标换成照片上的坐标 */
  function warp(s, t) {
    const A = []; s.forEach(([x, y], i) => { const [u, v] = t[i]; A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]); });
    for (let i = 0; i < 8; i++) { let p = i; for (let j = i; j < 8; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j; [A[i], A[p]] = [A[p], A[i]]; if (Math.abs(A[i][i]) < 1e-9) return null; for (let j = 0; j < 8; j++) if (j != i) { const f = A[j][i] / A[i][i]; for (let k = i; k < 9; k++) A[j][k] -= f * A[i][k]; } }
    const h = A.map((r, i) => r[8] / r[i]); return (x, y) => { const w = h[6] * x + h[7] * y + 1; return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w]; };
  }
  /* 每个点和周围一片的平均亮度比，光照不匀也分得出黑白 */
  function binary(g, w, h) {
    const I = new Float64Array((w + 1) * (h + 1)), out = new Uint8Array(w * h), r = Math.max(8, Math.min(w, h) >> 4);
    for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; } }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1), s = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]; out[y * w + x] = g[y * w + x] < s / ((x1 - x0) * (y1 - y0)) * .94 ? 1 : 0; }
    return out;
  }
  const like = c => { const u = (c[0] + c[1] + c[2] + c[3] + c[4]) / 7; return u >= 1 && Math.abs(c[0] - u) < u * .75 && Math.abs(c[1] - u) < u * .75 && Math.abs(c[2] - 3 * u) < u * 1.5 && Math.abs(c[3] - u) < u * .75 && Math.abs(c[4] - u) < u * .75 ? u : 0; };
  function finders(B, w, h) {
    const cs = [], px = (x, y) => x >= 0 && y >= 0 && x < w && y < h ? B[y * w + x] : 0;
    const cross = (x, y, dx, dy, mx) => { if (!px(x, y)) return null; const c = [0, 0, 0, 0, 0]; let a = 0, b = 0, k = 0; const go = (s, i, on) => { while (Math.abs(k) < mx && px(x + dx * k, y + dy * k) == on && x + dx * k >= 0 && y + dy * k >= 0 && x + dx * k < w && y + dy * k < h) { c[i]++; k += s; } }; go(-1, 2, 1); a = k; go(-1, 1, 0); go(-1, 0, 1); k = 1; go(1, 2, 1); b = k; go(1, 3, 0); go(1, 4, 1); const u = like(c); return u ? { u, o: (a + b) / 2 } : null; };
    for (let y = 0; y < h; y++) {
      const run = [0, 0, 0, 0, 0]; let col = 0, len = 0;
      for (let x = 0; x <= w; x++) {
        const p = x < w ? B[y * w + x] : 1 - col; if (p == col) { len++; continue; }
        run.shift(); run.push(len); if (col) { const u = like(run); if (u) { const cx = Math.round(x - run[4] - run[3] - run[2] / 2 - .5), v = cross(cx, y, 0, 1, u * 9); if (v) { const cy = y + v.o, hz = cross(cx, Math.round(cy), 1, 0, u * 9); if (hz) { const fx = cx + hz.o, s = (v.u + hz.u) / 2, o = cs.find(c => Math.hypot(c.x - fx, c.y - cy) < s * 2 && Math.max(c.s, s) / Math.min(c.s, s) < 1.6); if (o) { o.x = (o.x * o.n + fx) / (o.n + 1); o.y = (o.y * o.n + cy) / (o.n + 1); o.s = (o.s * o.n + s) / (o.n + 1); o.n++; } else cs.push({ x: fx, y: cy, s, n: 1 }); } } } }
        col = p; len = 1;
      }
    }
    /* 真的定位点中间那块有 3 格高，会被连续好几行扫到；数据里碰巧像的只有一两行 */
    return cs.filter(c => c.n > c.s * 1.2).sort((a, b) => b.n / b.s - a.n / a.s).slice(0, 8);
  }
  function decode(img) {
    const w = img.width, h = img.height, g = new Uint8Array(w * h); for (let i = 0; i < g.length; i++) g[i] = (img.data[i * 4] * 77 + img.data[i * 4 + 1] * 150 + img.data[i * 4 + 2] * 29) >> 8;
    const B = binary(g, w, h), f = finders(B, w, h), tri = [];
    for (let a = 0; a < f.length; a++) for (let b = 0; b < f.length; b++) for (let c = b + 1; c < f.length; c++) {
      if (a == b || a == c) continue; let [A, P, Q] = [f[a], f[b], f[c]]; const mx = Math.max(A.s, P.s, Q.s), mn = Math.min(A.s, P.s, Q.s); if (mx > mn * 1.7) continue;
      const p = Math.hypot(P.x - A.x, P.y - A.y), q = Math.hypot(Q.x - A.x, Q.y - A.y), cos = ((P.x - A.x) * (Q.x - A.x) + (P.y - A.y) * (Q.y - A.y)) / (p * q); if (Math.abs(cos) > .45 || Math.max(p, q) > Math.min(p, q) * 1.6 || Math.min(p, q) < mn * 9) continue;
      if ((P.x - A.x) * (Q.y - A.y) - (P.y - A.y) * (Q.x - A.x) < 0) [P, Q] = [Q, P]; tri.push({ A, P, Q, e: Math.abs(cos) + Math.abs(p - q) / (p + q) + (mx / mn - 1) + [A, P, Q].reduce((s, c) => s + Math.max(0, 2.6 - c.n / c.s), 0) });
    }
    tri.sort((a, b) => a.e - b.e);
    for (const { A, P, Q } of tri.slice(0, 5)) {
      const est = ((Math.hypot(P.x - A.x, P.y - A.y) / (A.s + P.s) + Math.hypot(Q.x - A.x, Q.y - A.y) / (A.s + Q.s)) * 2 / 2 + 7 - 17) / 4, vs = [...Array(20)].map((_, i) => i + 1).filter(v => Math.abs(v - est) < 2.6).sort((a, b) => Math.abs(a - est) - Math.abs(b - est));
      for (const v of vs) {
        const n = v * 4 + 17, k = n - 7, ex = [(P.x - A.x) / k, (P.y - A.y) / k], ey = [(Q.x - A.x) / k, (Q.y - A.y) / k], to = (x, y) => [A.x + ex[0] * (x - 3.5) + ey[0] * (y - 3.5), A.y + ex[1] * (x - 3.5) + ey[1] * (y - 3.5)];
        const px = (x, y) => { x = Math.round(x); y = Math.round(y); return x >= 0 && y >= 0 && x < w && y < h ? B[y * w + x] : 0; }, src = [[3.5, 3.5], [n - 3.5, 3.5], [3.5, n - 3.5]], dst = [[A.x, A.y], [P.x, P.y], [Q.x, Q.y]], fits = [];
        if (v > 1) { /* 右下角的小方块定透视，在估计的位置附近找最像的几处 */
          const R = 3 + n / 9; for (let dy = -R; dy <= R; dy += .34) for (let dx = -R; dx <= R; dx += .34) { const cx = n - 6.5 + dx, cy = n - 6.5 + dy; let s = 0; if (!px(...to(cx, cy))) continue; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) s += px(...to(cx + x, cy + y)) == (Math.max(Math.abs(x), Math.abs(y)) != 1 ? 1 : 0) ? 1 : 0; if (s > 20) fits.push({ s: s - Math.hypot(dx, dy) * .15, dx, dy }); }
          fits.sort((a, b) => b.s - a.s); const far = []; for (const z of fits) { const o = far.find(c => Math.hypot(c.dx / c.c - z.dx, c.dy / c.c - z.dy) < 1.1); if (o) { if (z.s > o.s - 1.2) { o.dx += z.dx; o.dy += z.dy; o.c++; } } else if (far.length < 4) far.push({ ...z, c: 1 }); } fits.length = 0; for (const z of far) fits.push([n - 6.5, n - 6.5, ...to(n - 6.5 + z.dx / z.c, n - 6.5 + z.dy / z.c)]);
        }
        fits.push([n - 3.5, n - 3.5, ...to(n - 3.5, n - 3.5)]);
        for (const z of fits) { const T = warp([...src, [z[0], z[1]]], [...dst, [z[2], z[3]]]); if (!T) continue; const m = new Uint8Array(n * n); let ok = 0; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let s = 0; for (const [a, b] of [[.5, .5], [.3, .5], [.7, .5], [.5, .3], [.5, .7]]) s += px(...T(x + a, y + b)); m[y * n + x] = s > 2 ? 1 : 0; } for (let i = 8; i < n - 8; i++) ok += (m[6 * n + i] == (i % 2 ? 0 : 1)) + (m[i * n + 6] == (i % 2 ? 0 : 1)); if (ok < (n - 16) * 2 * .72) continue; const t = read(m, v); if (t != null) return t; }
      }
    }
    return null;
  }
  return { encode, svg, decode };
})();
