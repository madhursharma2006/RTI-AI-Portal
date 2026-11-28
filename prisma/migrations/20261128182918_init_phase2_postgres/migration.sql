-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('citizen', 'officer');

-- CreateEnum
CREATE TYPE "RtiStatus" AS ENUM ('under_review', 'responded', 'rejected');

-- CreateEnum
CREATE TYPE "TimelineStatus" AS ENUM ('submitted', 'under_review', 'responded', 'rejected');

-- CreateTable
CREATE TABLE "Department" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "Department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "departmentId" TEXT,
    "passwordHash" TEXT,
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "isSystemArchive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RtiApplication" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "assignedOfficerId" TEXT,
    "departmentId" TEXT NOT NULL,
    "applicantName" TEXT NOT NULL,
    "applicantEmail" TEXT,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "bpl" BOOLEAN NOT NULL DEFAULT false,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "fee" INTEGER NOT NULL DEFAULT 10,
    "status" "RtiStatus" NOT NULL DEFAULT 'under_review',
    "draft" TEXT NOT NULL DEFAULT '',
    "finalResponse" TEXT,
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "responseDate" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RtiApplication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiAnalysis" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "suggestedDepartmentId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "summary" TEXT NOT NULL,
    "keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "confidence" INTEGER NOT NULL,
    "exemptionFlag" TEXT,
    "isValidRequest" BOOLEAN NOT NULL DEFAULT true,
    "engine" TEXT NOT NULL,

    CONSTRAINT "AiAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimelineEvent" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "status" "TimelineStatus" NOT NULL,
    "note" TEXT NOT NULL,

    CONSTRAINT "TimelineEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SimilarReference" (
    "id" TEXT NOT NULL,
    "sourceApplicationId" TEXT NOT NULL,
    "matchedApplicationId" TEXT NOT NULL,
    "matchedSubject" TEXT NOT NULL,
    "matchedDepartmentId" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "rank" INTEGER NOT NULL,

    CONSTRAINT "SimilarReference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RtiSequence" (
    "year" INTEGER NOT NULL,
    "lastValue" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "RtiSequence_pkey" PRIMARY KEY ("year")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_departmentId_idx" ON "User"("departmentId");

-- CreateIndex
CREATE INDEX "RtiApplication_userId_createdAt_idx" ON "RtiApplication"("userId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "RtiApplication_departmentId_status_createdAt_idx" ON "RtiApplication"("departmentId", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "RtiApplication_status_responseDate_idx" ON "RtiApplication"("status", "responseDate" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "AiAnalysis_applicationId_key" ON "AiAnalysis"("applicationId");

-- CreateIndex
CREATE INDEX "TimelineEvent_applicationId_at_seq_idx" ON "TimelineEvent"("applicationId", "at", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "TimelineEvent_applicationId_seq_key" ON "TimelineEvent"("applicationId", "seq");

-- CreateIndex
CREATE INDEX "SimilarReference_sourceApplicationId_rank_idx" ON "SimilarReference"("sourceApplicationId", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "SimilarReference_sourceApplicationId_matchedApplicationId_key" ON "SimilarReference"("sourceApplicationId", "matchedApplicationId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RtiApplication" ADD CONSTRAINT "RtiApplication_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RtiApplication" ADD CONSTRAINT "RtiApplication_assignedOfficerId_fkey" FOREIGN KEY ("assignedOfficerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RtiApplication" ADD CONSTRAINT "RtiApplication_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiAnalysis" ADD CONSTRAINT "AiAnalysis_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "RtiApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiAnalysis" ADD CONSTRAINT "AiAnalysis_suggestedDepartmentId_fkey" FOREIGN KEY ("suggestedDepartmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimelineEvent" ADD CONSTRAINT "TimelineEvent_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "RtiApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SimilarReference" ADD CONSTRAINT "SimilarReference_sourceApplicationId_fkey" FOREIGN KEY ("sourceApplicationId") REFERENCES "RtiApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SimilarReference" ADD CONSTRAINT "SimilarReference_matchedApplicationId_fkey" FOREIGN KEY ("matchedApplicationId") REFERENCES "RtiApplication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
