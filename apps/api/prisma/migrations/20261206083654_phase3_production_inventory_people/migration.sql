-- AlterTable
ALTER TABLE `Branch` ADD COLUMN `dailyTargetKg` DECIMAL(9, 2) NULL;

-- AlterTable
ALTER TABLE `TenantSettings` ADD COLUMN `electricityTariffPerKwh` DECIMAL(10, 2) NULL,
    ADD COLUMN `waterTariffPerM3` DECIMAL(10, 2) NULL;

-- CreateTable
CREATE TABLE `Machine` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `branchId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `type` ENUM('WASHER', 'DRYER', 'IRONER', 'BOILER', 'PUMP', 'GENERATOR', 'OTHER') NOT NULL,
    `status` ENUM('OPERATIONAL', 'UNDER_MAINTENANCE', 'BROKEN_DOWN', 'RETIRED') NOT NULL DEFAULT 'OPERATIONAL',
    `capacityKg` DECIMAL(8, 2) NULL,
    `cycleMinutes` INTEGER NULL,
    `powerKw` DECIMAL(8, 2) NULL,
    `waterLitresPerCycle` DECIMAL(8, 1) NULL,
    `manufacturer` VARCHAR(80) NULL,
    `model` VARCHAR(80) NULL,
    `serialNumber` VARCHAR(80) NULL,
    `purchaseDate` DATE NULL,
    `operatingHours` DECIMAL(10, 1) NOT NULL DEFAULT 0,
    `maintenanceIntervalDays` INTEGER NULL,
    `nextMaintenanceDue` DATE NULL,
    `notes` VARCHAR(1000) NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Machine_tenantId_branchId_type_idx`(`tenantId`, `branchId`, `type`),
    INDEX `Machine_tenantId_nextMaintenanceDue_idx`(`tenantId`, `nextMaintenanceDue`),
    UNIQUE INDEX `Machine_tenantId_code_key`(`tenantId`, `code`),
    UNIQUE INDEX `Machine_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MaintenanceRecord` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `machineId` VARCHAR(191) NOT NULL,
    `type` ENUM('SCHEDULED', 'BREAKDOWN', 'INSPECTION') NOT NULL,
    `status` ENUM('OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'OPEN',
    `title` VARCHAR(160) NOT NULL,
    `description` VARCHAR(2000) NULL,
    `scheduledFor` DATE NULL,
    `reportedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `startedAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `downtimeMinutes` INTEGER NULL,
    `cost` DECIMAL(14, 2) NULL,
    `performedBy` VARCHAR(120) NULL,
    `resolution` VARCHAR(1000) NULL,
    `reportedById` VARCHAR(191) NULL,
    `completedById` VARCHAR(191) NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `MaintenanceRecord_tenantId_machineId_reportedAt_idx`(`tenantId`, `machineId`, `reportedAt`),
    INDEX `MaintenanceRecord_tenantId_status_idx`(`tenantId`, `status`),
    UNIQUE INDEX `MaintenanceRecord_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ProductionBatch` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `branchId` VARCHAR(191) NOT NULL,
    `batchNumber` VARCHAR(30) NOT NULL,
    `stage` ENUM('WASH', 'DRY', 'IRON') NOT NULL,
    `status` ENUM('PLANNED', 'RUNNING', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'PLANNED',
    `machineId` VARCHAR(191) NULL,
    `operatorId` VARCHAR(191) NULL,
    `programme` VARCHAR(80) NULL,
    `weightKg` DECIMAL(9, 2) NULL,
    `isRewash` BOOLEAN NOT NULL DEFAULT false,
    `plannedStartAt` DATETIME(3) NULL,
    `startedAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `expectedMinutes` INTEGER NULL,
    `energyKwh` DECIMAL(10, 2) NULL,
    `waterLitres` DECIMAL(10, 1) NULL,
    `notes` VARCHAR(1000) NULL,
    `createdById` VARCHAR(191) NULL,
    `startedById` VARCHAR(191) NULL,
    `completedById` VARCHAR(191) NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `ProductionBatch_tenantId_status_stage_idx`(`tenantId`, `status`, `stage`),
    INDEX `ProductionBatch_tenantId_branchId_completedAt_idx`(`tenantId`, `branchId`, `completedAt`),
    INDEX `ProductionBatch_machineId_status_idx`(`machineId`, `status`),
    UNIQUE INDEX `ProductionBatch_tenantId_batchNumber_key`(`tenantId`, `batchNumber`),
    UNIQUE INDEX `ProductionBatch_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ProductionBatchOrder` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `batchId` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `weightKg` DECIMAL(9, 2) NULL,
    `pieces` INTEGER NULL,

    INDEX `ProductionBatchOrder_tenantId_orderId_idx`(`tenantId`, `orderId`),
    UNIQUE INDEX `ProductionBatchOrder_batchId_orderId_key`(`batchId`, `orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `QualityInspection` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `result` ENUM('PASSED', 'FAILED') NOT NULL,
    `checklist` JSON NOT NULL,
    `piecesInspected` INTEGER NULL,
    `countMatches` BOOLEAN NULL,
    `stainedPieces` INTEGER NOT NULL DEFAULT 0,
    `damagedPieces` INTEGER NOT NULL DEFAULT 0,
    `rewashPieces` INTEGER NOT NULL DEFAULT 0,
    `notes` VARCHAR(1000) NULL,
    `inspectorId` VARCHAR(191) NULL,
    `approvedById` VARCHAR(191) NULL,
    `approvedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `QualityInspection_tenantId_orderId_idx`(`tenantId`, `orderId`),
    INDEX `QualityInspection_tenantId_createdAt_idx`(`tenantId`, `createdAt`),
    UNIQUE INDEX `QualityInspection_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `InventoryItem` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `sku` VARCHAR(30) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `category` ENUM('DETERGENT', 'BLEACH', 'SOFTENER', 'CHEMICAL', 'PACKAGING', 'BAGS', 'SPARE_PART', 'OTHER') NOT NULL,
    `unit` ENUM('KG', 'LITRE', 'PIECE', 'BOX', 'ROLL') NOT NULL,
    `description` VARCHAR(500) NULL,
    `reorderLevel` DECIMAL(14, 3) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `InventoryItem_tenantId_isActive_name_idx`(`tenantId`, `isActive`, `name`),
    UNIQUE INDEX `InventoryItem_tenantId_sku_key`(`tenantId`, `sku`),
    UNIQUE INDEX `InventoryItem_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StockLevel` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `branchId` VARCHAR(191) NOT NULL,
    `quantity` DECIMAL(14, 3) NOT NULL DEFAULT 0,
    `averageCost` DECIMAL(14, 4) NOT NULL DEFAULT 0,
    `reorderLevel` DECIMAL(14, 3) NULL,
    `lowStockNotifiedAt` DATETIME(3) NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `StockLevel_tenantId_branchId_idx`(`tenantId`, `branchId`),
    UNIQUE INDEX `StockLevel_tenantId_itemId_branchId_key`(`tenantId`, `itemId`, `branchId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StockMovement` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `branchId` VARCHAR(191) NOT NULL,
    `type` ENUM('OPENING', 'RECEIPT', 'CONSUMPTION', 'ADJUSTMENT', 'TRANSFER_IN', 'TRANSFER_OUT') NOT NULL,
    `quantity` DECIMAL(14, 3) NOT NULL,
    `unitCost` DECIMAL(14, 4) NOT NULL,
    `totalCost` DECIMAL(14, 2) NOT NULL,
    `balanceAfter` DECIMAL(14, 3) NOT NULL,
    `reason` VARCHAR(255) NULL,
    `batchId` VARCHAR(191) NULL,
    `goodsReceiptId` VARCHAR(191) NULL,
    `transferRef` VARCHAR(40) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `StockMovement_tenantId_itemId_branchId_createdAt_idx`(`tenantId`, `itemId`, `branchId`, `createdAt`),
    INDEX `StockMovement_tenantId_type_createdAt_idx`(`tenantId`, `type`, `createdAt`),
    INDEX `StockMovement_batchId_idx`(`batchId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Supplier` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `contactName` VARCHAR(120) NULL,
    `email` VARCHAR(191) NULL,
    `phone` VARCHAR(20) NULL,
    `address` VARCHAR(255) NULL,
    `tin` VARCHAR(32) NULL,
    `paymentTermsDays` INTEGER NOT NULL DEFAULT 30,
    `notes` VARCHAR(1000) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Supplier_tenantId_isActive_name_idx`(`tenantId`, `isActive`, `name`),
    UNIQUE INDEX `Supplier_tenantId_code_key`(`tenantId`, `code`),
    UNIQUE INDEX `Supplier_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PurchaseOrder` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `poNumber` VARCHAR(30) NOT NULL,
    `supplierId` VARCHAR(191) NOT NULL,
    `branchId` VARCHAR(191) NOT NULL,
    `status` ENUM('DRAFT', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    `orderDate` DATE NOT NULL,
    `expectedDate` DATE NULL,
    `total` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `notes` VARCHAR(1000) NULL,
    `createdById` VARCHAR(191) NULL,
    `approvedById` VARCHAR(191) NULL,
    `approvedAt` DATETIME(3) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `PurchaseOrder_tenantId_status_idx`(`tenantId`, `status`),
    INDEX `PurchaseOrder_tenantId_supplierId_idx`(`tenantId`, `supplierId`),
    UNIQUE INDEX `PurchaseOrder_tenantId_poNumber_key`(`tenantId`, `poNumber`),
    UNIQUE INDEX `PurchaseOrder_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PurchaseOrderLine` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `purchaseOrderId` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `quantityOrdered` DECIMAL(14, 3) NOT NULL,
    `quantityReceived` DECIMAL(14, 3) NOT NULL DEFAULT 0,
    `unitCost` DECIMAL(14, 4) NOT NULL,
    `lineTotal` DECIMAL(14, 2) NOT NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,

    INDEX `PurchaseOrderLine_purchaseOrderId_idx`(`purchaseOrderId`),
    UNIQUE INDEX `PurchaseOrderLine_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `GoodsReceipt` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `receiptNumber` VARCHAR(30) NOT NULL,
    `purchaseOrderId` VARCHAR(191) NOT NULL,
    `receivedAt` DATETIME(3) NOT NULL,
    `supplierRef` VARCHAR(60) NULL,
    `notes` VARCHAR(500) NULL,
    `receivedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `GoodsReceipt_tenantId_purchaseOrderId_idx`(`tenantId`, `purchaseOrderId`),
    UNIQUE INDEX `GoodsReceipt_tenantId_receiptNumber_key`(`tenantId`, `receiptNumber`),
    UNIQUE INDEX `GoodsReceipt_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `GoodsReceiptLine` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `receiptId` VARCHAR(191) NOT NULL,
    `poLineId` VARCHAR(191) NOT NULL,
    `quantity` DECIMAL(14, 3) NOT NULL,

    INDEX `GoodsReceiptLine_receiptId_idx`(`receiptId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Expense` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `expenseNumber` VARCHAR(30) NOT NULL,
    `branchId` VARCHAR(191) NULL,
    `category` ENUM('ELECTRICITY', 'WATER', 'FUEL', 'RENT', 'SALARIES', 'MAINTENANCE', 'SUPPLIES', 'TRANSPORT', 'OTHER') NOT NULL,
    `description` VARCHAR(255) NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `expenseDate` DATE NOT NULL,
    `supplierId` VARCHAR(191) NULL,
    `machineId` VARCHAR(191) NULL,
    `maintenanceId` VARCHAR(191) NULL,
    `paymentMethod` ENUM('CASH', 'BANK_TRANSFER', 'MOBILE_MONEY', 'CHEQUE', 'CARD') NULL,
    `reference` VARCHAR(80) NULL,
    `notes` VARCHAR(1000) NULL,
    `status` ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
    `submittedById` VARCHAR(191) NULL,
    `approvedById` VARCHAR(191) NULL,
    `approvedAt` DATETIME(3) NULL,
    `rejectionReason` VARCHAR(255) NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Expense_maintenanceId_key`(`maintenanceId`),
    INDEX `Expense_tenantId_status_expenseDate_idx`(`tenantId`, `status`, `expenseDate`),
    INDEX `Expense_tenantId_category_expenseDate_idx`(`tenantId`, `category`, `expenseDate`),
    UNIQUE INDEX `Expense_tenantId_expenseNumber_key`(`tenantId`, `expenseNumber`),
    UNIQUE INDEX `Expense_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `UtilityReading` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `branchId` VARCHAR(191) NOT NULL,
    `type` ENUM('ELECTRICITY', 'WATER') NOT NULL,
    `readingDate` DATE NOT NULL,
    `meterValue` DECIMAL(14, 2) NOT NULL,
    `notes` VARCHAR(255) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `UtilityReading_tenantId_branchId_type_readingDate_key`(`tenantId`, `branchId`, `type`, `readingDate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Department` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `description` VARCHAR(255) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Department_tenantId_code_key`(`tenantId`, `code`),
    UNIQUE INDEX `Department_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Employee` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `employeeNumber` VARCHAR(20) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `phone` VARCHAR(20) NULL,
    `email` VARCHAR(191) NULL,
    `jobTitle` VARCHAR(80) NULL,
    `departmentId` VARCHAR(191) NULL,
    `branchId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `hireDate` DATE NULL,
    `status` ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
    `hourlyCost` DECIMAL(10, 2) NULL,
    `notes` VARCHAR(1000) NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Employee_userId_key`(`userId`),
    INDEX `Employee_tenantId_branchId_status_idx`(`tenantId`, `branchId`, `status`),
    UNIQUE INDEX `Employee_tenantId_employeeNumber_key`(`tenantId`, `employeeNumber`),
    UNIQUE INDEX `Employee_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Shift` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `employeeId` VARCHAR(191) NOT NULL,
    `branchId` VARCHAR(191) NOT NULL,
    `startsAt` DATETIME(3) NOT NULL,
    `endsAt` DATETIME(3) NOT NULL,
    `task` VARCHAR(80) NULL,
    `notes` VARCHAR(255) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Shift_tenantId_startsAt_idx`(`tenantId`, `startsAt`),
    INDEX `Shift_tenantId_employeeId_startsAt_idx`(`tenantId`, `employeeId`, `startsAt`),
    UNIQUE INDEX `Shift_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AttendanceRecord` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `employeeId` VARCHAR(191) NOT NULL,
    `branchId` VARCHAR(191) NOT NULL,
    `shiftId` VARCHAR(191) NULL,
    `clockInAt` DATETIME(3) NOT NULL,
    `clockOutAt` DATETIME(3) NULL,
    `notes` VARCHAR(255) NULL,
    `recordedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `AttendanceRecord_shiftId_key`(`shiftId`),
    INDEX `AttendanceRecord_tenantId_clockInAt_idx`(`tenantId`, `clockInAt`),
    INDEX `AttendanceRecord_tenantId_employeeId_clockInAt_idx`(`tenantId`, `employeeId`, `clockInAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Machine` ADD CONSTRAINT `Machine_tenantId_branchId_fkey` FOREIGN KEY (`tenantId`, `branchId`) REFERENCES `Branch`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MaintenanceRecord` ADD CONSTRAINT `MaintenanceRecord_tenantId_machineId_fkey` FOREIGN KEY (`tenantId`, `machineId`) REFERENCES `Machine`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProductionBatch` ADD CONSTRAINT `ProductionBatch_tenantId_branchId_fkey` FOREIGN KEY (`tenantId`, `branchId`) REFERENCES `Branch`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProductionBatch` ADD CONSTRAINT `ProductionBatch_machineId_fkey` FOREIGN KEY (`machineId`) REFERENCES `Machine`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProductionBatch` ADD CONSTRAINT `ProductionBatch_operatorId_fkey` FOREIGN KEY (`operatorId`) REFERENCES `Employee`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProductionBatchOrder` ADD CONSTRAINT `ProductionBatchOrder_tenantId_batchId_fkey` FOREIGN KEY (`tenantId`, `batchId`) REFERENCES `ProductionBatch`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProductionBatchOrder` ADD CONSTRAINT `ProductionBatchOrder_tenantId_orderId_fkey` FOREIGN KEY (`tenantId`, `orderId`) REFERENCES `LaundryOrder`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `QualityInspection` ADD CONSTRAINT `QualityInspection_tenantId_orderId_fkey` FOREIGN KEY (`tenantId`, `orderId`) REFERENCES `LaundryOrder`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `InventoryItem` ADD CONSTRAINT `InventoryItem_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `Tenant`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockLevel` ADD CONSTRAINT `StockLevel_tenantId_itemId_fkey` FOREIGN KEY (`tenantId`, `itemId`) REFERENCES `InventoryItem`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockLevel` ADD CONSTRAINT `StockLevel_tenantId_branchId_fkey` FOREIGN KEY (`tenantId`, `branchId`) REFERENCES `Branch`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_tenantId_itemId_fkey` FOREIGN KEY (`tenantId`, `itemId`) REFERENCES `InventoryItem`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_tenantId_branchId_fkey` FOREIGN KEY (`tenantId`, `branchId`) REFERENCES `Branch`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_batchId_fkey` FOREIGN KEY (`batchId`) REFERENCES `ProductionBatch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_goodsReceiptId_fkey` FOREIGN KEY (`goodsReceiptId`) REFERENCES `GoodsReceipt`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Supplier` ADD CONSTRAINT `Supplier_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `Tenant`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PurchaseOrder` ADD CONSTRAINT `PurchaseOrder_tenantId_supplierId_fkey` FOREIGN KEY (`tenantId`, `supplierId`) REFERENCES `Supplier`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PurchaseOrder` ADD CONSTRAINT `PurchaseOrder_tenantId_branchId_fkey` FOREIGN KEY (`tenantId`, `branchId`) REFERENCES `Branch`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PurchaseOrderLine` ADD CONSTRAINT `PurchaseOrderLine_tenantId_purchaseOrderId_fkey` FOREIGN KEY (`tenantId`, `purchaseOrderId`) REFERENCES `PurchaseOrder`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PurchaseOrderLine` ADD CONSTRAINT `PurchaseOrderLine_tenantId_itemId_fkey` FOREIGN KEY (`tenantId`, `itemId`) REFERENCES `InventoryItem`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `GoodsReceipt` ADD CONSTRAINT `GoodsReceipt_tenantId_purchaseOrderId_fkey` FOREIGN KEY (`tenantId`, `purchaseOrderId`) REFERENCES `PurchaseOrder`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `GoodsReceiptLine` ADD CONSTRAINT `GoodsReceiptLine_tenantId_receiptId_fkey` FOREIGN KEY (`tenantId`, `receiptId`) REFERENCES `GoodsReceipt`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `GoodsReceiptLine` ADD CONSTRAINT `GoodsReceiptLine_tenantId_poLineId_fkey` FOREIGN KEY (`tenantId`, `poLineId`) REFERENCES `PurchaseOrderLine`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Expense` ADD CONSTRAINT `Expense_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `Tenant`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Expense` ADD CONSTRAINT `Expense_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Expense` ADD CONSTRAINT `Expense_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `Supplier`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Expense` ADD CONSTRAINT `Expense_machineId_fkey` FOREIGN KEY (`machineId`) REFERENCES `Machine`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Expense` ADD CONSTRAINT `Expense_maintenanceId_fkey` FOREIGN KEY (`maintenanceId`) REFERENCES `MaintenanceRecord`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `UtilityReading` ADD CONSTRAINT `UtilityReading_tenantId_branchId_fkey` FOREIGN KEY (`tenantId`, `branchId`) REFERENCES `Branch`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Department` ADD CONSTRAINT `Department_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `Tenant`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Employee` ADD CONSTRAINT `Employee_departmentId_fkey` FOREIGN KEY (`departmentId`) REFERENCES `Department`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Employee` ADD CONSTRAINT `Employee_tenantId_branchId_fkey` FOREIGN KEY (`tenantId`, `branchId`) REFERENCES `Branch`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Employee` ADD CONSTRAINT `Employee_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Shift` ADD CONSTRAINT `Shift_tenantId_employeeId_fkey` FOREIGN KEY (`tenantId`, `employeeId`) REFERENCES `Employee`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Shift` ADD CONSTRAINT `Shift_tenantId_branchId_fkey` FOREIGN KEY (`tenantId`, `branchId`) REFERENCES `Branch`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AttendanceRecord` ADD CONSTRAINT `AttendanceRecord_tenantId_employeeId_fkey` FOREIGN KEY (`tenantId`, `employeeId`) REFERENCES `Employee`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AttendanceRecord` ADD CONSTRAINT `AttendanceRecord_tenantId_branchId_fkey` FOREIGN KEY (`tenantId`, `branchId`) REFERENCES `Branch`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AttendanceRecord` ADD CONSTRAINT `AttendanceRecord_shiftId_fkey` FOREIGN KEY (`shiftId`) REFERENCES `Shift`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
