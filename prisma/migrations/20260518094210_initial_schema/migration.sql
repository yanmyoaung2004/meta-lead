-- CreateEnum
CREATE TYPE "SocialPlatform" AS ENUM ('meta', 'tiktok', 'linkedin');

-- CreateEnum
CREATE TYPE "LeadSource" AS ENUM ('meta', 'manual', 'website', 'tiktok', 'linkedin');

-- CreateEnum
CREATE TYPE "LeadStage" AS ENUM ('lead', 'contacted', 'qualified', 'converted', 'lost');

-- CreateEnum
CREATE TYPE "SlaStatus" AS ENUM ('pending', 'responded', 'breached');

-- CreateTable
CREATE TABLE "social_accounts" (
    "id" SERIAL NOT NULL,
    "platform" "SocialPlatform" NOT NULL,
    "platformAccountId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "authPayload" TEXT NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "lastTokenRotationAt" TIMESTAMP(3),
    "tokenRotationFailures" INTEGER NOT NULL DEFAULT 0,
    "nextRotationAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "social_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "avatarUrl" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "assignedLeadsCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leads" (
    "id" SERIAL NOT NULL,
    "source" "LeadSource" NOT NULL,
    "platform" "SocialPlatform" NOT NULL DEFAULT 'meta',
    "currentStage" "LeadStage" NOT NULL DEFAULT 'lead',
    "externalLeadId" TEXT,
    "platformConversationId" TEXT,
    "name" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "isBotMuted" BOOLEAN NOT NULL DEFAULT false,
    "assignedAgentId" INTEGER,
    "socialAccountId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_sla_logs" (
    "id" SERIAL NOT NULL,
    "leadId" INTEGER NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "slaDeadline" TIMESTAMP(3) NOT NULL,
    "firstResponseAt" TIMESTAMP(3),
    "responseTimeSeconds" INTEGER,
    "status" "SlaStatus" NOT NULL DEFAULT 'pending',

    CONSTRAINT "lead_sla_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_messages" (
    "id" SERIAL NOT NULL,
    "leadId" INTEGER NOT NULL,
    "messageId" TEXT,
    "direction" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "social_accounts_platform_isActive_idx" ON "social_accounts"("platform", "isActive");

-- CreateIndex
CREATE INDEX "social_accounts_nextRotationAt_idx" ON "social_accounts"("nextRotationAt");

-- CreateIndex
CREATE UNIQUE INDEX "social_accounts_platform_platformAccountId_key" ON "social_accounts"("platform", "platformAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "agents_email_key" ON "agents"("email");

-- CreateIndex
CREATE INDEX "leads_externalLeadId_idx" ON "leads"("externalLeadId");

-- CreateIndex
CREATE INDEX "leads_phone_idx" ON "leads"("phone");

-- CreateIndex
CREATE INDEX "leads_assignedAgentId_idx" ON "leads"("assignedAgentId");

-- CreateIndex
CREATE INDEX "leads_socialAccountId_idx" ON "leads"("socialAccountId");

-- CreateIndex
CREATE INDEX "lead_sla_logs_leadId_idx" ON "lead_sla_logs"("leadId");

-- CreateIndex
CREATE INDEX "lead_sla_logs_status_idx" ON "lead_sla_logs"("status");

-- CreateIndex
CREATE INDEX "lead_messages_leadId_idx" ON "lead_messages"("leadId");

-- CreateIndex
CREATE INDEX "lead_messages_messageId_idx" ON "lead_messages"("messageId");

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_assignedAgentId_fkey" FOREIGN KEY ("assignedAgentId") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_socialAccountId_fkey" FOREIGN KEY ("socialAccountId") REFERENCES "social_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_sla_logs" ADD CONSTRAINT "lead_sla_logs_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_messages" ADD CONSTRAINT "lead_messages_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
