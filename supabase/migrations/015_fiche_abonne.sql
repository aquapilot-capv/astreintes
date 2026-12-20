-- 015 : fiche abonné sur une intervention (registre « Astreinte_usager »)
-- { nom, adresse, telephone, compteur, appels, suite ('Dépannage'|'Travaux'), report (bool) }
-- La commune reste dans interventions.commune_id, le rapport dans interventions.motif.
alter table public.interventions
  add column if not exists abonne jsonb;

comment on column public.interventions.abonne is
  'Fiche abonné (données personnelles : nom, adresse, téléphone, n° compteur, nb appels, suite, report). Visible selon les droits de l''intervention.';
