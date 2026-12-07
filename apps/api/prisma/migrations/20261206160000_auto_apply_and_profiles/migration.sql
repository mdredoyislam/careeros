-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "MarketTaskKind" ADD VALUE 'UPWORK_PROFILE_UPDATE';
ALTER TYPE "MarketTaskKind" ADD VALUE 'FIVERR_PROFILE_UPDATE';

-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "submitMessage" TEXT,
ADD COLUMN     "submitProof" TEXT,
ADD COLUMN     "submitState" TEXT;

-- AlterTable
ALTER TABLE "SavedSearch" ADD COLUMN     "autoRequestApproval" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "autoSubmit" BOOLEAN NOT NULL DEFAULT false;

