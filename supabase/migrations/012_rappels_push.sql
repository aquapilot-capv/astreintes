-- 012 : rappels « intervention toujours en cours » par notification push
--  * toutes les 2 h (paramètre alerteRetourHeures) sans retour ni confirmation :
--    rappel à l'agent + alerte aux encadrants de l'unité
--  * l'agent peut confirmer « toujours en intervention » : le délai repart pour 2 h
--  * envoi par la fonction Edge « rappels-interventions », appelée toutes les 5 min par pg_cron

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1. Interventions : confirmation et prochain rappel --------------------------------
alter table public.interventions
  add column if not exists confirme_le     timestamptz,
  add column if not exists prochain_rappel timestamptz,
  add column if not exists nb_rappels      smallint not null default 0;

create or replace function public.seuil_rappel_heures() returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select (params->>'alerteRetourHeures')::numeric
                     from regles_versions where date_effet <= current_date
                     order by date_effet desc limit 1), 2)
$$;

create or replace function public.calcul_prochain_rappel() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.retour is not null then
    new.prochain_rappel := null;
  elsif tg_op = 'INSERT' or new.depart is distinct from old.depart
        or new.confirme_le is distinct from old.confirme_le or old.retour is not null then
    new.prochain_rappel := greatest(coalesce(new.confirme_le, new.depart), new.depart)
                           + make_interval(mins => (seuil_rappel_heures() * 60)::int);
    if tg_op = 'UPDATE' and new.confirme_le is distinct from old.confirme_le then new.nb_rappels := 0; end if;
  end if;
  return new;
end $$;

drop trigger if exists prochain_rappel on public.interventions;
create trigger prochain_rappel before insert or update on public.interventions
  for each row execute function public.calcul_prochain_rappel();

-- interventions déjà ouvertes : premier rappel au plus tôt maintenant
update public.interventions
   set prochain_rappel = greatest(depart + make_interval(mins => (seuil_rappel_heures() * 60)::int), now())
 where retour is null;

-- 2. Abonnements push (un par appareil) ---------------------------------------------
create table if not exists public.push_abonnements (
  id          bigint generated always as identity primary key,
  personne_id uuid not null default public.moi_id() references public.personnes(id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  appareil    text,
  cree_le     timestamptz not null default now()
);
alter table public.push_abonnements enable row level security;
revoke all on public.push_abonnements from anon;
grant select, insert, update, delete on public.push_abonnements to authenticated;
drop policy if exists push_moi_lire on public.push_abonnements;
create policy push_moi_lire  on public.push_abonnements for select to authenticated using (personne_id = moi_id());
drop policy if exists push_moi_creer on public.push_abonnements;
create policy push_moi_creer on public.push_abonnements for insert to authenticated with check (personne_id = moi_id());
drop policy if exists push_moi_maj on public.push_abonnements;
create policy push_moi_maj   on public.push_abonnements for update to authenticated using (personne_id = moi_id()) with check (personne_id = moi_id());
drop policy if exists push_moi_suppr on public.push_abonnements;
create policy push_moi_suppr on public.push_abonnements for delete to authenticated using (personne_id = moi_id());

-- 3. Clés VAPID (générées une fois par la fonction Edge, jamais lisibles par l'appli) --
create table if not exists public.config_push (
  id          smallint primary key default 1 check (id = 1),
  cle_publique text not null,
  cle_privee   text not null,
  sujet        text not null default 'mailto:astreintes@paysvoironnais.com'
);
alter table public.config_push enable row level security;   -- aucune policy : service_role uniquement
revoke all on public.config_push from anon, authenticated;
grant select, insert on public.config_push to service_role;
grant select, delete on public.push_abonnements to service_role;

create or replace function public.cle_push_publique() returns text
language sql stable security definer set search_path = public as $$
  select cle_publique from config_push where id = 1
$$;
revoke all on function public.cle_push_publique() from public, anon;
grant execute on function public.cle_push_publique() to authenticated;

-- 4. Sélection des rappels dus (appelée par la fonction Edge, service_role) ----------
create or replace function public.rappels_dus() returns table (
  intervention_id uuid, astreinte_id uuid, agent_id uuid, agent text, unite text,
  depart timestamptz, confirme_le timestamptz, niveau text, nb_rappels smallint, encadrants uuid[])
language plpgsql security definer set search_path = public as $$
declare pas interval := make_interval(mins => (seuil_rappel_heures() * 60)::int);
begin
  return query
  with dus as (
    update interventions i
       set prochain_rappel = now() + pas, nb_rappels = i.nb_rappels + 1
     where i.retour is null and i.prochain_rappel <= now()
    returning i.id, i.astreinte_id, i.depart, i.confirme_le, i.nb_rappels
  )
  select d.id, a.id, a.personne_id, trim(p.prenom || ' ' || coalesce(p.nom, '')), u.nom,
         d.depart, d.confirme_le, coalesce(a.niveau, 'technique'), d.nb_rappels,
         coalesce((select array_agg(distinct f.personne_id) from affectations f
                     join personnes e on e.id = f.personne_id and e.actif and e.role in ('encadrant', 'admin')
                    where f.unite_id = a.unite_id and f.est_encadrant and f.personne_id <> a.personne_id), '{}')
    from dus d
    join astreintes a on a.id = d.astreinte_id
    join personnes p on p.id = a.personne_id
    join unites u on u.id = a.unite_id;
end $$;
revoke all on function public.rappels_dus() from public, anon, authenticated;
grant execute on function public.rappels_dus() to service_role;

-- 5. Secret partagé entre pg_cron et la fonction Edge (dans le coffre Supabase) -------
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'rappels_cron') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'rappels_cron', 'Appel pg_cron → rappels-interventions');
  end if;
end $$;

create or replace function public.secret_cron_ok(s text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'rappels_cron' and decrypted_secret = s)
$$;
revoke all on function public.secret_cron_ok(text) from public, anon, authenticated;
grant execute on function public.secret_cron_ok(text) to service_role;

-- 6. Planification : toutes les 5 minutes ---------------------------------------------
select cron.unschedule(jobid) from cron.job where jobname = 'rappels-interventions';
select cron.schedule('rappels-interventions', '*/5 * * * *', $cron$
  select net.http_post(
    url     := 'https://nuuogrrnmhrbmroffotn.supabase.co/functions/v1/rappels-interventions',
    headers := jsonb_build_object('Content-Type', 'application/json',
                 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'rappels_cron')),
    body    := '{}'::jsonb, timeout_milliseconds := 20000)
$cron$);
