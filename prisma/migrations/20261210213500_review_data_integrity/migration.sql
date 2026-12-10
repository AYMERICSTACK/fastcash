ALTER TABLE "ReviewInvitation"
    ADD CONSTRAINT "ReviewInvitation_orderId_fkey"
    FOREIGN KEY ("orderId")
    REFERENCES "Order"("id")
    ON DELETE CASCADE
    ON UPDATE CASCADE;

ALTER TABLE "ReviewInvitation"
    ADD CONSTRAINT "ReviewInvitation_customerId_fkey"
    FOREIGN KEY ("customerId")
    REFERENCES "Customer"("id")
    ON DELETE CASCADE
    ON UPDATE CASCADE;
