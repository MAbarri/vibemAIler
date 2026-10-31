-- AlterTable
ALTER TABLE "app_settings" ADD COLUMN     "dkimDomain" TEXT,
ADD COLUMN     "dkimPrivateKey" TEXT,
ADD COLUMN     "dkimSelector" TEXT;
