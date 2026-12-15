-- ============================================================================
-- Fonctions, déclencheurs et droits d'accès (RLS)
-- Rôles : admin (tout), encadrant (ses unités), paie (lecture de tout), agent (ses données)
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Qui suis-je ?
-- ---------------------------------------------------------------------------
create or replace function moi_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from personnes where auth_user_id = auth.uid() and actif
$$;

create or replace function mon_role() returns role_app
language sql stable security definer set search_path = public as $$
  select role from personnes where auth_user_id = auth.uid() and actif
$$;

create or replace function est_admin() returns boolean
language sql stable as $$ select coalesce(mon_role() = 'admin', false) $$;

create or replace function encadre_unite(u smallint) returns boolean
language sql stable security definer set search_path = public as $$
  select est_admin() or (exists (
    select 1 from affectations a
    where a.personne_id = moi_id() and a.unite_id = u and a.est_encadrant
  ) and mon_role() in ('encadrant', 'admin'))
$$;

create or replace function voit_unite(u smallint) returns boolean
language sql stable as $$ select coalesce(mon_role() = 'paie', false) or encadre_unite(u) $$;

-- ---------------------------------------------------------------------------
-- Création de compte : seules les personnes déjà enregistrées par un admin,
-- avec une adresse @paysvoironnais.com, peuvent se connecter.
-- ---------------------------------------------------------------------------
create or replace function lier_compte() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update personnes set auth_user_id = new.id
   where lower(email::text) = lower(new.email) and actif and auth_user_id is null;
  if not found then
    raise exception 'Adresse non autorisée : demandez à un administrateur de vous enregistrer.';
  end if;
  return new;
end $$;

create trigger lier_compte after insert on auth.users
  for each row execute function lier_compte();

-- ---------------------------------------------------------------------------
-- Jours fériés (France métropolitaine, lundi de Pentecôte inclus)
-- ---------------------------------------------------------------------------
create or replace function paques(annee int) returns date
language plpgsql immutable as $$
declare a int; b int; c int; d int; e int; f int; g int; h int; i int; k int; l int; m int; mois int; jour int;
begin
  a := annee % 19; b := annee / 100; c := annee % 100; d := b / 4; e := b % 4;
  f := (b + 8) / 25; g := (b - f + 1) / 3; h := (19 * a + b - d - g + 15) % 30;
  i := c / 4; k := c % 4; l := (32 + 2 * e + 2 * i - h - k) % 7; m := (a + 11 * h + 22 * l) / 451;
  mois := (h + l - 7 * m + 114) / 31; jour := ((h + l - 7 * m + 114) % 31) + 1;
  return make_date(annee, mois, jour);
end $$;

create or replace function generer_feries(annee int) returns void
language sql as $$
  insert into jours_feries (jour, nom, source)
  select j, n, 'auto' from (values
    (make_date(annee, 1, 1),  'Jour de l''an'),
    (paques(annee) + 1,       'Lundi de Pâques'),
    (make_date(annee, 5, 1),  'Fête du Travail'),
    (make_date(annee, 5, 8),  'Victoire 1945'),
    (paques(annee) + 39,      'Ascension'),
    (paques(annee) + 50,      'Lundi de Pentecôte'),
    (make_date(annee, 7, 14), 'Fête nationale'),
    (make_date(annee, 8, 15), 'Assomption'),
    (make_date(annee, 11, 1), 'Toussaint'),
    (make_date(annee, 11, 11),'Armistice 1918'),
    (make_date(annee, 12, 25),'Noël')
  ) as t(j, n)
  on conflict (jour) do nothing
$$;

-- ---------------------------------------------------------------------------
-- Journal des modifications
-- ---------------------------------------------------------------------------
create or replace function journaliser() returns trigger
language plpgsql security definer set search_path = public as $$
declare cle text;
begin
  cle := coalesce(to_jsonb(new) ->> 'id', to_jsonb(old) ->> 'id',
                  concat_ws(':', to_jsonb(coalesce(new, old)) ->> 'personne_id', to_jsonb(coalesce(new, old)) ->> 'unite_id'));
  insert into journal (table_nom, ligne_id, action, avant, apres, par)
  values (tg_table_name, cle, tg_op,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end,
          moi_id());
  return coalesce(new, old);
end $$;

create trigger journal after insert or update or delete on interventions      for each row execute function journaliser();
create trigger journal after insert or update or delete on astreintes         for each row execute function journaliser();
create trigger journal after insert or update or delete on personnes          for each row execute function journaliser();
create trigger journal after insert or update or delete on affectations       for each row execute function journaliser();
create trigger journal after insert or update or delete on regles_versions    for each row execute function journaliser();
create trigger journal after insert or update or delete on periodes_regime    for each row execute function journaliser();
create trigger journal after insert or update or delete on horaires_profil    for each row execute function journaliser();

-- ---------------------------------------------------------------------------
-- Garde-fous sur les sorties
--  * semaine validée : plus de modification (sauf admin)
--  * l'agent ne renseigne que départ, retour et son commentaire ;
--    le site, le type et le motif sont saisis par l'encadrant
-- ---------------------------------------------------------------------------
create or replace function garde_interventions() returns trigger
language plpgsql security definer set search_path = public as $$
declare a astreintes;
begin
  if auth.uid() is null then return coalesce(new, old); end if;  -- service / migrations
  select * into a from astreintes where id = coalesce(new.astreinte_id, old.astreinte_id);
  if a.statut = 'validee' and not est_admin() then
    raise exception 'Semaine validée : modification impossible. Demandez à un administrateur.';
  end if;
  if tg_op = 'DELETE' then
    if not encadre_unite(a.unite_id) and old.saisi_par is distinct from moi_id() then
      raise exception 'Seul l''encadrant peut supprimer une sortie qu''il a saisie.';
    end if;
    return old;
  end if;

  if not encadre_unite(a.unite_id) then
    if tg_op = 'INSERT' and (new.type_id is not null or new.site_id is not null or new.motif is not null) then
      raise exception 'Le site, le type et le motif sont renseignés par l''encadrant.';
    end if;
    if tg_op = 'UPDATE' and (new.type_id is distinct from old.type_id or new.site_id is distinct from old.site_id
        or new.motif is distinct from old.motif or new.commune_id is distinct from old.commune_id
        or new.site_libre is distinct from old.site_libre or new.astreinte_id is distinct from old.astreinte_id) then
      raise exception 'Le site, le type et le motif sont renseignés par l''encadrant.';
    end if;
  end if;

  if tg_op = 'INSERT' then
    new.saisi_par := moi_id(); new.saisi_le := now();
  else
    new.saisi_par := old.saisi_par; new.saisi_le := old.saisi_le;
    new.modifie_par := moi_id(); new.modifie_le := now();
  end if;
  return new;
end $$;

create trigger garde before insert or update or delete on interventions
  for each row execute function garde_interventions();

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
    new.valide_par := moi_id(); new.valide_le := now();
  elsif new.statut = 'planifiee' then
    new.valide_par := null; new.valide_le := null;
  end if;
  return new;
end $$;

create trigger garde before insert or update or delete on astreintes
  for each row execute function garde_astreintes();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['unites','regimes','periodes_regime','profils_horaires','horaires_profil',
    'jours_feries','regles_versions','communes','sites','types_intervention'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy lecture on %I for select to authenticated using (moi_id() is not null)', t);
    execute format('create policy ecriture_admin on %I for all to authenticated using (est_admin()) with check (est_admin())', t);
  end loop;
end $$;

alter table personnes enable row level security;
create policy lecture on personnes for select to authenticated using (
  id = moi_id() or est_admin() or mon_role() = 'paie'
  or exists (select 1 from affectations a where a.personne_id = personnes.id and encadre_unite(a.unite_id))
);
create policy ecriture_admin on personnes for all to authenticated using (est_admin()) with check (est_admin());

alter table affectations enable row level security;
create policy lecture on affectations for select to authenticated using (
  personne_id = moi_id() or voit_unite(unite_id)
);
create policy ecriture_admin on affectations for all to authenticated using (est_admin()) with check (est_admin());

alter table astreintes enable row level security;
create policy lecture on astreintes for select to authenticated using (
  personne_id = moi_id() or voit_unite(unite_id)
);
create policy ecriture_encadrant on astreintes for all to authenticated
  using (encadre_unite(unite_id)) with check (encadre_unite(unite_id));

alter table interventions enable row level security;
create policy lecture on interventions for select to authenticated using (
  exists (select 1 from astreintes a where a.id = astreinte_id and (a.personne_id = moi_id() or voit_unite(a.unite_id)))
);
create policy ecriture on interventions for all to authenticated
  using (exists (select 1 from astreintes a where a.id = astreinte_id
                 and (encadre_unite(a.unite_id) or a.personne_id = moi_id())))
  with check (exists (select 1 from astreintes a where a.id = astreinte_id
                 and (encadre_unite(a.unite_id) or a.personne_id = moi_id())));

alter table journal enable row level security;
create policy lecture_admin on journal for select to authenticated using (est_admin());

-- ---------------------------------------------------------------------------
-- Vue de bilan (alimentée par les semaines validées)
-- ---------------------------------------------------------------------------
create or replace view v_bilan_semaines with (security_invoker = true) as
select a.id as astreinte_id, a.semaine_debut, a.unite_id, u.nom as unite,
       p.id as personne_id, p.prenom, p.nom,
       (a.resultat -> 'totaux' ->> 'nbSorties')::int        as nb_sorties,
       (a.resultat -> 'totaux' ->> 'heures')::numeric        as heures,
       (a.resultat -> 'totaux' ->> 'jour')::numeric          as heures_jour,
       (a.resultat -> 'totaux' ->> 'nuit')::numeric          as heures_nuit,
       (a.resultat -> 'totaux' ->> 'dimFerie')::numeric      as heures_dim_ferie,
       (a.resultat -> 'totaux' ->> 'nbRepos')::int           as nb_repos,
       a.valide_le
from astreintes a
join personnes p on p.id = a.personne_id
join unites u on u.id = a.unite_id
where a.statut = 'validee';
