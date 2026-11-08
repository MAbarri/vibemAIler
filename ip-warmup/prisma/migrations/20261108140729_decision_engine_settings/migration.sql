-- CreateTable
CREATE TABLE "decision_engine_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "spamtrap_enabled" BOOLEAN NOT NULL DEFAULT true,
    "blacklist_enabled" BOOLEAN NOT NULL DEFAULT true,
    "snds_enabled" BOOLEAN NOT NULL DEFAULT true,
    "seed_spam_warning_enabled" BOOLEAN NOT NULL DEFAULT true,
    "seed_spam_pause_enabled" BOOLEAN NOT NULL DEFAULT true,
    "complaint_rate_enabled" BOOLEAN NOT NULL DEFAULT true,
    "hard_bounce_rate_enabled" BOOLEAN NOT NULL DEFAULT true,
    "soft_bounce_rate_enabled" BOOLEAN NOT NULL DEFAULT true,
    "gmail_spam_rate_enabled" BOOLEAN NOT NULL DEFAULT true,
    "complaint_rate_warning" DOUBLE PRECISION NOT NULL DEFAULT 0.0010,
    "complaint_rate_critical" DOUBLE PRECISION NOT NULL DEFAULT 0.0030,
    "hard_bounce_rate_warning" DOUBLE PRECISION NOT NULL DEFAULT 0.02,
    "hard_bounce_rate_critical" DOUBLE PRECISION NOT NULL DEFAULT 0.05,
    "soft_bounce_rate_warning" DOUBLE PRECISION NOT NULL DEFAULT 0.10,
    "gmail_spam_rate_warning" DOUBLE PRECISION NOT NULL DEFAULT 0.0008,
    "gmail_spam_rate_critical" DOUBLE PRECISION NOT NULL DEFAULT 0.0010,
    "seed_spam_repeated_threshold" INTEGER NOT NULL DEFAULT 2,
    "seed_spam_correction_grace_minutes" INTEGER NOT NULL DEFAULT 60,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "decision_engine_settings_pkey" PRIMARY KEY ("id")
);
