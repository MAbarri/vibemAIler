-- CreateTable
CREATE TABLE "domains" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'namecheap',
    "description" TEXT,
    "cloudflareZoneId" TEXT,
    "cloudflareNameservers" JSONB,
    "moveStatus" TEXT NOT NULL DEFAULT 'not_started',
    "moveError" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "domains_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "domain_dns_records" (
    "id" SERIAL NOT NULL,
    "domainId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "ttl" INTEGER NOT NULL DEFAULT 3600,
    "priority" INTEGER,
    "proxied" BOOLEAN NOT NULL DEFAULT false,
    "cloudflareRecordId" TEXT,
    "publishStatus" TEXT NOT NULL DEFAULT 'draft',
    "publishError" TEXT,
    "lastPublishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "domain_dns_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "namecheapApiUser" TEXT,
    "namecheapApiKey" TEXT,
    "namecheapUsername" TEXT,
    "namecheapClientIp" TEXT,
    "cloudflareApiToken" TEXT,
    "cloudflareAccountId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "domains_name_key" ON "domains"("name");

-- CreateIndex
CREATE INDEX "domain_dns_records_domainId_idx" ON "domain_dns_records"("domainId");

-- AddForeignKey
ALTER TABLE "domain_dns_records" ADD CONSTRAINT "domain_dns_records_domainId_fkey" FOREIGN KEY ("domainId") REFERENCES "domains"("id") ON DELETE CASCADE ON UPDATE CASCADE;
