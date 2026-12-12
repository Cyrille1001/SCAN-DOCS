if (typeof pdfjsLib !== 'undefined') pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js?v=12';
const MAX_PAGES = (typeof CONFIG !== 'undefined' && CONFIG.MAX_PAGES) || 50;

const OCR = {
  accepted: f => /\.(jpe?g|png|pdf)$/i.test(f.name),

  // Lit une page (image source non tournée) : rotation demandée + préparation de l'image.
  // Si la page paraît illisible (texte sans mots-clés), essaie automatiquement 180°, 90° puis 270°.
  // Mode « auto » : lecture avec redressement seul (rapide, fidèle sur les bons scans) ; si le résultat est incomplet,
  // seconde lecture avec amélioration complète (éclairage, contraste) ; on garde la meilleure.
  async lire(worker, base, rot, mode, auto = true) {
    let best = null;
    const tente = async (r, m) => {
      const t = (await worker.recognize(Img.prepare(Img.rotate(base, r), m))).data.text;
      const c = { t, r, sc: Extract.score(t), q: Extract.qualite(t) };
      if (!best || c.q > best.q || (c.q === best.q && c.sc > best.sc)) best = c;
    };
    const complet = () => best.q >= 9, illisible = () => best.sc < 3 && best.t.replace(/\s/g, '').length > 80;
    const base_ = mode === 'auto' ? 'deskew' : mode;
    // Page couchée (90°/270°) : on la remet debout avant la première lecture, sans perdre de temps sur du texte illisible
    const couchee = auto && Img.sideways(Img.rotate(base, rot)), r0 = couchee ? (rot + 90) % 360 : rot;
    await tente(r0, base_);
    if (auto && illisible()) await tente((r0 + 180) % 360, base_);   // à l'envers (ou autre sens si couchée)
    // lecture incomplète (image sombre, pâle, ombrée) : seconde lecture avec amélioration complète, à l'orientation trouvée
    if (mode === 'auto' && !complet()) await tente(best.sc >= 3 ? best.r : r0, 'auto');
    return { text: best.t, rot: best.r };
  },

  // Ouvre un fichier et lance la lecture des pages EN ARRIÈRE-PLAN, une par une.
  // Session : { total, read, mode, rot[], manual[], auto[], ready[], text(i), all(), preview(n), reread(i), cancel() }
  async open(file, onDone = () => {}, mode = 'auto') {
    let pdf = null, total = 1, img = null;
    if (/\.pdf$/i.test(file.name)) {
      pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      total = pdf.numPages;
    } else {
      const bmp = await createImageBitmap(file), k = Math.min(1, 3200 / Math.max(bmp.width, bmp.height));
      img = Img.mk(bmp.width * k, bmp.height * k); img.getContext('2d').drawImage(bmp, 0, 0, img.width, img.height);
    }
    const read = Math.min(total, MAX_PAGES);
    const worker = await Tesseract.createWorker('fra+eng', 1, { workerPath: 'lib/worker.min.js', corePath: 'lib/core', langPath: 'lib/lang' });
    // Mode 6 (bloc de texte, lignes conservées) + espaces conservés : les colonnes des bulletins restent lisibles
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
    const s = { total, read, pdf, mode, done: 0, cancelled: false, ready: [], texts: [], rot: [], manual: [], auto: [], counted: [] };
    let chain = Promise.resolve();

    const page = async (i, scale) => {
      if (!pdf) return img;
      const p = await pdf.getPage(i + 1), vp = p.getViewport({ scale }), c = Img.mk(vp.width, vp.height);
      await p.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise; return c;
    };
    const job = (i, first) => async () => {
      let base = null;
      try {
        if (s.cancelled) return '';
        base = await page(i, 3);
        const r = await OCR.lire(worker, base, s.rot[i] || 0, s.mode, !s.manual[i]);
        if (r.rot !== (s.rot[i] || 0)) { s.rot[i] = r.rot; s.auto[i] = r.rot; }   // page pivotée automatiquement
        return r.text;
      } catch (e) { return ''; }
      finally {
        if (pdf && base) base.width = base.height = 0;
        s.ready[i] = true;
        if (!s.counted[i]) { s.counted[i] = true; s.done++; onDone(s.done, read); }
      }
    };
    for (let i = 0; i < read; i++) s.texts[i] = chain = chain.then(job(i, true));

    s.text = i => s.texts[i];
    s.all = async () => (await Promise.all(s.texts)).map((t, i) => `\n--- Page ${i + 1} ---\n` + t).join('');
    // Relit une page (après rotation manuelle ou changement du mode d'amélioration)
    s.reread = i => { s.ready[i] = false; return (s.texts[i] = chain = chain.then(job(i, false))); };
    s.cancel = () => { s.cancelled = true; chain.then(() => worker.terminate()).catch(() => {}); };
    // Aperçu (page n, à partir de 1), avec la rotation courante
    s.preview = async n => {
      const src = await page(n - 1, 1.4), k = Math.min(1, 1600 / Math.max(src.width, src.height));
      let c = Img.rotate(src, s.rot[n - 1] || 0);
      if (k < 1) { const d = Img.mk(c.width * k, c.height * k); d.getContext('2d').drawImage(c, 0, 0, d.width, d.height); c = d; }
      return c.toDataURL('image/jpeg', 0.82);
    };
    return s;
  }
};
