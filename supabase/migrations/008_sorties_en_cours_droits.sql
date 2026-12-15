-- ============================================================================
-- 1. Sortie en cours : départ noté, retour pas encore connu
-- ============================================================================
alter table interventions alter column retour drop not null;
-- (les contrôles « retour > départ » et « 24 h max » ne s'appliquent que si le retour est renseigné)

-- Une semaine ne peut pas être validée tant qu'une sortie est en cours
create or replace function garde_astreintes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  if tg_op in ('UPDATE', 'DELETE') and old.statut = 'validee' and not est_admin() then
    raise exception 'Semaine validée : modification impossible. Demandez à un administrateur.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.statut = 'validee' and (tg_op = 'INSERT' or old.statut <> 'validee') then
    if new.resultat is null then raise exception 'La validation doit contenir le résultat du calcul.'; end if;
    if exists (select 1 from interventions i where i.astreinte_id = new.id and i.retour is null) then
      raise exception 'Une sortie est encore en cours : notez l''heure de retour avant de valider.';
    end if;
    new.valide_par := moi_id(); new.valide_le := now();
  elsif new.statut = 'planifiee' then
    new.valide_par := null; new.valide_le := null;
  end if;
  return new;
end $$;
revoke execute on function garde_astreintes() from public, anon, authenticated;

-- ============================================================================
-- 2. Droits : chaque encadrant d'astreinte gère son unité, et seulement elle.
--    L'électroméca n'ayant pas d'encadrant propre, elle est gérée par les encadrants AEP et EU.
--    Seul l'administrateur garde tous les droits.
-- ============================================================================
update personnes p set role = 'encadrant'
 where role <> 'admin' and exists (select 1 from affectations a where a.personne_id = p.id and a.niveau = 'encadrant');
update affectations set est_encadrant = (niveau = 'encadrant');
insert into affectations (personne_id, unite_id, fait_astreinte, est_encadrant, niveau)
select distinct a.personne_id, (select id from unites where code = 'ELECTRO'), false, true, 'technique'
  from affectations a join unites u on u.id = a.unite_id
 where a.niveau = 'encadrant' and u.code in ('AEP', 'EU')
on conflict (personne_id, unite_id) do update set est_encadrant = true;
