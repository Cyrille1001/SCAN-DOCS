const $ = s => document.querySelector(s);
let user = null, file = null, rawText = '', records = [];
let formType = 'bulletin_sitapa', curNotes = [], editing = null;   // type de la page affichée, remarques de lecture, document en cours de modification
const h = v => String(v || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

const show = (id, v) => ($(id).hidden = !v);
const say = (el, t, err) => { el.textContent = t; el.classList.toggle('err', !!err); };

// ---------- Authentification ----------
async function auth(kind) {
  const email = $('#email').value.trim(), pwd = $('#pwd').value;
  say($('#authMsg'), 'Un instant…');
  try {
    if (kind === 'in') await DB.signIn(email, pwd);
    else {
      const r = await DB.signUp(email, pwd);
      if (!r.session) say($('#authMsg'), 'Compte créé. Confirmez votre email puis connectez-vous.');
    }
  } catch (e) { say($('#authMsg'), e.message, true); }
}

let lastId;   // évite de recharger deux fois pour le même utilisateur
async function setUser(u) {
  show('#boot', false);
  const id = u ? u.id : null;
  if (id === lastId) return;
  lastId = id; user = u;
  show('#auth', !u); show('#app', !!u); show('#userbox', !!u);
  $('#useremail').textContent = u ? u.email : '';
  if (u) { renderFields(); await loadList(); }
}

// ---------- Formulaire, alertes et doublons ----------
const emptyType = () => ($('#docType').value === 'auto' ? 'bulletin_sitapa' : $('#docType').value);
const typeFor = text => ($('#docType').value === 'auto' ? Extract.detect(text) || 'bulletin_sitapa' : $('#docType').value);
const cle = v => String(v || '').toUpperCase().replace(/\s/g, '');
const doublon = (d, ignoreId) => (d.connaissement ? records.find(r => r.id !== ignoreId && cle(r.data.connaissement) === cle(d.connaissement)) : null);

function renderFields(values = {}, type = emptyType(), box = '#fields') {
  if (box === '#fields') formType = type;
  $(box).innerHTML = Extract.fields(type).map(f =>
    `<label>${f.l}<input data-k="${f.k}" value="${h(values[f.k])}" class="${values[f.k] ? '' : 'vide'}"${VOC_KEYS.includes(f.k) ? ` list="dl-${f.k}"` : ''}></label>`).join('');
  $(box).querySelectorAll('input').forEach(i => i.addEventListener('input', () => {
    i.classList.toggle('vide', !i.value);
    if (box === '#fields') refreshAlerts(); else refreshAlerts('#dlgFields', '#dlgAlerts', editing && editing.id);
  }));
}
const readForm = (box = '#fields') => Object.fromEntries([...$(box).querySelectorAll('input')].map(i => [i.dataset.k, i.value.trim()]));

// ---------- Autocomplétion et harmonisation des valeurs déjà saisies ----------
const VOC_KEYS = ['fournisseur', 'transporteur', 'origine', 'certification', 'proprietaire'];
let vocab = {};
const norme = s => String(s || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]/g, '');
const lev = (a, b) => { const d = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } } return d[b.length]; };
function buildVocab() {
  VOC_KEYS.forEach(k => {
    const m = new Map(); records.forEach(r => { const v = String(r.data[k] || '').trim(); if (v) m.set(v, (m.get(v) || 0) + 1); });
    vocab[k] = [...m.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]);   // les plus fréquentes d'abord
    let dl = $('#dl-' + k); if (!dl) { dl = document.createElement('datalist'); dl.id = 'dl-' + k; document.body.appendChild(dl); }
    dl.innerHTML = vocab[k].map(v => `<option value="${h(v)}">`).join('');
  });
}
// Même valeur à la casse/espaces/ponctuation près → graphie déjà utilisée ; à 1 caractère près → proposée avec remarque
function snap(k, v) {
  const n = norme(v); if (!n) return null;
  for (const c of vocab[k] || []) {
    const m = norme(c);
    if (m === n) return c === v ? null : { value: c, exact: true };
    if (n.length >= 6 && Math.abs(m.length - n.length) <= 1 && lev(m, n) <= (n.length >= 12 ? 2 : 1)) return { value: c };
  }
  return null;
}
function lireChamps(type, text) {
  const found = Extract.run(type, text), notes = [...found._notes];
  for (const k of VOC_KEYS) if (found[k]) {
    const r = snap(k, found[k]); if (!r) continue;
    if (!r.exact) notes.push(`${Extract.fields(type).find(f => f.k === k).l} « ${found[k]} » remplacé par « ${r.value} » (déjà saisi) : vérifiez`);
    found[k] = r.value;
  }
  return { found, notes };
}

// Contrôles de cohérence + doublons + remarques de lecture ; retourne la liste des alertes
function refreshAlerts(box = '#fields', alertBox = '#alerts', ignoreId = (pages[idx] || {}).id) {
  const d = readForm(box), items = box === '#fields' ? curNotes.map(msg => ({ lvl: 'warn', msg })) : [];
  items.push(...Extract.check(d));
  const dup = doublon(d, ignoreId);
  if (dup) items.push({ lvl: 'err', msg: `Doublon : le connaissement ${d.connaissement} est déjà enregistré${dup.data.page ? ` (page ${dup.data.page})` : ''} le ${new Date(dup.created_at).toLocaleDateString('fr-FR')}` });
  $(alertBox).innerHTML = items.map(i => `<li class="${i.lvl}">${h(i.msg)}</li>`).join('');
  return items;
}
const confirmerSiErreur = items => {
  const e = items.filter(i => i.lvl === 'err');
  return !e.length || confirm('Points bloquants :\n- ' + e.map(i => i.msg).join('\n- ') + '\n\nEnregistrer quand même ?');
};

// ---------- Scan : lecture en arrière-plan, saisie page par page ----------
let session = null, idx = 0, pages = {}, uploaded = null, curText = '';   // pages[i] = { st: 'saved' | 'skipped', id, type, data }
const isMulti = () => !!session && session.read > 1 && $('#multi').checked;
const nb = st => Object.values(pages).filter(p => p.st === st).length;
const limitNote = () => (session && session.total > session.read ? ` · limite : ${session.read} pages lues sur ${session.total} (MAX_PAGES dans config.js)` : '');

async function handleFile(f) {
  if (!f) return;
  if (!OCR.accepted(f)) return say($('#status'), 'Format non accepté. Utilisez JPG, JPEG, PNG ou PDF.', true);
  reset();                                   // annule une éventuelle lecture précédente
  file = f; show('#prog', true); $('#prog').value = 0;
  say($('#status'), 'Préparation de la lecture…');
  try {
    zoom = 1; applyZoom();
    const s = await OCR.open(f, (d, n) => { $('#prog').value = d / n; if (d === n) show('#prog', false); }, $('#enh').value);
    session = s;
    $('#preview').src = await s.preview(1); show('#pv', true);
    $('#multi').checked = true; show('#multiOpt', s.read > 1);
    await refresh(true);
  } catch (e) { say($('#status'), 'Lecture impossible : ' + e.message, true); show('#prog', false); }
}

async function refresh(restart) {
  if (!session) return;
  const s = session, multi = isMulti();
  show('#wiz', multi); show('#btnSkip', multi); show('#btnPrev', multi);
  if (multi) { if (restart) { idx = 0; pages = {}; } return showPage(); }
  $('#btnSave').textContent = 'Enregistrer'; $('#btnSave').disabled = true;
  say($('#status'), 'Lecture du document…');
  const text = await s.all(); if (session !== s) return;
  rawText = text; $('#raw').textContent = text;
  const type = typeFor(text), r = lireChamps(type, text), found = r.found;
  curNotes = r.notes; if (s.auto[0]) curNotes.push(`Page redressée automatiquement (pivotée de ${s.auto[0]}°).`);
  renderFields(found, type);
  say($('#status'), `${TYPE_LABEL[type]} : ${Object.keys(found).length} champ(s) sur ${Extract.fields(type).length} reconnus. Vérifiez puis enregistrez.` + limitNote());
  refreshAlerts('#fields', '#alerts', null);
  $('#btnSave').disabled = false;
}

async function showPage() {
  const my = idx, s = session, total = s.read, last = my === total - 1, p = pages[my], saved = p && p.st === 'saved';
  $('#btnSave').disabled = $('#btnSkip').disabled = true; $('#btnPrev').disabled = my === 0;
  $('#btnSave').textContent = (saved ? 'Mettre à jour' : 'Enregistrer') + (last ? ' et terminer' : ' et suivant');
  $('#btnSkip').textContent = saved ? (last ? 'Terminer' : 'Page suivante') : (last ? 'Ignorer et terminer' : 'Passer cette page');
  $('#wizInfo').textContent = `Page ${my + 1} sur ${total} · ${nb('saved')} enregistrée(s) · ${nb('skipped')} ignorée(s)` + limitNote();
  $('#wizProg').value = (nb('saved') + nb('skipped')) / total;
  s.preview(my + 1).then(u => { if (session === s && idx === my) $('#preview').src = u; });
  if (!s.ready[my]) say($('#status'), `Lecture de la page ${my + 1} en cours…`);
  const t = await s.text(my);
  if (session !== s || idx !== my) return;
  curText = t; $('#raw').textContent = t;
  let type, n;
  if (saved) { type = p.type; renderFields(p.data, type); curNotes = []; n = 99; }
  else {
    type = typeFor(t); const r = lireChamps(type, t); n = Object.keys(r.found).length; curNotes = r.notes;
    if (s.auto[my]) curNotes.push(`Page redressée automatiquement (pivotée de ${s.auto[my]}°).`);
    renderFields(r.found, type);
  }
  $('#wizType').textContent = TYPE_LABEL[type] + ($('#docType').value === 'auto' && !saved ? ' (détecté automatiquement)' : '');
  const items = refreshAlerts('#fields', '#alerts', p && p.id);
  say($('#status'), saved ? 'Page déjà enregistrée : vous pouvez la corriger puis « Mettre à jour ».'
    : n >= 3 ? `${n} champ(s) sur ${Extract.fields(type).length} reconnus. Vérifiez puis enregistrez.`
             : 'Peu ou pas de données lues sur cette page (couverture, page vide ?). Complétez-la ou passez à la suivante.');
  $('#btnSave').disabled = $('#btnSkip').disabled = false;
}

function next() { if (idx + 1 < session.read) { idx++; showPage(); } else finish(); }
function finish() {
  const msg = `Terminé : ${nb('saved')} document(s) enregistré(s), ${nb('skipped')} page(s) ignorée(s).`;
  reset(); say($('#status'), msg);
}

async function save() {
  const multi = isMulti(), type = formType;
  if (!confirmerSiErreur(refreshAlerts())) return;
  $('#btnSave').disabled = $('#btnSkip').disabled = true; say($('#status'), 'Enregistrement…');
  try {
    if (file && !uploaded) uploaded = await DB.upload(user.id, file);
    if (multi) {
      const data = { ...readForm(), page: String(idx + 1) }, p = pages[idx];
      const rec = p && p.st === 'saved' ? await DB.update(p.id, { doc_type: type, data }) : await DB.insert({ doc_type: type, data, raw_text: curText, file_path: uploaded });
      pages[idx] = { st: 'saved', id: rec.id, type, data };
      await loadList(); next();
    } else {
      await DB.insert({ doc_type: type, data: readForm(), raw_text: rawText, file_path: uploaded });
      reset(); say($('#status'), 'Document enregistré.'); await loadList();
    }
  } catch (e) { say($('#status'), 'Échec : ' + e.message, true); $('#btnSave').disabled = $('#btnSkip').disabled = false; }
}

function reset() {
  if (session) session.cancel();
  session = null; idx = 0; pages = {}; uploaded = null; curText = ''; rawText = ''; file = null; curNotes = [];
  $('#raw').textContent = ''; $('#file').value = ''; $('#alerts').innerHTML = '';
  ['#pv', '#multiOpt', '#wiz', '#btnSkip', '#btnPrev', '#prog'].forEach(i => show(i, false));
  show('#fields', true); $('#btnSave').textContent = 'Enregistrer'; renderFields();
  $('#btnSave').disabled = true; $('#btnSkip').disabled = false; say($('#status'), '');
}

// ---------- Liste, modification, export ----------
async function loadList() {
  try { records = await DB.list(); } catch (e) { return say($('#status'), e.message, true); }
  buildVocab(); majFiltres(); renderListe(); renderStats();
}

// ---------- Liste : recherche, filtres, tri et totaux ----------
const F0 = { q: '', du: '', au: '', fournisseur: '', certification: '', type: '' };
let F = { ...F0 }, ordre = { col: 'date', dir: -1 }, limite = 200;
const vue = () => Stats.trier(Stats.filtrer(records, F), ordre.col, ordre.dir);
const nf = v => (Stats.nombre(v) === null ? '—' : Stats.fmt(Stats.nombre(v)));
const pct = x => x.toFixed(2).replace('.', ',') + ' %';

function optionsFiltre(sel, cle, tous) {
  const g = Stats.grouper(records, Stats.parNom(cle)).sort((x, y) => x.label.localeCompare(y.label, 'fr')), cur = F[cle];
  sel.innerHTML = `<option value="">${tous}</option>` + g.map(x => `<option value="${x.cle === Stats.VIDE ? Stats.VIDE : h(x.label)}">${h(x.label)} (${x.n})</option>`).join('');
  sel.value = cur; if (sel.value !== cur) { F[cle] = ''; sel.value = ''; }
}
function syncFiltres() { $('#fQ').value = F.q; $('#fDu').value = F.du; $('#fAu').value = F.au; $('#fType').value = F.type; $('#fFour').value = F.fournisseur; $('#fCert').value = F.certification; }
function majFiltres() { optionsFiltre($('#fFour'), 'fournisseur', 'Tous'); optionsFiltre($('#fCert'), 'certification', 'Toutes'); syncFiltres(); }

function renderListe() {
  const rows = vue(), t = Stats.totaux(rows);
  $('#totaux').innerHTML = records.length
    ? `<strong>${rows.length}</strong> document(s)${rows.length !== records.length ? ` sur ${records.length}` : ''} · Sacs : <strong>${Stats.fmt(t.sacs)}</strong> · Net livré : <strong>${Stats.fmt(t.livre)} kg</strong> (${Stats.tonnes(t.livre)} t) · Net payé : <strong>${Stats.fmt(t.paye)} kg</strong> (${Stats.tonnes(t.paye)} t) · Réfaction : ${Stats.fmt(t.rf)} kg (${pct(t.refPct)})${t.sansPoids ? ` · ${t.sansPoids} sans poids net payé` : ''}`
    : '';
  $('#list tbody').innerHTML = rows.slice(0, limite).map(r => `<tr>
    <td>${h(r.data.date_cnt) || new Date(r.created_at).toLocaleDateString('fr-FR')}</td>
    <td>${TYPE_LABEL[r.doc_type] || r.doc_type}</td><td>${r.data.page || '—'}</td>
    <td>${h(r.data.connaissement) || '—'}</td><td>${h(r.data.fournisseur) || '—'}</td><td>${h(r.data.certification) || '—'}</td>
    <td class="num">${nf(r.data.sacs_acceptes)}</td><td class="num">${nf(r.data.poids_net_livre)}</td><td class="num">${nf(r.data.poids_net_paye)}</td>
    <td><button class="ghost" data-act="view" data-id="${r.id}">Voir</button>
        <button class="ghost" data-act="edit" data-id="${r.id}">Modifier</button>
        <button class="ghost" data-act="del" data-id="${r.id}">Supprimer</button></td></tr>`).join('');
  show('#empty', !records.length); show('#noResult', records.length > 0 && !rows.length);
  show('#more', rows.length > limite); $('#more').textContent = `Afficher plus (${rows.length - limite} restants)`;
  document.querySelectorAll('#list th[data-tri]').forEach(th => th.setAttribute('aria-sort', th.dataset.tri === ordre.col ? (ordre.dir > 0 ? 'ascending' : 'descending') : 'none'));
}

// ---------- Tableau de bord ----------
let P = { du: '', au: '', gran: 'mois' };
const sommes = g => g.reduce((a, x) => ({ n: a.n + x.n, sacs: a.sacs + x.sacs, livre: a.livre + x.livre, paye: a.paye + x.paye, lb: a.lb + x.lb, rf: a.rf + x.rf }), { n: 0, sacs: 0, livre: 0, paye: 0, lb: 0, rf: 0 });
function tableau(g, titre, dim) {
  if (!g.length) return '<tbody><tr><td>Aucune donnée sur cette période.</td></tr></tbody>';
  const T = sommes(g), max = Math.max(...g.map(x => x.paye), 1), cell = x => `<td class="num">${x.n}</td><td class="num">${Stats.fmt(x.sacs)}</td><td class="num">${Stats.fmt(x.livre)}</td><td class="num">${Stats.fmt(x.paye)}</td><td class="num">${pct(x.lb ? (x.rf / x.lb) * 100 : 0)}</td>`;
  return `<thead><tr><th>${titre}</th><th class="num">Docs</th><th class="num">Sacs</th><th class="num">Net livré (kg)</th><th class="num">Net payé (kg)</th><th class="num">Réfaction</th><th>Part du net payé</th><th></th></tr></thead><tbody>`
    + g.map(x => `<tr><th scope="row">${h(x.label)}</th>${cell(x)}<td class="part"><span class="bar" style="width:${(x.paye / max) * 100}%"></span><em>${T.paye ? ((x.paye / T.paye) * 100).toFixed(1).replace('.', ',') : '0'} %</em></td><td><button class="ghost" data-dim="${dim}" data-cle="${h(x.cle)}">Voir</button></td></tr>`).join('')
    + `</tbody><tfoot><tr><th>Total</th>${cell(T)}<td></td><td></td></tr></tfoot>`;
}
function graphique(g) {
  if (!g.length) return '<p class="hint">Aucune donnée sur cette période.</p>';
  const max = Math.max(...g.map(x => x.paye), 1), W = Math.max(520, g.length * 56 + 60), H = 250, L = 52, B = 72, T = 20, bw = 30, step = (W - L - 10) / g.length, y = v => T + (H - T - B) * (1 - v / max);
  const grad = [0, 0.25, 0.5, 0.75, 1].map(f => `<line x1="${L}" x2="${W - 6}" y1="${y(max * f)}" y2="${y(max * f)}" class="gl"/><text x="${L - 6}" y="${y(max * f) + 4}" text-anchor="end" class="tx">${Stats.tonnes(max * f)}</text>`).join('');
  const bars = g.map((x, i) => { const cx = L + step * i + step / 2; return `<rect x="${cx - bw / 2}" y="${y(x.paye)}" width="${bw}" height="${Math.max(0, H - B - y(x.paye))}" class="br"><title>${h(x.label)} : ${Stats.tonnes(x.paye)} t (${x.n} doc.)</title></rect><text x="${cx}" y="${y(x.paye) - 5}" text-anchor="middle" class="tx">${Stats.tonnes(x.paye)}</text><text transform="translate(${cx},${H - B + 14}) rotate(-35)" text-anchor="end" class="tx">${h(x.label)}</text>`; }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" role="img" aria-label="Poids net payé par période, en tonnes (axe en tonnes)">${grad}${bars}</svg>`;
}
const groupes = rows => ({
  per: Stats.grouper(rows, Stats.parPeriode(P.gran)).sort((x, y) => x.cle.localeCompare(y.cle)),
  four: Stats.grouper(rows, Stats.parNom('fournisseur')).sort((x, y) => y.paye - x.paye),
  cert: Stats.grouper(rows, Stats.parNom('certification')).sort((x, y) => y.paye - x.paye)
});
function renderStats() {
  const rows = Stats.filtrer(records, { du: P.du, au: P.au }), t = Stats.totaux(rows), g = groupes(rows);
  $('#kpis').innerHTML = [['Documents', t.n], ['Sacs acceptés', Stats.fmt(t.sacs)], ['Net livré', Stats.tonnes(t.livre) + ' t'], ['Net payé', Stats.tonnes(t.paye) + ' t'],
    ['Réfaction', Stats.fmt(t.rf) + ' kg · ' + pct(t.refPct)], ['Poids moyen par sac', t.moyenSac ? t.moyenSac.toFixed(1).replace('.', ',') + ' kg' : '—']]
    .map(([l, v]) => `<div class="kpi"><span>${l}</span><strong>${v}</strong></div>`).join('');
  const nt = []; if (t.sansPoids) nt.push(`${t.sansPoids} document(s) sans poids net payé`); if (P.du || P.au) { if (t.sansDate) nt.push(`${t.sansDate} document(s) sans date CNT`); }
  $('#statsNote').textContent = nt.length ? 'À noter : ' + nt.join(' · ') + ' (non comptés dans les totaux concernés).' : '';
  $('#chart').innerHTML = graphique(g.per);
  $('#tPeriode').innerHTML = tableau(g.per, { mois: 'Mois', semaine: 'Semaine', jour: 'Jour' }[P.gran], 'periode');
  $('#tFour').innerHTML = tableau(g.four, 'Fournisseur', 'fournisseur');
  $('#tCert').innerHTML = tableau(g.cert, 'Certification', 'certification');
  $('#sDu').value = P.du; $('#sAu').value = P.au; $('#sGran').value = P.gran;
}

// Export Excel de la synthèse (résumé + 3 feuilles)
async function exportSynthese() {
  const rows = Stats.filtrer(records, { du: P.du, au: P.au });
  if (!rows.length) return say($('#statsMsg'), 'Aucune donnée à exporter.', true);
  const wb = new ExcelJS.Workbook(), g = groupes(rows), t = Stats.totaux(rows);
  const style = ws => { const r = ws.getRow(1); r.font = { bold: true, color: { argb: 'FFFFFFFF' } }; r.height = 28; r.alignment = { vertical: 'middle', wrapText: true }; r.eachCell(c => (c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2F5D50' } })); };
  const ws0 = wb.addWorksheet('Résumé'); ws0.columns = [{ header: 'Indicateur', width: 30 }, { header: 'Valeur', width: 24 }];
  [['Période', (P.du || 'début') + ' → ' + (P.au || 'aujourd’hui')], ['Documents', t.n], ['Sacs acceptés', t.sacs], ['Net livré (kg)', t.livre], ['Net payé (kg)', t.paye], ['Réfaction (kg)', t.rf], ['Réfaction (%)', t.lb ? t.rf / t.lb : null], ['Poids moyen par sac (kg)', t.moyenSac || null]].forEach(r => ws0.addRow(r));
  ws0.getCell('B7').numFmt = '0.00%'; ['B3', 'B4', 'B5', 'B6'].forEach(c => (ws0.getCell(c).numFmt = '#,##0')); ws0.getCell('B8').numFmt = '0.0'; style(ws0);
  const feuille = (nom, titre, lignes) => {
    const ws = wb.addWorksheet(nom, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [[titre, 32], ['Documents', 11], ['Sacs acceptés', 14], ['Net livré (kg)', 16], ['Net payé (kg)', 16], ['Réfaction (kg)', 15], ['Réfaction (%)', 13]].map(([header, width]) => ({ header, width }));
    lignes.forEach(x => ws.addRow([x.label, x.n, x.sacs, x.livre, x.paye, x.rf, x.lb ? x.rf / x.lb : null]));
    const fin = lignes.length + 1, tot = ws.addRow(['TOTAL']);
    [2, 3, 4, 5, 6].forEach(c => { const L = ws.getColumn(c).letter; tot.getCell(c).value = { formula: `SUM(${L}2:${L}${fin})` }; });
    [3, 4, 5, 6].forEach(c => (ws.getColumn(c).numFmt = '#,##0')); ws.getColumn(7).numFmt = '0.00%'; tot.font = { bold: true }; style(ws);
  };
  feuille('Par période', { mois: 'Mois', semaine: 'Semaine', jour: 'Jour' }[P.gran], g.per); feuille('Par fournisseur', 'Fournisseur', g.four); feuille('Par certification', 'Certification', g.cert);
  telecharger(new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `synthese_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

// ---------- Onglets ----------
function showTab(n) {
  ['saisie', 'docs', 'stats'].forEach(t => {
    show('#tab' + t[0].toUpperCase() + t.slice(1), t === n);
    const b = document.querySelector(`[data-tab=${t}]`); b.setAttribute('aria-selected', t === n); b.classList.toggle('on', t === n);
  });
  if (n === 'docs') renderListe(); if (n === 'stats') renderStats();
}

$('#list').addEventListener('click', async e => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const r = records.find(x => x.id === b.dataset.id);
  if (b.dataset.act === 'view' && r.file_path) window.open((await DB.signedUrl(r.file_path)) + (r.data.page ? '#page=' + r.data.page : ''), '_blank');
  if (b.dataset.act === 'edit') {
    editing = r; renderFields(r.data, r.doc_type, '#dlgFields');
    refreshAlerts('#dlgFields', '#dlgAlerts', r.id); $('#dlg').showModal();
  }
  if (b.dataset.act === 'del' && confirm('Supprimer ce document ?')) {
    const partage = records.some(x => x.id !== r.id && x.file_path && x.file_path === r.file_path);   // fichier encore utilisé par une autre page
    await DB.remove(r, !partage);
    for (const k in pages) if (pages[k].id === r.id) delete pages[k];
    loadList();
  }
});
$('#dlgCancel').onclick = () => $('#dlg').close();
$('#dlgSave').onclick = async () => {
  if (!confirmerSiErreur(refreshAlerts('#dlgFields', '#dlgAlerts', editing.id))) return;
  const data = { ...readForm('#dlgFields'), ...(editing.data.page ? { page: editing.data.page } : {}) };
  try {
    await DB.update(editing.id, { data });
    for (const k in pages) if (pages[k].id === editing.id) pages[k].data = data;
    $('#dlg').close(); await loadList();
  } catch (e) { $('#dlgAlerts').innerHTML = `<li class="err">${h(e.message)}</li>`; }
};

function exportCsv() {
  const lignes = vue();
  if (!lignes.length) return say($('#docMsg'), 'Aucun document à exporter.', true);
  const keys = [...new Set(lignes.flatMap(r => Object.keys(r.data)))];
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['date', 'type', ...keys], ...lignes.map(r => [r.created_at.slice(0, 10), r.doc_type, ...keys.map(k => r.data[k])])];
  telecharger(new Blob(['\ufeff' + rows.map(r => r.map(esc).join(';')).join('\n')], { type: 'text/csv' }), 'scan-data.csv');
}
function telecharger(blob, nom) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nom; a.click(); }

// Export Excel mis en forme : en-têtes, colonnes ajustées, nombres et dates réels, filtre, totaux
async function exportXlsx() {
  const lignes = Stats.trier(Stats.filtrer(records, F), 'date', 1);   // la sélection affichée, par date croissante
  if (!lignes.length) return say($('#docMsg'), 'Aucun document à exporter.', true);
  const num = v => { const n = parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return isNaN(n) ? null : n; };
  const jma = v => { const m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? new Date(Date.UTC(+m[3], m[2] - 1, +m[1])) : v || null; };
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Livraisons', { views: [{ state: 'frozen', ySplit: 1 }] });
  const C = [['Date CNT', 12], ['Type', 22], ['Page', 7], ['Connaissement', 22], ['Fournisseur', 20], ['N° tracteur', 14], ['Transporteur', 24], ['Origine', 16], ['Sacs acceptés', 14], ['Poids net livré (kg)', 19], ['Poids net payé (kg)', 19], ['Certification', 24], ['Propriétaire', 20], ['Saisi le', 12]];
  ws.columns = C.map(([header, width]) => ({ header, width }));
  lignes.forEach(r => { const d = r.data; ws.addRow([jma(d.date_cnt), TYPE_LABEL[r.doc_type] || r.doc_type, num(d.page), d.connaissement, d.fournisseur, d.n_tracteur, d.transporteur, d.origine, num(d.sacs_acceptes), num(d.poids_net_livre), num(d.poids_net_paye), d.certification, d.proprietaire, new Date(r.created_at)]); });
  const n = lignes.length + 1;
  ws.getColumn(1).numFmt = 'dd/mm/yyyy'; ws.getColumn(14).numFmt = 'dd/mm/yyyy';
  [9, 10, 11].forEach(c => (ws.getColumn(c).numFmt = '#,##0'));
  const tot = ws.getRow(n + 2); tot.getCell(8).value = 'TOTAL';
  [9, 10, 11].forEach(c => { const L = ws.getColumn(c).letter; tot.getCell(c).value = { formula: `SUM(${L}2:${L}${n})` }; });
  tot.font = { bold: true }; tot.eachCell(c => (c.border = { top: { style: 'thin' } }));
  const head = ws.getRow(1); head.font = { bold: true, color: { argb: 'FFFFFFFF' } }; head.alignment = { vertical: 'middle', wrapText: true }; head.height = 30;
  head.eachCell(c => (c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2F5D50' } }));
  ws.autoFilter = { from: 'A1', to: 'N1' };
  telecharger(new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `scan-data_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

// ---------- Événements ----------
$('#btnIn').onclick = () => auth('in'); $('#btnUp').onclick = () => auth('up');
$('#btnOut').onclick = () => DB.signOut();
$('#drop').onclick = () => $('#file').click();
$('#drop').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') $('#file').click(); };
$('#file').onchange = e => handleFile(e.target.files[0]);
['dragover', 'dragleave', 'drop'].forEach(ev => $('#drop').addEventListener(ev, e => {
  e.preventDefault(); $('#drop').classList.toggle('over', ev === 'dragover');
  if (ev === 'drop') handleFile(e.dataTransfer.files[0]);
}));
$('#docType').onchange = () => (session ? refresh(false) : renderFields());
$('#multi').onchange = () => refresh(true);
$('#btnSkip').onclick = () => { if (!(pages[idx] && pages[idx].st === 'saved')) pages[idx] = { st: 'skipped' }; next(); };
$('#btnPrev').onclick = () => { if (idx > 0) { idx--; showPage(); } };
$('#btnSave').onclick = save; $('#btnReset').onclick = reset;
$('#fields').addEventListener('keydown', e => { if (e.key === 'Enter' && !$('#btnSave').disabled) save(); });
// Aperçu : rotation (la page est relue après pivotement), zoom, mode d'amélioration
let zoom = 1, rt = null;
const applyZoom = () => { $('#preview').style.width = Math.round(zoom * 100) + '%'; $('#zoomVal').textContent = Math.round(zoom * 100) + ' %'; };
const pageCourante = () => (isMulti() ? idx : 0);
async function majApercu() { const s = session, i = pageCourante(); if (!s) return; const u = await s.preview(i + 1); if (session === s && pageCourante() === i) $('#preview').src = u; }
function pivoter(d) {
  if (!session) return;
  const i = pageCourante(); session.rot[i] = ((((session.rot[i] || 0) + d) % 360) + 360) % 360; session.manual[i] = true;
  majApercu(); clearTimeout(rt); rt = setTimeout(relire, 900);   // relecture après le dernier clic
}
async function relire() {
  clearTimeout(rt); if (!session) return;
  const s = session, i = pageCourante();
  $('#btnSave').disabled = $('#btnSkip').disabled = true; say($('#status'), `Relecture de la page ${i + 1}…`);
  s.reread(i); if (isMulti()) await showPage(); else await refresh(false);
}
const zoomer = z => { zoom = Math.max(0.5, Math.min(4, z)); applyZoom(); };
$('#rotL').onclick = () => pivoter(-90); $('#rotR').onclick = () => pivoter(90);
$('#zoomIn').onclick = () => zoomer(zoom + 0.25); $('#zoomOut').onclick = () => zoomer(zoom - 0.25);
$('#zoomVal').onclick = () => zoomer(1); $('#reread').onclick = relire;
$('#pvbox').addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); zoomer(zoom + (e.deltaY < 0 ? 0.25 : -0.25)); } }, { passive: false });
$('#enh').onchange = () => { if (session) { session.mode = $('#enh').value; relire(); } };
$('#btnCsv').onclick = exportCsv; $('#btnXlsx').onclick = exportXlsx; $('#btnSynth').onclick = exportSynthese;
document.querySelectorAll('[data-tab]').forEach(b => (b.onclick = () => showTab(b.dataset.tab)));
// Filtres de la liste
[['#fQ', 'q'], ['#fDu', 'du'], ['#fAu', 'au'], ['#fFour', 'fournisseur'], ['#fCert', 'certification'], ['#fType', 'type']].forEach(([sel, k]) => $(sel).addEventListener('input', e => { F[k] = e.target.value; limite = 200; renderListe(); }));
const preFiltre = nom => () => { Object.assign(F, Stats.preset(nom)); limite = 200; syncFiltres(); renderListe(); };
$('#pMois').onclick = preFiltre('mois'); $('#pMoisPrec').onclick = preFiltre('moisPrec'); $('#pCampagne').onclick = preFiltre('campagne');
$('#fReset').onclick = () => { F = { ...F0 }; limite = 200; syncFiltres(); renderListe(); };
$('#more').onclick = () => { limite += 200; renderListe(); };
$('#list thead').addEventListener('click', e => {
  const th = e.target.closest('th[data-tri]'); if (!th) return;
  const c = th.dataset.tri; ordre = ordre.col === c ? { col: c, dir: -ordre.dir } : { col: c, dir: ['date', 'sacs', 'livre', 'paye'].includes(c) ? -1 : 1 }; limite = 200; renderListe();
});
// Tableau de bord : période, regroupement, détail d'une ligne
[['#sDu', 'du'], ['#sAu', 'au'], ['#sGran', 'gran']].forEach(([sel, k]) => $(sel).addEventListener('input', e => { P[k] = e.target.value; renderStats(); }));
const preStats = nom => () => { Object.assign(P, Stats.preset(nom)); renderStats(); };
$('#sMois').onclick = preStats('mois'); $('#sMoisPrec').onclick = preStats('moisPrec'); $('#sCampagne').onclick = preStats('campagne'); $('#sTout').onclick = preStats('tout');
$('#tabStats').addEventListener('click', e => {
  const b = e.target.closest('button[data-dim]'); if (!b) return;
  const { dim, cle } = b.dataset; F = { ...F0 }; limite = 200;
  if (dim === 'periode') Object.assign(F, Stats.bornes(cle, P.gran));
  else { F.du = P.du; F.au = P.au; const g = Stats.grouper(records, Stats.parNom(dim)).find(x => x.cle === cle); F[dim] = cle === Stats.VIDE ? Stats.VIDE : g ? g.label : ''; }
  syncFiltres(); showTab('docs');
});

// ---------- Démarrage (avec affichage des erreurs au lieu d'une page vide) ----------
function fatal(msg) { show('#boot', false); $('#cfgWarn').textContent = msg; show('#cfgWarn', true); }
window.addEventListener('error', e => fatal('Erreur : ' + e.message + ' (détails : touche F12 > Console)'));
window.addEventListener('unhandledrejection', e => fatal('Erreur : ' + (e.reason?.message || e.reason)));

// Liste les fichiers qui n'ont pas été chargés ou exécutés
function manquants() {
  const m = (window.__echecs || []).map(f => f.split('?')[0] + ' (introuvable)');
  if (typeof CONFIG === 'undefined') m.push('js/config.js (non exécuté : erreur de syntaxe ?)');
  if (typeof DB === 'undefined') m.push('js/supabase.js (non exécuté)');
  if (typeof Extract === 'undefined') m.push('js/extraction.js (non exécuté)');
  if (typeof Stats === 'undefined') m.push('js/stats.js (non exécuté)');
  if (typeof Img === 'undefined') m.push('js/image.js (non exécuté)');
  if (typeof OCR === 'undefined') m.push('js/ocr.js (non exécuté)');
  (window.__erreurs || []).forEach(x => m.push('ERREUR ' + x));
  return [...new Set(m)];
}

(async () => {
  const m = manquants();
  if (m.length) { fatal('Fichiers à vérifier : ' + m.join(' ; ') + '. Si « ERREUR » est indiqué, corrigez la ligne citée.'); return; }
  if (!DB.ready()) { fatal(DB.error()); show('#auth', false); return; }
  DB.onAuth(setUser);
  let u = null;
  try { u = await DB.user(); } catch (e) { fatal('Connexion à Supabase impossible : ' + e.message); }
  await setUser(u);
  show('#boot', false);
})();
setTimeout(() => { if (!$('#boot').hidden) fatal('Le démarrage est bloqué. Faites Ctrl+F5. Si cela persiste, appuyez sur F12, onglet Console, et envoyez une capture.'); }, 6000);
