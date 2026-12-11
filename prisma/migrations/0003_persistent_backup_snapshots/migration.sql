-- AlterTable: Store JSON backup snapshot payloads persistently in PostgreSQL so backups survive ephemeral container restarts (e.g. Render)
ALTER TABLE "BackupRecord" ADD COLUMN IF NOT EXISTS "snapshotData" TEXT;
