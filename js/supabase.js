// Client Supabase — la configuration est dans js/config.js
// DB est TOUJOURS défini : en cas de problème, DB.error() donne la cause.
const DB = (() => {
  let sb = null, err = null, BUCKET = 'scans';
  try {
    if (typeof CONFIG === 'undefined')
      throw new Error('js/config.js est introuvable ou contient une erreur de syntaxe (virgule ou guillemet manquant ?).');
    BUCKET = CONFIG.BUCKET || 'scans';
    const url = String(CONFIG.SUPABASE_URL || '').trim(), key = String(CONFIG.SUPABASE_KEY || '').trim();
    if (!url || !key || url.includes('VOTRE') || key.includes('VOTRE'))
      throw new Error('Renseignez l’URL et la clé Supabase dans js/config.js.');
    if (typeof supabase === 'undefined' || !supabase.createClient)
      throw new Error('lib/supabase.js ne s’est pas chargé : le dossier lib/ est-il présent à côté de index.html ?');
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url))
      throw new Error('URL Supabase invalide dans js/config.js : elle doit ressembler à https://xxxx.supabase.co (sans /rest/v1 ni espace).');
    sb = supabase.createClient(url, key);
  } catch (e) { err = e.message; }

  const chk = r => { if (r.error) throw r.error; return r.data; };
  return {
    ready: () => !!sb,
    error: () => err,
    // setTimeout : évite le blocage (deadlock) quand on appelle Supabase depuis ce rappel
    onAuth: cb => sb.auth.onAuthStateChange((_e, s) => setTimeout(() => cb(s?.user || null), 0)),
    user: async () => (await sb.auth.getSession()).data.session?.user || null,
    signIn: (email, password) => sb.auth.signInWithPassword({ email, password }).then(chk),
    signUp: (email, password) => sb.auth.signUp({ email, password }).then(chk),
    signOut: () => sb.auth.signOut(),
    async upload(userId, file) {
      const path = `${userId}/${Date.now()}_${file.name.replace(/[^\w.\-]/g, '_')}`;
      chk(await sb.storage.from(BUCKET).upload(path, file));
      return path;
    },
    async signedUrl(path) { return chk(await sb.storage.from(BUCKET).createSignedUrl(path, 300)).signedUrl; },
    async insert(rec) { return chk(await sb.from('scans').insert(rec).select().single()); },
    async insertMany(recs) { return chk(await sb.from('scans').insert(recs).select()); },
    async update(id, patch) { return chk(await sb.from('scans').update(patch).eq('id', id).select().single()); },
    // Lecture par blocs de 1000 (limite de Supabase) ; le texte brut OCR n'est pas chargé pour alléger
    async list() {
      const out = [];
      for (let from = 0; ; from += 1000) {
        const part = chk(await sb.from('scans').select('id,created_at,doc_type,data,file_path').order('created_at', { ascending: false }).range(from, from + 999));
        out.push(...part); if (part.length < 1000) return out;
      }
    },
    async remove(rec, deleteFile = true) {
      if (rec.file_path && deleteFile) await sb.storage.from(BUCKET).remove([rec.file_path]);
      chk(await sb.from('scans').delete().eq('id', rec.id));
    }
  };
})();
