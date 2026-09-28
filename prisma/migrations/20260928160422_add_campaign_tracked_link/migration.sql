-- AlterTable
ALTER TABLE "app_settings" ADD COLUMN     "sinkWebhookSecret" TEXT;

-- CreateTable
CREATE TABLE "campaign_tracked_links" (
    "id" SERIAL NOT NULL,
    "campaignId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "originalUrl" TEXT NOT NULL,
    "sinkSlug" TEXT NOT NULL,
    "sinkDomain" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_tracked_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "campaign_tracked_links_sinkSlug_idx" ON "campaign_tracked_links"("sinkSlug");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_tracked_links_campaignId_kind_originalUrl_key" ON "campaign_tracked_links"("campaignId", "kind", "originalUrl");

-- AddForeignKey
ALTER TABLE "campaign_tracked_links" ADD CONSTRAINT "campaign_tracked_links_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
