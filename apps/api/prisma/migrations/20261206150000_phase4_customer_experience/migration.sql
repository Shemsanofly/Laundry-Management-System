-- AlterTable
ALTER TABLE `DeliveryStop` ADD COLUMN `signatureAttachmentId` VARCHAR(191) NULL,
    ADD COLUMN `signedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `LaundryOrder` ADD COLUMN `customerConfirmation` ENUM('CONFIRMED', 'DISPUTED') NULL,
    ADD COLUMN `customerConfirmationNote` VARCHAR(500) NULL,
    ADD COLUMN `customerConfirmedAt` DATETIME(3) NULL,
    ADD COLUMN `customerConfirmedById` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `CollectionRequest` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `requestNumber` VARCHAR(30) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NULL,
    `requestedDate` DATE NOT NULL,
    `timeWindow` ENUM('ANY', 'MORNING', 'AFTERNOON', 'EVENING') NOT NULL DEFAULT 'ANY',
    `isExpress` BOOLEAN NOT NULL DEFAULT false,
    `notes` VARCHAR(1000) NULL,
    `status` ENUM('REQUESTED', 'SCHEDULED', 'DECLINED', 'CANCELLED') NOT NULL DEFAULT 'REQUESTED',
    `declineReason` VARCHAR(255) NULL,
    `orderId` VARCHAR(191) NULL,
    `requestedById` VARCHAR(191) NULL,
    `handledById` VARCHAR(191) NULL,
    `handledAt` DATETIME(3) NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CollectionRequest_orderId_key`(`orderId`),
    INDEX `CollectionRequest_tenantId_status_requestedDate_idx`(`tenantId`, `status`, `requestedDate`),
    INDEX `CollectionRequest_tenantId_customerId_createdAt_idx`(`tenantId`, `customerId`, `createdAt`),
    UNIQUE INDEX `CollectionRequest_tenantId_requestNumber_key`(`tenantId`, `requestNumber`),
    UNIQUE INDEX `CollectionRequest_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CollectionRequestLine` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `requestId` VARCHAR(191) NOT NULL,
    `linenCategoryId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,

    INDEX `CollectionRequestLine_tenantId_requestId_idx`(`tenantId`, `requestId`),
    UNIQUE INDEX `CollectionRequestLine_requestId_linenCategoryId_key`(`requestId`, `linenCategoryId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Complaint` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `complaintNumber` VARCHAR(30) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NULL,
    `invoiceId` VARCHAR(191) NULL,
    `category` ENUM('MISSING_ITEMS', 'DAMAGED_ITEMS', 'QUALITY', 'LATE_SERVICE', 'BILLING', 'STAFF_CONDUCT', 'OTHER') NOT NULL,
    `subject` VARCHAR(160) NOT NULL,
    `description` VARCHAR(2000) NOT NULL,
    `status` ENUM('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED') NOT NULL DEFAULT 'OPEN',
    `priority` ENUM('NORMAL', 'HIGH', 'URGENT') NOT NULL DEFAULT 'NORMAL',
    `source` ENUM('PORTAL', 'STAFF') NOT NULL,
    `raisedById` VARCHAR(191) NULL,
    `assignedToId` VARCHAR(191) NULL,
    `resolution` VARCHAR(1000) NULL,
    `resolvedById` VARCHAR(191) NULL,
    `resolvedAt` DATETIME(3) NULL,
    `closedAt` DATETIME(3) NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Complaint_tenantId_status_createdAt_idx`(`tenantId`, `status`, `createdAt`),
    INDEX `Complaint_tenantId_customerId_createdAt_idx`(`tenantId`, `customerId`, `createdAt`),
    INDEX `Complaint_tenantId_orderId_idx`(`tenantId`, `orderId`),
    UNIQUE INDEX `Complaint_tenantId_complaintNumber_key`(`tenantId`, `complaintNumber`),
    UNIQUE INDEX `Complaint_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ComplaintMessage` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `complaintId` VARCHAR(191) NOT NULL,
    `authorId` VARCHAR(191) NULL,
    `fromCustomer` BOOLEAN NOT NULL,
    `isInternal` BOOLEAN NOT NULL DEFAULT false,
    `body` VARCHAR(2000) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ComplaintMessage_tenantId_complaintId_createdAt_idx`(`tenantId`, `complaintId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OrderBag` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(40) NOT NULL,
    `sequence` INTEGER NOT NULL,
    `label` VARCHAR(60) NULL,
    `pieceCount` INTEGER NULL,
    `lastCheckpoint` ENUM('COLLECTED', 'RECEIVED', 'SORTED', 'WASHING', 'DRYING', 'IRONING', 'QUALITY_CONTROL', 'PACKED', 'LOADED', 'DELIVERED') NULL,
    `lastScannedAt` DATETIME(3) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `OrderBag_tenantId_orderId_idx`(`tenantId`, `orderId`),
    UNIQUE INDEX `OrderBag_tenantId_code_key`(`tenantId`, `code`),
    UNIQUE INDEX `OrderBag_orderId_sequence_key`(`orderId`, `sequence`),
    UNIQUE INDEX `OrderBag_tenantId_id_key`(`tenantId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ScanEvent` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `tenantId` VARCHAR(191) NOT NULL,
    `entityType` ENUM('ORDER', 'BAG', 'BATCH') NOT NULL,
    `entityId` VARCHAR(40) NOT NULL,
    `orderId` VARCHAR(191) NULL,
    `code` VARCHAR(60) NOT NULL,
    `checkpoint` ENUM('COLLECTED', 'RECEIVED', 'SORTED', 'WASHING', 'DRYING', 'IRONING', 'QUALITY_CONTROL', 'PACKED', 'LOADED', 'DELIVERED') NOT NULL,
    `branchId` VARCHAR(191) NULL,
    `scannedById` VARCHAR(191) NOT NULL,
    `scannedAt` DATETIME(3) NOT NULL,
    `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `clientEventId` VARCHAR(64) NULL,

    INDEX `ScanEvent_tenantId_orderId_scannedAt_idx`(`tenantId`, `orderId`, `scannedAt`),
    INDEX `ScanEvent_tenantId_entityType_entityId_idx`(`tenantId`, `entityType`, `entityId`),
    UNIQUE INDEX `ScanEvent_tenantId_clientEventId_key`(`tenantId`, `clientEventId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `IdempotencyRecord` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `key` VARCHAR(64) NOT NULL,
    `method` VARCHAR(8) NOT NULL,
    `path` VARCHAR(255) NOT NULL,
    `requestHash` CHAR(64) NOT NULL,
    `status` ENUM('IN_PROGRESS', 'COMPLETED') NOT NULL DEFAULT 'IN_PROGRESS',
    `responseStatus` INTEGER NULL,
    `responseBody` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completedAt` DATETIME(3) NULL,

    INDEX `IdempotencyRecord_createdAt_idx`(`createdAt`),
    UNIQUE INDEX `IdempotencyRecord_tenantId_userId_key_key`(`tenantId`, `userId`, `key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ReminderLog` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `tenantId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(40) NOT NULL,
    `entityId` VARCHAR(40) NOT NULL,
    `dueKey` VARCHAR(20) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ReminderLog_createdAt_idx`(`createdAt`),
    UNIQUE INDEX `ReminderLog_tenantId_kind_entityId_dueKey_key`(`tenantId`, `kind`, `entityId`, `dueKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `DeliveryStop_signatureAttachmentId_key` ON `DeliveryStop`(`signatureAttachmentId`);

-- CreateIndex
CREATE INDEX `User_customerId_idx` ON `User`(`customerId`);

-- AddForeignKey
ALTER TABLE `User` ADD CONSTRAINT `User_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `Customer`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryStop` ADD CONSTRAINT `DeliveryStop_signatureAttachmentId_fkey` FOREIGN KEY (`signatureAttachmentId`) REFERENCES `Attachment`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CollectionRequest` ADD CONSTRAINT `CollectionRequest_tenantId_customerId_fkey` FOREIGN KEY (`tenantId`, `customerId`) REFERENCES `Customer`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CollectionRequest` ADD CONSTRAINT `CollectionRequest_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `CustomerLocation`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CollectionRequest` ADD CONSTRAINT `CollectionRequest_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `LaundryOrder`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CollectionRequestLine` ADD CONSTRAINT `CollectionRequestLine_tenantId_requestId_fkey` FOREIGN KEY (`tenantId`, `requestId`) REFERENCES `CollectionRequest`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CollectionRequestLine` ADD CONSTRAINT `CollectionRequestLine_linenCategoryId_fkey` FOREIGN KEY (`linenCategoryId`) REFERENCES `LinenCategory`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Complaint` ADD CONSTRAINT `Complaint_tenantId_customerId_fkey` FOREIGN KEY (`tenantId`, `customerId`) REFERENCES `Customer`(`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Complaint` ADD CONSTRAINT `Complaint_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `LaundryOrder`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Complaint` ADD CONSTRAINT `Complaint_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `Invoice`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ComplaintMessage` ADD CONSTRAINT `ComplaintMessage_tenantId_complaintId_fkey` FOREIGN KEY (`tenantId`, `complaintId`) REFERENCES `Complaint`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OrderBag` ADD CONSTRAINT `OrderBag_tenantId_orderId_fkey` FOREIGN KEY (`tenantId`, `orderId`) REFERENCES `LaundryOrder`(`tenantId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

