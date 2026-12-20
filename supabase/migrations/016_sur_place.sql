-- 016 : intervention d'un encadrant sur le terrain ou à distance
-- true = sortie sur le terrain (réenclenchement, apport d'ATU / plans, ravitaillement…)
-- false = gestion à distance (téléphone, supervision) ; null = non précisé.
-- Les agents du niveau technique sont toujours sur le terrain.
alter table public.interventions
  add column if not exists sur_place boolean;
