-- CreateEnum
CREATE TYPE "AiExampleKind" AS ENUM ('COVER_LETTER', 'POST', 'PROPOSAL');

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "aiLearn" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "aiShareForTraining" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "aiWebSearch" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "AiExample" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" "AiExampleKind" NOT NULL,
    "context" TEXT NOT NULL,
    "output" TEXT NOT NULL,
    "trainInput" TEXT,
    "trainOutput" TEXT,
    "refId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiExample_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiExample_workspaceId_kind_createdAt_idx" ON "AiExample"("workspaceId", "kind", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiExample_kind_refId_key" ON "AiExample"("kind", "refId");

-- AddForeignKey
ALTER TABLE "AiExample" ADD CONSTRAINT "AiExample_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

