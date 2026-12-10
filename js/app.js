const $ = s => document.querySelector(s);
let user = null, file = null, rawText = '', pages = [], records = [];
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

// ---------- Scan ----------
async function handleFile(f) {
  if (!f) return;
  if (!OCR.accepted(f)) return say($('#status'), 'Format non accepté. Utilisez JPG, JPEG, PNG ou PDF.', true);
  file = f; $('#btnSave').disabled = true;
  show('#prog', true);
  try {
    const r = await OCR.run(f, (p, m) => { $('#prog').value = p; say($('#status'), m); });
    rawText = r.text; pages = r.pages; $('#raw').textContent = r.text;
    $('#preview').src = r.preview; show('#preview', true);
    $('#multi').checked = true; show('#multiOpt', pages.length > 1);
    fill();
    if (r.read < r.total) say($('#status'), `Attention : seules les ${r.read} premières pages sur ${r.total} ont été lues (limite MAX_PAGES dans config.js).`, true);
  } catch (e) { say($('#status'), 'Lecture impossible : ' + e.message, true); }
  show('#prog', false);
}
const isMulti = () => pages.length > 1 && $('#multi').checked;

function fill() {
  const type = $('#docType').value, multi = isMulti();
  show('#fields', !multi); show('#multiBox', multi);
  if (multi) {
    const fields = Extract.fields(type);
    const rows = pages.map(t => Extract.run(type, t));
    $('#multiTbl thead').innerHTML = '<tr><th>✓</th><th>Page</th>' + fields.map(f => `<th>${f.l}</th>`).join('') + '</tr>';
    $('#multiTbl tbody').innerHTML = rows.map((d, i) => `<tr data-page="${i + 1}"><td><input type="checkbox" class="inc" ${Object.keys(d).length >= 3 ? 'checked' : ''} aria-label="Inclure la page ${i + 1}"></td><td>${i + 1}</td>`
      + fields.map(f => `<td><input data-k="${f.k}" value="${h(d[f.k])}" class="${d[f.k] ? '' : 'vide'}"></td>`).join('') + '</tr>').join('');
    $('#multiTbl tbody').querySelectorAll('input:not(.inc)').forEach(i => i.addEventListener('input', () => i.classList.toggle('vide', !i.value)));
    say($('#status'), `${pages.length} pages lues, ${$('#multiTbl tbody').querySelectorAll('.inc:checked').length} document(s) reconnu(s). Décochez les pages à ignorer (couverture, page vide), corrigez, puis enregistrez.`);
  } else {
    const found = Extract.run(type, rawText);
    renderFields(found);
    say($('#status'), `${Object.keys(found).length} champ(s) sur ${Extract.fields(type).length} reconnus. Vérifiez puis enregistrez.`);
  }
  $('#btnSave').disabled = false;
}

function readMulti() {
  return [...$('#multiTbl tbody').querySelectorAll('tr')].filter(tr => tr.querySelector('.inc').checked).map(tr => {
    const page = +tr.dataset.page;
    const data = Object.fromEntries([...tr.querySelectorAll('input:not(.inc)')].map(i => [i.dataset.k, i.value.trim()]));
    return { page, data: { ...data, page: String(page) } };
  });
}

async function save() {
  const type = $('#docType').value, multi = isMulti();
  const sel = multi ? readMulti() : null;
  if (multi && !sel.length) return say($('#status'), 'Aucune page cochée à enregistrer.', true);
  $('#btnSave').disabled = true; say($('#status'), 'Enregistrement…');
  try {
    const path = file ? await DB.upload(user.id, file) : null;
    if (multi) await DB.insertMany(sel.map(r => ({ doc_type: type, data: r.data, raw_text: pages[r.page - 1], file_path: path })));
    else await DB.insert({ doc_type: type, data: readForm(), raw_text: rawText, file_path: path });
    const n = multi ? sel.length : 1;
    reset(); say($('#status'), `${n} document(s) enregistré(s).`); await loadList();
  } catch (e) { say($('#status'), 'Échec : ' + e.message, true); $('#btnSave').disabled = false; }
}
function reset() {
  file = null; rawText = ''; pages = []; $('#raw').textContent = ''; $('#file').value = '';
  show('#preview', false); show('#multiOpt', false); show('#multiBox', false); show('#fields', true);
  renderFields(); $('#btnSave').disabled = true; say($('#status'), '');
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
$('#docType').onchange = () => (rawText ? fill() : renderFields());
$('#multi').onchange = () => rawText && fill();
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
