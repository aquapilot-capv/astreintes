-- ============================================================================
-- Postes d'astreinte, couleurs des unités, variantes de noms (import CSV)
-- ============================================================================

-- Couleur de chaque unité (repère visuel dans l'appli)
alter table unites add column if not exists couleur text not null default '#5c6066' check (couleur ~ '^#[0-9a-fA-F]{6}$');
update unites set couleur = case code when 'AEP' then '#1f6fd1' when 'EU' then '#8a6234' when 'ABONNE' then '#0f9a86' when 'ELECTRO' then '#c99300' else couleur end;

-- Postes : chaque colonne du planning (encadrement AEP, STEU, réseau EU, agents travaux…)
create table if not exists postes (
  id          smallint generated always as identity primary key,
  unite_id    smallint not null references unites on delete cascade,
  code        text not null unique,
  libelle     text not null,
  niveau      text not null check (niveau in ('encadrant', 'technique')),
  nb          smallint not null default 1 check (nb between 0 and 6),   -- personnes par semaine
  entete_csv  text,              -- intitulé de la colonne dans le listing annuel (onglet Listing_Astreintes)
  ordre       smallint not null default 0,
  actif       boolean not null default true
);
alter table postes enable row level security;
drop policy if exists lecture on postes;
drop policy if exists ecriture_admin on postes;
create policy lecture on postes for select to authenticated using (moi_id() is not null);
create policy ecriture_admin on postes for all to authenticated using (est_admin()) with check (est_admin());
grant select, insert, update, delete on postes to authenticated;
revoke all on postes from anon;

insert into postes (unite_id, code, libelle, niveau, nb, entete_csv, ordre)
select u.id, v.code, v.libelle, v.niveau, v.nb, v.entete, v.ordre from (values
  ('AEP',     'ENC_AEP',     'Encadrement AEP',            'encadrant', 1, 'Encadrement astreinte techniqueAEP', 1),
  ('EU',      'ENC_EU',      'Encadrement EU',             'encadrant', 1, 'Encadrement astreinte techniqueEU',  2),
  ('ABONNE',  'ENC_AB',      'Encadrement abonnés',        'encadrant', 1, 'Encadrement astreinte abonné',       3),
  ('EU',      'STEU',        'STEU',                       'technique', 1, 'STEU',                               4),
  ('EU',      'RESEAU_EU',   'Réseau EU',                  'technique', 1, 'Réseau EU',                          5),
  ('AEP',     'EXPLOIT_EAU', 'Agent exploitation eau',     'technique', 1, 'Agent Exploitation Eau',             6),
  ('ELECTRO', 'ELECTRO',     'Électromécanicien',          'technique', 1, 'Électro',                            7),
  ('ABONNE',  'TRAVAUX',     'Agents travaux',             'technique', 2, 'Agents Abonné Travaux',              8),
  ('ABONNE',  'COMPTEUR',    'Agent compteur (abonné eau)','technique', 1, 'Astreinte abonné Eau',               9)
) as v(unite, code, libelle, niveau, nb, entete, ordre)
join unites u on u.code = v.unite
on conflict (code) do nothing;

-- Chaque semaine d'astreinte est rattachée à un poste (le niveau en découle)
alter table astreintes add column if not exists poste_id smallint references postes on delete set null;
create index if not exists astreintes_poste on astreintes (poste_id, semaine_debut);

-- Rattachement des semaines existantes au premier poste de leur unité et de leur niveau
update astreintes a set poste_id = (select p.id from postes p where p.unite_id = a.unite_id and p.niveau = a.niveau order by p.ordre limit 1)
 where a.poste_id is null;

-- Les compteurs par niveau sont remplacés par les postes
alter table unites drop column if exists nb_encadrants;
alter table unites drop column if exists nb_techniques;

-- Variantes de noms rencontrées dans les plannings (« Pat », « Charly », « Philippe Z »…)
alter table personnes add column if not exists alias text[] not null default '{}';

-- L'agent réseau EU débouche aussi les boîtes de branchement pour les abonnés :
-- les encadrants abonnés gèrent donc aussi l'assainissement (comme AEP/EU pour l'électroméca)
insert into affectations (personne_id, unite_id, fait_astreinte, est_encadrant, niveau)
select a.personne_id, (select id from unites where code = 'EU'), false, true, 'technique'
  from affectations a join unites u on u.id = a.unite_id
 where u.code = 'ABONNE' and a.niveau = 'encadrant'
on conflict (personne_id, unite_id) do update set est_encadrant = true;
