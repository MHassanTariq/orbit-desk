#!/usr/bin/env bash
# Local test of backup + restore with FAKE data: starts a source database with
# the migrations and fake rows, backs it up, then runs restore-test.sh.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
WORK="$(mktemp -d)"; OUT="$(mktemp -d)"
PORT=54349
cleanup() { "${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK" "$OUT"; }
RUNAS=()
trap cleanup EXIT
if [ "$(id -u)" = "0" ]; then id orbittest >/dev/null 2>&1 || useradd -M orbittest; chown -R orbittest "$WORK"; RUNAS=(runuser -u orbittest --); fi
"${RUNAS[@]}" "$PGBIN/initdb" -D "$WORK/data" -U postgres -A trust >/dev/null
"${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/log" start >/dev/null
URL="postgresql://postgres@127.0.0.1:$PORT/postgres"
PSQL=(psql "$URL" -X -q -v ON_ERROR_STOP=1)
"${PSQL[@]}" -f "$ROOT/tests/db/supabase-stub.sql"
"${PSQL[@]}" -c "create table auth.identities (id uuid primary key, user_id uuid, provider text, identity_data jsonb, provider_id text, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz, email text)"
for f in "$ROOT"/supabase/migrations/*.sql; do "${PSQL[@]}" -f "$f"; done
"${PSQL[@]}" -f "$ROOT/supabase/seed.sql"
"${PSQL[@]}" <<'SQL'
select private.save_job('00000000-0000-4000-8000-000000000001', jsonb_build_object('dedupe_key', 'greenhouse:fakeco:' || g, 'site', 'greenhouse', 'board', 'fakeco', 'external_id', g::text, 'url', 'https://jobs.example.test/' || g, 'company_name', 'Fakeco', 'title', 'Engineer ' || g, 'countries', jsonb_build_array('NL'))) from generate_series(1, 25) g;
select private.save_email_event('00000000-0000-4000-8000-000000000001', jsonb_build_object('gmail_message_id', 'm' || g, 'gmail_thread_id', 't' || g, 'sender', 'x@example.test', 'sent_at', now(), 'type', 'unrelated', 'confidence', 0.9)) from generate_series(1, 5) g;
insert into public.career_facts (owner_id, kind, text, confirmed) values ('00000000-0000-4000-8000-000000000001', 'role', 'Fake fact', true);
insert into storage.objects (bucket_id, name, metadata) values ('documents', '00000000-0000-4000-8000-000000000001/app/cv-1.pdf', '{"size": 10}');
SQL
# Fake "downloaded" file so the file check has something to verify.
BACKUP_DB_URL="$URL" PATH="$PGBIN:$PATH" bash "$ROOT/scripts/backup.sh" "$OUT/b" >/dev/null
mkdir -p "$OUT/b/files/00000000-0000-4000-8000-000000000001/app" && printf '%%PDF-1.4 fake' > "$OUT/b/files/00000000-0000-4000-8000-000000000001/app/cv-1.pdf"
rm -f "$OUT/b/FILES-MISSING.txt"; ( cd "$OUT/b" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS )
PATH="$PGBIN:$PATH" bash "$ROOT/scripts/restore-test.sh" "$OUT/b"
# A damaged backup must fail.
echo tamper >> "$OUT/b/counts.json"
if PATH="$PGBIN:$PATH" bash "$ROOT/scripts/restore-test.sh" "$OUT/b" >/dev/null 2>&1; then echo "damaged backup was accepted" >&2; exit 1; fi
echo "backup test: ok"
