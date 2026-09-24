-- AlterTable
ALTER TABLE "media" ADD COLUMN     "linkDomainId" INTEGER,
ADD COLUMN     "shortSlug" TEXT,
ADD COLUMN     "shortUrl" TEXT;

-- AddForeignKey
ALTER TABLE "media" ADD CONSTRAINT "media_linkDomainId_fkey" FOREIGN KEY ("linkDomainId") REFERENCES "link_domains"("id") ON DELETE SET NULL ON UPDATE CASCADE;
