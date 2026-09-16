-- CreateTable
CREATE TABLE "lists" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "list_recipients" (
    "id" SERIAL NOT NULL,
    "listId" INTEGER NOT NULL,
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "list_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sender_lists" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sender_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sender_credentials" (
    "id" SERIAL NOT NULL,
    "senderListId" INTEGER NOT NULL,
    "email" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "displayName" TEXT NOT NULL DEFAULT '',
    "password" TEXT NOT NULL,
    "banned" BOOLEAN NOT NULL DEFAULT false,
    "bannedReason" TEXT,
    "bannedError" TEXT,
    "bannedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sender_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaigns" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "listId" INTEGER,
    "senderListId" INTEGER,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "queueIndex" INTEGER NOT NULL DEFAULT 0,
    "rrPointer" INTEGER NOT NULL DEFAULT 0,
    "credentialQuota" JSONB NOT NULL DEFAULT '{}',
    "retryQueue" JSONB NOT NULL DEFAULT '[]',
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_logs" (
    "id" SERIAL NOT NULL,
    "campaignId" INTEGER NOT NULL,
    "level" TEXT NOT NULL,
    "toEmail" TEXT,
    "credentialEmail" TEXT,
    "messageId" TEXT,
    "error" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "list_recipients_listId_idx" ON "list_recipients"("listId");

-- CreateIndex
CREATE INDEX "sender_credentials_senderListId_idx" ON "sender_credentials"("senderListId");

-- CreateIndex
CREATE INDEX "campaign_logs_campaignId_createdAt_idx" ON "campaign_logs"("campaignId", "createdAt");

-- AddForeignKey
ALTER TABLE "list_recipients" ADD CONSTRAINT "list_recipients_listId_fkey" FOREIGN KEY ("listId") REFERENCES "lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sender_credentials" ADD CONSTRAINT "sender_credentials_senderListId_fkey" FOREIGN KEY ("senderListId") REFERENCES "sender_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_listId_fkey" FOREIGN KEY ("listId") REFERENCES "lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_senderListId_fkey" FOREIGN KEY ("senderListId") REFERENCES "sender_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_logs" ADD CONSTRAINT "campaign_logs_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
