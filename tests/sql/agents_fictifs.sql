-- Agents fictifs pour les tests (le vrai fichier 02_agents.local.sql n'est pas versionné)
with p as (insert into personnes (prenom, profil_id) select 'Bruno', id from profils_horaires where code = 'P2' returning id)
insert into affectations (personne_id, unite_id) select p.id, u.id from p, unites u where u.code = 'EU';
with p as (insert into personnes (prenom, profil_id) select 'Greg', id from profils_horaires where code = 'P2' returning id)
insert into affectations (personne_id, unite_id) select p.id, u.id from p, unites u where u.code = 'EU';
with p as (insert into personnes (prenom, profil_id) select 'Emilie', id from profils_horaires where code = 'P2' returning id)
insert into affectations (personne_id, unite_id) select p.id, u.id from p, unites u where u.code = 'EU';
with p as (insert into personnes (prenom, profil_id) select 'Boubou', id from profils_horaires where code = 'P2' returning id)
insert into affectations (personne_id, unite_id) select p.id, u.id from p, unites u where u.code = 'AEP';
with p as (insert into personnes (prenom, profil_id) select 'Cyril', id from profils_horaires where code = 'P2' returning id)
insert into affectations (personne_id, unite_id) select p.id, u.id from p, unites u where u.code = 'ELECTRO';
