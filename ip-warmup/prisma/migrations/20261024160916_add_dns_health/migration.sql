-- CreateEnum
CREATE TYPE "DnsCheckType" AS ENUM ('spf', 'dkim', 'dmarc', 'ptr');

-- CreateEnum
CREATE TYPE "DnsCheckStatus" AS ENUM ('pass', 'warn', 'fail');

-- CreateTable
CREATE TABLE "dns_config_targets" (
    "id" SERIAL NOT NULL,
    "domain" TEXT NOT NULL,
    "dkim_selectors" TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dns_config_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dns_check_runs" (
    "id" SERIAL NOT NULL,
    "target" TEXT NOT NULL,
    "check_type" "DnsCheckType" NOT NULL,
    "status" "DnsCheckStatus" NOT NULL,
    "record_value" TEXT,
    "detail" TEXT,
    "checked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dns_check_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "dns_config_targets_domain_key" ON "dns_config_targets"("domain");

-- CreateIndex
CREATE INDEX "dns_check_runs_target_check_type_checked_at_idx" ON "dns_check_runs"("target", "check_type", "checked_at");
