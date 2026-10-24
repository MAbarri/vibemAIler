-- CreateEnum
CREATE TYPE "IpStatus" AS ENUM ('warming', 'steady_state', 'frozen', 'paused', 'retired');

-- CreateEnum
CREATE TYPE "WarmupStateStatus" AS ENUM ('planned', 'in_progress', 'frozen', 'rolled_back');

-- CreateEnum
CREATE TYPE "IspGroup" AS ENUM ('gmail', 'outlook', 'other');

-- CreateEnum
CREATE TYPE "BounceType" AS ENUM ('hard', 'soft', 'block', 'deferral', 'spamtrap_suspected');

-- CreateEnum
CREATE TYPE "ComplaintSource" AS ENUM ('yahoo_fbl', 'microsoft_jmrp', 'other');

-- CreateEnum
CREATE TYPE "EngagementType" AS ENUM ('open', 'click');

-- CreateEnum
CREATE TYPE "SeedProvider" AS ENUM ('gmail_workspace', 'outlook');

-- CreateEnum
CREATE TYPE "PlacementFolder" AS ENUM ('inbox', 'spam', 'missing');

-- CreateEnum
CREATE TYPE "SuppressionReason" AS ENUM ('hard_bounce', 'complaint', 'unsubscribe');

-- CreateTable
CREATE TABLE "ip_pool" (
    "id" SERIAL NOT NULL,
    "ip_address" TEXT NOT NULL,
    "hostname" TEXT NOT NULL,
    "cohort" INTEGER NOT NULL,
    "status" "IpStatus" NOT NULL DEFAULT 'warming',
    "warmup_day" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ip_pool_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warmup_state" (
    "id" SERIAL NOT NULL,
    "ip_id" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "isp_group" "IspGroup" NOT NULL,
    "target_volume" INTEGER NOT NULL,
    "sent_volume" INTEGER NOT NULL DEFAULT 0,
    "status" "WarmupStateStatus" NOT NULL DEFAULT 'planned',

    CONSTRAINT "warmup_state_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaigns" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "send_events" (
    "id" BIGSERIAL NOT NULL,
    "ip_id" INTEGER NOT NULL,
    "campaign_id" INTEGER,
    "recipient" TEXT NOT NULL,
    "isp_group" "IspGroup" NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "message_id" TEXT,

    CONSTRAINT "send_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bounce_events" (
    "id" BIGSERIAL NOT NULL,
    "send_event_id" BIGINT,
    "ip_id" INTEGER NOT NULL,
    "bounce_type" "BounceType" NOT NULL,
    "smtp_code" TEXT,
    "reason" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bounce_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "complaint_events" (
    "id" BIGSERIAL NOT NULL,
    "send_event_id" BIGINT,
    "ip_id" INTEGER NOT NULL,
    "source" "ComplaintSource" NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "complaint_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "engagement_events" (
    "id" BIGSERIAL NOT NULL,
    "send_event_id" BIGINT NOT NULL,
    "event_type" "EngagementType" NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "engagement_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seed_accounts" (
    "id" SERIAL NOT NULL,
    "provider" "SeedProvider" NOT NULL,
    "address" TEXT NOT NULL,
    "credentials_ref" TEXT NOT NULL,

    CONSTRAINT "seed_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "placement_checks" (
    "id" BIGSERIAL NOT NULL,
    "seed_account_id" INTEGER NOT NULL,
    "send_event_id" BIGINT,
    "folder" "PlacementFolder",
    "checked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "placement_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "suppression_list" (
    "id" SERIAL NOT NULL,
    "recipient" TEXT NOT NULL,
    "reason" "SuppressionReason" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "suppression_list_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "engagement_proxy" (
    "recipient" TEXT NOT NULL,
    "last_app_activity_at" TIMESTAMP(3),
    "tier" INTEGER NOT NULL,

    CONSTRAINT "engagement_proxy_pkey" PRIMARY KEY ("recipient")
);

-- CreateIndex
CREATE UNIQUE INDEX "ip_pool_ip_address_key" ON "ip_pool"("ip_address");

-- CreateIndex
CREATE UNIQUE INDEX "warmup_state_ip_id_date_isp_group_key" ON "warmup_state"("ip_id", "date", "isp_group");

-- CreateIndex
CREATE UNIQUE INDEX "send_events_message_id_key" ON "send_events"("message_id");

-- CreateIndex
CREATE UNIQUE INDEX "seed_accounts_address_key" ON "seed_accounts"("address");

-- CreateIndex
CREATE UNIQUE INDEX "suppression_list_recipient_key" ON "suppression_list"("recipient");

-- AddForeignKey
ALTER TABLE "warmup_state" ADD CONSTRAINT "warmup_state_ip_id_fkey" FOREIGN KEY ("ip_id") REFERENCES "ip_pool"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "send_events" ADD CONSTRAINT "send_events_ip_id_fkey" FOREIGN KEY ("ip_id") REFERENCES "ip_pool"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "send_events" ADD CONSTRAINT "send_events_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bounce_events" ADD CONSTRAINT "bounce_events_send_event_id_fkey" FOREIGN KEY ("send_event_id") REFERENCES "send_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bounce_events" ADD CONSTRAINT "bounce_events_ip_id_fkey" FOREIGN KEY ("ip_id") REFERENCES "ip_pool"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaint_events" ADD CONSTRAINT "complaint_events_send_event_id_fkey" FOREIGN KEY ("send_event_id") REFERENCES "send_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaint_events" ADD CONSTRAINT "complaint_events_ip_id_fkey" FOREIGN KEY ("ip_id") REFERENCES "ip_pool"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "engagement_events" ADD CONSTRAINT "engagement_events_send_event_id_fkey" FOREIGN KEY ("send_event_id") REFERENCES "send_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "placement_checks" ADD CONSTRAINT "placement_checks_seed_account_id_fkey" FOREIGN KEY ("seed_account_id") REFERENCES "seed_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "placement_checks" ADD CONSTRAINT "placement_checks_send_event_id_fkey" FOREIGN KEY ("send_event_id") REFERENCES "send_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;
