#!/usr/bin/env bash
# Backs up Orbit Desk data and files to a folder OUTSIDE the repo.
# Run on your own computer. Needs pg_dump/psql 15+ and, for files, the
# Supabase CLI logged in and linked to this project (supabase link).
#
#   BACKUP_DB_URL='postgresql://...' scripts/backup.sh ~/orbit-backups/2026-12-01
#
# BACKUP_DB_URL: Supabase dashboard > Connect > Session pooler connection string.
# Type it in your shell (or use a password manager); never save it in the repo.
# The schema isn't dumped: it's rebuilt from supabase/migrations on restore.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:?usage: scripts/backup.sh <output folder outside the repo>}"
: "${BACKUP_DB_URL:?set BACKUP_DB_URL in your shell}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
case "$OUT/" in "$ROOT"/*) echo "Refusing: $OUT is inside the repo." >&2; exit 1 ;; esac
umask 077

echo "1/4 database rows (data only)"
pg_dump "$BACKUP_DB_URL" --data-only --format=custom --no-owner --no-privileges \
  --table='public.*' --table=auth.users --table=auth.identities --table=storage.buckets --table=storage.objects \
  --file="$OUT/data.dump"

echo "2/4 row counts"
psql "$BACKUP_DB_URL" -X -A -t -v ON_ERROR_STOP=1 -c "
  select json_object_agg(t, n) from (
    select format('%s.%s', schemaname, relname) t, 0 n from pg_stat_user_tables where false
    union all select 'public.' || c.relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) n from public.%I', c.relname), false, true, '')))[1]::text::int
      from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind = 'r'
    union all select 'storage.objects(documents)', (select count(*)::int from storage.objects where bucket_id = 'documents')
  ) x" > "$OUT/counts.json"

echo "3/4 files"
if command -v supabase >/dev/null 2>&1 && supabase storage ls ss:///documents --experimental --linked >/dev/null 2>&1; then
  supabase storage cp -r ss:///documents "$OUT/files" --experimental --linked
  echo "files: copied"
else
  echo "files: NOT backed up (Supabase CLI missing or not linked). See docs/runbooks/backup-restore.md." | tee "$OUT/FILES-MISSING.txt"
fi

echo "4/4 checksums"
( cd "$OUT" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS )
git -C "$ROOT" rev-parse HEAD > "$OUT/schema-commit.txt"
echo "Backup written to $OUT"
