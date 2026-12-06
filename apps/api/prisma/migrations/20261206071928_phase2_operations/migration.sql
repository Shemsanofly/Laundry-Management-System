-- CreateTable
CREATE TABLE `Service` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `description` VARCHAR(255) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Service_tenantId_code_key`(`tenantId`, `code`),
    UNIQUE INDEX `Service_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `LinenCategory` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `defaultUnit` ENUM('PIECE', 'KG') NOT NULL DEFAULT 'PIECE',
    `standardWeightKg` DECIMAL(8, 3) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `LinenCategory_tenantId_code_key`(`tenantId`, `code`),
    UNIQUE INDEX `LinenCategory_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PriceList` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'TZS',
    `customerId` VARCHAR(191) NULL,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `validFrom` DATE NULL,
    `validTo` DATE NULL,
    `notes` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `PriceList_tenantId_customerId_idx`(`tenantId`, `customerId`),
    UNIQUE INDEX `PriceList_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PriceListItem` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `priceListId` VARCHAR(191) NOT NULL,
    `serviceId` VARCHAR(191) NOT NULL,
    `linenCategoryId` VARCHAR(191) NOT NULL,
    `unit` ENUM('PIECE', 'KG') NOT NULL DEFAULT 'PIECE',
    `unitPrice` DECIMAL(14, 2) NOT NULL,
    `expressSurchargePct` DECIMAL(5, 2) NOT NULL DEFAULT 50.00,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `PriceListItem_tenantId_serviceId_idx`(`tenantId`, `serviceId`),
    INDEX `PriceListItem_tenantId_linenCategoryId_idx`(`tenantId`, `linenCategoryId`),
    UNIQUE INDEX `PriceListItem_priceListId_serviceId_linenCategoryId_key`(`priceListId`, `serviceId`, `linenCategoryId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Customer` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `type` ENUM('HOTEL', 'VILLA', 'HOSPITAL', 'RESTAURANT', 'SPA', 'TOUR_OPERATOR', 'OTHER') NOT NULL DEFAULT 'HOTEL',
    `email` VARCHAR(191) NULL,
    `phone` VARCHAR(20) NULL,
    `tin` VARCHAR(32) NULL,
    `vrn` VARCHAR(32) NULL,
    `billingAddress` VARCHAR(255) NULL,
    `city` VARCHAR(80) NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'TZS',
    `paymentTermsDays` INTEGER NOT NULL DEFAULT 30,
    `creditLimit` DECIMAL(14, 2) NULL,
    `notes` VARCHAR(1000) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Customer_tenantId_isActive_name_idx`(`tenantId`, `isActive`, `name`),
    UNIQUE INDEX `Customer_tenantId_code_key`(`tenantId`, `code`),
    UNIQUE INDEX `Customer_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CustomerLocation` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `address` VARCHAR(255) NOT NULL,
    `city` VARCHAR(80) NULL,
    `contactName` VARCHAR(120) NULL,
    `phone` VARCHAR(20) NULL,
    `deliveryNotes` VARCHAR(500) NULL,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CustomerLocation_tenantId_customerId_idx`(`tenantId`, `customerId`),
    UNIQUE INDEX `CustomerLocation_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CustomerContact` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `jobTitle` VARCHAR(80) NULL,
    `email` VARCHAR(191) NULL,
    `phone` VARCHAR(20) NULL,
    `isPrimary` BOOLEAN NOT NULL DEFAULT false,
    `receivesInvoices` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CustomerContact_tenantId_customerId_idx`(`tenantId`, `customerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Contract` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `reference` VARCHAR(40) NOT NULL,
    `title` VARCHAR(160) NOT NULL,
    `status` ENUM('DRAFT', 'ACTIVE', 'EXPIRED', 'TERMINATED') NOT NULL DEFAULT 'DRAFT',
    `startDate` DATE NOT NULL,
    `endDate` DATE NULL,
    `turnaroundHours` INTEGER NOT NULL DEFAULT 48,
    `maxLossRatePct` DECIMAL(5, 2) NOT NULL DEFAULT 0.50,
    `minimumMonthlyValue` DECIMAL(14, 2) NULL,
    `priceListId` VARCHAR(191) NULL,
    `notes` VARCHAR(2000) NULL,
    `approvedById` VARCHAR(191) NULL,
    `approvedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Contract_tenantId_customerId_status_idx`(`tenantId`, `customerId`, `status`),
    UNIQUE INDEX `Contract_tenantId_reference_key`(`tenantId`, `reference`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `LaundryOrder` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `branchId` VARCHAR(191) NOT NULL,
    `orderNumber` VARCHAR(30) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NULL,
    `priceListId` VARCHAR(191) NULL,
    `currency` CHAR(3) NOT NULL,
    `status` ENUM('SCHEDULED_COLLECTION', 'COLLECTED', 'RECEIVED', 'COUNTED_SORTED', 'WASHING', 'DRYING', 'IRONING', 'QUALITY_CONTROL', 'REWASH_REQUIRED', 'PACKING', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'PARTIALLY_DELIVERED', 'DELIVERED', 'COMPLETED', 'ON_HOLD', 'CANCELLED') NOT NULL,
    `statusBeforeHold` ENUM('SCHEDULED_COLLECTION', 'COLLECTED', 'RECEIVED', 'COUNTED_SORTED', 'WASHING', 'DRYING', 'IRONING', 'QUALITY_CONTROL', 'REWASH_REQUIRED', 'PACKING', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'PARTIALLY_DELIVERED', 'DELIVERED', 'COMPLETED', 'ON_HOLD', 'CANCELLED') NULL,
    `priority` ENUM('NORMAL', 'HIGH', 'URGENT') NOT NULL DEFAULT 'NORMAL',
    `isExpress` BOOLEAN NOT NULL DEFAULT false,
    `collectionDate` DATETIME(3) NULL,
    `dueAt` DATETIME(3) NULL,
    `receivedAt` DATETIME(3) NULL,
    `deliveredAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `cancelReason` VARCHAR(255) NULL,
    `customerReference` VARCHAR(60) NULL,
    `notes` VARCHAR(1000) NULL,
    `subtotal` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `invoiceId` VARCHAR(191) NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `LaundryOrder_tenantId_status_idx`(`tenantId`, `status`),
    INDEX `LaundryOrder_tenantId_branchId_status_idx`(`tenantId`, `branchId`, `status`),
    INDEX `LaundryOrder_tenantId_customerId_createdAt_idx`(`tenantId`, `customerId`, `createdAt`),
    INDEX `LaundryOrder_tenantId_createdAt_idx`(`tenantId`, `createdAt`),
    INDEX `LaundryOrder_invoiceId_idx`(`invoiceId`),
    UNIQUE INDEX `LaundryOrder_tenantId_orderNumber_key`(`tenantId`, `orderNumber`),
    UNIQUE INDEX `LaundryOrder_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OrderItem` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `serviceId` VARCHAR(191) NOT NULL,
    `linenCategoryId` VARCHAR(191) NOT NULL,
    `unit` ENUM('PIECE', 'KG') NOT NULL,
    `unitPrice` DECIMAL(14, 2) NOT NULL,
    `expressSurchargePct` DECIMAL(5, 2) NOT NULL DEFAULT 0,
    `qtyExpected` INTEGER NOT NULL,
    `qtyCollected` INTEGER NULL,
    `qtyReceived` INTEGER NULL,
    `qtyDelivered` INTEGER NULL,
    `weightKg` DECIMAL(10, 3) NULL,
    `lineTotal` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `notes` VARCHAR(255) NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,

    INDEX `OrderItem_tenantId_orderId_idx`(`tenantId`, `orderId`),
    INDEX `OrderItem_tenantId_serviceId_idx`(`tenantId`, `serviceId`),
    INDEX `OrderItem_tenantId_linenCategoryId_idx`(`tenantId`, `linenCategoryId`),
    UNIQUE INDEX `OrderItem_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OrderStatusHistory` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `tenantId` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `fromStatus` ENUM('SCHEDULED_COLLECTION', 'COLLECTED', 'RECEIVED', 'COUNTED_SORTED', 'WASHING', 'DRYING', 'IRONING', 'QUALITY_CONTROL', 'REWASH_REQUIRED', 'PACKING', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'PARTIALLY_DELIVERED', 'DELIVERED', 'COMPLETED', 'ON_HOLD', 'CANCELLED') NULL,
    `toStatus` ENUM('SCHEDULED_COLLECTION', 'COLLECTED', 'RECEIVED', 'COUNTED_SORTED', 'WASHING', 'DRYING', 'IRONING', 'QUALITY_CONTROL', 'REWASH_REQUIRED', 'PACKING', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'PARTIALLY_DELIVERED', 'DELIVERED', 'COMPLETED', 'ON_HOLD', 'CANCELLED') NOT NULL,
    `note` VARCHAR(500) NULL,
    `actorUserId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `OrderStatusHistory_tenantId_orderId_createdAt_idx`(`tenantId`, `orderId`, `createdAt`),
    INDEX `OrderStatusHistory_tenantId_toStatus_createdAt_idx`(`tenantId`, `toStatus`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `LinenCountEvent` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `tenantId` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `orderItemId` VARCHAR(191) NOT NULL,
    `checkpoint` ENUM('COLLECTED', 'RECEIVED', 'DELIVERED') NOT NULL,
    `quantity` INTEGER NOT NULL,
    `previousQuantity` INTEGER NULL,
    `actorUserId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `LinenCountEvent_tenantId_orderId_idx`(`tenantId`, `orderId`),
    INDEX `LinenCountEvent_tenantId_orderItemId_idx`(`tenantId`, `orderItemId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Discrepancy` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `orderItemId` VARCHAR(191) NULL,
    `checkpoint` ENUM('COLLECTED', 'RECEIVED', 'DELIVERED') NULL,
    `type` ENUM('SHORTAGE', 'EXCESS', 'DAMAGED', 'STAINED', 'LOST') NOT NULL,
    `quantity` INTEGER NOT NULL,
    `isAutomatic` BOOLEAN NOT NULL DEFAULT false,
    `status` ENUM('OPEN', 'RESOLVED', 'WRITTEN_OFF') NOT NULL DEFAULT 'OPEN',
    `note` VARCHAR(500) NULL,
    `resolution` VARCHAR(500) NULL,
    `reportedById` VARCHAR(191) NULL,
    `resolvedById` VARCHAR(191) NULL,
    `resolvedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Discrepancy_tenantId_status_createdAt_idx`(`tenantId`, `status`, `createdAt`),
    INDEX `Discrepancy_tenantId_orderId_idx`(`tenantId`, `orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Vehicle` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `registration` VARCHAR(20) NOT NULL,
    `description` VARCHAR(120) NULL,
    `capacityKg` DECIMAL(8, 2) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Vehicle_tenantId_registration_key`(`tenantId`, `registration`),
    UNIQUE INDEX `Vehicle_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DeliveryRun` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `branchId` VARCHAR(191) NOT NULL,
    `runNumber` VARCHAR(30) NOT NULL,
    `scheduledDate` DATE NOT NULL,
    `driverId` VARCHAR(191) NOT NULL,
    `vehicleId` VARCHAR(191) NULL,
    `status` ENUM('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'PLANNED',
    `startedAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `notes` VARCHAR(500) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `DeliveryRun_tenantId_scheduledDate_idx`(`tenantId`, `scheduledDate`),
    INDEX `DeliveryRun_tenantId_driverId_status_idx`(`tenantId`, `driverId`, `status`),
    UNIQUE INDEX `DeliveryRun_tenantId_runNumber_key`(`tenantId`, `runNumber`),
    UNIQUE INDEX `DeliveryRun_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DeliveryStop` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `runId` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `type` ENUM('COLLECTION', 'DELIVERY') NOT NULL,
    `sequence` INTEGER NOT NULL,
    `status` ENUM('PENDING', 'COMPLETED', 'FAILED') NOT NULL DEFAULT 'PENDING',
    `completedAt` DATETIME(3) NULL,
    `recipientName` VARCHAR(120) NULL,
    `failureReason` VARCHAR(255) NULL,
    `notes` VARCHAR(500) NULL,
    `completedById` VARCHAR(191) NULL,

    INDEX `DeliveryStop_tenantId_orderId_idx`(`tenantId`, `orderId`),
    UNIQUE INDEX `DeliveryStop_runId_orderId_type_key`(`runId`, `orderId`, `type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Invoice` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `branchId` VARCHAR(191) NOT NULL,
    `invoiceNumber` VARCHAR(30) NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `status` ENUM('DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID') NOT NULL DEFAULT 'DRAFT',
    `currency` CHAR(3) NOT NULL,
    `issueDate` DATE NULL,
    `dueDate` DATE NULL,
    `subtotal` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `vatRatePct` DECIMAL(5, 2) NOT NULL DEFAULT 0,
    `taxTotal` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `total` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `amountPaid` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `notes` VARCHAR(1000) NULL,
    `billingName` VARCHAR(160) NULL,
    `billingAddress` VARCHAR(255) NULL,
    `billingTin` VARCHAR(32) NULL,
    `billingVrn` VARCHAR(32) NULL,
    `issuedAt` DATETIME(3) NULL,
    `issuedById` VARCHAR(191) NULL,
    `voidedAt` DATETIME(3) NULL,
    `voidReason` VARCHAR(255) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Invoice_tenantId_status_dueDate_idx`(`tenantId`, `status`, `dueDate`),
    INDEX `Invoice_tenantId_customerId_idx`(`tenantId`, `customerId`),
    INDEX `Invoice_tenantId_issueDate_idx`(`tenantId`, `issueDate`),
    UNIQUE INDEX `Invoice_tenantId_invoiceNumber_key`(`tenantId`, `invoiceNumber`),
    UNIQUE INDEX `Invoice_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `InvoiceLine` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `invoiceId` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NULL,
    `description` VARCHAR(255) NOT NULL,
    `quantity` DECIMAL(12, 3) NOT NULL,
    `unit` VARCHAR(10) NOT NULL,
    `unitPrice` DECIMAL(14, 2) NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,

    INDEX `InvoiceLine_tenantId_invoiceId_idx`(`tenantId`, `invoiceId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Payment` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `receiptNumber` VARCHAR(30) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `currency` CHAR(3) NOT NULL,
    `method` ENUM('CASH', 'BANK_TRANSFER', 'MOBILE_MONEY', 'CHEQUE', 'CARD') NOT NULL,
    `reference` VARCHAR(80) NULL,
    `receivedAt` DATETIME(3) NOT NULL,
    `notes` VARCHAR(500) NULL,
    `status` ENUM('RECORDED', 'VOID') NOT NULL DEFAULT 'RECORDED',
    `idempotencyKey` VARCHAR(64) NULL,
    `recordedById` VARCHAR(191) NULL,
    `voidedAt` DATETIME(3) NULL,
    `voidReason` VARCHAR(255) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Payment_tenantId_customerId_idx`(`tenantId`, `customerId`),
    INDEX `Payment_tenantId_receivedAt_idx`(`tenantId`, `receivedAt`),
    UNIQUE INDEX `Payment_tenantId_receiptNumber_key`(`tenantId`, `receiptNumber`),
    UNIQUE INDEX `Payment_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    UNIQUE INDEX `Payment_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PaymentAllocation` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `paymentId` VARCHAR(191) NOT NULL,
    `invoiceId` VARCHAR(191) NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `PaymentAllocation_tenantId_invoiceId_idx`(`tenantId`, `invoiceId`),
    UNIQUE INDEX `PaymentAllocation_paymentId_invoiceId_key`(`paymentId`, `invoiceId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Service` ADD CONSTRAINT `Service_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `Tenant`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LinenCategory` ADD CONSTRAINT `LinenCategory_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `Tenant`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PriceList` ADD CONSTRAINT `PriceList_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `Tenant`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PriceList` ADD CONSTRAINT `PriceList_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `Customer`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PriceListItem` ADD CONSTRAINT `PriceListItem_tenantId_priceListId_fkey` FOREIGN KEY (`tenantId`, `priceListId`) REFERENCES `PriceList`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PriceListItem` ADD CONSTRAINT `PriceListItem_tenantId_serviceId_fkey` FOREIGN KEY (`tenantId`, `serviceId`) REFERENCES `Service`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PriceListItem` ADD CONSTRAINT `PriceListItem_tenantId_linenCategoryId_fkey` FOREIGN KEY (`tenantId`, `linenCategoryId`) REFERENCES `LinenCategory`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Customer` ADD CONSTRAINT `Customer_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `Tenant`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CustomerLocation` ADD CONSTRAINT `CustomerLocation_tenantId_customerId_fkey` FOREIGN KEY (`tenantId`, `customerId`) REFERENCES `Customer`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CustomerContact` ADD CONSTRAINT `CustomerContact_tenantId_customerId_fkey` FOREIGN KEY (`tenantId`, `customerId`) REFERENCES `Customer`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Contract` ADD CONSTRAINT `Contract_tenantId_customerId_fkey` FOREIGN KEY (`tenantId`, `customerId`) REFERENCES `Customer`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Contract` ADD CONSTRAINT `Contract_priceListId_fkey` FOREIGN KEY (`priceListId`) REFERENCES `PriceList`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LaundryOrder` ADD CONSTRAINT `LaundryOrder_tenantId_branchId_fkey` FOREIGN KEY (`tenantId`, `branchId`) REFERENCES `Branch`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LaundryOrder` ADD CONSTRAINT `LaundryOrder_tenantId_customerId_fkey` FOREIGN KEY (`tenantId`, `customerId`) REFERENCES `Customer`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LaundryOrder` ADD CONSTRAINT `LaundryOrder_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `CustomerLocation`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LaundryOrder` ADD CONSTRAINT `LaundryOrder_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `Invoice`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OrderItem` ADD CONSTRAINT `OrderItem_tenantId_orderId_fkey` FOREIGN KEY (`tenantId`, `orderId`) REFERENCES `LaundryOrder`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OrderItem` ADD CONSTRAINT `OrderItem_tenantId_serviceId_fkey` FOREIGN KEY (`tenantId`, `serviceId`) REFERENCES `Service`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OrderItem` ADD CONSTRAINT `OrderItem_tenantId_linenCategoryId_fkey` FOREIGN KEY (`tenantId`, `linenCategoryId`) REFERENCES `LinenCategory`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OrderStatusHistory` ADD CONSTRAINT `OrderStatusHistory_tenantId_orderId_fkey` FOREIGN KEY (`tenantId`, `orderId`) REFERENCES `LaundryOrder`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OrderStatusHistory` ADD CONSTRAINT `OrderStatusHistory_actorUserId_fkey` FOREIGN KEY (`actorUserId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LinenCountEvent` ADD CONSTRAINT `LinenCountEvent_tenantId_orderId_fkey` FOREIGN KEY (`tenantId`, `orderId`) REFERENCES `LaundryOrder`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LinenCountEvent` ADD CONSTRAINT `LinenCountEvent_tenantId_orderItemId_fkey` FOREIGN KEY (`tenantId`, `orderItemId`) REFERENCES `OrderItem`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Discrepancy` ADD CONSTRAINT `Discrepancy_tenantId_orderId_fkey` FOREIGN KEY (`tenantId`, `orderId`) REFERENCES `LaundryOrder`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Discrepancy` ADD CONSTRAINT `Discrepancy_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `OrderItem`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Vehicle` ADD CONSTRAINT `Vehicle_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `Tenant`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryRun` ADD CONSTRAINT `DeliveryRun_tenantId_branchId_fkey` FOREIGN KEY (`tenantId`, `branchId`) REFERENCES `Branch`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryRun` ADD CONSTRAINT `DeliveryRun_tenantId_driverId_fkey` FOREIGN KEY (`tenantId`, `driverId`) REFERENCES `User`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryRun` ADD CONSTRAINT `DeliveryRun_vehicleId_fkey` FOREIGN KEY (`vehicleId`) REFERENCES `Vehicle`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryStop` ADD CONSTRAINT `DeliveryStop_tenantId_runId_fkey` FOREIGN KEY (`tenantId`, `runId`) REFERENCES `DeliveryRun`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryStop` ADD CONSTRAINT `DeliveryStop_tenantId_orderId_fkey` FOREIGN KEY (`tenantId`, `orderId`) REFERENCES `LaundryOrder`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Invoice` ADD CONSTRAINT `Invoice_tenantId_branchId_fkey` FOREIGN KEY (`tenantId`, `branchId`) REFERENCES `Branch`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Invoice` ADD CONSTRAINT `Invoice_tenantId_customerId_fkey` FOREIGN KEY (`tenantId`, `customerId`) REFERENCES `Customer`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `InvoiceLine` ADD CONSTRAINT `InvoiceLine_tenantId_invoiceId_fkey` FOREIGN KEY (`tenantId`, `invoiceId`) REFERENCES `Invoice`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Payment` ADD CONSTRAINT `Payment_tenantId_customerId_fkey` FOREIGN KEY (`tenantId`, `customerId`) REFERENCES `Customer`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PaymentAllocation` ADD CONSTRAINT `PaymentAllocation_tenantId_paymentId_fkey` FOREIGN KEY (`tenantId`, `paymentId`) REFERENCES `Payment`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PaymentAllocation` ADD CONSTRAINT `PaymentAllocation_tenantId_invoiceId_fkey` FOREIGN KEY (`tenantId`, `invoiceId`) REFERENCES `Invoice`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;
