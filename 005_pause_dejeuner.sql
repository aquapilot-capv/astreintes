-- ============================================================================
-- Pause déjeuner par profil et par régime (période d'astreinte payée si travaillée)
-- ============================================================================
alter table horaires_profil
  add column if not exists pause_debut time,
  add column if not exists pause_fin time;
alter table horaires_profil drop constraint if exists horaires_profil_pause_check;
alter table horaires_profil add constraint horaires_profil_pause_check check (
  (pause_debut is null and pause_fin is null)
  or (pause_debut is not null and pause_fin is not null
      and pause_debut > prise_poste and pause_fin > pause_debut and pause_fin < fin_poste)
);
