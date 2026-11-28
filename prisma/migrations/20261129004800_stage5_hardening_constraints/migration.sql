-- Stage 5: Database-level integrity constraints and case-insensitive email uniqueness

-- 1. Enforce case-insensitive unique user emails at PostgreSQL level
CREATE UNIQUE INDEX "User_email_lower_key" ON "User"(lower("email"));

-- 2. System archive sentinel account must never store a password hash
ALTER TABLE "User"
  ADD CONSTRAINT "User_archive_no_password_chk"
  CHECK (NOT ("isSystemArchive" AND "passwordHash" IS NOT NULL));

-- 3. Officer accounts must always belong to a department
ALTER TABLE "User"
  ADD CONSTRAINT "User_officer_department_chk"
  CHECK ("role" <> 'officer'::"UserRole" OR "departmentId" IS NOT NULL);

-- 4. RTI fees and statutory deadlines must remain valid
ALTER TABLE "RtiApplication"
  ADD CONSTRAINT "RtiApplication_fee_non_negative_chk"
  CHECK ("fee" >= 0);

ALTER TABLE "RtiApplication"
  ADD CONSTRAINT "RtiApplication_due_after_created_chk"
  CHECK ("dueDate" >= "createdAt");

-- 5. Closed-status fields must remain internally consistent with status
ALTER TABLE "RtiApplication"
  ADD CONSTRAINT "RtiApplication_status_fields_chk"
  CHECK (
    (
      "status" = 'under_review'::"RtiStatus"
      AND "responseDate" IS NULL
      AND "finalResponse" IS NULL
      AND "rejectionReason" IS NULL
    )
    OR (
      "status" = 'responded'::"RtiStatus"
      AND "responseDate" IS NOT NULL
      AND "finalResponse" IS NOT NULL
      AND "rejectionReason" IS NULL
    )
    OR (
      "status" = 'rejected'::"RtiStatus"
      AND "responseDate" IS NOT NULL
      AND "rejectionReason" IS NOT NULL
    )
  );

-- 6. AI confidence and similarity score bounds + prevent self-referential matches
ALTER TABLE "AiAnalysis"
  ADD CONSTRAINT "AiAnalysis_confidence_range_chk"
  CHECK ("confidence" >= 0 AND "confidence" <= 100);

ALTER TABLE "SimilarReference"
  ADD CONSTRAINT "SimilarReference_score_range_chk"
  CHECK ("score" >= 0 AND "score" <= 100);

ALTER TABLE "SimilarReference"
  ADD CONSTRAINT "SimilarReference_rank_non_negative_chk"
  CHECK ("rank" >= 0);

ALTER TABLE "SimilarReference"
  ADD CONSTRAINT "SimilarReference_no_self_ref_chk"
  CHECK ("sourceApplicationId" <> "matchedApplicationId");

-- 7. Timeline and sequence counters must be non-negative
ALTER TABLE "TimelineEvent"
  ADD CONSTRAINT "TimelineEvent_seq_non_negative_chk"
  CHECK ("seq" >= 0);

ALTER TABLE "RtiSequence"
  ADD CONSTRAINT "RtiSequence_non_negative_chk"
  CHECK ("lastValue" >= 0);
