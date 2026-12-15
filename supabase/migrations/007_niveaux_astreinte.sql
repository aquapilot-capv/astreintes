-- ============================================================================
-- Deux niveaux d'astreinte : encadrant (reçoit les alarmes, gère à distance)
-- et technique (intervient sur le terrain). L'astreinte de direction n'est pas suivie.
-- ============================================================================
alter table affectations add column if not exists niveau text not null default 'technique' check (niveau in ('encadrant', 'technique'));
alter table astreintes add column if not exists niveau text not null default 'technique' check (niveau in ('encadrant', 'technique'));
alter table unites
  add column if not exists nb_encadrants smallint not null default 1 check (nb_encadrants between 0 and 4),
  add column if not exists nb_techniques smallint not null default 1 check (nb_techniques between 0 and 4);
update unites set nb_encadrants = 0 where code = 'ELECTRO';   -- électroméca gérée par les encadrants AEP et EU
alter table unites drop column if exists nb_agents;
-- Encadrants d'astreinte (décembre 2026)
update affectations a set niveau = 'encadrant' from personnes p, unites u
 where p.id = a.personne_id and u.id = a.unite_id and (
   (u.code = 'AEP' and p.prenom in ('JPJB', 'Jeremy', 'Boubou', 'Willy', 'Patrice')) or
   (u.code = 'EU' and p.prenom in ('Bruno', 'Emilie', 'Céline', 'Thomas', 'Greg')) or
   (u.code = 'ABONNE' and p.prenom in ('Marc', 'Patrice', 'Christophe', 'Fabrice', 'Robin')));
update astreintes s set niveau = a.niveau from affectations a where a.personne_id = s.personne_id and a.unite_id = s.unite_id;
