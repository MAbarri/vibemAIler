-- AlterTable
ALTER TABLE "mta_servers" ADD COLUMN     "lastBounceScanAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "sender_credentials" ADD COLUMN     "cooldownReason" TEXT,
ADD COLUMN     "cooldownSeconds" INTEGER,
ADD COLUMN     "cooldownUntil" TIMESTAMP(3);
