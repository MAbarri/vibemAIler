-- CreateTable
CREATE TABLE "campaign_runs" (
    "id" SERIAL NOT NULL,
    "campaignId" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "skipEmails" INTEGER NOT NULL,
    "maxEmails" INTEGER NOT NULL,
    "listId" INTEGER,
    "listName" TEXT,
    "senderListId" INTEGER,
    "senderListName" TEXT,
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "campaign_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "campaign_runs_campaignId_startedAt_idx" ON "campaign_runs"("campaignId", "startedAt");

-- AddForeignKey
ALTER TABLE "campaign_runs" ADD CONSTRAINT "campaign_runs_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
