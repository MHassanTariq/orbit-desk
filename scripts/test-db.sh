#!/usr/bin/env bash
# Starts a throwaway local Postgres, applies the Supabase stub and every
# migration, runs the database tests, then deletes the cluster.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
WORK="$(mktemp -d)"
PORT="${PGPORT_TEST:-54329}"
cleanup() { "${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
RUNAS=()
trap cleanup EXIT
if [ "$(id -u)" = "0" ]; then
  id orbittest >/dev/null 2>&1 || useradd -M orbittest
  chown -R orbittest "$WORK"
  RUNAS=(runuser -u orbittest --)
fi
"${RUNAS[@]}" "$PGBIN/initdb" -D "$WORK/data" -U postgres -A trust >/dev/null
"${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/log" start >/dev/null
export DATABASE_URL="postgresql://postgres@127.0.0.1:$PORT/postgres"
PSQL=(psql -v ON_ERROR_STOP=1 -q -h 127.0.0.1 -p "$PORT" -U postgres -d postgres)
"${PSQL[@]}" -f "$ROOT/tests/db/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do "${PSQL[@]}" -f "$f"; done
"${PSQL[@]}" -f "$ROOT/supabase/seed.sql"
cd "$ROOT"
npx vitest run --config tests/db/vitest.config.ts "$@"

# Optional: run the real Deno entry point against this database.
DENO_BIN="${DENO:-$(command -v deno || true)}"
if [ -n "$DENO_BIN" ]; then
  KEY="smoke-test-key-$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  HASH="$(printf %s "$KEY" | sha256sum | cut -d' ' -f1)"
  "${PSQL[@]}" -c "insert into public.agent_keys (owner_id, task, key_hash) values ('00000000-0000-4000-8000-000000000001', 'jobs', '$HASH')"
  ( cd "$ROOT/supabase/functions/agent-api" && SUPABASE_DB_URL="$DATABASE_URL" SUPABASE_URL="http://127.0.0.1:1" \
      "$DENO_BIN" run --allow-net --allow-env --allow-read --allow-sys index.ts >"$WORK/deno.log" 2>&1 & echo $! >"$WORK/deno.pid" )
  for _ in $(seq 1 120); do curl -s --noproxy '*' -o /dev/null http://127.0.0.1:8000 && break; sleep 0.5; done
  OUT="$(curl -s --noproxy '*' -X POST http://127.0.0.1:8000 -H "x-agent-key: $KEY" -d '{"action":"jobs.settings"}' || true)"
  BAD="$(curl -s --noproxy '*' -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:8000 -H "x-agent-key: $KEY" -d '{"action":"inbox.sync_state"}' || true)"
  kill "$(cat "$WORK/deno.pid")" 2>/dev/null || true
  echo "$OUT" | grep -q '"ok":true' && [ "$BAD" = "403" ] && echo "deno smoke: ok" || { echo "deno smoke: FAILED ($OUT / $BAD)"; cat "$WORK/deno.log"; exit 1; }
else
  echo "deno smoke: skipped (deno not installed)"
fi
