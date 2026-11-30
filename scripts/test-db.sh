#!/usr/bin/env bash
# Starts a throwaway local Postgres, applies the Supabase stub and every
# migration, runs the database tests, then deletes the cluster.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
WORK="$(mktemp -d)"
PORT="${PGPORT_TEST:-54329}"
cleanup() { "$PGBIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
RUNAS=()
if [ "$(id -u)" = "0" ]; then
  id orbittest >/dev/null 2>&1 || useradd -M orbittest
  chown -R orbittest "$WORK"
  RUNAS=(runuser -u orbittest --)
fi
"${RUNAS[@]}" "$PGBIN/initdb" -D "$WORK/data" -U postgres -A trust >/dev/null
"${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=''" -l "$WORK/log" start >/dev/null
export DATABASE_URL="postgresql://postgres@/postgres?host=$WORK&port=$PORT"
PSQL=(psql -v ON_ERROR_STOP=1 -q -h "$WORK" -p "$PORT" -U postgres -d postgres)
"${PSQL[@]}" -f "$ROOT/tests/db/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do "${PSQL[@]}" -f "$f"; done
"${PSQL[@]}" -f "$ROOT/supabase/seed.sql"
cd "$ROOT"
npx vitest run --config tests/db/vitest.config.ts "$@"
