-- Recurring invoices: schedules that bill a customer every period, in arrears.

-- CreateEnum
CREATE TYPE "RecurringFrequency" AS ENUM ('WEEKLY', 'MONTHLY', 'QUARTERLY');

-- CreateEnum
CREATE TYPE "RecurringInvoiceStatus" AS ENUM ('ACTIVE', 'PAUSED', 'ENDED');

-- CreateEnum
CREATE TYPE "RecurringRunStatus" AS ENUM ('CREATED', 'ISSUED', 'SKIPPED', 'FAILED');

-- CreateTable
CREATE TABLE "RecurringInvoice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "frequency" "RecurringFrequency" NOT NULL,
    "status" "RecurringInvoiceStatus" NOT NULL DEFAULT 'ACTIVE',
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "periodIndex" INTEGER NOT NULL DEFAULT 0,
    "nextRunDate" DATE,
    "includeOrders" BOOLEAN NOT NULL DEFAULT true,
    "autoIssue" BOOLEAN NOT NULL DEFAULT false,
    "notes" VARCHAR(1000),
    "actingUserId" TEXT NOT NULL,
    "createdById" TEXT,
    "pausedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecurringInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecurringInvoiceLine" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "recurringInvoiceId" TEXT NOT NULL,
    "description" VARCHAR(255) NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unit" VARCHAR(10) NOT NULL,
    "unitPrice" DECIMAL(14,2) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "RecurringInvoiceLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecurringInvoiceRun" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "recurringInvoiceId" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "status" "RecurringRunStatus" NOT NULL,
    "invoiceId" TEXT,
    "orders" INTEGER NOT NULL DEFAULT 0,
    "message" VARCHAR(255),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecurringInvoiceRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecurringInvoice_tenantId_status_nextRunDate_idx" ON "RecurringInvoice"("tenantId", "status", "nextRunDate");

-- CreateIndex
CREATE INDEX "RecurringInvoice_tenantId_customerId_idx" ON "RecurringInvoice"("tenantId", "customerId");

-- CreateIndex
CREATE INDEX "RecurringInvoice_actingUserId_idx" ON "RecurringInvoice"("actingUserId");

-- CreateIndex
CREATE UNIQUE INDEX "RecurringInvoice_tenantId_id_key" ON "RecurringInvoice"("tenantId", "id");

-- CreateIndex
CREATE INDEX "RecurringInvoiceLine_tenantId_recurringInvoiceId_idx" ON "RecurringInvoiceLine"("tenantId", "recurringInvoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "RecurringInvoiceRun_invoiceId_key" ON "RecurringInvoiceRun"("invoiceId");

-- CreateIndex
CREATE INDEX "RecurringInvoiceRun_tenantId_recurringInvoiceId_createdAt_idx" ON "RecurringInvoiceRun"("tenantId", "recurringInvoiceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "RecurringInvoiceRun_recurringInvoiceId_periodStart_key" ON "RecurringInvoiceRun"("recurringInvoiceId", "periodStart");

-- AddForeignKey
ALTER TABLE "RecurringInvoice" ADD CONSTRAINT "RecurringInvoice_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "Customer"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringInvoice" ADD CONSTRAINT "RecurringInvoice_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringInvoice" ADD CONSTRAINT "RecurringInvoice_actingUserId_fkey" FOREIGN KEY ("actingUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringInvoiceLine" ADD CONSTRAINT "RecurringInvoiceLine_tenantId_recurringInvoiceId_fkey" FOREIGN KEY ("tenantId", "recurringInvoiceId") REFERENCES "RecurringInvoice"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringInvoiceRun" ADD CONSTRAINT "RecurringInvoiceRun_tenantId_recurringInvoiceId_fkey" FOREIGN KEY ("tenantId", "recurringInvoiceId") REFERENCES "RecurringInvoice"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringInvoiceRun" ADD CONSTRAINT "RecurringInvoiceRun_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- An ended schedule has no next run; an active or paused one always has one.
ALTER TABLE "RecurringInvoice" ADD CONSTRAINT "RecurringInvoice_next_run_unless_ended"
  CHECK (("status" = 'ENDED') = ("nextRunDate" IS NULL));
ALTER TABLE "RecurringInvoice" ADD CONSTRAINT "RecurringInvoice_dates_in_order"
  CHECK ("endDate" IS NULL OR "endDate" >= "startDate");
ALTER TABLE "RecurringInvoice" ADD CONSTRAINT "RecurringInvoice_period_index_not_negative"
  CHECK ("periodIndex" >= 0);
ALTER TABLE "RecurringInvoiceLine" ADD CONSTRAINT "RecurringInvoiceLine_positive"
  CHECK ("quantity" > 0 AND "unitPrice" > 0 AND "amount" > 0 AND "unit" IN ('pcs', 'kg'));
ALTER TABLE "RecurringInvoiceRun" ADD CONSTRAINT "RecurringInvoiceRun_period_in_order"
  CHECK ("periodEnd" >= "periodStart");
