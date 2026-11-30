# Backup and restore runbook

The free plan has no downloadable daily backups (Supabase docs: Platform →
Backups), so back up yourself. Run this on your own computer, never in CI:
workflow logs and artifacts on a public repo aren't private.

## Back up
Needs `pg_dump`/`psql` 15+ and, for the files, the Supabase CLI logged in
and linked to this project.

```bash
BACKUP_DB_URL='<session pooler connection string>' scripts/backup.sh ~/orbit-backups/$(date +%F)
```

This writes `data.dump`, `counts.json`, `files/`, `SHA256SUMS` and
`schema-commit.txt` to a folder outside the repo. Keep it somewhere
private, such as an encrypted disk.

Files for submitted applications are deleted from Supabase, but copies in
older backups stay until you delete those backups yourself.

## Prove a backup restores
```bash
scripts/restore-test.sh ~/orbit-backups/2026-12-01
```
This checks the checksums, builds a throwaway local Postgres from the
migrations at the backup's commit, restores the data, compares every
table's row count and checks every stored file is present. Nothing leaves
your computer.

## Restore for real (into a new Supabase project)
1. Create the project and run the Deploy Supabase workflow against it, so the schema comes from the migrations.
2. `pg_restore --data-only --no-owner --dbname "<new project connection string>" data.dump`. Supabase's own restore guide sets `session_replication_role = replica` so triggers don't run.
3. Upload `files/` to the `documents` bucket with `supabase storage cp -r`.

## Tested vs not tested
- **Tested (local, fake data):** backup of the database part, restore into a throwaway Postgres, row counts, file presence, and rejection of a damaged backup (`npm run test:backup`).
- **Not tested:** dumping from the hosted project, the Supabase CLI file download, and a real restore into a hosted project. These belong to the stage 3 risk test.
