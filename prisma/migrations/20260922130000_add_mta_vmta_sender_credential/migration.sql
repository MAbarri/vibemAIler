-- AlterTable
ALTER TABLE "mta_vmtas" ADD COLUMN     "senderCredentialId" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "mta_vmtas_mtaServerId_senderCredentialId_key" ON "mta_vmtas"("mtaServerId", "senderCredentialId");

-- AddForeignKey
ALTER TABLE "mta_vmtas" ADD CONSTRAINT "mta_vmtas_senderCredentialId_fkey" FOREIGN KEY ("senderCredentialId") REFERENCES "sender_credentials"("id") ON DELETE CASCADE ON UPDATE CASCADE;
