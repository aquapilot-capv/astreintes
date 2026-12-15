#!/bin/sh
# Recrée la base de test locale et lance les tests de droits.  Usage : tests/sql/lancer.sh "psql -h ... -U postgres"
P="${1:-psql -U postgres}"; cd "$(dirname "$0")/../.."
$P -q -c "drop database if exists astreintes_test" -c "create database astreintes_test" || exit 1
SEED_AGENTS=supabase/seed/02_agents.local.sql; [ -f $SEED_AGENTS ] || SEED_AGENTS=tests/sql/agents_fictifs.sql
for f in tests/sql/00_stub_supabase.sql supabase/migrations/001_schema.sql supabase/migrations/002_fonctions_securite.sql supabase/seed/01_referentiel.sql $SEED_AGENTS tests/sql/99_grants_test.sql supabase/migrations/003_durcissement.sql; do
  $P -q -v ON_ERROR_STOP=1 -d astreintes_test -f "$f" >/dev/null || { echo "Échec : $f"; exit 1; }
done
$P -q -v ON_ERROR_STOP=1 -d astreintes_test -f tests/sql/test_droits.sql 2>&1 | grep -E "NOTICE|ERROR|>>>" | sed 's/^.*NOTICE:  /  /'
