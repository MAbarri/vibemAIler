/*
  Warnings:

  - Added the required column `body_html` to the `campaigns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `from_email` to the `campaigns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `from_name` to the `campaigns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `subject` to the `campaigns` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('draft', 'active', 'archived');

-- AlterTable
ALTER TABLE "campaigns" ADD COLUMN     "audience_tier" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "body_html" TEXT NOT NULL,
ADD COLUMN     "from_email" TEXT NOT NULL,
ADD COLUMN     "from_name" TEXT NOT NULL,
ADD COLUMN     "list_unsubscribe_mailto" TEXT,
ADD COLUMN     "list_unsubscribe_url" TEXT,
ADD COLUMN     "status" "CampaignStatus" NOT NULL DEFAULT 'draft',
ADD COLUMN     "subject" TEXT NOT NULL,
ADD COLUMN     "subject_variants" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "seed_accounts" ADD COLUMN     "encrypted_secret" TEXT;

-- CreateTable
CREATE TABLE "integration_settings" (
    "id" SERIAL NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "is_secret" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "integration_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "integration_settings_key_key" ON "integration_settings"("key");
