# Empty-Target Mapping Refresh

Generated: 2026-12-23T10:22:49.014Z

Source: `TestProUpdate` (verified unchanged against the historical M1 audit and M3A category/exam fingerprint).
Target: `testpro_v2_dev` (verified to contain zero documents before initialization).

The earlier M1, M2, and M3A files remain unchanged as historical records. These refreshed mapping files replace old V2 reuse candidates with unapproved create proposals. No category, exam, subject, topic, question, pattern, test, user, attempt, result, or OTP documents are migrated by this refresh.

## Category proposals

- SSC, Railway, and State Exams are proposed as new categories.
- Their target ObjectIds will preserve the corresponding source category ObjectIds if collision-free.
- All other categories remain deferred or under manual review.

## Exam proposals

- SSC CGL, SSC CHSL, SSC MTS, Railway Group-D, BPSC TRE 4.0, and Bihar STET are proposed as new exams.
- Every new exam parent is resolved through the selected source-category mapping; the category source ObjectId is the proposed target parent ID.
- Old V2 candidate IDs for categories, exams, subjects, topics, patterns, and tests are removed from the refreshed mappings.
- All operations remain `approved: false`; the refreshed M3 plan is still dry-run only.

## Target reset and backup handling

- Target data backup status: `not_required_intentionally_reset` (not marked as verified).
- Source backup verification or a reviewer-approved source backup waiver is still required separately in the eventual M3B approval manifest.
- Source access remains read-only. Target initialization is limited to empty `categories` and `exams` collections and their declared schema indexes.
