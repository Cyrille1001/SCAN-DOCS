if (typeof pdfjsLib !== 'undefined') pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js?v=11';
const MAX_PAGES = (typeof CONFIG !== 'undefined' && CONFIG.MAX_PAGES) || 50;

const OCR = {
  accepted: f => /\.(jpe?g|png|pdf)$/i.test(f.name),

  // Ouvre un fichier et lance la lecture des pages EN ARRIÈRE-PLAN, une par une.
  // Retourne une session : { total, read, text(i), all(), preview(n), ready[], cancel() }
  // La page 1 est disponible dès qu'elle est lue ; les suivantes se lisent pendant la saisie.
  async open(file, onDone = () => {}) {
    let pdf = null, total = 1;
    if (/\.pdf$/i.test(file.name)) {
      pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      total = pdf.numPages;
    }
    const read = Math.min(total, MAX_PAGES);
    const worker = await Tesseract.createWorker('fra+eng', 1, { workerPath: 'lib/worker.min.js', corePath: 'lib/core', langPath: 'lib/lang' });
    // Mode 6 (bloc de texte, lignes conservées) + espaces conservés : les colonnes des bulletins restent lisibles
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
    const s = { total, read, pdf, done: 0, cancelled: false, ready: [], texts: [] };
    let chain = Promise.resolve();
    for (let i = 0; i < read; i++) {
      s.texts[i] = chain = chain.then(async () => {
        let canvas = null;
        try {
          if (s.cancelled) return '';
          let src = file;
          if (pdf) {
            const page = await pdf.getPage(i + 1), vp = page.getViewport({ scale: 3 });
            canvas = document.createElement('canvas'); canvas.width = vp.width; canvas.height = vp.height;
            await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
            src = canvas;
          }
          return (await worker.recognize(src)).data.text;
        } catch (e) { return ''; }
        finally { if (canvas) canvas.width = canvas.height = 0; s.ready[i] = true; s.done++; onDone(s.done, read); }
      });
    }
    chain.then(() => worker.terminate());
    let imgUrl = null;
    s.text = i => s.texts[i];
    s.all = async () => (await Promise.all(s.texts)).map((t, i) => `\n--- Page ${i + 1} ---\n` + t).join('');
    s.cancel = () => { s.cancelled = true; };
    s.preview = async n => {
      if (!pdf) return imgUrl || (imgUrl = URL.createObjectURL(file));
      const page = await pdf.getPage(n), vp = page.getViewport({ scale: 1.4 });
      const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const url = c.toDataURL('image/jpeg', 0.8); c.width = c.height = 0; return url;
    };
    return s;
  }
};
