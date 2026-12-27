-- A supplier order asked for by the Planner waits for the Store Incharge: approve, or reject with a reason.
-- Additive: orders already on file keep their status.
ALTER TYPE "PoStatus" ADD VALUE 'PENDING_APPROVAL';
ALTER TYPE "PoStatus" ADD VALUE 'REJECTED';

ALTER TABLE "PurchaseOrder" ADD COLUMN "requestedBy" TEXT,
ADD COLUMN "decidedAt" TIMESTAMP(3),
ADD COLUMN "decidedById" TEXT,
ADD COLUMN "decidedBy" TEXT,
ADD COLUMN "rejectReason" TEXT;

-- The Store Incharge decides. A full-access role (Demo) gets every permission by itself.
UPDATE "AccessRole" SET "permissions" = "permissions" || ARRAY['po.approve'] WHERE "key" = 'STORE_INCHARGE' AND NOT ('po.approve' = ANY("permissions"));
