ALTER TABLE "Order"
    ADD COLUMN "reviewCheckoutConsentAt" TIMESTAMP(3),
    ADD COLUMN "reviewCheckoutConsentVersion" INTEGER;