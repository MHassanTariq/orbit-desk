#!/usr/bin/env bash
# Restores a backup into a THROWAWAY local Postgres and checks it: schema from
# migrations at the backup's commit, then the data, then row counts and files.
# Nothing is sent anywhere. The local database is deleted afterwards.
#
#   scripts/restore-test.sh ~/orbit-backups/2026-12-01
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
B="$(cd "${1:?usage: scripts/restore-test.sh <backup folder>}" && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
[ -n "$PGBIN" ] || PGBIN="$(dirname "$(command -v pg_ctl)")"
WORK="$(mktemp -d)"
PORT="${RESTORE_PORT:-54339}"
cleanup() { "${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
( cd "$B" && sha256sum --quiet -c SHA256SUMS ) || { echo "checksum mismatch: backup is damaged" >&2; exit 1; }
RUNAS=()
trap cleanup EXIT
if [ "$(id -u)" = "0" ]; then id orbittest >/dev/null 2>&1 || useradd -M orbittest; chown -R orbittest "$WORK"; RUNAS=(runuser -u orbittest --); fi
"${RUNAS[@]}" "$PGBIN/initdb" -D "$WORK/data" -U postgres -A trust >/dev/null
"${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/log" start >/dev/null
URL="postgresql://postgres@127.0.0.1:$PORT/postgres"
PSQL=(psql "$URL" -X -q -v ON_ERROR_STOP=1)
"${PSQL[@]}" -f "$ROOT/tests/db/supabase-stub.sql"
# Real Supabase auth.identities has more columns; the stub only needs it to exist.
"${PSQL[@]}" -c "create table if not exists auth.identities (id uuid primary key, user_id uuid, provider text, identity_data jsonb, provider_id text, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz, email text)"
COMMIT="$(cat "$B/schema-commit.txt")"
git -C "$ROOT" archive "$COMMIT" supabase/migrations | tar -x -C "$WORK"
for f in "$WORK"/supabase/migrations/*.sql; do "${PSQL[@]}" -f "$f"; done
# The migration seeds the bucket row; the backup has it too.
"${PSQL[@]}" -c "delete from storage.buckets"
pg_restore --dbname="$URL" --data-only --disable-triggers --no-owner --exit-on-error "$B/data.dump"
GOT="$(psql "$URL" -X -A -t -c "
  select json_object_agg(t, n) from (
    select 'public.' || c.relname t, (xpath('/row/n/text()', query_to_xml(format('select count(*) n from public.%I', c.relname), false, true, '')))[1]::text::int n
      from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind = 'r'
    union all select 'storage.objects(documents)', (select count(*)::int from storage.objects where bucket_id = 'documents')
  ) x")"
python3 - "$B/counts.json" "$GOT" <<'PY'
import json, sys
want = json.load(open(sys.argv[1])); got = json.loads(sys.argv[2])
bad = {k: (v, got.get(k)) for k, v in want.items() if got.get(k) != v}
if bad:
    print("row counts differ (expected, restored):", bad); sys.exit(1)
print(f"row counts match for {len(want)} tables")
PY
if [ -d "$B/files" ]; then
  MISSING=0
  while IFS= read -r name; do [ -f "$B/files/${name#*/}" ] || [ -f "$B/files/$name" ] || { MISSING=$((MISSING+1)); }; done < <(psql "$URL" -X -A -t -c "select name from storage.objects where bucket_id = 'documents'")
  [ "$MISSING" = 0 ] && echo "files: every stored file is in the backup" || { echo "files: $MISSING missing from the backup"; exit 1; }
else
  echo "files: none in this backup (see FILES-MISSING.txt)"
fi
echo "restore test: ok"
