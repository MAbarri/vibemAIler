-- AlterTable
ALTER TABLE "app_settings" ADD COLUMN     "sinkApiToken" TEXT;

-- CreateTable
CREATE TABLE "link_domains" (
    "id" SERIAL NOT NULL,
    "domain" TEXT NOT NULL,
    "label" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "link_domains_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "link_domains_domain_key" ON "link_domains"("domain");
