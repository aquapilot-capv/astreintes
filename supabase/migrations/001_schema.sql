-- ============================================================================
-- Gestion des repos d'astreinte — schéma Supabase (PostgreSQL)
-- Région conseillée : eu-west-3 (Paris)
-- ============================================================================
create extension if not exists btree_gist;
create extension if not exists citext;

create type role_app as enum ('admin', 'encadrant', 'paie', 'agent');
create type statut_astreinte as enum ('planifiee', 'validee');

-- ---------------------------------------------------------------------------
-- Référentiels
-- ---------------------------------------------------------------------------
create table unites (
  id      smallint generated always as identity primary key,
  code    text not null unique,
  nom     text not null,
  actif   boolean not null default true
);

-- Régimes horaires : classique, été orange, été rouge (canicule)…
create table regimes (
  id                        smallint generated always as identity primary key,
  code                      text not null unique,
  nom                       text not null,
  prise_astreinte_vendredi  time not null,   -- heure de référence de début de semaine d'astreinte
  ordre                     smallint not null default 0
);

-- Calendrier des régimes : une date = un seul régime
create table periodes_regime (
  id         integer generated always as identity primary key,
  regime_id  smallint not null references regimes on delete restrict,
  du         date not null,
  au         date not null,
  check (au >= du),
  exclude using gist (daterange(du, au, '[]') with &&)
);

create table profils_horaires (
  id     smallint generated always as identity primary key,
  code   text not null unique,
  nom    text not null,
  ordre  smallint not null default 0
);

-- Horaires d'un profil pour chaque régime
create table horaires_profil (
  profil_id   smallint not null references profils_horaires on delete cascade,
  regime_id   smallint not null references regimes on delete cascade,
  prise_poste time not null,
  fin_poste   time not null,
  primary key (profil_id, regime_id),
  check (fin_poste > prise_poste)
);

create table jours_feries (
  jour    date primary key,
  nom     text not null,
  source  text not null default 'auto' check (source in ('auto', 'manuel'))
);

-- Règles du jeu versionnées : un changement s'applique à partir de date_effet,
-- les semaines antérieures restent calculées avec l'ancienne version.
create table regles_versions (
  id           integer generated always as identity primary key,
  date_effet   date not null unique,
  params       jsonb not null,
  commentaire  text,
  cree_par     uuid,
  cree_le      timestamptz not null default now()
);

create table communes (
  id    integer generated always as identity primary key,
  nom   text not null unique,
  actif boolean not null default true
);

create table sites (
  id         integer generated always as identity primary key,
  nom        text not null unique,
  unite_id   smallint references unites on delete set null,
  commune_id integer references communes on delete set null,
  actif      boolean not null default true
);

create table types_intervention (
  id         integer generated always as identity primary key,
  categorie  text not null check (categorie in ('abonne', 'technique')),
  libelle    text not null,
  actif      boolean not null default true,
  ordre      smallint not null default 0,
  unique (categorie, libelle)
);

-- ---------------------------------------------------------------------------
-- Personnes, rattachements, comptes
-- ---------------------------------------------------------------------------
create table personnes (
  id                      uuid primary key default gen_random_uuid(),
  nom                     text not null default '',
  prenom                  text not null,
  email                   citext unique check (email is null or email ~* '^[^@\s]+@paysvoironnais\.com$'),
  role                    role_app not null default 'agent',
  profil_id               smallint references profils_horaires on delete set null,
  prise_poste_specifique  time,   -- si renseignés, remplacent les horaires du profil
  fin_poste_specifique    time,
  actif                   boolean not null default true,
  auth_user_id            uuid unique,
  cree_le                 timestamptz not null default now(),
  check ((prise_poste_specifique is null) = (fin_poste_specifique is null))
);

-- Une personne peut faire l'astreinte de plusieurs unités ; un encadrant encadre une ou plusieurs unités.
create table affectations (
  personne_id     uuid not null references personnes on delete cascade,
  unite_id        smallint not null references unites on delete cascade,
  fait_astreinte  boolean not null default true,
  est_encadrant   boolean not null default false,
  primary key (personne_id, unite_id)
);

-- ---------------------------------------------------------------------------
-- Planning d'astreinte et sorties
-- ---------------------------------------------------------------------------
create table astreintes (
  id               uuid primary key default gen_random_uuid(),
  personne_id      uuid not null references personnes on delete restrict,
  unite_id         smallint not null references unites on delete restrict,
  semaine_debut    date not null check (extract(isodow from semaine_debut) = 5),  -- vendredi
  statut           statut_astreinte not null default 'planifiee',
  regles_id        integer references regles_versions,
  resultat         jsonb,          -- instantané du calcul du moteur au moment de la validation
  valide_par       uuid references personnes,
  valide_le        timestamptz,
  commentaire      text,
  unique (personne_id, semaine_debut)
);
create index on astreintes (unite_id, semaine_debut);

create table interventions (
  id                 uuid primary key default gen_random_uuid(),
  astreinte_id       uuid not null references astreintes on delete cascade,
  depart             timestamptz not null,   -- départ du domicile
  retour             timestamptz not null,   -- retour au domicile
  commune_id         integer references communes,
  site_id            integer references sites,
  site_libre         text,
  type_id            integer references types_intervention,
  motif              text,
  commentaire_agent  text,
  saisi_par          uuid references personnes,
  saisi_le           timestamptz not null default now(),
  modifie_par        uuid references personnes,
  modifie_le         timestamptz,
  check (retour > depart),
  check (retour - depart <= interval '24 hours'),
  -- un agent ne peut pas être sur deux sorties en même temps
  exclude using gist (astreinte_id with =, tstzrange(depart, retour, '[)') with &&)
);
create index on interventions (astreinte_id, depart);

-- ---------------------------------------------------------------------------
-- Journal des modifications (qui a changé quoi, quand)
-- ---------------------------------------------------------------------------
create table journal (
  id          bigint generated always as identity primary key,
  table_nom   text not null,
  ligne_id    text not null,
  action      text not null,
  avant       jsonb,
  apres       jsonb,
  par         uuid,
  le          timestamptz not null default now()
);
