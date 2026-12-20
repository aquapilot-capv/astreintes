-- 014 : qui a saisi l'heure de retour ?
-- Si l'encadrant a estimé le retour, l'agent peut le remplacer par son heure réelle
-- (l'appli lui propose « Je suis rentré(e) maintenant » pendant 12 h) : l'heure de l'agent prime.

alter table public.interventions
  add column if not exists retour_par uuid references public.personnes(id);

create or replace function public.calcul_prochain_rappel() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- auteur de l'heure de retour
  if (tg_op = 'INSERT' and new.retour is not null) or (tg_op = 'UPDATE' and new.retour is distinct from old.retour) then
    new.retour_par := case when new.retour is null then null else moi_id() end;
  end if;

  if new.retour is not null then
    new.prochain_rappel := null; new.prochaine_alerte := null;
  elsif tg_op = 'INSERT' or new.depart is distinct from old.depart
        or new.confirme_le is distinct from old.confirme_le or old.retour is not null then
    new.prochain_rappel := greatest(coalesce(new.confirme_le, new.depart), new.depart)
                           + make_interval(mins => (seuil_rappel_heures() * 60)::int);
    if tg_op = 'UPDATE' then
      new.nb_rappels := 0; new.alerte_le := null; new.prochaine_alerte := null;
      new.escalade_le := null; new.prise_par := null; new.prise_le := null;
    end if;
  end if;
  return new;
end $$;
