const $ = s => document.querySelector(s);
let user = null, file = null, rawText = '', records = [];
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

// ---------- Formulaire ----------
function renderFields(values = {}) {
  const type = $('#docType').value;
  $('#fields').innerHTML = Extract.fields(type).map(f =>
    `<label>${f.l}<input data-k="${f.k}" value="${h(values[f.k])}" class="${values[f.k] ? '' : 'vide'}"></label>`).join('');
  $('#fields').querySelectorAll('input').forEach(i =>
    i.addEventListener('input', () => i.classList.toggle('vide', !i.value)));
}
const readForm = () => Object.fromEntries([...$('#fields').querySelectorAll('input')].map(i => [i.dataset.k, i.value.trim()]));

// ---------- Scan : lecture en arrière-plan, saisie page par page ----------
let session = null, idx = 0, stats = { ok: 0, skip: 0 }, uploaded = null, curText = '';
const isMulti = () => !!session && session.read > 1 && $('#multi').checked;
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
  show('#wiz', multi); show('#btnSkip', multi);
  if (multi) { if (restart) { idx = 0; stats = { ok: 0, skip: 0 }; } return showPage(); }
  $('#btnSave').textContent = 'Enregistrer'; $('#btnSave').disabled = true;
  say($('#status'), 'Lecture du document…');
  const text = await s.all(); if (session !== s) return;
  rawText = text; $('#raw').textContent = text;
  const type = $('#docType').value, found = Extract.run(type, text);
  renderFields(found);
  say($('#status'), `${Object.keys(found).length} champ(s) sur ${Extract.fields(type).length} reconnus. Vérifiez puis enregistrez.` + limitNote());
  $('#btnSave').disabled = false;
}

async function showPage() {
  const my = idx, s = session, total = s.read, last = my === total - 1, type = $('#docType').value;
  $('#btnSave').disabled = $('#btnSkip').disabled = true;
  $('#btnSave').textContent = last ? 'Enregistrer et terminer' : 'Enregistrer et suivant';
  $('#btnSkip').textContent = last ? 'Ignorer et terminer' : 'Passer cette page';
  $('#wizInfo').textContent = `Page ${my + 1} sur ${total} · ${stats.ok} enregistrée(s) · ${stats.skip} ignorée(s)` + limitNote();
  $('#wizProg').value = my / total;
  s.preview(my + 1).then(u => { if (session === s && idx === my) $('#preview').src = u; });
  if (!s.ready[my]) say($('#status'), `Lecture de la page ${my + 1} en cours…`);
  const t = await s.text(my);
  if (session !== s || idx !== my) return;
  curText = t; $('#raw').textContent = t;
  const found = Extract.run(type, t), n = Object.keys(found).length;
  renderFields(found);
  say($('#status'), n >= 3 ? `${n} champ(s) sur ${Extract.fields(type).length} reconnus. Vérifiez puis enregistrez.`
                           : 'Peu ou pas de données lues sur cette page (couverture, page vide ?). Complétez-la ou passez à la suivante.');
  $('#btnSave').disabled = $('#btnSkip').disabled = false;
}

function next() { if (idx + 1 < session.read) { idx++; showPage(); } else finish(); }
function finish() {
  const msg = `Terminé : ${stats.ok} document(s) enregistré(s), ${stats.skip} page(s) ignorée(s).`;
  reset(); say($('#status'), msg);
}

async function save() {
  const type = $('#docType').value, multi = isMulti();
  $('#btnSave').disabled = $('#btnSkip').disabled = true; say($('#status'), 'Enregistrement…');
  try {
    if (file && !uploaded) uploaded = await DB.upload(user.id, file);
    if (multi) {
      await DB.insert({ doc_type: type, data: { ...readForm(), page: String(idx + 1) }, raw_text: curText, file_path: uploaded });
      stats.ok++; await loadList(); next();
    } else {
      await DB.insert({ doc_type: type, data: readForm(), raw_text: rawText, file_path: uploaded });
      reset(); say($('#status'), 'Document enregistré.'); await loadList();
    }
  } catch (e) { say($('#status'), 'Échec : ' + e.message, true); $('#btnSave').disabled = $('#btnSkip').disabled = false; }
}

function reset() {
  if (session) session.cancel();
  session = null; idx = 0; stats = { ok: 0, skip: 0 }; uploaded = null; curText = ''; rawText = ''; file = null;
  $('#raw').textContent = ''; $('#file').value = '';
  ['#preview', '#multiOpt', '#wiz', '#btnSkip', '#prog'].forEach(i => show(i, false));
  show('#fields', true); $('#btnSave').textContent = 'Enregistrer'; renderFields();
  $('#btnSave').disabled = true; $('#btnSkip').disabled = false; say($('#status'), '');
}

// ---------- Liste ----------
async function loadList() {
  try { records = await DB.list(); } catch (e) { return say($('#status'), e.message, true); }
  show('#empty', !records.length);
  $('#list tbody').innerHTML = records.map(r => `<tr>
    <td>${r.data.date_cnt || new Date(r.created_at).toLocaleDateString('fr-FR')}</td>
    <td>${TYPE_LABEL[r.doc_type] || r.doc_type}</td><td>${r.data.page || '—'}</td>
    <td>${r.data.connaissement || '—'}</td><td>${r.data.fournisseur || '—'}</td><td>${r.data.poids_net_paye || '—'}</td>
    <td><button class="ghost" data-act="view" data-id="${r.id}">Voir</button>
        <button class="ghost" data-act="del" data-id="${r.id}">Supprimer</button></td></tr>`).join('');
}
$('#list').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  const r = records.find(x => x.id === b.dataset.id);
  if (b.dataset.act === 'view' && r.file_path) window.open((await DB.signedUrl(r.file_path)) + (r.data.page ? '#page=' + r.data.page : ''), '_blank');
  if (b.dataset.act === 'del' && confirm('Supprimer ce document ?')) {
    const partage = records.some(x => x.id !== r.id && x.file_path && x.file_path === r.file_path);   // fichier encore utilisé par une autre page
    await DB.remove(r, !partage); loadList();
  }
});
function exportCsv() {
  const keys = [...new Set(records.flatMap(r => Object.keys(r.data)))];
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['date', 'type', ...keys], ...records.map(r => [r.created_at.slice(0, 10), r.doc_type, ...keys.map(k => r.data[k])])];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(esc).join(';')).join('\n')], { type: 'text/csv' }));
  a.download = 'scan-data.csv'; a.click();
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
$('#btnSkip').onclick = () => { stats.skip++; next(); };
$('#btnSave').onclick = save; $('#btnReset').onclick = reset;
$('#btnCsv').onclick = exportCsv;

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
