CREATE INDEX "Outbox_unprocessed_availableAt" ON "Outbox"("availableAt") WHERE "processedAt" IS NULL;
