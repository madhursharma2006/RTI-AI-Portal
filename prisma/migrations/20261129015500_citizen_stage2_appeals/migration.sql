-- CreateEnum
CREATE TYPE "AppealStatus" AS ENUM ('submitted', 'under_review', 'hearing_scheduled', 'disposed', 'rejected');

-- CreateTable
CREATE TABLE "FirstAppeal" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "grounds" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "reliefSought" TEXT NOT NULL,
    "status" "AppealStatus" NOT NULL DEFAULT 'submitted',
    "orderDecision" TEXT,
    "orderDate" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FirstAppeal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppealTimelineEvent" (
    "id" TEXT NOT NULL,
    "appealId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "status" "AppealStatus" NOT NULL,
    "note" TEXT NOT NULL,

    CONSTRAINT "AppealTimelineEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FirstAppeal_applicationId_key" ON "FirstAppeal"("applicationId");

-- CreateIndex
CREATE INDEX "FirstAppeal_userId_createdAt_idx" ON "FirstAppeal"("userId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "FirstAppeal_status_idx" ON "FirstAppeal"("status");

-- CreateIndex
CREATE INDEX "AppealTimelineEvent_appealId_at_seq_idx" ON "AppealTimelineEvent"("appealId", "at", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "AppealTimelineEvent_appealId_seq_key" ON "AppealTimelineEvent"("appealId", "seq");

-- AddForeignKey
ALTER TABLE "FirstAppeal" ADD CONSTRAINT "FirstAppeal_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "RtiApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FirstAppeal" ADD CONSTRAINT "FirstAppeal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppealTimelineEvent" ADD CONSTRAINT "AppealTimelineEvent_appealId_fkey" FOREIGN KEY ("appealId") REFERENCES "FirstAppeal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
