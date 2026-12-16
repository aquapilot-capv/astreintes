-- ============================================================================
-- Équipe d'astreinte : ce qu'un agent peut voir des collègues d'astreinte la même semaine
-- (nom, unité, poste — jamais leurs sorties ni leurs heures)
-- ============================================================================

-- Unités qui travaillent ensemble : une unité et celles gérées par les mêmes encadrants
-- (ex. électroméca ↔ AEP et EU ; abonnés ↔ EU)
create or replace function unites_liees(u smallint) returns setof smallint
language sql stable security definer set search_path = public as $$
  select u
  union
  select a2.unite_id
    from affectations a1
    join affectations a2 on a2.personne_id = a1.personne_id and a2.est_encadrant
    join personnes p on p.id = a1.personne_id and p.actif and p.role in ('encadrant', 'admin')
   where a1.unite_id = u and a1.est_encadrant
$$;

-- Équipe de la semaine d'astreinte commençant au vendredi `vendredi`
create or replace function equipe_astreinte(vendredi date)
returns table (unite_id smallint, unite text, couleur text, poste text, ordre smallint, niveau text, prenom text, nom text, est_moi boolean)
language sql stable security definer set search_path = public as $$
  with moi as (select moi_id() as id),
  mes_unites as (
    select af.unite_id from affectations af, moi where af.personne_id = moi.id
    union
    select a.unite_id from astreintes a, moi where a.personne_id = moi.id and a.semaine_debut = vendredi
  ),
  liees as (select distinct unites_liees(unite_id) as uid from mes_unites)
  select u.id, u.nom, u.couleur, coalesce(po.libelle, a.niveau), coalesce(po.ordre, 99), a.niveau, p.prenom, p.nom, p.id = (select id from moi)
    from astreintes a
    join unites u on u.id = a.unite_id
    join personnes p on p.id = a.personne_id
    left join postes po on po.id = a.poste_id
   where a.semaine_debut = vendredi
     and a.unite_id in (select uid from liees)
     and (select id from moi) is not null
   order by u.id, coalesce(po.ordre, 99), p.nom, p.prenom
$$;

revoke execute on function unites_liees(smallint), equipe_astreinte(date) from public, anon;
grant execute on function equipe_astreinte(date) to authenticated;
revoke execute on function unites_liees(smallint) from authenticated;
