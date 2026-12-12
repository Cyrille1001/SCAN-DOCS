// Filtres, tris, totaux et regroupements pour la liste et le tableau de bord (logique pure, sans interface).
const Stats = (() => {
  const nombre = v => { const n = parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return isNaN(n) ? null : n; };
  const jma = v => { const m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? new Date(Date.UTC(+m[3], m[2] - 1, +m[1])) : null; };
  const dateISO = v => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? new Date(Date.UTC(+m[1], m[2] - 1, +m[3])) : null; };
  const iso = d => d.toISOString().slice(0, 10);
  const norme = s => String(s || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]/g, '');
  const date = r => jma(r.data.date_cnt);
  const RECHERCHE = ['connaissement', 'fournisseur', 'transporteur', 'n_tracteur', 'origine', 'certification', 'proprietaire', 'date_cnt', 'page'];
  const VIDE = '__vide__';
  const egal = (filtre, valeur) => (filtre === VIDE ? !norme(valeur) : norme(valeur) === norme(filtre));

  // Filtres : q (mots, tous requis), du / au (aaaa-mm-jj, sur la date CNT), fournisseur, certification, type
  const filtrer = (rows, f = {}) => {
    const mots = String(f.q || '').split(/\s+/).map(norme).filter(Boolean), du = dateISO(f.du), au = dateISO(f.au);
    return rows.filter(r => {
      if (f.type && r.doc_type !== f.type) return false;
      if (f.fournisseur && !egal(f.fournisseur, r.data.fournisseur)) return false;
      if (f.certification && !egal(f.certification, r.data.certification)) return false;
      if (du || au) { const d = date(r); if (!d || (du && d < du) || (au && d > au)) return false; }
      if (mots.length) { const foin = RECHERCHE.map(k => norme(r.data[k])).join(' '); if (!mots.every(m => foin.includes(m))) return false; }
      return true;
    });
  };

  const CLES = {
    date: r => { const d = date(r); return d ? d.getTime() : null; },
    type: r => r.doc_type, connaissement: r => r.data.connaissement, fournisseur: r => r.data.fournisseur, certification: r => r.data.certification,
    sacs: r => nombre(r.data.sacs_acceptes), livre: r => nombre(r.data.poids_net_livre), paye: r => nombre(r.data.poids_net_paye)
  };
  // Tri (dir = 1 croissant, -1 décroissant) ; les valeurs vides sont toujours en dernier
  const trier = (rows, col = 'date', dir = -1) => [...rows].sort((a, b) => {
    const x = CLES[col](a), y = CLES[col](b), vx = x === null || x === '' || x === undefined, vy = y === null || y === '' || y === undefined;
    if (vx || vy) return vx === vy ? 0 : vx ? 1 : -1;
    return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'fr', { numeric: true })) * dir;
  });

  const ajoute = (g, r) => {
    const s = nombre(r.data.sacs_acceptes), l = nombre(r.data.poids_net_livre), p = nombre(r.data.poids_net_paye);
    g.n++; if (s !== null) g.sacs += s; if (l !== null) g.livre += l; if (p !== null) g.paye += p;
    if (p === null) g.sansPoids++;
    if (l !== null && p !== null) { g.lb += l; g.rf += l - p; }          // réfaction : seulement si les deux poids sont connus
    if (l !== null && s !== null) { g.lm += l; g.sm += s; }               // poids moyen par sac
    return g;
  };
  const vide = () => ({ n: 0, sacs: 0, livre: 0, paye: 0, sansPoids: 0, lb: 0, rf: 0, lm: 0, sm: 0 });
  const totaux = rows => { const t = rows.reduce(ajoute, vide()); t.sansDate = rows.filter(r => !date(r)).length; t.refPct = t.lb ? (t.rf / t.lb) * 100 : 0; t.moyenSac = t.sm ? t.lm / t.sm : 0; return t; };

  // Regroupement : fn(r) → { cle, label } ou null (ignoré). Le libellé affiché est la graphie la plus fréquente.
  const grouper = (rows, fn) => {
    const m = new Map();
    for (const r of rows) {
      const k = fn(r); if (!k) continue;
      let g = m.get(k.cle); if (!g) { g = Object.assign(vide(), { cle: k.cle, label: k.label, graphies: new Map() }); m.set(k.cle, g); }
      ajoute(g, r); g.graphies.set(k.label, (g.graphies.get(k.label) || 0) + 1);
    }
    return [...m.values()].map(g => { g.label = [...g.graphies.entries()].sort((a, b) => b[1] - a[1])[0][0]; delete g.graphies; g.refPct = g.lb ? (g.rf / g.lb) * 100 : 0; return g; });
  };
  const parNom = k => r => { const v = String(r.data[k] || '').trim(), n = norme(v); return n ? { cle: n, label: v } : { cle: VIDE, label: '(non renseigné)' }; };
  const parPeriode = gran => r => {
    const d = date(r); if (!d) return null;
    if (gran === 'jour') return { cle: iso(d), label: d.toLocaleDateString('fr-FR', { timeZone: 'UTC' }) };
    if (gran === 'semaine') { const l = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 864e5); return { cle: iso(l), label: 'Sem. du ' + l.toLocaleDateString('fr-FR', { timeZone: 'UTC' }) }; }
    return { cle: iso(d).slice(0, 7), label: d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }) };
  };
  // Bornes (aaaa-mm-jj) d'une période regroupée
  const bornes = (cle, gran) => {
    if (gran === 'jour') return { du: cle, au: cle };
    if (gran === 'semaine') return { du: cle, au: iso(new Date(dateISO(cle).getTime() + 6 * 864e5)) };
    const [y, m] = cle.split('-').map(Number); return { du: cle + '-01', au: iso(new Date(Date.UTC(y, m, 0))) };
  };
  // Périodes prédéfinies ; la campagne cacao va du 1er octobre au 30 septembre
  const preset = (nom, t = new Date()) => {
    const y = t.getFullYear(), m = t.getMonth(), p = (a, b, c) => `${a}-${String(b + 1).padStart(2, '0')}-${String(c).padStart(2, '0')}`, fin = (a, b) => new Date(a, b + 1, 0).getDate();
    if (nom === 'mois') return { du: p(y, m, 1), au: p(y, m, fin(y, m)) };
    if (nom === 'moisPrec') { const d = new Date(y, m - 1, 1), a = d.getFullYear(), b = d.getMonth(); return { du: p(a, b, 1), au: p(a, b, fin(a, b)) }; }
    if (nom === 'campagne') { const a = m >= 9 ? y : y - 1; return { du: `${a}-10-01`, au: `${a + 1}-09-30` }; }
    return { du: '', au: '' };
  };
  const fmt = n => Math.round(n || 0).toLocaleString('fr-FR');
  const tonnes = kg => ((kg || 0) / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  return { nombre, jma, norme, filtrer, trier, totaux, grouper, parNom, parPeriode, bornes, preset, fmt, tonnes, VIDE };
})();
