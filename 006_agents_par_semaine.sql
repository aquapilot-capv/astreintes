-- Nombre d'agents d'astreinte par semaine et par unité (2 pour l'astreinte abonnés)
alter table unites add column if not exists nb_agents smallint not null default 1 check (nb_agents between 1 and 4);
update unites set nb_agents = 2 where code = 'ABONNE';
