-- À exécuter dans Supabase > SQL Editor
create table public.scans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  doc_type text not null check (doc_type in ('bulletin_sitapa','ticket_sicosap')),
  data jsonb not null default '{}',
  raw_text text,
  file_path text,
  created_at timestamptz not null default now()
);
-- Droits d'accès (nécessaires : sans eux, erreur "permission denied for table scans")
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.scans to authenticated;

alter table public.scans enable row level security;
create policy "scans: chacun les siens" on public.scans
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Stockage privé : un dossier par utilisateur
insert into storage.buckets (id, name, public) values ('scans','scans',false);
create policy "fichiers: chacun les siens" on storage.objects
  for all using (bucket_id='scans' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id='scans' and (storage.foldername(name))[1] = auth.uid()::text);

-- MIGRATION (si la table existait déjà avec les anciens types) :
-- alter table public.scans drop constraint if exists scans_doc_type_check;
-- alter table public.scans add constraint scans_doc_type_check
--   check (doc_type in ('bulletin_sitapa','ticket_sicosap','ticket','connaissement')) not valid;
