-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DiscoverySource" ADD VALUE 'ASHBY';
ALTER TYPE "DiscoverySource" ADD VALUE 'WORKABLE';
ALTER TYPE "DiscoverySource" ADD VALUE 'JOBICY';
ALTER TYPE "DiscoverySource" ADD VALUE 'HIMALAYAS';
ALTER TYPE "DiscoverySource" ADD VALUE 'REMOTEOK';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "OAuthProvider" ADD VALUE 'X';
ALTER TYPE "OAuthProvider" ADD VALUE 'FACEBOOK';

