-- CreateEnum
CREATE TYPE "QuotationStatus" AS ENUM ('DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "QuotationResponseChannel" AS ENUM ('STAFF', 'PORTAL');

-- CreateTable
CREATE TABLE "Quotation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "quotationNumber" VARCHAR(30),
    "status" "QuotationStatus" NOT NULL DEFAULT 'DRAFT',
    "title" VARCHAR(160) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "issueDate" DATE,
    "validUntil" DATE NOT NULL,
    "notes" VARCHAR(2000),
    "subtotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "vatRatePct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "taxTotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "sentAt" TIMESTAMP(3),
    "sentById" TEXT,
    "respondedAt" TIMESTAMP(3),
    "responseChannel" "QuotationResponseChannel",
    "respondedById" TEXT,
    "responseNote" VARCHAR(255),
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" VARCHAR(255),
    "cancelledById" TEXT,
    "priceListId" TEXT,
    "convertedAt" TIMESTAMP(3),
    "copiedFromId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Quotation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuotationLine" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "quotationId" TEXT NOT NULL,
    "serviceId" TEXT,
    "linenCategoryId" TEXT,
    "description" VARCHAR(255) NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unit" "PricingUnit" NOT NULL,
    "unitPrice" DECIMAL(14,2) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "QuotationLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Quotation_tenantId_status_validUntil_idx" ON "Quotation"("tenantId", "status", "validUntil");

-- CreateIndex
CREATE INDEX "Quotation_tenantId_customerId_idx" ON "Quotation"("tenantId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "Quotation_tenantId_quotationNumber_key" ON "Quotation"("tenantId", "quotationNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Quotation_tenantId_id_key" ON "Quotation"("tenantId", "id");

-- CreateIndex
CREATE INDEX "QuotationLine_tenantId_quotationId_idx" ON "QuotationLine"("tenantId", "quotationId");

-- CreateIndex
CREATE INDEX "QuotationLine_serviceId_idx" ON "QuotationLine"("serviceId");

-- CreateIndex
CREATE INDEX "QuotationLine_linenCategoryId_idx" ON "QuotationLine"("linenCategoryId");

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "Customer"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_priceListId_fkey" FOREIGN KEY ("priceListId") REFERENCES "PriceList"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_copiedFromId_fkey" FOREIGN KEY ("copiedFromId") REFERENCES "Quotation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuotationLine" ADD CONSTRAINT "QuotationLine_tenantId_quotationId_fkey" FOREIGN KEY ("tenantId", "quotationId") REFERENCES "Quotation"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuotationLine" ADD CONSTRAINT "QuotationLine_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuotationLine" ADD CONSTRAINT "QuotationLine_linenCategoryId_fkey" FOREIGN KEY ("linenCategoryId") REFERENCES "LinenCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A sent (or later) quotation always has its number; a draft never does.
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_number_when_sent"
  CHECK (("status" = 'DRAFT') = ("quotationNumber" IS NULL));
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_amounts_not_negative"
  CHECK ("subtotal" >= 0 AND "taxTotal" >= 0 AND "total" >= 0);
ALTER TABLE "QuotationLine" ADD CONSTRAINT "QuotationLine_service_with_category"
  CHECK (("serviceId" IS NULL) = ("linenCategoryId" IS NULL));

-- The new permissions, and the default roles that get them in workspaces created earlier
-- (the same grants new workspaces receive). Custom roles are left for owners to edit.
INSERT INTO "Permission" ("key", "resource", "action", "module")
VALUES
  ('quotations.view', 'quotations', 'view', 'finance'),
  ('quotations.create', 'quotations', 'create', 'finance'),
  ('quotations.edit', 'quotations', 'edit', 'finance'),
  ('quotations.approve', 'quotations', 'approve', 'finance'),
  ('quotations.export', 'quotations', 'export', 'finance'),
  ('quotations.delete', 'quotations', 'delete', 'finance')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionKey")
SELECT r."id", p."key"
FROM "Role" r
CROSS JOIN "Permission" p
WHERE r."key" IN ('accountant', 'branch_manager')
  AND r."isSystem" = true
  AND p."resource" = 'quotations'
ON CONFLICT DO NOTHING;
