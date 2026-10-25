-- AlterTable
ALTER TABLE "send_events" ADD COLUMN     "job_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "send_events_job_id_key" ON "send_events"("job_id");

