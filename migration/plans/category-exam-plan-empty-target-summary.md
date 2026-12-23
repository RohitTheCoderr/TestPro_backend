# Phase M3A Category and Exam Migration Dry-Run

- Source: `TestProUpdate`
- Target: `testpro_v2_dev`
- Generated: `2026-12-23T10:22:55.399Z`
- Source and target were read through separate connections using `AUDIT_MONGO_URI`.
- Database writes: none; application `connectDB()` and `MONGO_URI` fallback were not used.
- Approval: every operation remains unapproved.

## Proposed operations

| Entity | Create | Reuse | Deferred |
| --- | ---: | ---: | ---: |
| Categories | 3 | 0 | 10 |
| Exams | 6 | 0 | 8 |

- Actual source counts: 13 categories, 14 exams.
- Actual target counts: 0 categories, 0 exam records.
- Projected target counts after all proposed creates: 3 categories, 6 exams.
- Operations with identity/schema conflicts: 0. Conflicts and selection issues reported: 0.

## Category decisions

- SSC: candidate reuse of the current V2 SSC category after actual ID/name/slug verification.
- INDIAN RAILWAY: candidate reuse of current V2 Railway, conditional on explicit identity confirmation.
- State Exams: candidate create with slug `state-exams`; proposed `_id` preserves the legacy category ID only if collision-free.
- All other source categories are deferred with their source IDs and supported fields retained.

## Exam decisions

- CGL: candidate reuse of existing SSC CGL after verifying its actual parent category is the resolved SSC target.
- CHSL and MTS: candidate creates under the resolved SSC target category.
- Railway Group-D: candidate create under the resolved Railway category, conditional on category identity approval.
- BPSC TRE 4.0 and Bihar STET: candidate creates under the planned State Exams category.
- Every exam category reference is resolved from the source exam's `categoryID` through the category mapping. Source and target category IDs are not assumed equal.
- Exams without tests and practice-subject containers are deferred, not migrated as government exams.

## Field transformations and validation

- Supported source fields are retained in each operation's `sourceDocument`; proposed create documents retain schema-supported category/exam details, localized values, media references, status/display values, and valid timestamps.
- New slugs are canonicalized and checked against actual target records in the applicable uniqueness scope.
- New `_id` values propose the exact legacy ObjectId only when no target ID collision exists. Existing target documents are never overwritten.
- Exam `categoryID` is transformed using the selected source-category-to-target-category mapping; the plan records that mapping key on each exam operation.
- Mongoose schema validation is local and does not issue database operations. Unsupported source fields and invalid timestamps are reported rather than silently copied or fabricated.

## State fingerprints

- Source: `82be42445cde97283ee103903af44941e0f00779f3cc0eb4668d9a52db49434a` (13 categories, 14 exams).
- Target: `7e27fd24b03feebf3e1dcf8fdecfa279f1900234b7935b9b89ab049a33b32c29` (0 categories, 0 exam records).
- Recompute both fingerprints before any future apply phase; a mismatch means the plan is stale.

## Later-phase blockers

- 7 blocker entries remain referenced from `migration/mapping/migration-blockers.json`.
- Question, language, pricing, PYQ, and broken-test-reference blockers are carried forward and do not gate unrelated category/exam planning.

## Approval and execution

This file is a dry-run plan only. No apply command is provided. Review all identity, parent-reference, slug, and schema conflicts; explicitly approve operations before designing a later execution phase.
