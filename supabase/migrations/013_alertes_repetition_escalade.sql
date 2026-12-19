-- 013 : alertes d'intervention redondantes
--  * après le rappel des 2 h, l'alerte est répétée toutes les 15 min (agent + encadrants)
--    tant que personne n'a appuyé sur « Je m'en occupe » ;
--  * au bout de 30 min sans prise en charge : escalade vers l'encadrement de direction
--    (fiches cochées « reçoit les escalades »), répétée elle aussi toutes les 15 min ;
--  * la confirmation de l'agent ou son retour arrêtent tout.
-- Délais réglables dans les règles : alerteRepetitionMinutes (15), alerteEscaladeMinutes (30).

alter table public.personnes
  add column if not exists recoit_escalade boolean not null default false;

alter table public.interventions
  add column if not exists alerte_le        timestamptz,   -- début de l'alerte en cours
  add column if not exists prochaine_alerte timestamptz,   -- prochaine répétition
  add column if not exists escalade_le      timestamptz,   -- première escalade direction
  add column if not exists prise_par        uuid references public.personnes(id),
  add column if not exists prise_le         timestamptz;

create or replace function public.param_minutes(cle text, defaut int) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select (params->>cle)::int from regles_versions
                    where date_effet <= current_date order by date_effet desc limit 1), defaut)
$$;

-- La confirmation de l'agent ou son retour remettent l'alerte à zéro
create or replace function public.calcul_prochain_rappel() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.retour is not null then
    new.prochain_rappel := null; new.prochaine_alerte := null;
  elsif tg_op = 'INSERT' or new.depart is distinct from old.depart
        or new.confirme_le is distinct from old.confirme_le or old.retour is not null then
    new.prochain_rappel := greatest(coalesce(new.confirme_le, new.depart), new.depart)
                           + make_interval(mins => (seuil_rappel_heures() * 60)::int);
    if tg_op = 'UPDATE' then
      new.nb_rappels := 0; new.alerte_le := null; new.prochaine_alerte := null;
      new.escalade_le := null; new.prise_par := null; new.prise_le := null;
    end if;
  end if;
  return new;
end $$;

-- Direction : lecture de toutes les unités (comme la paie)
create or replace function public.est_direction() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from personnes where id = moi_id() and actif and recoit_escalade)
$$;
create or replace function public.voit_unite(u smallint) returns boolean
language sql stable set search_path = public as $$
  select coalesce(mon_role() = 'paie', false) or est_direction() or encadre_unite(u)
$$;

-- « Je m'en occupe » : encadrant de l'unité, direction ou admin
create or replace function public.prendre_alerte(i uuid) returns void
language plpgsql security definer set search_path = public as $$
declare u smallint;
begin
  select a.unite_id into u from interventions x join astreintes a on a.id = x.astreinte_id where x.id = i;
  if u is null then raise exception 'Intervention introuvable.'; end if;
  if not (encadre_unite(u) or est_direction()) then
    raise exception 'Seuls les encadrants de l''unité et la direction peuvent prendre une alerte en charge.';
  end if;
  update interventions set prise_par = moi_id(), prise_le = now(), prochaine_alerte = null
   where id = i and retour is null;
end $$;
revoke all on function public.prendre_alerte(uuid) from public, anon;
grant execute on function public.prendre_alerte(uuid) to authenticated;

-- Alertes dues (fonction Edge, service_role)
drop function if exists public.rappels_dus();
create or replace function public.rappels_dus() returns table (
  intervention_id uuid, type text, agent_id uuid, agent text, unite text,
  depart timestamptz, confirme_le timestamptz, alerte_le timestamptz, niveau text,
  encadrants uuid[], direction uuid[])
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  pas  interval := make_interval(mins => (seuil_rappel_heures() * 60)::int);
  rep  interval := make_interval(mins => param_minutes('alerteRepetitionMinutes', 15));
  esc  interval := make_interval(mins => param_minutes('alerteEscaladeMinutes', 30));
  r record; t text;
begin
  for r in select x.* from interventions x
            where x.retour is null
              and (x.prochain_rappel <= now() or (x.prise_par is null and x.prochaine_alerte <= now()))
            for update skip locked
  loop
    if r.prochain_rappel <= now() then
      -- nouveau cycle de 2 h : alerte (re)lancée pour tout le monde
      t := 'rappel';
      update interventions set prochain_rappel = now() + pas, nb_rappels = nb_rappels + 1,
             alerte_le = now(), prochaine_alerte = now() + rep, escalade_le = null, prise_par = null, prise_le = null
       where id = r.id;
      r.alerte_le := now();
    else
      t := case when now() - r.alerte_le >= esc then 'escalade' else 'repetition' end;
      update interventions set prochaine_alerte = now() + rep,
             escalade_le = case when t = 'escalade' then coalesce(escalade_le, now()) else escalade_le end
       where id = r.id;
    end if;

    return query
    select r.id, t, a.personne_id, trim(p.prenom || ' ' || coalesce(p.nom, '')), u.nom,
           r.depart, r.confirme_le, r.alerte_le, coalesce(a.niveau, 'technique'),
           coalesce((select array_agg(distinct f.personne_id) from affectations f
                       join personnes e on e.id = f.personne_id and e.actif and e.role in ('encadrant', 'admin')
                      where f.unite_id = a.unite_id and f.est_encadrant and f.personne_id <> a.personne_id), '{}'),
           case when t = 'escalade' then
             coalesce((select array_agg(d.id) from personnes d where d.actif and d.recoit_escalade and d.id <> a.personne_id), '{}')
           else '{}'::uuid[] end
      from astreintes a join personnes p on p.id = a.personne_id join unites u on u.id = a.unite_id
     where a.id = r.astreinte_id;
  end loop;
end $$;
revoke all on function public.rappels_dus() from public, anon, authenticated;
grant execute on function public.rappels_dus() to service_role;
