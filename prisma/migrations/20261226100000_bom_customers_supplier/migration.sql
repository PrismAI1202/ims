-- A BOM names the customer's model, the parts to make it opens with, and the customers it is for; each line its first-choice supplier.
ALTER TABLE "Bom" ADD COLUMN "model" TEXT, ADD COLUMN "defaultQty" INTEGER;
ALTER TABLE "BomLine" ADD COLUMN "supplierId" TEXT;
ALTER TABLE "BomLine" ADD CONSTRAINT "BomLine_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "BomCustomer" (
    "bomId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    CONSTRAINT "BomCustomer_pkey" PRIMARY KEY ("bomId","customerId")
);
CREATE INDEX "BomCustomer_customerId_idx" ON "BomCustomer"("customerId");
ALTER TABLE "BomCustomer" ADD CONSTRAINT "BomCustomer_bomId_fkey" FOREIGN KEY ("bomId") REFERENCES "Bom"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BomCustomer" ADD CONSTRAINT "BomCustomer_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
