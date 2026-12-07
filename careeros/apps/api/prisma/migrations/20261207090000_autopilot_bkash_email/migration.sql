-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DiscoverySource" ADD VALUE 'EMAIL_ALERTS';
ALTER TYPE "DiscoverySource" ADD VALUE 'BDJOBS';
ALTER TYPE "DiscoverySource" ADD VALUE 'LINKEDIN';
ALTER TYPE "DiscoverySource" ADD VALUE 'FACEBOOK';
ALTER TYPE "DiscoverySource" ADD VALUE 'X';

-- AlterEnum
ALTER TYPE "Platform" ADD VALUE 'EMAIL';

-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "baseScore" INTEGER;

-- AlterTable
ALTER TABLE "JobLead" ADD COLUMN     "applyEmail" TEXT;

-- AlterTable
ALTER TABLE "JobPosting" ADD COLUMN     "applyEmail" TEXT;

-- AlterTable
ALTER TABLE "SavedSearch" ADD COLUMN     "autoTailor" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "UpgradeRequest" ADD COLUMN     "amount" INTEGER,
ADD COLUMN     "payerNumber" TEXT,
ADD COLUMN     "paymentMethod" TEXT,
ADD COLUMN     "trxId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "UpgradeRequest_trxId_key" ON "UpgradeRequest"("trxId");

