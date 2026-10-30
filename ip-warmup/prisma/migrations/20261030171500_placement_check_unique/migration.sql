-- CreateIndex
CREATE UNIQUE INDEX "placement_checks_seed_account_id_send_event_id_key" ON "placement_checks"("seed_account_id", "send_event_id");
