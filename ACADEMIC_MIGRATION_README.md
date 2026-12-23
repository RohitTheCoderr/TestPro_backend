# TestPro — remaining academic migration (M4–M8)

Language update: install this small patch after the original academic migration patch. Replace only the four enclosed migration files, then rerun tests and dry-run. The old plan hash must not be used. This is an add-on for the exact backend ZIP you supplied, not a replacement for your project. Extract the patch ZIP into `D:\\TestPro_Project\\TestPro_backend` so the new files merge into your existing `scripts/` and `migration/` folders. It does not replace any original model, route, controller, migration script or M1–M3 report.

## Preconditions

- The M3 apply has already succeeded: 3 categories and 6 exams are present.
- Leave `TestProUpdate` intact. `AUDIT_MONGO_URI` must be read-only on both databases; `MIGRATION_TARGET_URI` must be target-only write access. The existing verified M3 connection guards are reused. No fallback to `MONGO_URI`.
- Keep the existing `.env` private and unchanged.
- Before apply, stop the backend and any other processes that write to `testpro_v2_dev`. Do not drop a database again.
- A source backup remains recommended for disaster recovery. The apply command requires explicit no-backup acknowledgement if you choose to proceed without one; it does not claim backups exist. It performs inserts only, with a transaction per batch of <=100 documents. Partial completion is possible if a later batch fails. Re-plan and rerun instead of deleting anything.

## 1. Run the local tests

From the existing backend directory in PowerShell:

```powershell
node --test scripts/academicMigration.test.js scripts/academicMigrationSchema.test.js
```

The first suite uses your real M1/M2 mapping metadata but deliberately synthetic question text. 15 pure-JS tests passed after the language rule update. The actual model-hook suite must be rerun locally. The second suite exercises the actual Mongoose schema validation hooks (requires the project's installed dependencies). It could not be executed in the development workspace because mongoose was not installed and the npm cache was unavailable. Do not apply if this local test fails.

## 2. Read-only dry-run against real Atlas data

```powershell
node --env-file=.env scripts/migrateAcademicData.js
```

This reads actual source questions, validates every candidate using the real V2 models, and writes local reports only:

- `migration/reports/academic-migration-plan.json` — plan hash, counts, all 2,948 legacy question-occurrence mappings, all 107 section-group mappings and 56 test decisions.
- `migration/reports/academic-migration-result.json` — execution state, counts and source/target checks.
- `migration/reports/academic-migration-result.md` — concise review.

No credentials, private users or question/answer text are included in these reports. Dry-run planned counts are not actual inserted counts. A synthetic coverage test is not a live database result.

## 3. Apply the approved plan

Only after locally passing both tests, reviewing the dry-run and stopping other target writers:

```powershell
$hash = (Get-Content migration/reports/academic-migration-plan.json -Raw | ConvertFrom-Json).planSha256
node --env-file=.env scripts/migrateAcademicData.js --apply "--approve-plan=$hash" --quiesced --ack-no-backup
```

This re-plans using current source and target snapshots; the hash must match exactly. It verifies target-writer permissions, required indexes, and transaction support, then commits eligible records in dependency order: subjects → topics → questions → exam patterns → tests. The source academic snapshot is rechecked, and each stage's target snapshot is verified. It never updates or deletes a source or target document. Before apply, collection/index creation is limited to the target and uses the current declared model indexes, with no index drops.

If the plan hash changes, or the executor stops after partial application, re-run the default dry-run and review the new plan; already imported matching records are recognized. Do not blindly retry an old hash. Keep the result report for review.

## What is deliberately pending?

- Updated language rule: primary stem script/grammar determines the single en/hi draft variant, even when options/explanation or technical terms use the other language. Clear Hindi such as "CPU का मुख्य कार्य क्या है?" is hi only. Numeric/symbol-only, bare mathematical expressions with variables, or textless stems are deliberately pending (not deleted), even when explanations contain text. Any test containing a pending question is held rather than changing the original paper. Uncertain mixed text and parallel bilingual sentences remain pending; no translation is generated. This is a heuristic, not verified language detection.
- Subject/topic grouping follows M2 proposed labels; topic assignments are group-level candidates, not independently checked per question.
- Two broken test exam references match the legacy CGL exam's embedded `examDetails._id`, a strong candidate but not automatically assigned.
- Five invalid answer indexes are carried as drafts with null answer key where schema permits; they cannot be published until reviewed.
- The subject labels “Primary question” and “Computer Based Question” are ambiguous and need a reviewed subject assignment, not a guessing rule.
- MTS and Railway Group-D tests have legacy type practice and unresolved V2 government-test type; reviewer can select mock or sectional as applicable.
- Paid zero-price tests and nonzero prices without a verified unit remain pending. The PYQ test missing metadata remains pending.
- Exact fingerprint matches reuse a canonical question only when full content, options and order, correct key, explanation, scope, media, and other fields match. Conflicting fingerprints and repeated canonical IDs in one test remain pending. The ledger preserves each source occurrence.
- A test is created only with **all original questions**, valid reference IDs and supported settings. Draft patterns reflect the legacy application behavior (overall duration in minutes converted to seconds; legacy displayed scoring +1 per correct and examDetails.negativeMark deduction or zero fallback). This is not a claim about official real-world exam rules. Existing exam metadata for CGL/CHSL appears to contain MTS text; review marking and timing before publication.
- The controller requires published questions and published government patterns, topic eligibility, and section languages. Mixed-language sections may not meet those constraints; all new questions, patterns and tests are intentionally drafts. Review them, fix data via existing admin APIs, then explicitly publish. If a question revision changes, refresh that test's pinned question revision before publishing.
- Users, legacy attempts/results, OTP, previously deferred 10 categories and 8 exam records are outside this academic import. The old six practice "Exam" containers are represented through subjects/topics.

## Optional reviewed overrides

Copy `migration/academic-options.example.json` to `migration/academic-options.json`, then fill ONLY decisions you have verified. Empty objects are safe. `priceUnit` may be `"rupees"` or `"paise"`, but leave null until verified. A test-specific `pricePaise` or `accessType` override must represent the intended policy, not invented pricing.

For a question language decision use full legacy testID:embeddedSubjectID:questionID from the ledger. For a subject decision use testID:embeddedSubjectID. For a test decision use its legacy testID. For example, after verifying the CGL relationship:

```json
{
  "priceUnit": null,
  "languageOverrides": {},
  "subjectOverrides": {},
  "testOverrides": {
    "699434ab7fd5c8566d74fe55": {
      "sourceExamID": "69942f151b4a6b26c8769158"
    },
    "6994348c7fd5c8566d74fe26": {
      "sourceExamID": "69942f151b4a6b26c8769158"
    }
  }
}
```

A subject override uses `{"name":"Computer Science","slug":"computer-science"}` (only after checking the embedded group). Optional topic fields: topicName and topicSlug. A test override can contain sourceExamID, testType, accessType, pricePaise, pyqDetails, or marking (correctMarks and negativeMarks). No options override a stored question's answer or rewrite already migrated records.

When using a reviewed options file, use the SAME options argument for both commands:

```powershell
node --env-file=.env scripts/migrateAcademicData.js --options=migration/academic-options.json
$hash = (Get-Content migration/reports/academic-migration-plan.json -Raw | ConvertFrom-Json).planSha256
node --env-file=.env scripts/migrateAcademicData.js --options=migration/academic-options.json --apply "--approve-plan=$hash" --quiesced --ack-no-backup
```

Always review the freshly generated plan before applying. Existing records whose semantics differ from a new override are flagged, never overwritten. If a pending decision requires changing a previously imported draft, use the existing admin edit APIs intentionally, not the insert-only migration.

## Verification limits

Pure-JS test results after language update: 15 passed, zero failed, including deterministic plan hash, simulated idempotent rerun, duplicate prevention, invalid answers, exact actual mapping coverage, and M3 parent guards. The previous all-English synthetic fixture counts (not Atlas): 16 subjects, 20 topics, 2,539 questions, 7 patterns, 38 tests. The true counts depend on actual question text, script heuristics, duplicate conflicts, pricing, missing details, and Mongoose validation. No live Atlas connection or write was performed while creating this patch. Run the actual model-hook test and dry-run locally before applying.
