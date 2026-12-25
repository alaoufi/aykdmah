#!/usr/bin/env bash
# Real restore test (AYK-558): loads db.dump of a backup set into a TEMPORARY database, checks that
# pg_restore finishes with no error, that every table listed in the dump came back, and that the
# core tables hold rows; then drops the temporary database. Never touches the live database.
#   bash deploy/restore-check.sh <backup-set-folder>
# On the server it uses the container aykdmh-db (RESTORE_CONTAINER=aykdmh-db); anywhere else set
# RESTORE_CONTAINER= (empty) and the usual PGHOST/PGPORT/PGUSER/PGPASSWORD for a PostgreSQL you may write to.
set -euo pipefail
SET_DIR="${1:?usage: restore-check.sh <backup-set-folder>}"
DUMP="$SET_DIR/db.dump"; [[ -s "$DUMP" ]] || { echo "NOT RESTORABLE: $DUMP missing"; exit 1; }
CONTAINER="${RESTORE_CONTAINER-aykdmh-db}"
CORE_TABLES="${RESTORE_CORE_TABLES:-users categories requests}"
DB="restorecheck_$(date +%s)_$$"
if [[ -n "$CONTAINER" ]]; then
  pg() { docker exec -i "$CONTAINER" "$@"; }
  # AYK-581: the server's database container has no «postgres» role; its own superuser is the one the container
  # was made with (POSTGRES_USER). The first real run on the server stopped here: role "postgres" does not exist.
  PGU="${RESTORE_USER:-$(docker exec "$CONTAINER" printenv POSTGRES_USER 2>/dev/null || true)}"; PGU="${PGU:-postgres}"; ARGS=(-U "$PGU")
else
  pg() { "$@"; }; ARGS=()
fi
MAINT=(--maintenance-db=template1)
cleanup() { pg dropdb "${ARGS[@]}" "${MAINT[@]}" --if-exists "$DB" >/dev/null 2>&1 || true; }
trap cleanup EXIT
pg createdb "${ARGS[@]}" "${MAINT[@]}" "$DB"
expected="$(pg pg_restore --list < "$DUMP" | grep -c ' TABLE DATA ' || true)"
log="$(mktemp)"
if ! pg nice -n 19 pg_restore "${ARGS[@]}" --no-owner --no-privileges -d "$DB" < "$DUMP" 2> "$log"; then
  echo "NOT RESTORABLE: pg_restore reported errors:"; head -n 15 "$log"; rm -f "$log"; exit 1
fi
rm -f "$log"
# </dev/null: inside the container (docker exec -i) psql swallowed the list the loop below reads, so the total said «0 rows».
q() { pg psql "${ARGS[@]}" -d "$DB" -Atqc "$1" </dev/null; }
tables="$(q "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'")"
rows=0; with_rows=0
while read -r t; do
  c="$(q "select count(*) from \"$t\"")"; rows=$((rows + c)); [[ "$c" -gt 0 ]] && with_rows=$((with_rows + 1))
done < <(q "select tablename from pg_tables where schemaname='public' order by 1")
echo "   restored into a temporary database: $tables tables, $rows rows ($with_rows with data; the dump lists $expected tables)"
[[ "$tables" -ge "$expected" ]] || { echo "NOT RESTORABLE: only $tables of $expected tables came back"; exit 1; }
for t in $CORE_TABLES; do
  c="$(q "select count(*) from \"$t\"" 2>/dev/null || echo missing)"
  [[ "$c" != missing && "$c" -gt 0 ]] || { echo "NOT RESTORABLE: core table $t is $c"; exit 1; }
  echo "   core table $t: $c rows"
done
echo "   real restore: OK (temporary database dropped)"
