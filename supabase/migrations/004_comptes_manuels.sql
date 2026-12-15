-- ============================================================================
-- Comptes créés à la main (mot de passe) depuis le tableau de bord Supabase
-- ============================================================================
-- Rattachement d'un compte : aussi quand l'ancien compte lié a été supprimé
create or replace function lier_compte() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update personnes set auth_user_id = new.id
   where lower(email::text) = lower(new.email) and actif
     and (auth_user_id is null or not exists (select 1 from auth.users u where u.id = personnes.auth_user_id));
  if not found then
    raise exception 'Adresse non autorisée : demandez à un administrateur de vous enregistrer.';
  end if;
  return new;
end $$;

-- Suppression d'un compte de connexion : la fiche personne est conservée et déliée
create or replace function delier_compte() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update personnes set auth_user_id = null where auth_user_id = old.id;
  return old;
end $$;

drop trigger if exists delier_compte on auth.users;
create trigger delier_compte after delete on auth.users for each row execute function delier_compte();
revoke execute on function lier_compte(), delier_compte() from public, anon, authenticated;
