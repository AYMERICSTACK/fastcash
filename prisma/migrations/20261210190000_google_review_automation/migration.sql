CREATE TABLE "ReviewAutomationSetting" (
  "id" TEXT PRIMARY KEY,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "delayHours" INTEGER NOT NULL DEFAULT 24,
  "reviewUrl" TEXT NOT NULL
);
CREATE TABLE "ReviewInvitation" (
  "orderId" TEXT PRIMARY KEY,
  "customerId" TEXT NOT NULL,
  "token" TEXT NOT NULL UNIQUE,
  "dueAt" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "sentAt" TIMESTAMP(3),
  "claimedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ReviewInvitation_status_dueAt_idx" ON "ReviewInvitation"("status", "dueAt");
CREATE INDEX "ReviewInvitation_customerId_idx" ON "ReviewInvitation"("customerId");
CREATE TABLE "ReviewOptOut" (
  "customerId" TEXT PRIMARY KEY,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
