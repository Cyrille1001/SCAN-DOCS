if (typeof pdfjsLib !== 'undefined') pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js?v=9';
const MAX_PAGES = (typeof CONFIG !== 'undefined' && CONFIG.MAX_PAGES) || 50;

const OCR = {
  accepted: f => /\.(jpe?g|png|pdf)$/i.test(f.name),

  // Retourne { text, pages, preview, total, read } ; onProgress(0..1, message)
  // Les pages sont lues une par une (un seul moteur OCR réutilisé) pour limiter la mémoire.
  async run(file, onProgress = () => {}) {
    let pdf = null, total = 1, preview = null;
    if (/\.pdf$/i.test(file.name)) {
      onProgress(0, 'Lecture du PDF…');
      pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      total = pdf.numPages;
    } else preview = URL.createObjectURL(file);
    const read = Math.min(total, MAX_PAGES);
    let cur = 0;
    const worker = await Tesseract.createWorker('fra+eng', 1, {
      workerPath: 'lib/worker.min.js', corePath: 'lib/core', langPath: 'lib/lang',   // tout est local : fonctionne sans CDN
      logger: m => { if (m.status === 'recognizing text') onProgress((cur + m.progress) / read, `Lecture de la page ${cur + 1}/${read}…`); }
    });
    let text = '';
    const pages = [];
    try {
      for (cur = 0; cur < read; cur++) {
        let src = file;
        if (pdf) {
          const page = await pdf.getPage(cur + 1);
          const vp = page.getViewport({ scale: 2.2 });
          src = document.createElement('canvas');
          src.width = vp.width; src.height = vp.height;
          await page.render({ canvasContext: src.getContext('2d'), viewport: vp }).promise;
          if (cur === 0) preview = src.toDataURL('image/png');
        }
        const t = (await worker.recognize(src)).data.text;
        pages.push(t); text += `\n--- Page ${cur + 1} ---\n` + t;
        if (pdf) { src.width = src.height = 0; }
      }
    } finally { await worker.terminate(); }
    return { text, pages, preview, total, read };
  }
};
