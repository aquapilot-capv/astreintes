-- Supabase accorde ces droits par défaut ; la RLS fait le tri
grant usage on schema public to authenticated, anon;
grant all on all tables in schema public to anon;
grant all on all tables in schema public to authenticated;
grant all on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
