-- CreateEnum
CREATE TYPE "OAuthProvider" AS ENUM ('google_postmaster', 'microsoft_snds');

-- AlterTable
ALTER TABLE "bounce_events" ADD COLUMN     "raw_hash" TEXT,
ADD COLUMN     "vmta" TEXT;

-- AlterTable
ALTER TABLE "campaigns" ADD COLUMN     "body_html_variants" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "body_text" TEXT,
ADD COLUMN     "body_text_variants" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "recipient_list_id" INTEGER,
ADD COLUMN     "reply_to" TEXT;

-- AlterTable
ALTER TABLE "complaint_events" ADD COLUMN     "raw" JSONB,
ADD COLUMN     "raw_hash" TEXT;

-- AlterTable
ALTER TABLE "ip_pool" ADD COLUMN     "smtp_host" TEXT,
ADD COLUMN     "smtp_password_encrypted" TEXT,
ADD COLUMN     "smtp_port" INTEGER,
ADD COLUMN     "smtp_username" TEXT,
ADD COLUMN     "vmta_name" TEXT;

-- AlterTable
ALTER TABLE "send_events" ADD COLUMN     "delivered_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "recipient_lists" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recipient_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recipients" (
    "id" SERIAL NOT NULL,
    "recipient_list_id" INTEGER NOT NULL,
    "email" TEXT NOT NULL,
    "first_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ramp_anchors" (
    "id" SERIAL NOT NULL,
    "day" INTEGER NOT NULL,
    "total_volume" INTEGER NOT NULL,

    CONSTRAINT "ramp_anchors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ramp_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "ceiling_volume" INTEGER NOT NULL DEFAULT 100000,
    "gmail_split" DOUBLE PRECISION NOT NULL DEFAULT 0.4,
    "outlook_split" DOUBLE PRECISION NOT NULL DEFAULT 0.4,
    "other_split" DOUBLE PRECISION NOT NULL DEFAULT 0.2,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ramp_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "oauth_tokens" (
    "id" SERIAL NOT NULL,
    "provider" "OAuthProvider" NOT NULL,
    "client_id" TEXT,
    "encrypted_client_secret" TEXT,
    "encrypted_access_token" TEXT,
    "encrypted_refresh_token" TEXT,
    "scope" TEXT,
    "expires_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "oauth_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "postmaster_metrics" (
    "id" SERIAL NOT NULL,
    "domain" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "spam_rate" DOUBLE PRECISION,
    "domain_reputation" TEXT,
    "ip_reputation" TEXT,
    "raw" JSONB,
    "checked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "postmaster_metrics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "snds_status_checks" (
    "id" SERIAL NOT NULL,
    "ip_id" INTEGER NOT NULL,
    "blocked" BOOLEAN NOT NULL,
    "reason" TEXT,
    "checked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "snds_status_checks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "recipients_recipient_list_id_email_key" ON "recipients"("recipient_list_id", "email");

-- CreateIndex
CREATE UNIQUE INDEX "ramp_anchors_day_key" ON "ramp_anchors"("day");

-- CreateIndex
CREATE UNIQUE INDEX "oauth_tokens_provider_key" ON "oauth_tokens"("provider");

-- CreateIndex
CREATE UNIQUE INDEX "postmaster_metrics_domain_date_key" ON "postmaster_metrics"("domain", "date");

-- CreateIndex
CREATE INDEX "snds_status_checks_ip_id_checked_at_idx" ON "snds_status_checks"("ip_id", "checked_at");

-- CreateIndex
CREATE UNIQUE INDEX "bounce_events_raw_hash_key" ON "bounce_events"("raw_hash");

-- CreateIndex
CREATE UNIQUE INDEX "complaint_events_raw_hash_key" ON "complaint_events"("raw_hash");

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_recipient_list_id_fkey" FOREIGN KEY ("recipient_list_id") REFERENCES "recipient_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipients" ADD CONSTRAINT "recipients_recipient_list_id_fkey" FOREIGN KEY ("recipient_list_id") REFERENCES "recipient_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "snds_status_checks" ADD CONSTRAINT "snds_status_checks_ip_id_fkey" FOREIGN KEY ("ip_id") REFERENCES "ip_pool"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

