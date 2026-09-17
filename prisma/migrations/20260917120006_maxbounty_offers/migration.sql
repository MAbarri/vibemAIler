-- AlterTable
ALTER TABLE "app_settings" ADD COLUMN     "maxbountyEmail" TEXT,
ADD COLUMN     "maxbountyPassword" TEXT;

-- CreateTable
CREATE TABLE "affiliate_offers" (
    "id" SERIAL NOT NULL,
    "campaignId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Active',
    "defaultRate" DOUBLE PRECISION,
    "rateType" TEXT,
    "thumbnail" TEXT,
    "highlight" TEXT,
    "bookmarked" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT,
    "keywords" TEXT,
    "trackingType" TEXT,
    "epc" DOUBLE PRECISION,
    "geoFiltering" BOOLEAN,
    "osFiltering" BOOLEAN,
    "desktopTraffic" BOOLEAN,
    "mobileTraffic" BOOLEAN,
    "affiliateCampaignStatus" TEXT,
    "landingPageSample" TEXT,
    "dailyCap" TEXT,
    "expiryDate" TEXT,
    "allowedCountries" JSONB,
    "allowedTrafficTypes" JSONB,
    "commission" JSONB,
    "dayparting" JSONB,
    "lastSyncedAt" TIMESTAMP(3),
    "lastDetailFetchAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "affiliate_offers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "affiliate_offers_campaignId_key" ON "affiliate_offers"("campaignId");

-- CreateIndex
CREATE INDEX "affiliate_offers_status_idx" ON "affiliate_offers"("status");

-- CreateIndex
CREATE INDEX "affiliate_offers_bookmarked_idx" ON "affiliate_offers"("bookmarked");
