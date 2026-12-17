/* JB Scan: camera, pages, corners, filters and the PDF. Everything runs on the device. */
(function () {
  'use strict';
  const E = window.SCEngine;
  const main = document.getElementById('main');
  const SETTINGS = 'sc-settings-v1', THEME = 'sc-theme';
  const SRC_SIDE = 3000, PREVIEW_SIDE = 1000, DETECT_SIDE = 400;
  const QUALITY = { small: { side: 1600, q: 0.72, label: 'Smaller file' }, balanced: { side: 2200, q: 0.8, label: 'Balanced' }, sharp: { side: 3000, q: 0.88, label: 'Sharper' } };
  const MARGIN = { none: 0, small: 6, wide: 14 };

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function toast(msg, ms) {
    const t = document.getElementById('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, ms || 3600);
  }
  function busy(on, text) { document.getElementById('busy').hidden = !on; if (text) document.getElementById('busy-text').textContent = text; }
  const sizeText = b => b < 1024 * 1024 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');

  // ---------- settings ----------
  const DEFAULTS = { filter: 'color', size: 'a4', margin: 'none', quality: 'balanced' };
  function loadSettings() {
    const d = Object.assign({}, DEFAULTS);
    try { const s = JSON.parse(localStorage.getItem(SETTINGS) || '{}'); Object.keys(d).forEach(k => { if (s[k] !== undefined) d[k] = s[k]; }); } catch (e) { }
    return d;
  }
  function saveSettings() { try { localStorage.setItem(SETTINGS, JSON.stringify(S.set)); } catch (e) { } }

  const S = { pages: [], set: loadSettings(), uid: 0, retake: null, fileName: '', pdf: null, dirty: false, dec: null };
  const byId = id => S.pages.find(p => p.id === id);

  // ---------- pictures ----------
  function loadImage(blob) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(blob), img = new Image();
      img.onload = () => { res(img); setTimeout(() => URL.revokeObjectURL(url), 1000); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('decode')); };
      img.src = url;
    });
  }
  function canvasOf(src, maxSide, sw, sh) {
    const w0 = sw || src.naturalWidth || src.videoWidth || src.width, h0 = sh || src.naturalHeight || src.videoHeight || src.height;
    const k = Math.min(1, maxSide / Math.max(w0, h0));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, c.width, c.height);
    return c;
  }
  const toBlob = (c, type, q) => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('encode')), type, q));
  function detect(c) {
    const sm = canvasOf(c, DETECT_SIDE);
    const r = E.detectPage(sm.getContext('2d').getImageData(0, 0, sm.width, sm.height));
    const k = c.width / sm.width;
    return { quad: r.corners.map(p => ({ x: p.x * k, y: p.y * k })), found: r.found };
  }
  async function decode(p) {
    if (S.dec && S.dec.id === p.id && S.dec.sv === p.sv) return S.dec.canvas;
    const img = await loadImage(p.src);
    const c = canvasOf(img, SRC_SIDE);
    S.dec = { id: p.id, sv: p.sv, canvas: c };
    return c;
  }

  // A canvas source (camera frame or opened photo) becomes a page.
  async function addCanvas(c, replaceId) {
    const d = detect(c);
    const blob = await toBlob(c, 'image/jpeg', 0.92);
    let p = replaceId ? byId(replaceId) : null;
    if (p) { Object.assign(p, { src: blob, w: c.width, h: c.height, quad: d.quad, found: d.found, rot: 0, sv: (p.sv || 0) + 1 }); }
    else { p = { id: ++S.uid, src: blob, w: c.width, h: c.height, quad: d.quad, found: d.found, rot: 0, filter: S.set.filter, sv: 1, v: 0, prev: null }; S.pages.push(p); }
    S.dirty = true; S.pdf = null;
    refresh(p);
    return p;
  }
  async function addFiles(files) {
    const list = Array.from(files || []).filter(f => /^image\//.test(f.type) || /\.(heic|heif|jpe?g|png|webp|gif|bmp)$/i.test(f.name));
    if (!list.length) { toast('Please choose photos (JPG, PNG or WebP).'); return; }
    let bad = 0, heic = false;
    for (let i = 0; i < list.length; i++) {
      busy(true, list.length > 1 ? 'Adding page ' + (i + 1) + ' of ' + list.length + '…' : 'Adding the page…');
      try { const img = await loadImage(list[i]); await addCanvas(canvasOf(img, SRC_SIDE), S.retake); S.retake = null; }
      catch (e) { bad++; if (/\.hei[cf]$/i.test(list[i].name)) heic = true; }
    }
    busy(false);
    if (bad) toast(heic ? 'This browser cannot open HEIC photos. Set the iPhone camera to "Most Compatible", or use Scan with camera.' : plural(bad, 'photo') + ' could not be opened.', 6000);
    go('#/pages');
  }
  async function addSamples() {
    busy(true, 'Opening the sample pages…');
    try {
      for (const n of [1, 2, 3]) {
        const r = await fetch('samples/page-' + n + '.jpg'); if (!r.ok) throw new Error('sample');
        await addCanvas(canvasOf(await loadImage(await r.blob()), SRC_SIDE));
      }
      busy(false);
      go('#/pages');
      toast('Sample page 2 was photographed sideways. Tap ⟳ under it to turn it.', 7000);
    } catch (e) { busy(false); toast('The samples could not be opened. Check the internet connection and try again.'); }
  }

  // ---------- straightening ----------
  // Returns a canvas of the straightened, filtered and turned page with its longest side near `side`.
  async function renderPage(p, side) {
    const src = await decode(p);
    const ps = E.pageSize(p.quad);
    const scale = Math.min(1, side / Math.max(ps.w, ps.h, 1));
    const W = Math.max(8, Math.round(ps.w * scale)), H = Math.max(8, Math.round(ps.h * scale));
    // shrink the photo first when the page will be much smaller, so fine print stays smooth
    const pre = Math.min(1, scale * 1.6);
    const sc = pre < 1 ? canvasOf(src, Math.max(src.width, src.height) * pre) : src;
    const kx = sc.width / src.width, ky = sc.height / src.height;
    const q = p.quad.map(pt => ({ x: pt.x * kx, y: pt.y * ky }));
    const sid = sc.getContext('2d').getImageData(0, 0, sc.width, sc.height);
    const oc = document.createElement('canvas'); oc.width = W; oc.height = H;
    const og = oc.getContext('2d');
    const out = E.warp(sid, q, W, H, (w, h) => og.createImageData(w, h));
    E.applyFilter(out, p.filter);
    og.putImageData(out, 0, 0);
    const r = ((p.rot % 4) + 4) % 4;
    if (!r) return oc;
    const rc = document.createElement('canvas');
    rc.width = r % 2 ? H : W; rc.height = r % 2 ? W : H;
    const rg = rc.getContext('2d');
    rg.translate(rc.width / 2, rc.height / 2); rg.rotate(r * Math.PI / 2); rg.drawImage(oc, -W / 2, -H / 2);
    return rc;
  }
  let queue = Promise.resolve();
  function refresh(p) {
    const v = ++p.v;
    queue = queue.then(async () => {
      if (p.v !== v || !byId(p.id)) return;
      try {
        const c = await renderPage(p, PREVIEW_SIDE);
        const b = await toBlob(c, 'image/jpeg', 0.82);
        if (p.v !== v) return;
        if (p.prev) URL.revokeObjectURL(p.prev);
        p.prev = URL.createObjectURL(b); p.pw = c.width; p.ph = c.height;
        showPreview(p);
      } catch (e) { p.err = true; showPreview(p); }
    });
    return queue;
  }
  function showPreview(p) {
    document.querySelectorAll('[data-prev="' + p.id + '"]').forEach(el => {
      el.innerHTML = p.prev ? '<img src="' + p.prev + '" alt="Page ' + (S.pages.indexOf(p) + 1) + ', straightened">' : '<span class="wait">' + (p.err ? 'Could not show this page' : 'Working…') + '</span>';
    });
  }

  // ---------- screens ----------
  function go(h) { if (location.hash !== h) location.hash = h; else route(); }
  function route() {
    const h = location.hash.replace(/^#\/?/, '');
    if (h !== 'camera' && cam.on) stopCamera();
    if (h === 'about') return renderAbout();
    if (h === 'pages') return S.pages.length ? renderPages() : location.replace('#/');
    if (h === 'save') return S.pages.length ? renderSave() : location.replace('#/');
    const m = /^edit\/(\d+)$/.exec(h);
    if (m) { const p = byId(+m[1]); return p ? renderEdit(p) : location.replace(S.pages.length ? '#/pages' : '#/'); }
    if (h === 'camera') return location.replace(S.pages.length ? '#/pages' : '#/');
    renderHome();
  }
  function tile(ic, t, d) { return '<li><div class="tool-tile"><span class="ic" aria-hidden="true">' + ic + '</span><strong>' + esc(t) + '</strong><span class="muted small">' + esc(d) + '</span></div></li>'; }

  function renderHome() {
    document.title = 'JB Scan';
    main.innerHTML =
      '<section class="hero"><h1>Scan pages into one PDF.</h1>' +
      '<p>Take pictures of the pages with your camera or choose photos. JB Scan finds each page, straightens it, makes the paper white and puts all the pages in one PDF.</p>' +
      '<div class="hero-actions"><button type="button" class="primary" data-act="camera">Scan with camera</button>' +
      '<button type="button" class="secondary" data-act="pick">Choose photos</button>' +
      (S.pages.length ? '<a class="secondary btn" href="#/pages">Back to my ' + plural(S.pages.length, 'page') + '</a>' : '') + '</div>' +
      '<div class="privacy"><span class="lock" aria-hidden="true">🔒</span><p><strong>Your pages never leave this device.</strong> JB Scan has no server. The camera, the straightening and the PDF all happen inside your browser, and nothing is uploaded.</p></div></section>' +
      '<section class="install-banner" id="install-banner" hidden><div><strong>Install JB Scan</strong><p>Add it to your home screen. It works without internet.</p></div><button type="button" class="primary" id="install-main">Install app</button></section>' +
      '<h2 class="section-title">How it works</h2><ul class="tool-grid">' +
      tile('①', 'Scan', 'Take a picture of each page, one after another') +
      tile('②', 'Check', 'The page edges are found for you. Drag a corner to fix one') +
      tile('③', 'Clean', 'White paper and dark text, or greyscale, or black and white') +
      tile('④', 'Save', 'All pages in one PDF, A4, Letter or the size of the pictures') + '</ul>' +
      '<h2 class="section-title">Try it with a sample</h2><ul class="template-grid">' +
      '<li><button type="button" class="template" data-act="samples"><span class="t-mark" aria-hidden="true">▤</span><strong>Three sample pages</strong><span class="muted small">A letter on a desk, a table shot sideways and a receipt. Invented content.</span></button></li></ul>' +
      '<p class="footnote">Tips: put the page on a darker surface, use good light, and hold the phone above the page. <a href="#/about">How JB Scan works</a></p>';
    refreshInstall();
  }

  function renderAbout() {
    document.title = 'How it works · JB Scan';
    main.innerHTML = '<article class="prose"><p><a href="#/" class="back">← Home</a></p><h1>How JB Scan works</h1>' +
      '<h2>Nothing is uploaded</h2><p>JB Scan is a web page that runs on your phone or computer. It has no server and no account. The camera picture, the straightened pages and the PDF stay in this browser until you save or share them. Only your choices, like the paper size, are remembered.</p>' +
      '<h2>Finding the page</h2><p>Paper is usually brighter and less colourful than the table under it. JB Scan marks the bright, plain part of the picture, keeps the largest piece and finds its four corners. If the page is on a white table, or a hand covers a corner, it may miss; the page then gets a “Check corners” label and you can drag the corners into place.</p>' +
      '<h2>Straightening</h2><p>From the four corners JB Scan works out how the page was tilted and redraws it as a flat rectangle, the way a flatbed scanner would see it.</p>' +
      '<h2>Clean colour, greyscale, black and white</h2><p>JB Scan measures how bright the paper is in each part of the page, so a shadow from your hand or phone does not turn into a grey patch. “Clean colour” makes the paper white and keeps coloured ink and stamps. “Black and white” is best for typed text and gives the smallest file. “Original” keeps the photo’s own colours.</p>' +
      '<h2>The PDF</h2><p>Each page becomes one PDF page. On A4 or Letter the picture is fitted inside the paper, and wide pages are laid sideways. “Size of the pictures” makes each PDF page exactly the shape of the scan. The text is stored as a picture, so it cannot be searched or copied.</p>' +
      '<h2>Keep the PDF</h2><p>The pages are kept only while JB Scan is open. Save or share the PDF before you close it.</p></article>';
  }

  function filterSeg(val, path) {
    return '<div class="seg" role="group" aria-label="Look">' + E.FILTERS.map(f => '<button type="button" data-filter="' + f[0] + '" data-scope="' + path + '" aria-pressed="' + (val === f[0]) + '">' + esc(f[1]) + '</button>').join('') + '</div>';
  }
  function renderPages() {
    document.title = plural(S.pages.length, 'page') + ' · JB Scan';
    const n = S.pages.length;
    const allSame = S.pages.every(p => p.filter === S.pages[0].filter) ? S.pages[0].filter : '';
    main.innerHTML =
      '<div class="dhead"><a href="#/" class="back">← Home</a><h1 style="margin:0">Your pages</h1></div>' +
      '<div class="toolbar"><span class="count">' + plural(n, 'page') + '</span>' +
      '<button type="button" class="secondary small-btn" data-act="camera">Scan more</button>' +
      '<button type="button" class="secondary small-btn" data-act="pick">Add photos</button><span class="grow"></span>' +
      '<a class="primary btn small-btn" href="#/save">Make PDF</a></div>' +
      '<div class="field"><span>Look for every page</span>' + filterSeg(allSame, 'all') + '</div>' +
      '<ol class="page-grid">' + S.pages.map((p, i) => pageTile(p, i, n)).join('') + '</ol>' +
      (S.pages.some(p => !p.found) ? '<p class="muted small mt">Pages marked “Check corners” may not have been found well. Tap the page to see and drag its corners.</p>' : '') +
      '<p class="btn-row"><button type="button" class="link-btn" data-act="clear">Remove all pages</button></p>';
    S.pages.forEach(showPreview);
  }
  function pageTile(p, i, n) {
    return '<li class="ptile"><div class="p-head"><span class="pn">' + (i + 1) + '</span><span class="ps">' + (p.found ? '' : '<span class="badge warn">Check corners</span>') + (p.rot ? ' <span class="turned">turned</span>' : '') + '</span></div>' +
      '<a class="thumb" href="#/edit/' + p.id + '" aria-label="Edit page ' + (i + 1) + '" data-prev="' + p.id + '"><span class="wait">Working…</span></a>' +
      '<div class="p-btns">' +
      '<button type="button" class="icon-btn" data-act="up" data-id="' + p.id + '" aria-label="Move page ' + (i + 1) + ' earlier"' + (i === 0 ? ' disabled' : '') + '>◀</button>' +
      '<button type="button" class="icon-btn" data-act="rot" data-id="' + p.id + '" aria-label="Turn page ' + (i + 1) + '">⟳</button>' +
      '<button type="button" class="icon-btn" data-act="retake" data-id="' + p.id + '" aria-label="Retake page ' + (i + 1) + '">↺</button>' +
      '<button type="button" class="icon-btn" data-act="del" data-id="' + p.id + '" aria-label="Delete page ' + (i + 1) + '">🗑</button>' +
      '<button type="button" class="icon-btn" data-act="down" data-id="' + p.id + '" aria-label="Move page ' + (i + 1) + ' later"' + (i === n - 1 ? ' disabled' : '') + '>▶</button>' +
      '</div></li>';
  }

  // ---------- one page: corners and look ----------
  const ed = { p: null, c: null, k: 1, drag: -1, svg: null };
  async function renderEdit(p) {
    const i = S.pages.indexOf(p), n = S.pages.length;
    document.title = 'Page ' + (i + 1) + ' · JB Scan';
    main.innerHTML =
      '<div class="dhead"><a href="#/pages" class="back">← All pages</a><h1 style="margin:0">Page ' + (i + 1) + ' of ' + n + '</h1></div>' +
      '<div class="edit-grid"><section class="card"><h2>Corners</h2>' +
      '<div class="corner-stage" id="stage"><canvas id="stage-c"></canvas><svg id="stage-s" aria-hidden="false" role="group" aria-label="Page corners. Drag a corner, or focus it and use the arrow keys."></svg><canvas class="loupe" id="loupe" width="120" height="120" hidden></canvas></div>' +
      '<p class="muted small" id="corner-info">' + (p.found ? 'The page was found. Drag a corner if it is not right.' : 'The page edges were not clear. Drag each corner onto a corner of the page.') + '</p>' +
      '<div class="btn-row"><button type="button" class="secondary small-btn" data-act="auto">Find the page</button><button type="button" class="secondary small-btn" data-act="whole">Whole photo</button>' +
      '<button type="button" class="secondary small-btn" data-act="retake" data-id="' + p.id + '">Retake</button></div></section>' +
      '<section class="card"><h2>Result</h2><div class="prev-box" data-prev="' + p.id + '"><span class="wait">Working…</span></div>' +
      '<div class="field"><span>Look</span>' + filterSeg(p.filter, 'one') + '</div>' +
      '<div class="btn-row"><button type="button" class="secondary small-btn" data-act="rotl" aria-label="Turn left">⟲ Turn</button><button type="button" class="secondary small-btn" data-act="rotr" aria-label="Turn right">⟳ Turn</button>' +
      '<button type="button" class="secondary small-btn" data-act="del" data-id="' + p.id + '">Delete page</button></div>' +
      '<div class="btn-row">' + (i > 0 ? '<a class="secondary btn small-btn" href="#/edit/' + S.pages[i - 1].id + '">← Page ' + i + '</a>' : '') +
      (i < n - 1 ? '<a class="secondary btn small-btn" href="#/edit/' + S.pages[i + 1].id + '">Page ' + (i + 2) + ' →</a>' : '') +
      '<a class="primary btn small-btn" href="#/pages">Done</a></div></section></div>';
    showPreview(p);
    ed.p = p; ed.drag = -1;
    const src = await decode(p);
    if (ed.p !== p || !document.getElementById('stage-c')) return;
    const c = document.getElementById('stage-c');
    const disp = canvasOf(src, 1400);
    c.width = disp.width; c.height = disp.height; c.getContext('2d').drawImage(disp, 0, 0);
    ed.c = c; ed.k = disp.width / src.width; ed.src = src;
    drawCorners();
  }
  function drawCorners() {
    const p = ed.p, c = ed.c; if (!p || !c) return;
    const s = document.getElementById('stage-s'); if (!s) return;
    const W = c.width, H = c.height, k = ed.k;
    const shown = c.getBoundingClientRect().width || W;
    const r = 13 * W / shown;
    const pts = p.quad.map(q => ({ x: q.x * k, y: q.y * k }));
    const names = ['top left', 'top right', 'bottom right', 'bottom left'];
    s.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    s.setAttribute('preserveAspectRatio', 'none');
    s.innerHTML = '<polygon points="' + pts.map(q => q.x.toFixed(1) + ',' + q.y.toFixed(1)).join(' ') + '"></polygon>' +
      pts.map((q, i) => '<circle class="hd" tabindex="0" role="slider" aria-label="' + names[i] + ' corner" data-i="' + i + '" cx="' + q.x.toFixed(1) + '" cy="' + q.y.toFixed(1) + '" r="' + r.toFixed(1) + '"></circle>').join('');
  }
  function stagePoint(e) {
    const rc = ed.c.getBoundingClientRect();
    const x = (e.clientX - rc.left) / rc.width * ed.c.width / ed.k, y = (e.clientY - rc.top) / rc.height * ed.c.height / ed.k;
    return { x: Math.max(0, Math.min(ed.p.w, x)), y: Math.max(0, Math.min(ed.p.h, y)), rc };
  }
  function nearest(pt, rc) {
    let best = -1, bd = Infinity;
    const scale = rc.width / ed.c.width * ed.k;
    ed.p.quad.forEach((q, i) => { const d = Math.hypot(q.x - pt.x, q.y - pt.y) * scale; if (d < bd) { bd = d; best = i; } });
    return bd < 48 ? best : -1;
  }
  function moveCorner(i, pt) {
    const q = ed.p.quad.slice(); q[i] = { x: pt.x, y: pt.y };
    if (E.polyArea(q) < 0.02 * ed.p.w * ed.p.h) return;
    ed.p.quad = q; ed.p.found = true; S.pdf = null; S.dirty = true;
    drawCorners();
  }
  function showLoupe(pt, rc, clientX) {
    const l = document.getElementById('loupe'); if (!l || !ed.src) return;
    l.hidden = false;
    l.classList.toggle('right', clientX - rc.left < rc.width / 2);
    const g = l.getContext('2d'), z = 2.5 * (rc.width / ed.c.width) * ed.k, sz = 120 / z;
    g.fillStyle = '#000'; g.fillRect(0, 0, 120, 120);
    g.drawImage(ed.src, pt.x - sz / 2, pt.y - sz / 2, sz, sz, 0, 0, 120, 120);
    g.strokeStyle = '#d9e88a'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(60, 44); g.lineTo(60, 76); g.moveTo(44, 60); g.lineTo(76, 60); g.stroke();
  }
  main.addEventListener('pointerdown', e => {
    const stage = e.target.closest && e.target.closest('#stage'); if (!stage || !ed.p || !ed.c) return;
    const pt = stagePoint(e), i = nearest(pt, pt.rc);
    if (i < 0) return;
    e.preventDefault(); ed.drag = i;
    stage.setPointerCapture(e.pointerId);
    moveCorner(i, pt); showLoupe(pt, pt.rc, e.clientX);
  });
  main.addEventListener('pointermove', e => {
    if (ed.drag < 0 || !ed.p) return;
    const pt = stagePoint(e); moveCorner(ed.drag, pt); showLoupe(pt, pt.rc, e.clientX);
  });
  function endDrag() {
    if (ed.drag < 0) return; ed.drag = -1;
    const l = document.getElementById('loupe'); if (l) l.hidden = true;
    ed.p.quad = E.orderCorners(ed.p.quad);
    drawCorners(); refresh(ed.p);
    const info = document.getElementById('corner-info'); if (info) info.textContent = 'Corners set by hand.';
  }
  main.addEventListener('pointerup', endDrag);
  main.addEventListener('pointercancel', endDrag);
  let keyTimer = 0;
  main.addEventListener('keydown', e => {
    const h = e.target.closest && e.target.closest('circle.hd'); if (!h || !ed.p) return;
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d) return;
    e.preventDefault();
    const i = +h.dataset.i, step = (e.shiftKey ? 0.002 : 0.01) * Math.max(ed.p.w, ed.p.h), q = ed.p.quad[i];
    moveCorner(i, { x: Math.max(0, Math.min(ed.p.w, q.x + d[0] * step)), y: Math.max(0, Math.min(ed.p.h, q.y + d[1] * step)) });
    const again = document.querySelector('circle.hd[data-i="' + i + '"]'); if (again) again.focus();
    clearTimeout(keyTimer); keyTimer = setTimeout(() => refresh(ed.p), 300);
  });
  window.addEventListener('resize', () => { if (ed.p && document.getElementById('stage-s')) drawCorners(); });

  // ---------- saving ----------
  function seg(key, opts) {
    return '<div class="seg" role="group">' + opts.map(o => '<button type="button" data-set="' + key + '" data-val="' + o[0] + '" aria-pressed="' + (S.set[key] === o[0]) + '">' + esc(o[1]) + '</button>').join('') + '</div>';
  }
  function renderSave() {
    document.title = 'Make PDF · JB Scan';
    if (!S.fileName) S.fileName = E.pdfName();
    const n = S.pages.length;
    main.innerHTML =
      '<div class="dhead"><a href="#/pages" class="back">← Your pages</a><h1 style="margin:0">Make the PDF</h1></div>' +
      '<section class="card"><p class="muted">' + plural(n, 'page') + ', in the order shown on the pages screen.</p>' +
      '<label class="field"><span>File name</span><input type="text" id="fname" value="' + esc(S.fileName) + '" autocomplete="off" spellcheck="false"></label>' +
      '<div class="field"><span>Paper size</span>' + seg('size', [['a4', 'A4'], ['letter', 'Letter'], ['fit', 'Size of the pictures']]) + '</div>' +
      '<div class="field"><span>White border</span>' + seg('margin', [['none', 'None'], ['small', 'Small'], ['wide', 'Wide']]) + '</div>' +
      '<div class="field"><span>Quality</span>' + seg('quality', [['small', QUALITY.small.label], ['balanced', QUALITY.balanced.label], ['sharp', QUALITY.sharp.label]]) +
      '<small class="muted">Smaller files are easier to email. Sharper keeps fine print clearer.</small></div>' +
      '<div class="btn-row"><button type="button" class="primary" data-act="build">Make PDF</button></div></section>' +
      '<section class="card result" id="result"' + (S.pdf ? '' : ' hidden') + '>' + resultHtml() + '</section>';
  }
  function resultHtml() {
    const r = S.pdf; if (!r) return '';
    return '<h2>Your PDF is ready</h2><div class="result-row"><span class="nm">' + esc(r.name) + '</span><span class="muted">' + plural(r.pages, 'page') + ', ' + sizeText(r.blob.size) + '</span></div>' +
      '<div class="btn-row"><button type="button" class="primary" data-act="save">Save</button>' + (canShare(r) ? '<button type="button" class="secondary" data-act="share">Share</button>' : '') +
      '<a class="secondary btn" href="' + r.url + '" target="_blank" rel="noopener">Open</a></div>' +
      '<p class="muted small">The pages stay here until you close JB Scan, so you can still change them and make the PDF again.</p>';
  }
  function canShare(r) {
    try { return !!(navigator.canShare && navigator.canShare({ files: [new File([r.blob], r.name, { type: 'application/pdf' })] })); } catch (e) { return false; }
  }
  async function buildPdf() {
    if (!window.PDFLib) { toast('The PDF maker did not load. Reload the page and try again.'); return; }
    const Q = QUALITY[S.set.quality] || QUALITY.balanced, margin = MARGIN[S.set.margin] || 0;
    const name = E.safeName(S.fileName);
    try {
      const doc = await PDFLib.PDFDocument.create();
      for (let i = 0; i < S.pages.length; i++) {
        busy(true, 'Making page ' + (i + 1) + ' of ' + S.pages.length + '…');
        const p = S.pages[i];
        const c = await renderPage(p, Q.side);
        const jpg = await toBlob(c, 'image/jpeg', Q.q);
        const img = await doc.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
        const L = E.layout(c.width, c.height, S.set.size, margin, Math.max(c.width, c.height) / 11);
        const page = doc.addPage([L.W, L.H]);
        page.drawImage(img, { x: L.x, y: L.y, width: L.w, height: L.h });
        c.width = c.height = 0;
      }
      busy(true, 'Saving the PDF…');
      doc.setTitle(name.replace(/\.pdf$/i, '')); doc.setProducer('JB Scan'); doc.setCreator('JB Scan');
      const bytes = await doc.save();
      if (S.pdf) URL.revokeObjectURL(S.pdf.url);
      const blob = new Blob([bytes], { type: 'application/pdf' });
      S.pdf = { blob, url: URL.createObjectURL(blob), name, pages: S.pages.length };
      const box = document.getElementById('result');
      if (box) { box.innerHTML = resultHtml(); box.hidden = false; box.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    } catch (e) { toast('The PDF could not be made. Try “Smaller file”, or fewer pages at a time.', 6000); }
    finally { busy(false); }
  }
  function savePdf() {
    const r = S.pdf; if (!r) return;
    const a = document.createElement('a'); a.href = r.url; a.download = r.name; document.body.appendChild(a); a.click(); a.remove();
    S.dirty = false; toast('Saved ' + r.name);
  }
  async function sharePdf() {
    const r = S.pdf; if (!r) return;
    try { await navigator.share({ files: [new File([r.blob], r.name, { type: 'application/pdf' })], title: r.name }); S.dirty = false; }
    catch (e) { if (e && e.name !== 'AbortError') toast('Sharing did not work. Use Save instead.'); }
  }

  // ---------- camera ----------
  const cam = { on: false, stream: null, track: null, busy: false, torch: false };
  const $ = id => document.getElementById(id);
  function camCount() {
    const n = S.pages.length;
    $('cam-count').textContent = S.retake ? 'Retake page ' + (S.pages.indexOf(byId(S.retake)) + 1) : plural(n, 'page');
    const last = S.pages[n - 1], th = $('cam-thumb');
    if (last && last.prev && !S.retake) { th.src = last.prev; th.hidden = false; } else th.hidden = true;
  }
  function camMsg(t, ms) {
    const m = $('cam-msg'); m.textContent = t; m.hidden = !t;
    clearTimeout(camMsg.t); if (t && ms) camMsg.t = setTimeout(() => { m.hidden = true; }, ms);
  }
  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { $('pick-cam').click(); return; }
    try {
      cam.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
    } catch (e) {
      toast('The camera could not be opened here, so the phone’s camera app will open instead.', 6000);
      $('pick-cam').click(); return;
    }
    cam.track = cam.stream.getVideoTracks()[0];
    cam.on = true; cam.busy = false; cam.torch = false;
    const v = $('cam-video'); v.srcObject = cam.stream;
    try { await v.play(); } catch (e) { }
    $('cam').hidden = false; document.body.style.overflow = 'hidden';
    let caps = {}; try { caps = cam.track.getCapabilities ? cam.track.getCapabilities() : {}; } catch (e) { }
    $('cam-torch').hidden = !caps.torch; $('cam-torch').setAttribute('aria-pressed', 'false');
    camCount();
    camMsg('Hold the phone above the page so the page fills most of the screen.', 3500);
    if (location.hash !== '#/camera') history.pushState(null, '', '#/camera');
  }
  function stopCamera() {
    if (cam.stream) cam.stream.getTracks().forEach(t => t.stop());
    cam.stream = cam.track = null; cam.on = false;
    $('cam-video').srcObject = null; $('cam').hidden = true; document.body.style.overflow = '';
  }
  async function grab() {
    const v = $('cam-video');
    if (window.ImageCapture && cam.track) {
      try {
        const ic = new ImageCapture(cam.track);
        const blob = await Promise.race([ic.takePhoto(), new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 4000))]);
        return canvasOf(await loadImage(blob), SRC_SIDE);
      } catch (e) { }
    }
    if (!v.videoWidth) throw new Error('nocam');
    return canvasOf(v, SRC_SIDE, v.videoWidth, v.videoHeight);
  }
  async function shoot() {
    if (!cam.on || cam.busy) return;
    cam.busy = true; $('cam-shoot').disabled = true;
    const f = $('cam-flash'); f.classList.add('on'); setTimeout(() => f.classList.remove('on'), 60);
    try {
      const c = await grab();
      const retake = S.retake; S.retake = null;
      const p = await addCanvas(c, retake);
      if (retake) { closeCamera('#/edit/' + p.id); return; }
      camMsg(p.found ? '' : 'The page edges were not clear. You can fix the corners afterwards.', 2500);
      queue.then(camCount); camCount();
    } catch (e) { camMsg('The picture could not be taken. Try again.', 2500); }
    finally { cam.busy = false; $('cam-shoot').disabled = false; }
  }
  function closeCamera(to) {
    S.retake = null;
    stopCamera();
    location.replace(to || (S.pages.length ? '#/pages' : '#/'));
  }
  $('cam-shoot').addEventListener('click', shoot);
  $('cam-done').addEventListener('click', () => closeCamera());
  $('cam-cancel').addEventListener('click', () => closeCamera());
  $('cam-torch').addEventListener('click', async () => {
    cam.torch = !cam.torch;
    try { await cam.track.applyConstraints({ advanced: [{ torch: cam.torch }] }); $('cam-torch').setAttribute('aria-pressed', String(cam.torch)); }
    catch (e) { cam.torch = false; }
  });
  document.addEventListener('keydown', e => { if (cam.on && (e.key === ' ' || e.key === 'Enter') && e.target === document.body) { e.preventDefault(); shoot(); } if (cam.on && e.key === 'Escape') closeCamera(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && cam.on) closeCamera(); });

  // ---------- events ----------
  const pick = $('pick'), pickCam = $('pick-cam');
  pick.addEventListener('change', () => { const f = pick.files; if (f && f.length) addFiles(f).then(() => { pick.value = ''; }); });
  pickCam.addEventListener('change', () => { const f = pickCam.files; if (f && f.length) addFiles(f).then(() => { pickCam.value = ''; }); });

  function move(id, d) {
    const i = S.pages.findIndex(p => p.id === id), j = i + d;
    if (i < 0 || j < 0 || j >= S.pages.length) return;
    const t = S.pages[i]; S.pages[i] = S.pages[j]; S.pages[j] = t;
    S.pdf = null; renderPages();
    const b = document.querySelector('[data-act="' + (d < 0 ? 'up' : 'down') + '"][data-id="' + id + '"]');
    if (b && !b.disabled) b.focus();
  }
  function remove(id) {
    const i = S.pages.findIndex(p => p.id === id); if (i < 0) return;
    if (!confirm('Delete page ' + (i + 1) + '?')) return;
    const [p] = S.pages.splice(i, 1); if (p.prev) URL.revokeObjectURL(p.prev);
    if (S.dec && S.dec.id === id) S.dec = null;
    S.pdf = null;
    if (!S.pages.length) { go('#/'); return; }
    if (/^#\/edit\//.test(location.hash)) go('#/edit/' + S.pages[Math.min(i, S.pages.length - 1)].id); else renderPages();
  }
  function setFilter(f, scope) {
    S.pdf = null; S.dirty = true;
    if (scope === 'one' && ed.p) { ed.p.filter = f; refresh(ed.p); }
    else { S.pages.forEach(p => { if (p.filter !== f) { p.filter = f; refresh(p); } }); }
    S.set.filter = f; saveSettings();
    document.querySelectorAll('[data-filter]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filter === f)));
  }

  main.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const act = b.dataset.act, id = +b.dataset.id;
    if (b.dataset.filter) { setFilter(b.dataset.filter, b.dataset.scope); return; }
    if (b.dataset.set) {
      S.set[b.dataset.set] = b.dataset.val; saveSettings(); S.pdf = null;
      b.parentNode.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      const r = document.getElementById('result'); if (r) r.hidden = true;
      return;
    }
    if (act === 'camera') { S.retake = null; startCamera(); }
    else if (act === 'pick') { S.retake = null; pick.click(); }
    else if (act === 'samples') addSamples();
    else if (act === 'up') move(id, -1);
    else if (act === 'down') move(id, 1);
    else if (act === 'rot') { const p = byId(id); p.rot = (p.rot + 1) % 4; S.pdf = null; renderPages(); refresh(p); }
    else if (act === 'rotl' || act === 'rotr') { ed.p.rot = (ed.p.rot + (act === 'rotr' ? 1 : 3)) % 4; S.pdf = null; refresh(ed.p); }
    else if (act === 'retake') { S.retake = id; startCamera(); }
    else if (act === 'del') remove(id);
    else if (act === 'auto') {
      const d = detect(ed.src); ed.p.quad = d.quad; ed.p.found = d.found; S.pdf = null; drawCorners(); refresh(ed.p);
      document.getElementById('corner-info').textContent = d.found ? 'The page was found.' : 'The page edges were not clear. Drag each corner onto a corner of the page.';
    }
    else if (act === 'whole') { ed.p.quad = E.fullFrame(ed.p.w, ed.p.h); ed.p.found = true; S.pdf = null; drawCorners(); refresh(ed.p); document.getElementById('corner-info').textContent = 'Using the whole photo.'; }
    else if (act === 'clear') {
      if (!confirm('Remove all ' + plural(S.pages.length, 'page') + '?')) return;
      S.pages.forEach(p => { if (p.prev) URL.revokeObjectURL(p.prev); }); S.pages = []; S.dec = null; S.pdf = null; S.dirty = false; go('#/');
    }
    else if (act === 'build') buildPdf();
    else if (act === 'save') savePdf();
    else if (act === 'share') sharePdf();
  });
  main.addEventListener('input', e => { if (e.target.id === 'fname') { S.fileName = e.target.value; if (S.pdf) S.pdf.name = E.safeName(S.fileName); } });
  document.addEventListener('dragover', e => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') >= 0) e.preventDefault(); });
  document.addEventListener('drop', e => { const f = e.dataTransfer && e.dataTransfer.files; if (f && f.length) { e.preventDefault(); addFiles(f); } });
  window.addEventListener('beforeunload', e => { if (S.dirty && S.pages.length) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- theme ----------
  const themeBtn = $('theme');
  function applyTheme(t) {
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t); else document.documentElement.removeAttribute('data-theme');
    themeBtn.textContent = t === 'light' ? 'Light' : t === 'dark' ? 'Dark' : 'Auto';
    themeBtn.setAttribute('aria-label', 'Theme: ' + themeBtn.textContent + '. Change theme');
  }
  themeBtn.addEventListener('click', () => {
    let c = 'auto'; try { c = localStorage.getItem(THEME) || 'auto'; } catch (e) { }
    const next = c === 'auto' ? 'light' : c === 'light' ? 'dark' : 'auto';
    try { localStorage.setItem(THEME, next); } catch (e) { }
    applyTheme(next);
  });
  try { applyTheme(localStorage.getItem(THEME) || 'auto'); } catch (e) { applyTheme('auto'); }

  // ---------- install ----------
  let installPrompt = null, workerReady = !('serviceWorker' in navigator);
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function isInstalled() { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }
  function refreshInstall() {
    const can = !isInstalled() && ((installPrompt !== null && workerReady) || isIOS);
    const banner = $('install-banner'), top = $('install-top');
    if (banner) banner.hidden = !can;
    if (top) top.hidden = !can || !!banner;
  }
  function startInstall() {
    if (installPrompt) { const p = installPrompt; p.prompt(); p.userChoice.then(c => { if (c && c.outcome === 'accepted') installPrompt = null; refreshInstall(); }); return; }
    if (isIOS) { const dlg = $('ios-install'); if (dlg && dlg.showModal) dlg.showModal(); else alert('To install: tap Share, then Add to Home Screen.'); }
  }
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; refreshInstall(); });
  window.addEventListener('appinstalled', () => { installPrompt = null; refreshInstall(); });
  document.addEventListener('click', e => { const t = e.target; if (t && (t.id === 'install-main' || t.id === 'install-top')) startInstall(); });
  window.addEventListener('hashchange', () => { refreshInstall(); route(); });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => { });
    navigator.serviceWorker.ready.then(() => { workerReady = true; refreshInstall(); });
  }

  window.SCApp = { S, renderPage, buildPdf };
  route();
})();
