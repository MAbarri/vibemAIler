-- AlterTable
ALTER TABLE "campaign_runs" ADD COLUMN     "trackingSyncEndedAt" TIMESTAMP(3),
ADD COLUMN     "trackingSyncLog" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "trackingSyncStartedAt" TIMESTAMP(3),
ADD COLUMN     "trackingSyncStatus" TEXT NOT NULL DEFAULT 'idle';
