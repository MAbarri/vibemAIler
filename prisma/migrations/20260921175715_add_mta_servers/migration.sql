-- AlterTable
ALTER TABLE "app_settings" ADD COLUMN     "pmtaLicense" TEXT;

-- CreateTable
CREATE TABLE "mta_servers" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "sshPort" INTEGER NOT NULL DEFAULT 22,
    "sshUser" TEXT NOT NULL DEFAULT 'root',
    "sshPassword" TEXT NOT NULL,
    "pmtaHttpPort" INTEGER NOT NULL DEFAULT 8080,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "installLog" TEXT NOT NULL DEFAULT '',
    "installedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mta_servers_pkey" PRIMARY KEY ("id")
);
