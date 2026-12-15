-- ============================================================================
-- Durcissement des droits (suite à l'audit de sécurité Supabase)
-- ============================================================================
-- 1. Le visiteur non connecté (anon) n'a aucun droit sur les tables, vues et fonctions de l'appli
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from anon, public;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke execute on functions from anon, public;

-- 2. Les fonctions de déclencheur ne s'appellent pas directement par l'API
revoke execute on function lier_compte(), journaliser(), garde_interventions(), garde_astreintes() from authenticated;

-- 3. Chemin de recherche figé sur les fonctions restantes
alter function est_admin() set search_path = public;
alter function voit_unite(smallint) set search_path = public;
alter function paques(int) set search_path = public;
alter function generer_feries(int) set search_path = public;

-- 4. Les fonctions utiles aux règles d'accès restent appelables par les utilisateurs connectés
grant execute on function moi_id(), mon_role(), est_admin(), encadre_unite(smallint), voit_unite(smallint), paques(int), generer_feries(int) to authenticated;
