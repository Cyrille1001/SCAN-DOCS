// Règles de lecture réglées sur les bulletins SITAPA / SNCI et les tickets SICOSAP.
// Les valeurs s'arrêtent à 2 espaces consécutifs (colonnes du document) ; les libellés mal lus par l'OCR sont tolérés.
const SEP = '[ \\t]*[:.|&\\-~]*[ \\t|]*';
const FIN = '(?=[ \\t]{2,}|[ \\t]*[|>\\]\\[;…]|[ \\t]*$)';
const NUM = '(\\d{1,3}(?:[ \\u00a0.]\\d{3})+|\\d+)(?:[,.]\\d{1,2})?';
// Caractères que l'OCR confond avec des chiffres (O→0, I/l/|/!→1, S→5, B→8) ; corrigés dans les nombres, dates et N° de connaissement
const CH = '[\\dOoQIl|!SsBb]';
let corrige = false;   // vrai si une correction a eu lieu pendant la lecture du champ en cours
const fixDigits = s => { const r = String(s).replace(/[OoQq]/g, '0').replace(/[Il|!]/g, '1').replace(/[Ss]/g, '5').replace(/[Bb]/g, '8'); if (r !== s) corrige = true; return r; };
const DATE_RE = '([\\dOoIl]{1,2})\\s*[\\/.\\-]\\s*([\\dOoIl]{1,2})\\s*[\\/.\\-]\\s*([\\dOoIl]{4})';
const dateDe = m => (m ? fixDigits(m[1]).padStart(2, '0') + '/' + fixDigits(m[2]).padStart(2, '0') + '/' + fixDigits(m[3]) : '');

const nettoie = s => (s || '').replace(/[À]/g, 'A').replace(/\s+/g, ' ').replace(/^[\s|:.\-_>~\]\[&]+|[\s|:.\-_>~\]\[&]+$/g, '').trim();
const texte = (label, flags = 'im') => t => { const m = t.match(new RegExp('(?:' + label + ')' + SEP + '([^\\n]{2,60}?)' + FIN, flags)); return m ? nettoie(m[1]) : ''; };
const NUMP = '(\\d' + CH + '{0,2}(?:[ \\u00a0.]' + CH + '{3})+|\\d' + CH + '{3,5})';   // poids en kg
const PARASITE = '(?:[^\\d\\n]|\\b\\d{1,2}\\b){0,40}?';      // signes ou chiffres isolés mal lus entre le libellé et la valeur
const chiffres = m => m ? fixDigits(m[1]).replace(/\D/g, '').replace(/^0+(?=\d)/, '') : '';
const poids = label => t => chiffres(t.match(new RegExp('(?:' + label + ')' + PARASITE + NUMP, 'i')));
const entier = label => t => chiffres(t.match(new RegExp('(?:' + label + ')' + PARASITE + '(\\d' + CH + '{1,3})\\b', 'i')));
const sansParasites = f => t => f(t).replace(/(\s+(\S{1,2}|\S*\d\S*))+$/, '');
const premier = (...fns) => t => { for (const f of fns) { const v = f(t); if (v) return v; } return ''; };

// Plaque ivoirienne : les 2 derniers caractères sont des chiffres (code région) -> corrige 0/O/D, 1/I/!
const plaque = t => {
  let v = texte('tracteur')(t).replace(/[!|]/g, '1').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (v.length < 5) return v;
  const c = { O: '0', D: '0', Q: '0', I: '1', L: '1' };
  const fin = v.slice(-2).replace(/./g, ch => c[ch] || ch); if (fin !== v.slice(-2)) corrige = true;
  return v.slice(0, -2) + fin;
};
// Date au format jj/mm/aaaa
const date = (label) => t => { const m = t.match(new RegExp('(?:' + label + ')[^\\d\\n]{0,12}' + DATE_RE, 'i')); return dateDe(m); };
// N° de connaissement : par libellé, sinon par forme (SC111008-2026-2-14)
const connaissement = t => {
  let m = t.match(/\b([S5]C[\dOoIl]{6}-[\dOoIl]{4}-[\dOoIl]{1,2}-[\dOoIl]{1,3}|[A-Z]{2}\d{6}-\d{4}-\d{1,2}-\d{1,3})\b/);
  if (m) return m[1].replace(/^5C/, () => { corrige = true; return 'SC'; }).replace(/[OoIl]/g, ch => fixDigits(ch));
  m = t.match(/Connaissement\s*(?:n[°o])?\s*[:.]?\s*(?!N[°o]\b)([A-Z]{1,3}\d[\w\-]{5,})/i); return m ? m[1].toUpperCase() : '';
};
// Certification = texte sous « Achat » (ex. HERSHEY RAINFOREST, CACAO Certifié)
const achat = t => {
  const L = t.split('\n'), i = L.findIndex(l => /(?<![’'\w])Achat\b/i.test(l));
  if (i < 0) return '';
  for (let j = i + 1; j < Math.min(L.length, i + 3); j++) {
    const segs = L[j].replace(/SAIGIC\s*:?\s*(?:[A-Z]{2}\d{4}-\d+)?/i, ' ').split(/\s{2,}/).map(nettoie)
      .filter(s => /[A-Za-zÀ-ÿ]{3,}\s+[A-Za-zÀ-ÿ]{3,}/.test(s) && !/ACH\d|N°|Bulletin/i.test(s));
    if (segs.length) return segs[0];
  }
  return '';
};
const certifTicket = t => { const m = t.match(/Certifi[eé]?\s*[•*·.\-:€]?\s*([A-Z]{2,6})\b/); return m ? m[1] : ''; };
// Poids net payé = net livré − réfaction si le libellé est illisible
const payeSecours = (livre, ref) => t => { const a = +livre(t), r = +ref(t); return a && r && r < a * 0.1 ? String(a - r) : ''; };

const NET_LIVRE_B = poids('Net\\s*Livr\\S{0,2}');
const NET_LIVRE_T = poids('Net\\s*Produit');
const REFACTION = t => chiffres(t.match(new RegExp('R[ée\\S]faction(?!\\s*\\/)[^\\d\\n]{0,40}(\\d' + CH + '{0,2}(?:[ .]' + CH + '{3})+|\\d' + CH + '{1,5})', 'i')));

const SAC_ACC = entier('Sacs\\s*accept\\S{0,3}'), SAC_DEC = entier('Sacs\\s*D[ée]charg\\S{0,3}'), SAC_BON = entier('Sacs?\\s*Bons');
const vote = (...fns) => t => {
  const v = fns.map(f => f(t)).filter(Boolean), c = {}; v.forEach(x => (c[x] = (c[x] || 0) + 1));
  const best = Object.keys(c).sort((a, b) => c[b] - c[a])[0];
  return best && c[best] >= 2 ? best : v[0] || '';
};
const SACS_B = vote(SAC_ACC, SAC_DEC), SACS_T = vote(SAC_ACC, SAC_DEC, SAC_BON);

const CHAMPS_BULLETIN = [
  { k: 'date_cnt', l: 'Date CNT', get: premier(date('(?:Cnt|ent)\\.?'), date('Date\\s*pes[ée]e'), t => dateDe(t.match(new RegExp(DATE_RE)))) },
  { k: 'connaissement', l: 'Connaissement', get: connaissement },
  { k: 'fournisseur', l: 'Fournisseur', get: texte('(?<!Visa\\s*)[A-Za-zéè]{0,6}isseur') },
  { k: 'n_tracteur', l: 'N° tracteur', get: plaque },
  { k: 'transporteur', l: 'Transporteur', get: texte('Transporteur') },
  { k: 'origine', l: 'Origine', get: sansParasites(texte('rigine')) },
  { k: 'sacs_acceptes', l: 'Sacs acceptés', get: SACS_B },
  { k: 'poids_net_livre', l: 'Poids net livré (kg)', get: NET_LIVRE_B },
  { k: 'poids_net_paye', l: 'Poids net payé (kg)', get: premier(poids('Net\\s*Pay\\S{0,2}'), payeSecours(NET_LIVRE_B, REFACTION)) },
  { k: 'certification', l: 'Certification (achat)', get: achat },
  { k: 'proprietaire', l: 'Propriétaire', get: texte('Propri[ée]taire') }
];
const CHAMPS_TICKET = [
  { k: 'date_cnt', l: 'Date CNT', get: premier(date('\\bDate\\b'), t => dateDe(t.match(new RegExp(DATE_RE)))) },
  { k: 'connaissement', l: 'Connaissement', get: connaissement },
  { k: 'fournisseur', l: 'Fournisseur', get: premier(texte("Centre\\s*d.?\\s*achat"), texte('Livreur\\s*\\/?\\s*Coop\\S*')) },
  { k: 'n_tracteur', l: 'N° tracteur', get: plaque },
  { k: 'transporteur', l: 'Transporteur', get: texte('Transporteur') },
  { k: 'origine', l: 'Origine', get: sansParasites(texte('Lieu\\s+de\\s+d\\S{1,3}part')) },
  { k: 'sacs_acceptes', l: 'Sacs acceptés', get: SACS_T },
  { k: 'poids_net_livre', l: 'Poids net livré (kg)', get: NET_LIVRE_T },
  { k: 'poids_net_paye', l: 'Poids net payé (kg)', get: premier(poids('N[ae]t\\s*Acc?e\\S{1,4}'), payeSecours(NET_LIVRE_T, REFACTION)) },
  { k: 'certification', l: 'Certification (achat)', get: certifTicket },
  { k: 'proprietaire', l: 'Propriétaire', get: premier(texte('Exportateur(?!\\s+Visa)'), texte('Exp[ée]diteur')) }
];
const FIELDS = { bulletin_sitapa: CHAMPS_BULLETIN, ticket_sicosap: CHAMPS_TICKET };
const TYPE_LABEL = { bulletin_sitapa: 'Bulletin SITAPA/SNCI', ticket_sicosap: 'Ticket SICOSAP' };

const Extract = {
  fields: type => FIELDS[type],
  // Nombre de mots-clés attendus retrouvés : faible = page illisible (souvent tournée)
  score(text) { return ['BULLETIN', 'TICKET', 'PESEE', 'Poids', 'Connaissement', 'Fournisseur', 'Propri', 'Transporteur', 'Origine', 'Sacs', 'tracteur', 'Analyse'].filter(k => new RegExp(k, 'i').test(text)).length; },
  // Nombre de champs retrouvés (0 si le type de document n'est pas reconnu) : sert à juger la qualité d'une lecture
  qualite(text) { const t = this.detect(text); return t ? Object.keys(this.run(t, text)).length : 0; },
  // Reconnaît le type de document d'après son texte
  detect(text) {
    if (/TICKET\s+DE\s+PES|SICOSAP|BULLETIN\s+D.?ENTR/i.test(text)) return 'ticket_sicosap';
    if (/BULLETIN\s+DE\s+PES|SITAPA|SNCI/i.test(text)) return 'bulletin_sitapa';
    return null;
  },
  run(type, text) {
    const out = {};
    const notes = [], fixes = [];
    for (const f of FIELDS[type]) { let v = ''; corrige = false; try { v = f.get(text); } catch (e) { /* champ ignoré */ } if (v) { out[f.k] = v; if (corrige) fixes.push(f.l); } }
    if (fixes.length) notes.push('Caractères mal lus corrigés automatiquement (O→0, l→1…) : ' + fixes.join(', '));
    const L = +out.poids_net_livre, ref = +REFACTION(text), P = +out.poids_net_paye;
    // Contrôle arithmétique : net payé = net livré − réfaction
    if (L && ref && ref < L * 0.1) {
      const calc = L - ref;
      if (!P) { out.poids_net_paye = String(calc); notes.push(`Poids net payé calculé : ${L} − réfaction ${ref} = ${calc}`); }
      else if (P !== calc && Math.abs(P - calc) <= 100) { notes.push(`Poids net payé corrigé (${P} → ${calc}) : net livré ${L} − réfaction ${ref}`); out.poids_net_paye = String(calc); }
      else if (P !== calc) notes.push(`Net livré ${L} − réfaction ${ref} = ${calc}, mais net payé lu = ${P} : à vérifier`);
    }
    const A = SAC_ACC(text), D = SAC_DEC(text);
    if (A && D && A !== D) notes.push(`Sacs acceptés lus : ${A}, sacs déchargés lus : ${D} : à vérifier`);
    Object.defineProperty(out, '_notes', { value: notes, enumerable: false });
    return out;
  },
  // Contrôles de cohérence : [{ lvl: 'err' | 'warn', msg }]
  check(d) {
    const r = [], n = k => parseFloat(String(d[k] || '').replace(/\s/g, '').replace(',', '.'));
    ['connaissement', 'date_cnt', 'fournisseur', 'poids_net_paye'].forEach(k => {
      if (!d[k]) r.push({ lvl: 'warn', msg: `Champ vide : ${FIELDS.bulletin_sitapa.find(f => f.k === k).l}` });
    });
    if (d.date_cnt) {
      const m = d.date_cnt.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/), dt = m && new Date(+m[3], m[2] - 1, +m[1]);
      if (!m || dt.getMonth() !== m[2] - 1 || dt.getDate() !== +m[1]) r.push({ lvl: 'err', msg: 'Date CNT invalide (format jj/mm/aaaa)' });
      else if (dt > new Date(Date.now() + 864e5) || m[3] < 2020) r.push({ lvl: 'err', msg: 'Date CNT improbable (future ou trop ancienne)' });
    }
    if (d.connaissement && !/^[A-Z]{2}\d{6}-\d{4}-\d{1,2}-\d{1,3}$/.test(d.connaissement)) r.push({ lvl: 'warn', msg: 'N° de connaissement : format inhabituel (ex. SC111008-2026-2-14)' });
    const L = n('poids_net_livre'), P = n('poids_net_paye'), S = n('sacs_acceptes');
    if (L && P) {
      if (P > L) r.push({ lvl: 'err', msg: 'Le poids net payé dépasse le poids net livré' });
      else if (P < L * 0.95) r.push({ lvl: 'warn', msg: `Écart de ${(100 - P / L * 100).toFixed(1)} % entre poids livré et payé : à vérifier` });
    }
    if (d.sacs_acceptes && (!Number.isInteger(S) || S < 1 || S > 1500)) r.push({ lvl: 'warn', msg: 'Nombre de sacs improbable' });
    if (L && S && (L / S < 30 || L / S > 100)) r.push({ lvl: 'warn', msg: `Poids moyen par sac de ${(L / S).toFixed(1)} kg : à vérifier (poids ou nombre de sacs)` });
    return r;
  }
};
