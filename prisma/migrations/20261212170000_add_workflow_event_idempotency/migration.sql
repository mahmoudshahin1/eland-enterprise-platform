ALTER TABLE "WorkflowEvent" ADD COLUMN "idempotencyKey" TEXT;

CREATE UNIQUE INDEX "WorkflowEvent_instanceId_idempotencyKey_key"
  ON "WorkflowEvent"("instanceId", "idempotencyKey");
