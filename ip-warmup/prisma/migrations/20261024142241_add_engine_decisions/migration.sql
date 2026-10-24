-- CreateEnum
CREATE TYPE "DecisionAction" AS ENUM ('advance', 'freeze', 'rollback_50', 'pause');

-- CreateTable
CREATE TABLE "engine_decisions" (
    "id" BIGSERIAL NOT NULL,
    "ip_id" INTEGER NOT NULL,
    "action" "DecisionAction" NOT NULL,
    "reasons" TEXT[],
    "previous_warmup_day" INTEGER NOT NULL,
    "next_warmup_day" INTEGER NOT NULL,
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "metrics_snapshot" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "engine_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "engine_decisions_ip_id_created_at_idx" ON "engine_decisions"("ip_id", "created_at");

-- AddForeignKey
ALTER TABLE "engine_decisions" ADD CONSTRAINT "engine_decisions_ip_id_fkey" FOREIGN KEY ("ip_id") REFERENCES "ip_pool"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
