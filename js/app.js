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
    `<label>${f.l}<input data-k="${f.k}" value="${h(values[f.k])}" class="${values[f.k] ? '' : 'vide'}"></label>`).join('');
  $(box).querySelectorAll('input').forEach(i => i.addEventListener('input', () => {
    i.classList.toggle('vide', !i.value);
    if (box === '#fields') refreshAlerts(); else refreshAlerts('#dlgFields', '#dlgAlerts', editing && editing.id);
  }));
}
const readForm = (box = '#fields') => Object.fromEntries([...$(box).querySelectorAll('input')].map(i => [i.dataset.k, i.value.trim()]));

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
    const s = await OCR.open(f, (d, n) => { $('#prog').value = d / n; if (d === n) show('#prog', false); });
    session = s;
    $('#preview').src = await s.preview(1); show('#preview', true);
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
  const type = typeFor(text), found = Extract.run(type, text);
  curNotes = [...found._notes];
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
  else { type = typeFor(t); const found = Extract.run(type, t); n = Object.keys(found).length; curNotes = [...found._notes]; renderFields(found, type); }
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
  ['#preview', '#multiOpt', '#wiz', '#btnSkip', '#btnPrev', '#prog'].forEach(i => show(i, false));
  show('#fields', true); $('#btnSave').textContent = 'Enregistrer'; renderFields();
  $('#btnSave').disabled = true; $('#btnSkip').disabled = false; say($('#status'), '');
}

// ---------- Liste, modification, export ----------
async function loadList() {
  try { records = await DB.list(); } catch (e) { return say($('#status'), e.message, true); }
  show('#empty', !records.length);
  $('#list tbody').innerHTML = records.map(r => `<tr>
    <td>${h(r.data.date_cnt) || new Date(r.created_at).toLocaleDateString('fr-FR')}</td>
    <td>${TYPE_LABEL[r.doc_type] || r.doc_type}</td><td>${r.data.page || '—'}</td>
    <td>${h(r.data.connaissement) || '—'}</td><td>${h(r.data.fournisseur) || '—'}</td><td>${h(r.data.poids_net_paye) || '—'}</td>
    <td><button class="ghost" data-act="view" data-id="${r.id}">Voir</button>
        <button class="ghost" data-act="edit" data-id="${r.id}">Modifier</button>
        <button class="ghost" data-act="del" data-id="${r.id}">Supprimer</button></td></tr>`).join('');
}
$('#list').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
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
  const keys = [...new Set(records.flatMap(r => Object.keys(r.data)))];
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['date', 'type', ...keys], ...records.map(r => [r.created_at.slice(0, 10), r.doc_type, ...keys.map(k => r.data[k])])];
  telecharger(new Blob(['\ufeff' + rows.map(r => r.map(esc).join(';')).join('\n')], { type: 'text/csv' }), 'scan-data.csv');
}
function telecharger(blob, nom) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nom; a.click(); }

// Export Excel mis en forme : en-têtes, colonnes ajustées, nombres et dates réels, filtre, totaux
async function exportXlsx() {
  if (!records.length) return say($('#status'), 'Aucun document à exporter.', true);
  const num = v => { const n = parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return isNaN(n) ? null : n; };
  const jma = v => { const m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? new Date(Date.UTC(+m[3], m[2] - 1, +m[1])) : v || null; };
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Livraisons', { views: [{ state: 'frozen', ySplit: 1 }] });
  const C = [['Date CNT', 12], ['Type', 22], ['Page', 7], ['Connaissement', 22], ['Fournisseur', 20], ['N° tracteur', 14], ['Transporteur', 24], ['Origine', 16], ['Sacs acceptés', 14], ['Poids net livré (kg)', 19], ['Poids net payé (kg)', 19], ['Certification', 24], ['Propriétaire', 20], ['Saisi le', 12]];
  ws.columns = C.map(([header, width]) => ({ header, width }));
  const ts = v => { const d = jma(v); return d instanceof Date ? d.getTime() : 0; };   // tri chronologique, puis par connaissement
  const tri = [...records].sort((a, b) => ts(a.data.date_cnt) - ts(b.data.date_cnt) || cle(a.data.connaissement).localeCompare(cle(b.data.connaissement), 'fr', { numeric: true }));
  tri.forEach(r => { const d = r.data; ws.addRow([jma(d.date_cnt), TYPE_LABEL[r.doc_type] || r.doc_type, num(d.page), d.connaissement, d.fournisseur, d.n_tracteur, d.transporteur, d.origine, num(d.sacs_acceptes), num(d.poids_net_livre), num(d.poids_net_paye), d.certification, d.proprietaire, new Date(r.created_at)]); });
  const n = tri.length + 1;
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
$('#btnCsv').onclick = exportCsv; $('#btnXlsx').onclick = exportXlsx;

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
