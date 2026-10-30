-- AlterTable
ALTER TABLE "seed_accounts" ADD COLUMN     "last_probed_at" TIMESTAMP(3),
ADD COLUMN     "username" TEXT;
