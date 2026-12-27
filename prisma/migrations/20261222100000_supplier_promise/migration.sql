-- What the supplier said when accepting a PO, and the date that was asked for before the supplier gave its own.
ALTER TABLE "PurchaseOrder" ADD COLUMN "supplierNote" TEXT;
ALTER TABLE "PurchaseOrderLine" ADD COLUMN "askedDate" TIMESTAMP(3);
