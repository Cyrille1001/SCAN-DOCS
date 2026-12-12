// Préparation des images avant la lecture : rotation, redressement, correction de l'éclairage, contraste, noir et blanc.
// N'utilise que l'API canvas standard.
const Img = (() => {
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  const ctx = c => c.getContext('2d', { willReadFrequently: true });
  const gris = d => { const g = new Uint8Array(d.length >> 2); for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; return g; };

  // Pivote de 90 / 180 / 270 degrés
  const rotate = (src, deg) => {
    deg = ((deg % 360) + 360) % 360; if (!deg) return src;
    const q = deg % 180 === 90, c = mk(q ? src.height : src.width, q ? src.width : src.height), x = ctx(c);
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.translate(c.width / 2, c.height / 2); x.rotate(deg * Math.PI / 180); x.drawImage(src, -src.width / 2, -src.height / 2);
    return c;
  };

  // Angle d'inclinaison du texte (degrés, positif = lignes qui descendent vers la droite) par projection des pixels sombres
  const skewAngle = src => {
    const sc = Math.min(1, 900 / src.width), w = Math.round(src.width * sc), h = Math.round(src.height * sc);
    const c = mk(w, h), x = ctx(c); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(src, 0, 0, w, h);
    const g = gris(x.getImageData(0, 0, w, h).data); let s = 0; for (const v of g) s += v;
    const thr = (s / g.length) * 0.75, X = [], Y = [], pas = Math.max(1, Math.floor(g.length / 150000));
    for (let i = 0; i < g.length; i += pas) if (g[i] < thr) { X.push(i % w); Y.push((i / w) | 0); }
    if (X.length < 500) return 0;
    const bins = new Float64Array(h + w + 4), off = w + 2;
    const score = deg => {
      const r = deg * Math.PI / 180, co = Math.cos(r), si = Math.sin(r); bins.fill(0);
      for (let i = 0; i < X.length; i++) bins[Math.round(Y[i] * co - X[i] * si) + off]++;
      let t = 0; for (let i = 0; i < bins.length; i++) t += bins[i] * bins[i]; return t;
    };
    let best = 0, bs = score(0); const base = bs;
    for (let a = -8; a <= 8; a += 0.5) { const v = score(a); if (v > bs) { bs = v; best = a; } }
    for (let a = best - 0.5; a <= best + 0.5; a += 0.1) { const v = score(a); if (v > bs) { bs = v; best = a; } }
    return Math.abs(best) >= 0.4 && bs > base * 1.02 ? Math.round(best * 10) / 10 : 0;
  };
  const redresse = (src, deg) => {
    const c = mk(src.width, src.height), x = ctx(c); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.translate(c.width / 2, c.height / 2); x.rotate(-deg * Math.PI / 180); x.drawImage(src, -src.width / 2, -src.height / 2); return c;
  };

  // Niveaux de gris, éclairage uniformisé (ombres), contraste étiré ; en option noir et blanc (seuil d'Otsu)
  const enhance = (src, bw) => {
    const w = src.width, h = src.height, c = mk(w, h), x = ctx(c); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(src, 0, 0);
    const im = x.getImageData(0, 0, w, h), d = im.data, g = gris(d);
    const bw_ = Math.max(8, Math.round(w / 24)), bh_ = Math.max(8, Math.round(h / 24)), cw = Math.ceil(w / bw_), ch = Math.ceil(h / bh_);
    const sum = new Float64Array(cw * ch), cnt = new Float64Array(cw * ch);
    for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) { const k = ((y / bh_) | 0) * cw + ((xx / bw_) | 0); sum[k] += g[y * w + xx]; cnt[k]++; }
    const sm = mk(cw, ch), sx = ctx(sm), si = sx.createImageData(cw, ch);
    for (let k = 0; k < cw * ch; k++) { const v = Math.max(1, sum[k] / cnt[k]); si.data[k * 4] = si.data[k * 4 + 1] = si.data[k * 4 + 2] = v; si.data[k * 4 + 3] = 255; }
    sx.putImageData(si, 0, 0);
    const bgc = mk(w, h), bx = ctx(bgc); bx.imageSmoothingEnabled = true; bx.drawImage(sm, 0, 0, cw, ch, 0, 0, w, h);
    const bg = bx.getImageData(0, 0, w, h).data, n = new Uint8Array(w * h), hist = new Uint32Array(256);
    for (let i = 0; i < n.length; i++) { const v = Math.min(255, (g[i] * 235) / Math.max(24, bg[i * 4])); n[i] = v; hist[v | 0]++; }
    const pct = p => { let a = 0; for (let v = 0; v < 256; v++) { a += hist[v]; if (a >= n.length * p) return v; } return 255; };
    const lo = pct(0.005), hi = Math.max(lo + 30, pct(0.6));
    const st = new Uint8Array(w * h), h2 = new Uint32Array(256);
    for (let i = 0; i < n.length; i++) { const v = Math.max(0, Math.min(255, ((n[i] - lo) * 255) / (hi - lo))); st[i] = v; h2[v | 0]++; }
    let thr = -1;
    if (bw) {   // Otsu
      let tot = 0, sB = 0, wB = 0, mx = 0; for (let v = 0; v < 256; v++) tot += v * h2[v];
      for (let v = 0; v < 256; v++) { wB += h2[v]; if (!wB) continue; const wF = n.length - wB; if (!wF) break; sB += v * h2[v]; const mB = sB / wB, mF = (tot - sB) / wF, b = wB * wF * (mB - mF) * (mB - mF); if (b > mx) { mx = b; thr = v; } }
      thr = Math.min(250, thr * 1.1);   // légèrement relevé pour garder le texte pâle
    }
    for (let i = 0; i < st.length; i++) { const v = thr >= 0 ? (st[i] > thr ? 255 : 0) : st[i]; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
    x.putImageData(im, 0, 0); return c;
  };

  // Page « couchée » (tournée de 90° ou 270°) ? Les lignes de texte créent un profil de lignes plus contrasté que le profil de colonnes.
  const sideways = src => {
    const sc = Math.min(1, 700 / Math.max(src.width, src.height)), w = Math.round(src.width * sc), h = Math.round(src.height * sc);
    const c0 = mk(w, h), x0 = ctx(c0); x0.fillStyle = '#fff'; x0.fillRect(0, 0, w, h); x0.drawImage(src, 0, 0, w, h);
    const c = enhance(c0, false), x = ctx(c);   // éclairage uniformisé : les ombres ne faussent pas le profil
    const g = gris(x.getImageData(0, 0, w, h).data); let s = 0; for (const v of g) s += v;
    const thr = (s / g.length) * 0.75, R = new Float64Array(h), C = new Float64Array(w);
    for (let i = 0; i < g.length; i++) if (g[i] < thr) { R[(i / w) | 0]++; C[i % w]++; }
    const cv = a => { const m = a.reduce((p, q) => p + q, 0) / a.length; if (!m) return 0; return Math.sqrt(a.reduce((p, q) => p + (q - m) * (q - m), 0) / a.length) / m; };
    return cv(C) > cv(R) * 1.2;
  };
  // mode : 'off' (aucun), 'deskew' (redressement seul), 'auto' (redressement + éclairage + contraste), 'bw' (idem + noir et blanc)
  const prepare = (src, mode) => {
    if (mode === 'off') return src;
    try {
      const a = skewAngle(src), s = a ? redresse(src, a) : src;
      return mode === 'deskew' ? s : enhance(s, mode === 'bw');
    } catch (e) { return src; }
  };
  return { rotate, skewAngle, sideways, enhance, prepare, mk };
})();
