-- Tests des droits d'accès (à lancer sur la base locale de test, jamais en production)
\set ON_ERROR_STOP 1
create or replace function pg_temp.echoue(q text, attendu text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm ilike '%' || attendu || '%' then raise notice 'OK (refus attendu) : %', sqlerrm; return; end if;
    raise exception 'Mauvaise erreur pour [%] : %', q, sqlerrm;
  end;
  raise exception 'Aurait dû échouer : %', q;
end $$;
create or replace function pg_temp.verifie(cond boolean, msg text) returns void language plpgsql as $$
begin if not cond then raise exception 'ÉCHEC : %', msg; end if; raise notice 'OK : %', msg; end $$;
create or replace function pg_temp.nb_lignes(q text) returns int language plpgsql as $$
declare n int; begin execute q; get diagnostics n = row_count; return n; end $$;
create or replace function pg_temp.en_tant_que(email text) returns void language sql security definer as $$
  select set_config('request.jwt.claim.sub', (select id::text from auth.users u where u.email = $1), false) $$;

-- Jeu de test
insert into personnes (prenom, nom, email, role) values
  ('Admin','Test','admin@paysvoironnais.com','admin'),
  ('Enca','EU','enca.eu@paysvoironnais.com','encadrant'),
  ('Paie','Test','paie@paysvoironnais.com','paie');
insert into affectations (personne_id, unite_id, fait_astreinte, est_encadrant)
  select p.id, u.id, false, true from personnes p, unites u where p.email = 'enca.eu@paysvoironnais.com' and u.code = 'EU';
update personnes set email = 'bruno@paysvoironnais.com' where prenom = 'Bruno';
update personnes set email = 'boubou@paysvoironnais.com' where prenom = 'Boubou';
select pg_temp.echoue($$update personnes set email = 'x@gmail.com' where prenom = 'Greg'$$, 'check');

-- Comptes
insert into auth.users (email) values ('admin@paysvoironnais.com'),('enca.eu@paysvoironnais.com'),('paie@paysvoironnais.com'),
  ('bruno@paysvoironnais.com'),('boubou@paysvoironnais.com');
select pg_temp.echoue($$insert into auth.users (email) values ('inconnu@paysvoironnais.com')$$, 'non autorisée');
select pg_temp.verifie((select count(*) from personnes where auth_user_id is not null) = 5, 'comptes liés aux personnes');

set role authenticated;

-- Encadrant EU
select pg_temp.en_tant_que('enca.eu@paysvoironnais.com');
insert into astreintes (personne_id, unite_id, semaine_debut)
  select p.id, u.id, '2027-01-08' from personnes p, unites u where p.prenom = 'Bruno' and u.code = 'EU';
select pg_temp.echoue($$insert into astreintes (personne_id, unite_id, semaine_debut)
  select (select id from personnes where prenom='Bruno'), (select id from unites where code='AEP'), '2027-01-15'$$, 'row-level security');
select pg_temp.echoue($$insert into astreintes (personne_id, unite_id, semaine_debut)
  select (select id from personnes where prenom='Bruno'), (select id from unites where code='EU'), '2027-01-11'$$, 'check');
insert into interventions (astreinte_id, depart, retour, type_id, motif)
  select a.id, '2027-01-12 01:45+01', '2027-01-12 06:00+01', (select id from types_intervention where libelle = 'Pollution'), 'Pollution ruisseau'
  from astreintes a;
select pg_temp.echoue($$insert into interventions (astreinte_id, depart, retour) select id, '2027-01-12 05:00+01', '2027-01-12 07:00+01' from astreintes$$, 'conflicting');
select pg_temp.echoue($$insert into interventions (astreinte_id, depart, retour) select id, '2027-01-12 09:00+01', '2027-01-12 08:00+01' from astreintes$$, 'check');
select pg_temp.verifie((select count(*) from personnes) >= 2 and not exists (select 1 from personnes p where not exists (select 1 from affectations a join unites u on u.id = a.unite_id where a.personne_id = p.id and u.code = 'EU')), 'encadrant EU : voit les agents EU + lui-même (' || (select count(*) from personnes) || ')');
select pg_temp.verifie(not exists (select 1 from personnes where prenom = 'Boubou'), 'encadrant EU : ne voit pas les agents AEP');
select pg_temp.verifie((select saisi_par from interventions) = moi_id(), 'saisi_par renseigné automatiquement');

-- Agent Bruno
select pg_temp.en_tant_que('bruno@paysvoironnais.com');
select pg_temp.verifie((select count(*) from personnes) = 1, 'agent : ne voit que sa fiche');
select pg_temp.verifie((select count(*) from interventions) = 1, 'agent : voit ses sorties');
insert into interventions (astreinte_id, depart, retour, commentaire_agent)
  select id, '2027-01-13 22:00+01', '2027-01-14 00:30+01', 'Appel de la supervision' from astreintes;
select pg_temp.echoue($$insert into interventions (astreinte_id, depart, retour, motif) select id, '2027-01-14 22:00+01', '2027-01-14 23:00+01', 'x' from astreintes$$, 'encadrant');
select pg_temp.echoue($$update interventions set motif = 'autre' where motif is not null$$, 'encadrant');
update interventions set retour = '2027-01-14 00:45+01' where commentaire_agent is not null;
select pg_temp.echoue($$delete from interventions where motif is not null$$, 'Seul l''encadrant');
select pg_temp.verifie(pg_temp.nb_lignes($q$update astreintes set commentaire = 'x'$q$) = 0, 'agent : ne peut pas modifier sa semaine');
select pg_temp.verifie(pg_temp.nb_lignes($q$delete from journal$q$) = 0 and (select count(*) from journal) = 0, 'agent : pas d''accès au journal');

-- Agent AEP Boubou : ne voit rien d'EU
select pg_temp.en_tant_que('boubou@paysvoironnais.com');
select pg_temp.verifie((select count(*) from interventions) = 0 and (select count(*) from astreintes) = 0, 'agent AEP : ne voit pas les sorties EU');
select pg_temp.verifie((select count(*) from sites) = 83, 'agent : lit les référentiels');
select pg_temp.verifie(pg_temp.nb_lignes($q$update regimes set nom = 'x'$q$) = 0, 'agent : ne modifie pas les référentiels');

-- Validation par l'encadrant
select pg_temp.en_tant_que('enca.eu@paysvoironnais.com');
select pg_temp.echoue($$update astreintes set statut = 'validee'$$, 'résultat');
update astreintes set statut = 'validee', regles_id = 1,
  resultat = '{"totaux":{"nbSorties":2,"heures":6.75,"jour":0,"nuit":6.75,"dimFerie":0,"nbRepos":1}}';
select pg_temp.verifie((select valide_par from astreintes) = moi_id(), 'validation horodatée et signée');
select pg_temp.echoue($$update interventions set motif = 'corrigé' where motif is not null$$, 'validée');
select pg_temp.echoue($$update astreintes set statut = 'planifiee'$$, 'validée');

-- Paie
select pg_temp.en_tant_que('paie@paysvoironnais.com');
select pg_temp.verifie((select heures_nuit from v_bilan_semaines) = 6.75, 'paie : lit le bilan');
select pg_temp.verifie((select count(*) from personnes) >= 8, 'paie : voit toutes les personnes');
select pg_temp.echoue($$insert into astreintes (personne_id, unite_id, semaine_debut) select (select id from personnes where prenom='Boubou'), (select id from unites where code='AEP'), '2027-01-15'$$, 'row-level security');

-- Admin : peut rouvrir une semaine validée
select pg_temp.en_tant_que('admin@paysvoironnais.com');
update astreintes set statut = 'planifiee';
select pg_temp.verifie((select valide_le from astreintes) is null, 'admin : réouverture d''une semaine');
select pg_temp.verifie((select count(*) from journal where table_nom = 'interventions') = 3, 'journal : sorties tracées');
select pg_temp.echoue($$insert into periodes_regime (regime_id, du, au) values (1, '2026-08-01', '2026-08-15')$$, 'conflicting');

-- Anonyme
reset role; set role anon;
select pg_temp.echoue($$select count(*) from personnes$$, 'permission denied');
reset role;
\echo '>>> TOUS LES TESTS DE DROITS SONT PASSÉS'
