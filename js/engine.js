/* JB Scan engine: finding the page in a photo, straightening it, filters and page layout.
   Works on plain {data, width, height} pictures (ImageData), so it can be tested with Node. */
(function (root) {
  'use strict';

  // ---------- finding the page ----------
  function otsu(values, n) {
    const hist = new Float64Array(256);
    for (let i = 0; i < n; i++) hist[values[i]]++;
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = 0, t = 128;
    for (let i = 0; i < 256; i++) {
      wB += hist[i]; if (!wB) continue;
      const wF = n - wB; if (!wF) break;
      sumB += i * hist[i];
      const mB = sumB / wB, mF = (sum - sumB) / wF, between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; t = i; }
    }
    return t;
  }
  function boxBlur(src, w, h, r) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      let s = 0, n = 0;
      for (let x = -r; x < w; x++) {
        if (x + r < w) { s += src[y * w + x + r]; n++; }
        if (x - r - 1 >= 0) { s -= src[y * w + x - r - 1]; n--; }
        if (x >= 0) tmp[y * w + x] = s / n;
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let y = -r; y < h; y++) {
        if (y + r < h) { s += tmp[(y + r) * w + x]; n++; }
        if (y - r - 1 >= 0) { s -= tmp[(y - r - 1) * w + x]; n--; }
        if (y >= 0) out[y * w + x] = s / n;
      }
    }
    return out;
  }
  function morph(m, w, h, dilate) {
    const o = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = dilate ? 0 : 1;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy;
        const p = X < 0 || Y < 0 || X >= w || Y >= h ? 0 : m[Y * w + X];
        if (dilate ? p : !p) { v = dilate ? 1 : 0; }
      }
      o[y * w + x] = v;
    }
    return o;
  }
  function components(m, w, h) {
    const lab = new Int32Array(w * h), comps = [], stack = [];
    for (let i = 0; i < w * h; i++) {
      if (!m[i] || lab[i]) continue;
      const id = comps.length + 1, c = { id, n: 0, x0: w, y0: h, x1: 0, y1: 0 };
      lab[i] = id; stack.push(i);
      while (stack.length) {
        const k = stack.pop(), x = k % w, y = (k / w) | 0;
        c.n++; if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
        if (x > 0 && m[k - 1] && !lab[k - 1]) { lab[k - 1] = id; stack.push(k - 1); }
        if (x < w - 1 && m[k + 1] && !lab[k + 1]) { lab[k + 1] = id; stack.push(k + 1); }
        if (y > 0 && m[k - w] && !lab[k - w]) { lab[k - w] = id; stack.push(k - w); }
        if (y < h - 1 && m[k + w] && !lab[k + w]) { lab[k + w] = id; stack.push(k + w); }
      }
      comps.push(c);
    }
    return { lab, comps };
  }
  // fill holes (text, pictures) inside the page
  function fillHoles(m, w, h) {
    const out = new Uint8Array(w * h), seen = new Uint8Array(w * h), stack = [];
    const push = k => { if (!m[k] && !seen[k]) { seen[k] = 1; stack.push(k); } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (stack.length) {
      const k = stack.pop(), x = k % w, y = (k / w) | 0;
      if (x > 0) push(k - 1); if (x < w - 1) push(k + 1); if (y > 0) push(k - w); if (y < h - 1) push(k + w);
    }
    for (let i = 0; i < w * h; i++) out[i] = m[i] || !seen[i] ? 1 : 0;
    return out;
  }
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  function hull(pts) {
    const p = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y);
    if (p.length < 3) return p;
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    up.pop(); lo.pop();
    return lo.concat(up);
  }
  function polyArea(q) { let a = 0; for (let i = 0; i < q.length; i++) { const p = q[i], r = q[(i + 1) % q.length]; a += p.x * r.y - r.x * p.y; } return Math.abs(a) / 2; }
  function triArea(a, b, c) { return Math.abs(cross(a, b, c)) / 2; }

  // biggest four-sided shape whose corners are points of the hull
  function bestQuad(hp) {
    let H = hp;
    if (H.length > 48) { const step = H.length / 48; H = []; for (let i = 0; i < 48; i++) H.push(hp[Math.floor(i * step)]); }
    const n = H.length;
    if (n < 4) return null;
    let best = -1, q = null;
    for (let i = 0; i < n; i++) for (let k = i + 2; k < n; k++) {
      if (i === 0 && k === n - 1) continue;
      let a1 = 0, j1 = -1; for (let j = i + 1; j < k; j++) { const a = triArea(H[i], H[j], H[k]); if (a > a1) { a1 = a; j1 = j; } }
      let a2 = 0, l1 = -1; for (let l = k + 1; l < n + i; l++) { const a = triArea(H[k], H[l % n], H[i]); if (a > a2) { a2 = a; l1 = l % n; } }
      if (j1 < 0 || l1 < 0) continue;
      if (a1 + a2 > best) { best = a1 + a2; q = [H[i], H[j1], H[k], H[l1]]; }
    }
    return q;
  }
  // put corners in order: top-left, top-right, bottom-right, bottom-left
  function orderCorners(q) {
    const c = q.reduce((s, p) => ({ x: s.x + p.x / q.length, y: s.y + p.y / q.length }), { x: 0, y: 0 });
    const s = q.slice().sort((a, b) => Math.atan2(a.y - c.y, a.x - c.x) - Math.atan2(b.y - c.y, b.x - c.x));
    // s is clockwise on screen starting near the left; pick the top-left as the smallest x+y
    let start = 0, m = Infinity;
    s.forEach((p, i) => { if (p.x + p.y < m) { m = p.x + p.y; start = i; } });
    return [0, 1, 2, 3].map(i => ({ x: s[(start + i) % 4].x, y: s[(start + i) % 4].y }));
  }
  // straight lines through the edge of the page near each side, then their crossings
  function refine(q, edge, w, h) {
    const lines = [];
    for (let s = 0; s < 4; s++) {
      const a = q[s], b = q[(s + 1) % 4], dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
      if (L < 8) return q;
      const nx = -dy / L, ny = dx / L, tol = Math.max(2, L * 0.03);
      let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, n = 0;
      for (const p of edge) {
        const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (L * L);
        if (t < 0.12 || t > 0.88) continue;
        const d = Math.abs((p.x - a.x) * nx + (p.y - a.y) * ny);
        if (d > tol) continue;
        sx += p.x; sy += p.y; sxx += p.x * p.x; syy += p.y * p.y; sxy += p.x * p.y; n++;
      }
      if (n < 6) return q;
      const mx = sx / n, my = sy / n, cxx = sxx / n - mx * mx, cyy = syy / n - my * my, cxy = sxy / n - mx * my;
      const ang = 0.5 * Math.atan2(2 * cxy, cxx - cyy); // direction of the line
      lines.push({ px: mx, py: my, dx: Math.cos(ang), dy: Math.sin(ang) });
    }
    const out = [];
    for (let s = 0; s < 4; s++) {
      const l1 = lines[(s + 3) % 4], l2 = lines[s];
      const den = l1.dx * l2.dy - l1.dy * l2.dx;
      if (Math.abs(den) < 1e-6) return q;
      const t = ((l2.px - l1.px) * l2.dy - (l2.py - l1.py) * l2.dx) / den;
      const p = { x: l1.px + t * l1.dx, y: l1.py + t * l1.dy };
      if (Math.hypot(p.x - q[s].x, p.y - q[s].y) > Math.hypot(w, h) * 0.06) return q;
      out.push({ x: Math.max(0, Math.min(w, p.x)), y: Math.max(0, Math.min(h, p.y)) });
    }
    return out;
  }

  function fullFrame(w, h, inset) {
    const i = inset == null ? 0 : inset;
    return [{ x: w * i, y: h * i }, { x: w * (1 - i), y: h * i }, { x: w * (1 - i), y: h * (1 - i) }, { x: w * i, y: h * (1 - i) }];
  }

  // img: a small picture (about 400 px). Returns corners in its pixels, and whether they are trusted.
  function detectPage(img) {
    const { data: d, width: w, height: h } = img, n = w * h;
    const score = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      score[i] = mx * 0.6 + (r * 0.299 + g * 0.587 + b * 0.114) * 0.4 - (mx - mn) * 0.9;
    }
    const bl = boxBlur(score, w, h, Math.max(1, Math.round(Math.min(w, h) / 120)));
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < n; i++) { if (bl[i] < lo) lo = bl[i]; if (bl[i] > hi) hi = bl[i]; }
    const q8 = new Uint8Array(n), span = Math.max(1e-6, hi - lo);
    for (let i = 0; i < n; i++) q8[i] = Math.round((bl[i] - lo) / span * 255);
    const t = otsu(q8, n);
    let m = new Uint8Array(n);
    for (let i = 0; i < n; i++) m[i] = q8[i] > t ? 1 : 0;
    m = morph(morph(m, w, h, false), w, h, true); // open: drop specks
    m = fillHoles(m, w, h);
    const { lab, comps } = components(m, w, h);
    if (!comps.length) return { corners: fullFrame(w, h), found: false };
    comps.sort((a, b) => b.n - a.n);
    const c = comps[0];
    const frac = c.n / n;
    if (frac < 0.08) return { corners: fullFrame(w, h), found: false };
    // edge pixels of the page
    const edge = [];
    for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) {
      const k = y * w + x; if (lab[k] !== c.id) continue;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || lab[k - 1] !== c.id || lab[k + 1] !== c.id || lab[k - w] !== c.id || lab[k + w] !== c.id) edge.push({ x: x + 0.5, y: y + 0.5 });
    }
    const hp = hull(edge);
    let q = bestQuad(hp);
    if (!q) return { corners: fullFrame(w, h), found: false };
    q = orderCorners(q);
    q = refine(q, edge, w, h);
    const qa = polyArea(q), fill = c.n / Math.max(1, qa);
    const found = qa / n > 0.1 && qa / n < 0.985 && fill > 0.85 && fill < 1.15;
    return { corners: found ? q : (qa / n >= 0.985 ? fullFrame(w, h) : q), found, area: qa / n, fill };
  }

  // ---------- straightening ----------
  function solve(A, b) { // Gaussian elimination, A n×n
    const n = b.length;
    for (let i = 0; i < n; i++) {
      let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
      if (Math.abs(A[i][i]) < 1e-12) return null;
      for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
    }
    const x = new Array(n);
    for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; }
    return x;
  }
  // maps points of the output (u, v) to the photo (x, y)
  function homography(from, to) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const { x: u, y: v } = from[i], { x, y } = to[i];
      A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x);
      A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y);
    }
    const s = solve(A, b);
    return s ? s.concat([1]) : null;
  }
  function pageSize(q) {
    const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    return { w: (d(q[0], q[1]) + d(q[3], q[2])) / 2, h: (d(q[0], q[3]) + d(q[1], q[2])) / 2 };
  }
  // straighten: corners q in the photo's pixels; out size W×H. Returns ImageData-like.
  function warp(img, q, W, H, make) {
    const { data: s, width: sw, height: sh } = img;
    const M = homography([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }], q);
    const out = make ? make(W, H) : { data: new Uint8ClampedArray(W * H * 4), width: W, height: H };
    const o = out.data;
    for (let v = 0; v < H; v++) {
      const vv = v + 0.5;
      for (let u = 0; u < W; u++) {
        const uu = u + 0.5;
        const z = M[6] * uu + M[7] * vv + M[8];
        let x = (M[0] * uu + M[1] * vv + M[2]) / z - 0.5, y = (M[3] * uu + M[4] * vv + M[5]) / z - 0.5;
        if (x < 0) x = 0; if (y < 0) y = 0; if (x > sw - 1) x = sw - 1; if (y > sh - 1) y = sh - 1;
        const x0 = x | 0, y0 = y | 0, x1 = x0 + 1 < sw ? x0 + 1 : x0, y1 = y0 + 1 < sh ? y0 + 1 : y0, fx = x - x0, fy = y - y0;
        const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4, i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4, j = (v * W + u) * 4;
        for (let c = 0; c < 3; c++) {
          const a = s[i00 + c] + (s[i10 + c] - s[i00 + c]) * fx, b = s[i01 + c] + (s[i11 + c] - s[i01 + c]) * fx;
          o[j + c] = a + (b - a) * fy;
        }
        o[j + 3] = 255;
      }
    }
    return out;
  }

  // ---------- filters ----------
  function paperLevel(lum, w, h) {
    const B = Math.max(8, Math.round(Math.min(w, h) / 16));
    const bw = Math.ceil(w / B), bh = Math.ceil(h / B), grid = new Float32Array(bw * bh), hist = new Uint32Array(256);
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      hist.fill(0); let n = 0;
      const x1 = Math.min(w, (bx + 1) * B), y1 = Math.min(h, (by + 1) * B);
      for (let y = by * B; y < y1; y += 2) for (let x = bx * B; x < x1; x += 2) { hist[lum[y * w + x] | 0]++; n++; }
      let k = Math.floor(n * 0.08), v = 255;
      while (v > 0 && k >= hist[v]) { k -= hist[v]; v--; }
      grid[by * bw + bx] = Math.max(v, 40);
    }
    const sm = new Float32Array(bw * bh);
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      let mx = 0, s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = bx + dx, Y = by + dy; if (X < 0 || Y < 0 || X >= bw || Y >= bh) continue;
        const g = grid[Y * bw + X]; s += g; n++; if (g > mx) mx = g;
      }
      sm[by * bw + bx] = Math.max(s / n, mx * 0.88);
    }
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const fy = Math.min(bh - 1, Math.max(0, (y + 0.5) / B - 0.5)), y0 = Math.floor(fy), y1 = Math.min(bh - 1, y0 + 1), ty = fy - y0;
      for (let x = 0; x < w; x++) {
        const fx = Math.min(bw - 1, Math.max(0, (x + 0.5) / B - 0.5)), x0 = Math.floor(fx), x1 = Math.min(bw - 1, x0 + 1), tx = fx - x0;
        const a = sm[y0 * bw + x0] * (1 - tx) + sm[y0 * bw + x1] * tx, b = sm[y1 * bw + x0] * (1 - tx) + sm[y1 * bw + x1] * tx;
        out[y * w + x] = a * (1 - ty) + b * ty;
      }
    }
    return out;
  }
  const FILTERS = [['color', 'Clean colour'], ['original', 'Original'], ['grey', 'Greyscale'], ['bw', 'Black and white']];
  // changes img in place
  function applyFilter(img, f) {
    if (f === 'original') return img;
    const { data: d, width: w, height: h } = img, n = w * h, lum = new Float32Array(n);
    for (let i = 0; i < n; i++) lum[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    const paper = paperLevel(lum, w, h);
    for (let i = 0; i < n; i++) {
      const j = i * 4, k = 255 / paper[i];
      if (f === 'color') {
        for (let c = 0; c < 3; c++) {
          let v = Math.min(1, d[j + c] * k / 255);
          v = v > 0.9 ? 1 : v < 0.9 ? Math.pow(v / 0.9, 1.25) * 0.97 : v; // whiter paper, a little deeper ink
          d[j + c] = v * 255;
        }
      } else if (f === 'grey') {
        let v = Math.min(1, lum[i] * k / 255);
        v = v > 0.9 ? 1 : Math.pow(v / 0.9, 1.35) * 0.97;
        d[j] = d[j + 1] = d[j + 2] = v * 255;
      } else {
        const r = lum[i] / paper[i];
        let t = (r - 0.6) / (0.8 - 0.6); t = t < 0 ? 0 : t > 1 ? 1 : t; t = t * t * (3 - 2 * t);
        d[j] = d[j + 1] = d[j + 2] = t * 255;
      }
      d[j + 3] = 255;
    }
    return img;
  }

  // ---------- PDF pages ----------
  const PAPER = { a4: [595.28, 841.89], letter: [612, 792], legal: [612, 1008] };
  // Where a picture of pw×ph pixels goes. Returns page size and picture box in points.
  function layout(pw, ph, size, marginMm, dpi) {
    const m = (marginMm || 0) * 72 / 25.4;
    if (size === 'fit' || !PAPER[size]) {
      const k = 72 / (dpi || 200);
      const W = pw * k + 2 * m, H = ph * k + 2 * m;
      return { W, H, x: m, y: m, w: pw * k, h: ph * k };
    }
    let [W, H] = PAPER[size];
    if (pw > ph) { const t = W; W = H; H = t; }
    const aw = W - 2 * m, ah = H - 2 * m, k = Math.min(aw / pw, ah / ph);
    const w = pw * k, h = ph * k;
    return { W, H, x: (W - w) / 2, y: (H - h) / 2, w, h };
  }
  function pdfName(d) {
    const p = n => String(n).padStart(2, '0');
    const t = d || new Date();
    return 'Scan ' + t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate()) + ' ' + p(t.getHours()) + p(t.getMinutes());
  }
  function safeName(s) { return (String(s || '').replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || pdfName()) + '.pdf'; }

  const api = { detectPage, orderCorners, homography, warp, pageSize, applyFilter, FILTERS, layout, PAPER, pdfName, safeName, fullFrame, polyArea, hull, otsu };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SCEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
