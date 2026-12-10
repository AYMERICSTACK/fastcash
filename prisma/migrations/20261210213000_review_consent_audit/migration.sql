ALTER TABLE "ReviewInvitation"
    ADD COLUMN "consentAt" TIMESTAMP(3),
    ADD COLUMN "consentAdminId" TEXT,
    ADD COLUMN "consentSource" TEXT,
    ADD COLUMN "consentVersion" INTEGER;
