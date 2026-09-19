-- AlterTable
ALTER TABLE "app_settings" ADD COLUMN     "sinkWorkerScriptName" TEXT DEFAULT 'sink';

-- AlterTable
ALTER TABLE "link_domains" ADD COLUMN     "cloudflareWorkerDomainId" TEXT;
