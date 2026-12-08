// Client Supabase — la configuration est dans js/config.js
const SUPABASE_URL = CONFIG.SUPABASE_URL, SUPABASE_KEY = CONFIG.SUPABASE_KEY, BUCKET = CONFIG.BUCKET;

const DB = (() => {
  let sb = null, err = null;
  const url = String(SUPABASE_URL || '').trim(), key = String(SUPABASE_KEY || '').trim();
  if (!url || !key || url.includes('VOTRE') || key.includes('VOTRE'))
    err = 'Renseignez l’URL et la clé Supabase dans js/config.js.';
  else if (typeof supabase === 'undefined')
    err = 'La bibliothèque Supabase ne s’est pas chargée : vérifiez la connexion internet (ou un bloqueur de publicités).';
  else if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url))
    err = 'URL Supabase invalide dans js/config.js : elle doit ressembler à https://xxxx.supabase.co (sans /rest/v1 ni espace).';
  else try { sb = supabase.createClient(url, key); } catch (e) { err = 'Configuration Supabase invalide : ' + e.message; }
  const chk = r => { if (r.error) throw r.error; return r.data; };
  return {
    ready: () => !!sb,
    error: () => err,
    onAuth: cb => sb.auth.onAuthStateChange((_e, s) => cb(s?.user || null)),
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
    async list() { return chk(await sb.from('scans').select('*').order('created_at', { ascending: false })); },
    async remove(rec) {
      if (rec.file_path) await sb.storage.from(BUCKET).remove([rec.file_path]);
      chk(await sb.from('scans').delete().eq('id', rec.id));
    }
  };
})();
