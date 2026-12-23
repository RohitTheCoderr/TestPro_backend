# V1-to-V2 Migration Reference

**Project:** TestPro Backend  
**Prepared from:** source inspection of `TestPro_backend` only  
**Source database:** `TestProUpdate` (as supplied in the task)  
**Target database:** `testpro_v2_dev` (as supplied in the task)  
**Application database setting:** `process.env.DB_NAME`; no setting was changed.  
**Database access:** none. No live database was contacted, queried, or changed.

> This reference describes source-code facts and illustrates potential conversion shapes. No sample below was retrieved from either database. In particular, actual legacy records, field prevalence, data quality, slug collisions, test titles, media values, and attempt histories remain unverified.

## 1. Project structure

Project-owned files inspected (dependency tree, Git metadata, and `.env` excluded):

```text
TestPro_backend/
|-- config/
|   |-- cloudinaryConfig.js
|   `-- db.js
|-- controllers/
|   |-- authController/index.js
|   |-- questionController/
|   |   |-- categorycontroller.js
|   |   |-- examcontroller.js
|   |   |-- examDetailsController.js
|   |   `-- testController.js
|   `-- v2/
|       |-- attemptController.js
|       |-- attemptController.test.js
|       |-- attemptResultController.test.js
|       |-- examPatternController.js
|       |-- questionController.js
|       |-- subjectTopicController.js
|       `-- testController.js
|-- library/
|   |-- bcrypt/index.js
|   |-- emailOTP/index.js
|   |-- jwt/index.js
|   |-- otpLess/index.js
|   `-- questionFingerprint/index.js
|-- middleware/
|   |-- jwtmiddleware/index.js
|   `-- otpmiddleware/index.js
|-- models/
|   |-- common/mediaSchema.js
|   |-- examModel/
|   |   |-- categorymodel.js
|   |   |-- ExamDetails.js
|   |   |-- Exammodel.js
|   |   `-- textModel.js
|   |-- v2/
|   |   |-- Attempt.js
|   |   |-- ExamPattern.js
|   |   |-- Question.js
|   |   |-- Question.test.js
|   |   |-- Subject.js
|   |   |-- Test.js
|   |   `-- Topic.js
|   |-- AttemptSchema.js
|   |-- otpModel.js
|   `-- User.js
|-- routes/
|   |-- adminRoute/index.js
|   |-- examRoute/
|   |   |-- categoryRoutes/index.js
|   |   `-- examRoute/index.js
|   |-- userRoute/
|   |   |-- authRoutes/index.js
|   |   |-- packageRoutes/index.js
|   |   |-- paymentRoutes/index.js
|   |   |-- resultRoutes/index.js
|   |   `-- testRoutes/index.js
|   |-- v2/
|   |   |-- attemptRoutes.js
|   |   |-- subjectRoutes.js
|   |   `-- testRoutes.js
|   `-- mainRoute.js
|-- scripts/
|   |-- applyQuestionFingerprintMigration.js
|   `-- backfillQuestionFingerprints.js
|-- services/v2/
|   |-- autoSubmitPolicyV2.js
|   |-- autoSubmitPolicyV2.test.js
|   |-- buildAttemptResultDetailV2.js
|   |-- calculateAttemptResultV2.js
|   |-- calculateAttemptResultV2.test.js
|   |-- finalizeAttemptV2.js
|   |-- finalizeAttemptV2.test.js
|   `-- timingGroupTransition.js
|-- .gitignore
|-- package.json
|-- package-lock.json
|-- README.md
|-- server.js
`-- V2_SCHEMA_AND_METHODS.md
```

No separate `helpers/` or `validators/` directory exists in this inventory. Shared validation/helper logic is colocated in controllers and services; the explicitly reusable fingerprint implementation is in `library/questionFingerprint/index.js`. Database setup is in `config/db.js`. Existing schema/API notes are in `V2_SCHEMA_AND_METHODS.md`.

## 2. Source-of-truth boundaries

- The schema source files are reproduced verbatim in Appendix A, rather than inferred from documentation.
- Mongoose model names and default collection naming are distinguished from explicit collection names. Explicit V2 collection names are `exam_patterns`, `questions_v2`, `tests_v2`, and `attempts_v2`; `Subject` and `Topic` use Mongoose's default pluralization (normally `subjects`, `topics`). This document does not inspect the actual database collections.
- The legacy `Category` and `Exam` models have already been extended with V2-oriented fields. `Exam` also retains `examDetails` as a compatibility subdocument. Do not treat the full current source as a historical snapshot of what an older deployed V1 database necessarily contains.
- Schema declarations do not prove that every record was written through Mongoose validation. Existing collection contents may be incomplete or inconsistent.

## 3. Legacy V1 schemas and organization

The legacy test model in `models/examModel/textModel.js` embeds each subject and each question inside the `Test` document. A subject has a required `name` and an array of questions; it has no first-class Subject or Topic reference. A question stores `question` text, string `options`, numeric `answer` (correct option's zero-based array index by convention/comment), optional `details`, optional image URL string, and `isImage`. The legacy schema does not declare image subdocuments, multilingual alternatives, question revision, language, topic, per-question PYQ occurrence, fingerprint, or duplicate linkage.

The legacy Test stores `examID`, `title`, required `test_type` string (no enum), `type` (`free` or `paid`), `duration` (default 60, comment says minutes), `price` (default 0, unit not specified in schema), embedded subjects, status, timestamps, and a `testID` JSON transform. Legacy attempts refer to the embedded subject ID and embedded question ID, and store a numeric selected option index. The OTP model has email, mailOtp, expiresAt and a TTL index.

The current `Category` and `Exam` files define the present schema, including newer fields and output transforms. V1 data may lack those newer fields; defaults/requiredness in the current schema do not mean old records were backfilled.

### Subject/topic organization implications

For government mock and PYQ tests, an old subject is structurally only a named embedded grouping inside one test. No topic-level organization is expressible in that schema. A subject label such as “General Knowledge” is not equivalent to a V2 Subject ID without an explicit resolution/mapping policy.

The supplied Computer Science examples (e.g. “DBMS Test”, “SQL Commands Test”, “Normalization Test”, “Python Loops Test”, “Java OOP Test”) are illustrative prompts only, not asserted database records. A V1 test could encode subject/topic meaning in its `title` and still have only embedded subject names and questions. V2 can represent independent subject practice through `TestV2.subjectID`, optional `topicID`, and question-bearing sections; questions themselves have `subjectID` and optional `topicID`. Government exam sections are instead aligned to an `ExamPattern` section and its `subjectID`. A title alone cannot reliably determine subject/topic IDs; human-reviewed classification is needed.

## 4. V2 models, collections and behavior

| Model/source file | Collection | Purpose / notable behavior |
|---|---|---|
| `models/v2/Subject.js` | Default Mongoose collection (`subjects`) | Unique slug; localized names/descriptions, media, display ordering and active/featured flags. |
| `models/v2/Topic.js` | Default Mongoose collection (`topics`) | Required Subject ref, optional parent, immutable ancestry snapshot, subject-scoped unique slug. |
| `models/v2/ExamPattern.js` | `exam_patterns` | Versioned exam sections, marking, languages, rules, overall/grouped timing; validates cross-field consistency and exposes totals as virtuals. |
| `models/v2/Question.js` | `questions_v2` | Language-keyed content and media; keyed options; correct option key; topic/exam/source/PYQ metadata; revisions, fingerprints and legacy reference. |
| `models/v2/Test.js` | `tests_v2` | Mock/PYQ/sectional/practice; question references and pinned revisions; pattern or subject/topic references; time/marking/access/PYQ settings. |
| `models/v2/Attempt.js` | `attempts_v2` | Immutable test/question snapshots, response state, timer state, final results and one-active-attempt index. |

`models/common/mediaSchema.js` is shared: `{url: String (required, trimmed), publicID: String (default null), altText: String (default "")}`, with `_id: false`.

### Key schema invariants

- V2 Question languages are `en`/`hi`. Each declared language requires question content and at least two options; question, option, and optional explanation content must contain text and/or a valid media URL. Option keys must be unique within a language; bilingual option key sets must match. Published questions require a valid correct option key. The answer key is `select: false`. A question image may be common or language-specific. A V2 `pre("validate")` hook checks these constraints, checks PYQ occurrence uniqueness, and generates fingerprints. Duplicate records must be archived, cannot link to themselves, and have fingerprints cleared.
- `revision` defaults to 1; V2 question updates in `controllers/v2/questionController.js` increment revisions for content changes. Published tests must pin question revisions. The test/attempt design therefore preserves either a reference plus revision (test) or a private content snapshot (attempt); migration must not silently rewrite history.
- ExamPattern sections have a Subject ref, unique key at pattern level, question count and marking. Timing is either overall duration seconds or grouped timing with complete, unique section assignment. `pre("validate")` checks languages, unique section/group keys, valid assignments, and mode-specific constraints. Virtuals calculate total questions, marks and duration.
- Test `pre("validate")` differentiates `practice` from government test types, validates reference shape, languages, PYQ-only metadata, free/paid price, unique section/question ordering and IDs, and revision pinning for published tests. V2 price is explicitly `pricePaise`; legacy `price` is unit-ambiguous.
- Attempt stores an immutable private `testSnapshot` (`select: false`), status/timing/responses/result. JSON transformation removes internal `_id`/`__v` and `testSnapshot`. Indexes include one active attempt per `(userId,testID)` using a partial unique filter on `status: "in_progress"`.
- `legacyReference` identifies one source test/embedded subject/embedded question triplet. Its unique partial index prevents multiple V2 questions from claiming the same complete legacy triplet. `legacyTestID` similarly has a partial unique index on V2 tests.

## 5. Migration support present in source

### Existing code is not a V1-to-V2 converter

No source file found implements extraction of V1 embedded test questions into V2 Questions, generates Subject/Topic assignments, assembles ExamPatterns, constructs V2 tests, or converts V1 Attempt histories to V2. Existing migration-named scripts are a V2 question fingerprint/duplicate maintenance utility:

1. `scripts/backfillQuestionFingerprints.js` connects to the configured database and scans `questions_v2`, grouping records by language fingerprint and reporting invalid records, already-linked duplicates and duplicate groups. It does not write records, but it does connect/read if executed.
2. `scripts/applyQuestionFingerprintMigration.js` is a write-capable script for the development target. It requires `--db=testpro_v2_dev`, checks the same `DB_NAME`, requires `MONGO_URI`, disables automatic indexing/collection creation, requires exactly 11 V2 questions, compares documents against a hand-reviewed duplicate map, refuses unresolved duplicate fingerprints or changed records, and applies fingerprint updates/duplicate archival in a transaction only with `--apply`. It increments `__v`, uses optimistic filters and does not permanently delete questions. It is not safe or intended as a V1 import script.
3. `library/questionFingerprint/index.js` normalizes text as Unicode NFC, trim, lowercase and whitespace collapse; media comparison uses `publicID`, falling back to URL. It SHA-256 hashes stable JSON containing Subject ID, language, question type, normalized text, common/language-specific question image identity and sorted normalized option content. It does not include correct answer or explanation in fingerprint input.
4. `models/v2/Question.js` also generates fingerprints during Mongoose document validation and contains `legacyReference`, duplicate validation and indexes.

Appendix B contains the complete source of both scripts, fingerprint helper, and database connection utility. The code is included for review only; it has not been run.

### Connection behavior / cross-database design

`config/db.js` calls `mongoose.connect(process.env.MONGO_URI, {dbName: process.env.DB_NAME})`, then `userModel.syncIndexes()`. It does not switch databases, create a second connection, or provide a migration utility. `server.js` loads dotenv and calls `connectDB()`; it starts the app independently. Changing `DB_NAME` for a migration would change the application's configured database and is explicitly not part of this task.

A future controlled migration should use a separate, explicitly named Mongoose `Connection` for each database (`mongoose.createConnection` with the same URI and separate `dbName` options, or separately scoped `Connection.useDb` where suitable). Bind each model to its connection; avoid reusing default-connection models on the other database. Make source reads read-only, scope every write to target, disable automatic index creation where appropriate, validate the target name allowlist before any writes, make batches restartable/idempotent, use transactions only if cluster deployment supports them, and emit a dry-run reconciliation report before approval. Do not call `syncIndexes()` against an unreviewed migration database. This is design guidance, not an implemented helper.

## 6. Existing V2 APIs and implementation status

V2 subject/topic APIs are registered at `/api/subjects` (public) and `/api/admin/subjects`, `/api/admin/topics` (admin middleware). Admin routes also expose question, exam-pattern and V2 test management via `/api/admin/...`. Student test and attempt APIs are registered under `/api/v2/tests` and `/api/v2/attempts`, with JWT protection on starting a test and all attempt routes. Exact registration is in `routes/mainRoute.js`, `routes/adminRoute/index.js`, `routes/v2/*.js`.

Implemented source-level V2 capabilities:

- Subjects/topics: create/list/update, status/featured filtering, parent hierarchy, public listing, and Cloudinary logo/cover image updates.
- Questions: admin create/bulk create/list/get/update/publish/archive/media operations. The model supports multilingual content, question/options/explanation images, exam and PYQ references, revision, fingerprints and duplicate linkage. The question API is admin-only in registered routes.
- Exam patterns: create/list/get/update/publish/archive/create-version admin operations. No public V2 exam-pattern route is registered.
- Tests: admin create, list/get/update section question selections, auto-select eligible questions, publish/archive; public list/instructions; authenticated start. Types include mock, pyq, sectional, practice. Paid access/payment enforcement is not evidenced in these V2 handlers.
- Attempts: start/resume, view, timing-group transition, save/clear answers, visit, mark/unmark for review, language switch, manual submit, results list and result detail. Services cover auto-submit policy, timing group reconciliation, finalization, result calculation and result detail. The model records submitted/abandoned states, but no abandonment endpoint was found. Manual submission and timeout-related finalization are present in current source (the older `V2_SCHEMA_AND_METHODS.md` says submit is not implemented; that statement is stale relative to current routes/controllers).
- Existing V2 tests cover several question, attempt, finalization, timing, auto-submit and result behaviors. `package.json` does not define a runnable test script; `"test"` is the placeholder `echo "Error: no test specified" && exit 1`.

Not implemented in the inspected source: end-to-end V1-to-V2 migration; source-to-target mapping manifest; legacy category/exam ID collision resolution; embedded subject/topic classification; conversion/review of PYQ metadata; legacy attempts/history compatibility conversion; dry-run/import/rollback tooling for V1; and a runbook verifying real source/target record counts. Payment and access enforcement for paid V2 tests are also not complete according to source guide.

## 7. Illustrative legacy JSON

All examples in this section and section 8 are **generated illustrative examples**, shaped to the currently inspected schema. They are not database extracts and are not statements about actual records. Values shown are examples only. IDs are fictional ObjectId-shaped strings.

### Legacy Category

```json
{
  "_id": "65a000000000000000000001",
  "name": "Government Exams",
  "slug": "government-exams",
  "categoryDetails": {
    "details": "Exam category overview",
    "otherdetails": "Additional notes"
  },
  "status": true
}
```

### Legacy Exam (using current Exam model fields)

```json
{
  "_id": "65a000000000000000000002",
  "categoryID": "65a000000000000000000001",
  "name": "Example Civil Service Exam",
  "slug": "example-civil-service",
  "localizedName": { "en": "Civil Service", "hi": "..." },
  "fullName": { "en": "Example Civil Service Examination", "hi": "..." },
  "description": { "en": "Illustrative description", "hi": "..." },
  "officialWebsite": null,
  "displayOrder": 0,
  "isFeatured": false,
  "examDetails": {
    "details": [],
    "negativeMark": 0.25,
    "permark": 2,
    "totalQuestion": 100,
    "totalmarks": 200,
    "otherdetails": "Illustrative legacy exam details"
  },
  "status": true
}
```

### Legacy Government Mock Test

```json
{
  "_id": "65a000000000000000000010",
  "examID": "65a000000000000000000002",
  "title": "Mock Test 1",
  "test_type": "mock",
  "type": "free",
  "duration": 120,
  "price": 0,
  "subjects": [
    {
      "_id": "65a000000000000000000011",
      "name": "General Studies",
      "questions": [
        {
          "_id": "65a000000000000000000012",
          "question": "Illustrative question?",
          "options": ["Choice A", "Choice B", "Choice C", "Choice D"],
          "answer": 1,
          "details": "Illustrative explanation",
          "image": null,
          "isImage": false
        }
      ]
    }
  ],
  "status": true
}
```

### Legacy PYQ Test

```json
{
  "_id": "65a000000000000000000020",
  "examID": "65a000000000000000000002",
  "title": "Previous Year Paper",
  "test_type": "previous year",
  "type": "paid",
  "duration": 90,
  "price": 99,
  "subjects": [
    {
      "name": "General Studies",
      "questions": [
        {
          "question": "Illustrative past-paper question?",
          "options": ["A", "B", "C", "D"],
          "answer": 0,
          "details": "Illustrative explanation",
          "image": null,
          "isImage": false
        }
      ]
    }
  ],
  "status": true
}
```

The example's `test_type` value is not prescribed by the schema; V1 accepts any required string. The actual values and whether they identify PYQ/year/stage/shift must be inspected before mapping.

### Legacy Computer Science subject-based test

```json
{
  "_id": "65a000000000000000000030",
  "examID": "65a000000000000000000002",
  "title": "DBMS Test",
  "test_type": "practice",
  "type": "free",
  "duration": 30,
  "price": 0,
  "subjects": [
    {
      "name": "Database Management Systems",
      "questions": [
        {
          "question": "Illustrative DBMS question?",
          "options": ["A", "B", "C", "D"],
          "answer": 2,
          "details": "Illustrative explanation",
          "image": null,
          "isImage": false
        }
      ]
    }
  ],
  "status": true
}
```

### Legacy topic-based test (topic signaled only by title)

```json
{
  "_id": "65a000000000000000000040",
  "examID": "65a000000000000000000002",
  "title": "SQL Commands Test",
  "test_type": "practice",
  "type": "free",
  "duration": 20,
  "price": 0,
  "subjects": [
    {
      "name": "Database Management Systems",
      "questions": [
        {
          "question": "Illustrative SQL question?",
          "options": ["A", "B", "C", "D"],
          "answer": 3,
          "details": "Illustrative explanation",
          "image": null,
          "isImage": false
        }
      ]
    }
  ],
  "status": true
}
```

This shape demonstrates only what the schema can hold. The example title does not guarantee a corresponding topic record or prove every question belongs to that topic.

### Legacy image question

```json
{
  "_id": "65a000000000000000000050",
  "question": "Identify the illustrated item.",
  "options": ["A", "B", "C", "D"],
  "answer": 0,
  "details": "Illustrative explanation",
  "image": "https://example.invalid/question.png",
  "isImage": true
}
```

### Legacy Attempt

```json
{
  "_id": "65a000000000000000000060",
  "userId": "65a000000000000000000061",
  "testID": "65a000000000000000000010",
  "answers": [
    {
      "subjectId": "65a000000000000000000011",
      "questionId": "65a000000000000000000012",
      "selectedOptionIndex": 1
    }
  ],
  "score": 2,
  "submittedAt": "2025-01-02T03:04:05.000Z"
}
```

## 8. Illustrative V2-compatible JSON

These are schema-oriented examples, not ready-to-insert migration payloads. Required related Subject, Topic, Exam, Pattern, Question and User records would need to exist. Mongoose-generated fields/timestamps are omitted where not essential.

### V2 Subject and Topic

```json
{
  "_id": "66a000000000000000000001",
  "name": "Database Management Systems",
  "slug": "database-management-systems",
  "localizedName": { "en": "Database Management Systems", "hi": "" },
  "description": { "en": "", "hi": "" },
  "media": { "logo": null, "coverImage": null },
  "displayOrder": 0,
  "isFeatured": false,
  "status": true
}
```

```json
{
  "_id": "66a000000000000000000002",
  "subjectID": "66a000000000000000000001",
  "parentTopicID": null,
  "ancestorIDs": [],
  "name": "SQL Commands",
  "slug": "sql-commands",
  "localizedName": { "en": "SQL Commands", "hi": "" },
  "description": { "en": "", "hi": "" },
  "media": { "logo": null, "coverImage": null },
  "displayOrder": 0,
  "isFeatured": false,
  "status": true
}
```

### V2 Question with legacy provenance

```json
{
  "_id": "66a000000000000000000010",
  "subjectID": "66a000000000000000000001",
  "topicID": "66a000000000000000000002",
  "tags": [],
  "availableLanguages": ["en"],
  "questionImage": null,
  "content": {
    "en": {
      "question": { "text": "Illustrative SQL question?", "image": null },
      "options": [
        { "key": "A", "content": { "text": "Choice A", "image": null } },
        { "key": "B", "content": { "text": "Choice B", "image": null } },
        { "key": "C", "content": { "text": "Choice C", "image": null } },
        { "key": "D", "content": { "text": "Choice D", "image": null } }
      ],
      "explanation": { "text": "Illustrative explanation", "image": null }
    }
  },
  "questionType": "single_choice",
  "correctOptionKey": "C",
  "difficulty": "unspecified",
  "examIDs": ["65a000000000000000000002"],
  "previousYearReferences": [],
  "legacyReference": {
    "testID": "65a000000000000000000040",
    "subjectID": "65a000000000000000000041",
    "questionID": "65a000000000000000000042"
  },
  "status": "draft",
  "revision": 1,
  "schemaVersion": 2
}
```

The target question must have a matching language content for every `availableLanguages` member. Actual language cannot be inferred merely from text encoding. A migrated question should remain `draft` pending validation/review; publishing invokes stricter requirements.

### V2 ExamPattern (illustrative, simple overall timing)

```json
{
  "examID": "65a000000000000000000002",
  "name": "Illustrative standard pattern",
  "slug": "illustrative-standard",
  "localizedName": { "en": "Standard pattern", "hi": "" },
  "stage": "",
  "version": 1,
  "basedOnPatternID": null,
  "availableLanguages": ["en"],
  "defaultLanguage": "en",
  "sections": [
    {
      "key": "general-studies",
      "subjectID": "66a000000000000000000020",
      "name": "General Studies",
      "localizedName": { "en": "General Studies", "hi": "" },
      "totalQuestions": 1,
      "marking": { "correctMarks": 2, "negativeMarks": 0.5, "unattemptedMarks": 0 },
      "availableLanguages": ["en"]
    }
  ],
  "timing": {
    "mode": "overall",
    "durationSeconds": 7200,
    "groups": [],
    "allowEarlyGroupSubmit": false
  },
  "rules": {},
  "instructions": [],
  "status": "draft",
  "createdBy": null,
  "updatedBy": null,
  "schemaVersion": 2
}
```

### V2 government mock / PYQ tests

```json
{
  "title": "Illustrative Mock Test 1",
  "slug": "illustrative-mock-test-1",
  "localizedTitle": { "en": "Mock Test 1", "hi": "" },
  "description": { "en": "", "hi": "" },
  "testType": "mock",
  "examID": "65a000000000000000000002",
  "patternID": "66a000000000000000000030",
  "patternVersion": 1,
  "subjectID": null,
  "topicID": null,
  "availableLanguages": ["en"],
  "defaultLanguage": "en",
  "sections": [
    {
      "patternSectionID": "66a000000000000000000031",
      "subjectID": "66a000000000000000000020",
      "name": "General Studies",
      "order": 1,
      "questions": [
        {
          "questionID": "66a000000000000000000010",
          "questionRevision": 1,
          "order": 1
        }
      ]
    }
  ],
  "practiceSettings": null,
  "submissionSettings": {},
  "pyqDetails": null,
  "accessType": "free",
  "pricePaise": 0,
  "displayOrder": 0,
  "isFeatured": false,
  "status": "draft",
  "legacyTestID": "65a000000000000000000010",
  "publishedAt": null,
  "schemaVersion": 2
}
```

```json
{
  "title": "Illustrative Previous Year Paper",
  "slug": "illustrative-previous-year-paper",
  "testType": "pyq",
  "examID": "65a000000000000000000002",
  "patternID": "66a000000000000000000030",
  "patternVersion": 1,
  "availableLanguages": ["en"],
  "defaultLanguage": "en",
  "sections": [],
  "pyqDetails": {
    "year": 2020,
    "examDate": null,
    "shift": "",
    "stage": "",
    "paper": "",
    "sourceReference": ""
  },
  "accessType": "free",
  "pricePaise": 0,
  "status": "draft",
  "legacyTestID": "65a000000000000000000020"
}
```

The latter is only an incomplete shape illustration: a publishable government test requires valid section mappings/questions; do not use the empty sections as a valid published payload.

### V2 Computer Science practice test

```json
{
  "title": "SQL Commands Test",
  "slug": "sql-commands-test",
  "testType": "practice",
  "examID": null,
  "patternID": null,
  "patternVersion": null,
  "subjectID": "66a000000000000000000001",
  "topicID": "66a000000000000000000002",
  "availableLanguages": ["en"],
  "defaultLanguage": "en",
  "sections": [
    {
      "patternSectionID": null,
      "subjectID": "66a000000000000000000001",
      "name": "SQL Commands",
      "order": 1,
      "questions": [
        {
          "questionID": "66a000000000000000000010",
          "questionRevision": 1,
          "order": 1
        }
      ]
    }
  ],
  "practiceSettings": {
    "durationSeconds": 1200,
    "correctMarks": 1,
    "negativeMarks": 0,
    "showExplanationAfterAnswer": true
  },
  "submissionSettings": {},
  "pyqDetails": null,
  "accessType": "free",
  "pricePaise": 0,
  "status": "draft",
  "legacyTestID": "65a000000000000000000040"
}
```

### V2 Attempt (shape only)

```json
{
  "userId": "65a000000000000000000061",
  "testID": "66a000000000000000000040",
  "examID": null,
  "patternID": null,
  "patternVersion": null,
  "testType": "practice",
  "testSnapshot": {
    "title": "SQL Commands Test",
    "examName": null,
    "availableLanguages": ["en"],
    "defaultLanguage": "en",
    "totalQuestions": 1,
    "totalMarks": 1,
    "rules": { "showExplanationAfterAnswer": true },
    "timing": { "mode": "overall", "durationSeconds": 1200 },
    "sections": [
      {
        "sectionID": "66a000000000000000000041",
        "patternSectionID": null,
        "subjectID": "66a000000000000000000001",
        "name": "SQL Commands",
        "order": 1,
        "marking": { "correctMarks": 1, "negativeMarks": 0, "unattemptedMarks": 0 },
        "questions": [
          {
            "questionID": "66a000000000000000000010",
            "questionRevision": 1,
            "order": 1,
            "availableLanguages": ["en"],
            "questionType": "single_choice",
            "content": {
              "en": {
                "question": { "text": "Illustrative SQL question?", "image": null },
                "options": [
                  { "key": "A", "content": { "text": "A", "image": null } },
                  { "key": "B", "content": { "text": "B", "image": null } }
                ]
              }
            },
            "questionImage": null,
            "correctOptionKey": "A"
          }
        ]
      }
    ]
  },
  "selectedLanguage": "en",
  "status": "in_progress",
  "timingState": {
    "mode": "overall",
    "deadlineAt": "2025-01-02T03:24:05.000Z",
    "currentGroupKey": null,
    "groups": []
  },
  "responses": [
    {
      "sectionID": "66a000000000000000000041",
      "questionID": "66a000000000000000000010",
      "selectedOptionKey": "B",
      "isVisited": true,
      "isMarkedForReview": false,
      "isAnswerLocked": false,
      "answeredAt": "2025-01-02T03:10:00.000Z",
      "lastSavedAt": "2025-01-02T03:10:00.000Z"
    }
  ],
  "startedAt": "2025-01-02T03:04:05.000Z",
  "lastActivityAt": "2025-01-02T03:10:00.000Z",
  "submittedAt": null,
  "abandonedAt": null,
  "submissionReason": null,
  "result": null,
  "schemaVersion": 2
}
```

The Attempt snapshot schema is intentionally self-contained and private in JSON output. The example omits generated `_id`, timestamps and internal version fields.

## 9. Field mapping tables

`Required` below means required by the current target schema or conditionally required for its chosen lifecycle/type, not guaranteed required for a draft or legacy document. Risk is assessed from schemas alone; actual record-level evidence is missing.

### Category → Category

| Old field | New field | Old → new type | Conversion / requirement | Risk |
|---|---|---|---|---|
| `_id` | `_id` | ObjectId → ObjectId | Preserve only if no target collision; otherwise create ID map. | High: collision changes all references. |
| `name` | `name` | String → String | Trim/validate; current target optional. | Low/medium: missing or duplicate display names. |
| `slug` | `slug` | String → String | Trim/lowercase; current Category schema does not declare unique index. | High if consumers assume uniqueness; inspect duplicates. |
| `categoryDetails.details` | same | String → String | Copy if present; nested legacy schema doesn't require it. | Low; may be absent. |
| `categoryDetails.otherdetails` | same | String → String | Copy if present. | Low; may be absent. |
| `status` | `status` | Boolean → Boolean | Copy; target defaults true. | Medium: legacy null/missing status behavior. |
| — | `localizedName`, `media`, `displayOrder`, `isFeatured` | — → object/media/Number/Boolean | Derive or set target defaults; no V1 source field except potentially external assets. | High if inferred; review desired localization/media. |
| timestamps | timestamps | Date → Date | Preserve only if present/valid and policy requires. | Medium: created/updated history semantics. |

### Exam → Exam

| Old field | New field | Old → new type | Conversion / requirement | Risk |
|---|---|---|---|---|
| `_id` | `_id` | ObjectId → ObjectId | Preserve with collision check and mapping. | High; category/test/attempt refs. |
| `categoryID` | `categoryID` | ObjectId ref → ObjectId ref | Remap if Category IDs changed; target required. | High. |
| `name` | `name` | String → String | Trim; target required. | Medium if blank/malformed. |
| `slug` | `slug` | String → String | Lowercase/trim; target required; no unique constraint declared. | High for duplicate within category or URLs. |
| `localizedName` / `fullName` | same | `{en,hi}` → `{en,hi}` | Copy or curate; current schema optional. | High: cannot safely translate/derive missing language. |
| `description` | same | `{en,hi}` → `{en,hi}` | Copy/curate. | Medium. |
| media/official site/display config | same | optional fields → media/String/Number/Boolean | Map only if source values exist and match media subdocument. | Medium; actual old representation unknown. |
| `examDetails` | `examDetails` (legacy subdocument) and/or `ExamDetails` collection | loose mixed fields (`details: []`, numeric fields, string) → legacy subdocument or richer localized schema | Preserve old fields only where representable; migration to `ExamDetails` needs exam year/version and content interpretation. | High; year, language, structure and version may be absent. |
| `status` | `status` | Boolean → Boolean | Copy/default true. | Medium. |
| timestamps | timestamps | Date → Date | Conditional preserve. | Medium. |

### V1 embedded Subject → V2 Subject

| Old field | New field | Old → new type | Conversion / requirement | Risk |
|---|---|---|---|---|
| `subjects[]._id` | no direct V2 field; generated Subject `_id` | ObjectId → ObjectId | Either preserve as V2 Subject ID if globally safe, or create explicit per-subject ID map. | High: same embedded ID may be context-bound and nested. |
| `subjects[].name` | `Subject.name` | String → required String | Normalize and map through approved canonical subject catalog. | High: synonyms, inconsistent spelling, same name in different exams. |
| no source slug | `Subject.slug` | — → required unique String | Generate deterministic slug and resolve collisions manually/policy. | High. |
| no source locale/description/media/order/status | same target fields | — → localized object/media/Number/Boolean | Use documented defaults/curation, not guessed content. | Medium/high. |
| test title/category/exam context | optionally informs Subject assignment | String/ref → Subject ID | Classification requires review; title is not a reliable source of truth. | High. |

### V1 nested Question → V2 Question

| Old field | New field | Old → new type | Conversion / requirement | Risk |
|---|---|---|---|---|
| `subjects[].questions[]._id` | `legacyReference.questionID` | ObjectId → ObjectId | Preserve as provenance; unique triplet also needs source test and embedded subject IDs. | High if IDs missing/reused. |
| parent test `_id` | `legacyReference.testID` | ObjectId → ObjectId | Store source test ID; target test may also retain it as `legacyTestID`. | Medium/high collisions. |
| parent subject `_id` | `legacyReference.subjectID` | ObjectId → ObjectId | Store exact embedded subject ID. | Medium/high. |
| subject association | `subjectID` | implicit embedded parent → required ObjectId ref | Resolve/create V2 Subject and write ID map. | High; no automatic equivalent. |
| topic association | `topicID` | no field → ObjectId ref or null | Must be reviewed/classified; V1 schema has no topic field. | High. |
| `question` | `content.<language>.question.text` | String → content item `{text,image}` | Assign actual language, normalize only per approved policy. | High if language unknown or HTML/markup. |
| `options[]` | `content.<language>.options[]` | String array → objects `{key,content:{text,image}}` | Assign stable keys (e.g. A-D) preserving order; ensure min 2, no duplicate keys. | High if malformed/empty options. |
| `answer` | `correctOptionKey` | Number → String | Validate integer and bounds (`0 <= answer < options.length`); map to key at same index. | Critical: invalid indexes or differing semantics. |
| `details` | `content.<language>.explanation` | optional String → optional content item | Preserve as text; confirm whether `details` is explanation and language. | Medium/high. |
| `image` | `questionImage.url` or language question `image.url` | String/null → Media object/null | Preserve URL as `{url,publicID:null,altText:""}` only if valid; choose common vs language-specific location after review. | High: schema cannot tell media meaning from URL alone; asset availability. |
| `isImage` | no direct field | Boolean → — | Reconcile against actual image URL/content; do not map as authoritative media. | Medium: inconsistent flags. |
| no fields | `availableLanguages` | — → required unique enum array | Determine language per record; only `en`/`hi` accepted. | Critical if unknown/mixed language. |
| no field | `questionType` | — → enum default `single_choice` | Set only when options/answer prove single-choice format. | Medium. |
| no field | difficulty/tags/examIDs | — → defaults/arrays | Add only from reviewed metadata; `examIDs` can be based on parent exam if confirmed. | Medium. |
| no field | revision/status/fingerprints | — → Number/enum/hash | Start revision 1, import draft, let model validation generate fingerprint after required content. | Medium; don't publish/import stale hashes. |
| no field | previousYearReferences/sourceMetadata | — → metadata objects | Derive only from actual verified record provenance. | High for PYQ. |

### V1 Test → TestV2

| Old field | New field | Old → new type | Conversion / requirement | Risk |
|---|---|---|---|---|
| `_id` | `legacyTestID` | ObjectId → ObjectId | Preserve source reference; unique partial index requires no duplicate target claim. | High: collision/reference migration. |
| `title` | `title`, optionally `localizedTitle` | String → required String / localized object | Trim; slug needs separate stable policy. | Medium. |
| no slug | `slug` | — → required String | Generate/curate and resolve compound unique index collisions. | High. |
| `examID` | `examID` | ObjectId ref → ObjectId ref or null for practice | Government test needs valid Exam and pattern; map IDs. | High. |
| `test_type` | `testType` | unbounded String → enum | Explicit map to `mock`, `pyq`, `sectional`, `practice`; inspect all actual values. | Critical: values may not align with target enum. |
| `type` | `accessType` | enum free/paid → enum free/paid | Direct semantic mapping only if verified. | Medium. |
| `price` | `pricePaise` | Number → integer Number | Establish old currency/unit, convert to paise, enforce free=0/paid>0. | Critical: source unit not specified. |
| `duration` | pattern timing or `practiceSettings.durationSeconds` | Number (comment: minutes) → integer seconds/null | Confirm historical unit and whether defaults were explicitly stored; minutes × 60 only after verification. | Critical: can produce 60× error. |
| `subjects[]` | `sections[]` and/or Subject refs | embedded docs → sections/ref arrays | Resolve subject IDs, align government sections with ExamPattern, map questions. | High. |
| no fields | languages/defaultLanguage | — → enum arrays/string | Must identify content language and compatible exam pattern. | Critical if absent. |
| no fields | `patternID`, `patternVersion` | — → ObjectId/Number | Required for non-practice test; construct and review pattern first. | High. |
| PYQ facts possibly in title/`test_type` | `pyqDetails` | unconstrained string/context → required metadata for PYQ | Extract year/date/shift/stage/paper/source only from evidence. | Critical if missing. |
| status Boolean | status enum | Boolean → draft/published/archived | Safer import as draft; any publication requires quality checks and pinned revisions. | High; no automatic Boolean equivalence. |
| status/visibility | `displayOrder`, `isFeatured`, `media` | legacy Boolean/none → target fields | Curate/default. | Low/medium. |

### V1 Attempt → AttemptV2

| Old field | New field | Old → new type | Conversion / requirement | Risk |
|---|---|---|---|---|
| `_id` | new AttemptV2 `_id` or separate provenance field (none declared) | ObjectId → ObjectId | Retain externally in migration ledger if preserving IDs isn't possible. | High; no `legacyAttemptID` exists. |
| `userId` | `userId` | ObjectId ref → ObjectId ref | Confirm same user identity in target, preserve/remap. | Critical: private student data and ownership. |
| `testID` | `testID` | V1 Test ref → TestV2 ref | Resolve `legacyTestID` mapping. | Critical. |
| `answers[].subjectId` | snapshot section ID/context | embedded Subject ref → section reference | No direct equivalent; must resolve old subject to test section. | High. |
| `answers[].questionId` | `responses[].questionID` | embedded question ObjectId → V2 Question ObjectId | Resolve exact legacy triplet to imported canonical question; duplicates require decision. | Critical. |
| `selectedOptionIndex` | `selectedOptionKey` | Number → String/null | Validate bounds and map by original option order. Empty/no response semantics need explicit handling. | Critical. |
| `score` | result subdocument | Number → structured result | Cannot reconstruct section totals/accuracy/time without source answers, marking rules, and scoring convention. | Critical; retain historic score separately if no faithful recomputation. |
| `submittedAt` | status/submittedAt/startedAt/result | Date → Date / state | V1 has no explicit status/startedAt. Infer only if evidence permits; no valid snapshot without test content and marking. | Critical. |
| no timing/responses metadata | V2 timingState/responses | — → complex structures | Unrecoverable without external logs; don't invent timestamps/navigation state. | High. |
| no result snapshot | immutable `testSnapshot` | — → Mixed/nested snapshot | Reconstruct exact test-attempt-time content only if historical question/version and rules are available. | Critical. |
| no schema version | schemaVersion | — → Number | Set 2 only for a valid new V2 record. | Low. |

## 10. Fields requiring actual-record review

Before any implementation, inspect representative and exhaustive source values (with privacy controls) for: category/exam slug uniqueness; category/exam identity collisions across DBs; duplicate or blank names; actual `test_type` vocabulary; duration unit and null/default storage; price currency/unit; question answer integer/bounds; empty/malformed options; valid image URLs and `isImage` consistency; languages and bilingual content; PYQ year/date/shift/stage/paper/source; test title-to-subject/topic semantics; repeated subject/question IDs in distinct tests; question duplication across exams; legacy score calculation/marking conventions; missing user/test/question refs; date validity; and whether historical V2 records already carry `legacyReference` or `legacyTestID`.

## 11. Cross-database migration risks and controls

| Risk | Why it matters | Required control before import |
|---|---|---|
| Duplicate Category IDs or slugs | Target Category may already contain the same `_id` for another record; slug collision can cause ambiguous navigation. | Build source/target identity and slug diff; approve preserve-vs-remap plan and reference map. |
| Duplicate Exam IDs | Tests and attempts point to exams; duplicate IDs can silently attach wrong entities. | Verify semantic identity, not only `_id`; maintain explicit ID map. |
| Existing V2 Subjects/Topics | Canonical subject/topic may exist under alternate names/slugs; duplicate creation splits question bank. | Match against reviewed catalog; never infer topics solely from title. |
| Duplicate question fingerprints | Fingerprints include subject/language/type/content/media/options but not correctness/explanation; different correct answer or explanation may still collide. | Run read-only duplicate audit, compare full content/answer/provenance, human adjudicate; don't auto-archive/import blindly. |
| Missing question languages | V2 requires at least one valid `en`/`hi` language and content for each. | Language audit/curation; unresolvable records remain quarantined, not assigned a guessed language. |
| Unknown topic mapping | V1 has no topic field. | Manual or approved taxonomy mapping; `topicID: null` is preferable to a false assignment where allowed. |
| Numeric answer index conversion | V1 answer is numeric; V2 answer is a stable option key. | Validate integer range, preserve option order, assign deterministic keys, test semantics against actual UI/scoring data. |
| Duration unit conversion | V1 comment indicates minutes; V2 uses seconds. Stored data may differ from comment/default assumptions. | Verify historical writer/UI/API units; convert only under documented rule. |
| Price unit conversion | V1 `price` has no declared unit. V2 uses integer paise. | Identify source currency and unit from code/business records; reconcile with payment records before conversion. |
| Missing PYQ metadata | V2 `pyq` requires `pyqDetails.year`; V1 schema does not declare PYQ metadata fields. | Extract from verifiable record/source data; classify as non-PYQ or defer if year unknown. |
| Historical result compatibility | V1 stores scalar score and selected indices; V2 expects structured result + immutable snapshot. | Keep V1 history readable or create explicitly marked legacy-result adapter; do not fabricate V2 snapshots/results. |
| Existing migrated test references | `legacyTestID` is unique when set; existing V2 test may already represent source test. | Reconcile before insertion; update mapping only through a reviewed idempotent procedure. |
| Cross-DB same URI / app DB setting | Current application uses env `DB_NAME`. | Migration process must own explicit source and target connections; never mutate production app config to switch context. |
| Automatic indexes | `config/db.js` syncs User indexes on startup. | Keep migration connection isolated and avoid unintended index changes. |
| Partial writes/retries | Large import can fail between related entities. | Dependency-ordered batches, checkpoint/ledger, idempotency keys, validation, reconciliation and rollback strategy. |

Recommended dependency order for a future plan: verify target baseline; resolve Category/Exam identities; reconcile/create Subject and Topic catalog; build/review ExamPatterns; import Questions with provenance and validation; create draft Tests with legacy IDs and pinned revisions; decide historical Attempt strategy separately; then reconcile counts/references and only publish after explicit quality review. This is a recommended design sequence, not a feature currently implemented.

## Appendix A. Complete current schema source

The following source files are copied verbatim from the inspected worktree. This provides the actual schema definitions, nested schema declarations, hooks, indexes, transforms, and model exports; paths are stated per block. The current legacy files (`categorymodel.js`, `Exammodel.js`) include additive fields, so they are not represented here as an assumed historical V1 snapshot.

## Appendix B. Complete migration-helper and connection source

The following source files are copied verbatim. Script excerpts are included as source only and were not executed. They may perform database I/O if run under their documented conditions.

### A1. Legacy and shared model files


#### `models\User.js`

```js
import mongoose from "mongoose";

const userSchema = new mongoose.Schema({
  name: { type: String, default: "Student"},   // optional for login
  email: { type: String, unique: true, sparse: true},  // for login/register
  mobile: { type: Number, unique: true, sparse: true}, // should also be unique
  password: { type: String, required: true }, 
  role: { type: String, enum: ["student", "admin"], default: "student" },
  unlockedPackages: [{ type: String }]
},{
   toJSON: {
      virtuals: true,
      transform: function (doc, ret) {
        ret.userId = ret._id;
        delete ret._id;
        delete ret.__v;
      },
    },
  });

export default mongoose.model("userModel", userSchema)


```


#### `models\examModel\categorymodel.js`

```js
import mongoose from "mongoose";
import mediaSchema from "../common/mediaSchema.js";

const categoryDetails = new mongoose.Schema({
  details: String,
  otherdetails: String,
});

const CategorySchema = new mongoose.Schema(
  {
    // Existing fields

    name: {
      type: String,
      trim: true,
    },

    slug: {
      type: String,
      trim: true,
      lowercase: true,
    },

    categoryDetails: categoryDetails,

    status: {
      type: Boolean,
      default: true,
    },

    // New V2 fields

    localizedName: {
      en: String,
      hi: String,
    },

    media: {
      logo: {
        type: mediaSchema,
        default: null,
      },

      coverImage: {
        type: mediaSchema,
        default: null,
      },
    },

    displayOrder: {
      type: Number,
      default: 0,
    },

    isFeatured: {
      type: Boolean,
      default: false,
    },
  },

  {
    timestamps: true,

    toJSON: {
      virtuals: true,

      transform: function (doc, ret) {
        ret.categoryID = ret._id;
        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

export default mongoose.model("Category", CategorySchema);

```


#### `models\examModel\Exammodel.js`

```js
import mongoose from "mongoose";
import mediaSchema from "../common/mediaSchema.js";

const { Schema } = mongoose;

// ========================================
// Legacy Exam Details
// Only for V1 backward compatibility
// ========================================

const legacyExamDetailsSchema = new Schema({
  details: [],
  negativeMark: Number,
  permark: Number,
  totalQuestion: Number,
  totalmarks: Number,
  otherdetails: String,
});

// ========================================
// Exam Schema V2
// ========================================

const ExamSchema = new Schema(
  {
    // 1. Category relationship

    categoryID: {
      type: Schema.Types.ObjectId,
      ref: "Category",
      required: true,
    },

    // 2. Basic information

    name: {
      type: String,
      required: true,
      trim: true,
    },

    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },

    // 3. Multilingual short name

    localizedName: {
      en: {
        type: String,
        trim: true,
      },
      hi: {
        type: String,
        trim: true,
      },
    },

    // 4. Full exam name

    fullName: {
      en: {
        type: String,
        trim: true,
      },
      hi: {
        type: String,
        trim: true,
      },
    },

    // 5. Short exam description

    description: {
      en: String,
      hi: String,
    },

    // 6. Exam branding

    media: {
      logo: {
        type: mediaSchema,
        default: null,
      },

      coverImage: {
        type: mediaSchema,
        default: null,
      },
    },

    // 7. Official website

    officialWebsite: {
      type: String,
      trim: true,
      default: null,
    },

    // 8. Frontend display configuration

    displayOrder: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isInteger,
    },

    isFeatured: {
      type: Boolean,
      default: false,
    },

    // 9. Legacy data
    // Do not remove until V1 migration is complete

    examDetails: {
      type: legacyExamDetailsSchema,
      default: undefined,
    },

    // 10. Active / inactive status

    status: {
      type: Boolean,
      default: true,
    },
  },

  {
    timestamps: true,

    toJSON: {
      virtuals: true,

      transform: function (doc, ret) {
        ret.ExamID = ret._id;

        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

// ========================================
// Database Indexes
// ========================================

// Category-wise listing and sorting

ExamSchema.index({
  categoryID: 1,
  status: 1,
  displayOrder: 1,
});

// Category-wise slug lookup

ExamSchema.index({
  categoryID: 1,
  slug: 1,
});

// Featured exam listing

ExamSchema.index({
  status: 1,
  isFeatured: 1,
  displayOrder: 1,
});

// ========================================
// Export Model
// ========================================

export default mongoose.model("Exam", ExamSchema);

```


#### `models\examModel\textModel.js`

```js
import mongoose from "mongoose";
const { Schema } = mongoose;

// Each question
const QuestionSchema = new Schema(
  {
    question: { type: String, required: true },
    options: { type: [String], required: true },
    answer: { type: Number, required: true }, // correct option index
    details: { type: String },
    image: { type: String, default: null }, // ✅ Image URL (e.g. from Cloudinary)
    isImage:{type:Boolean, default: false}
  },
  {
    toJSON: {
      virtuals: true,
      transform: function (doc, ret) {
        ret.questionID = ret._id;
        delete ret._id;
        delete ret.__v;
      },
    },
  }
);

// Each subject inside a test
const SubjectSchema = new Schema(
  {
    name: { type: String, required: true },
    questions: [QuestionSchema],
  },
  {
    toJSON: {
      virtuals: true,
      transform: function (doc, ret) {
        ret.subjectID = ret._id;
        delete ret._id;
        delete ret.__v;
      },
    },
  }
);

// Main Test schema
const TestSchema = new Schema(
  {
    examID: { type: Schema.Types.ObjectId, ref: "Exam", required: true },
    title: { type: String, required: true }, // Test 1, Test 2
    test_type:{type:String, required: true }, // mock/ previous year/ practice
    type: { type: String, enum: ["free", "paid"], default: "free" },
    duration: { type: Number, default: 60 }, // in minutes
    price: { type: Number, default: 0 },
    subjects: [SubjectSchema],
    status:{type: Boolean, default: true,}
  },
  {
    timestamps: true, // ✅ move this here instead of third arg
    toJSON: {
      virtuals: true,
      transform: function (doc, ret) {
        ret.testID = ret._id;
        delete ret._id;
        delete ret.__v;
      },
    },
  }
);

export default mongoose.model("Test", TestSchema);

```


#### `models\otpModel.js`

```js
 import mongoose from "mongoose";

 const optSchema=new mongoose.Schema({
    email:{type:"string"},
    mailOtp:{type:"string"},
    expiresAt:{type:Date, require:true,},
 })
 optSchema.index({"expiresAt":1}, {expireAfterSeconds:1})

 export const otpModel=mongoose.model("OTP", optSchema)

 
```


#### `models\examModel\ExamDetails.js`

```js
import mongoose from "mongoose";

const { Schema } = mongoose;

// ========================================
// Reusable Multilingual Text Schema
// ========================================

const localizedTextSchema = new Schema(
  {
    en: {
      type: String,
      trim: true,
    },

    hi: {
      type: String,
      trim: true,
    },
  },
  {
    _id: false,
  },
);

// ========================================
// Important Dates Schema
// ========================================

const importantDateSchema = new Schema(
  {
    title: localizedTextSchema,

    date: {
      type: Date,
      default: null,
    },

    description: localizedTextSchema,
  },
  {
    _id: false,
  },
);

// ========================================
// Syllabus Information Schema
// ========================================

const syllabusSchema = new Schema(
  {
    name: localizedTextSchema,

    description: localizedTextSchema,
  },
  {
    _id: false,
  },
);

// ========================================
// Exam Details Schema
// ========================================

const ExamDetailsSchema = new Schema(
  {
    // Relationship with exam

    examID: {
      type: Schema.Types.ObjectId,
      ref: "Exam",
      required: true,
      immutable: true,
    },

    // Exam year

    year: {
      type: Number,
      required: true,
      min: 2000,
      max: 2100,
      validate: Number.isInteger,
      immutable: true,
    },

    // Version management

    version: {
      type: Number,
      default: 1,
      min: 1,
      validate: Number.isInteger,
      immutable: true,
    },

    // General information

    overview: localizedTextSchema,

    eligibility: localizedTextSchema,

    ageLimit: localizedTextSchema,

    ageRelaxation: localizedTextSchema,

    educationalQualification: localizedTextSchema,

    // Selection process

    selectionProcess: [localizedTextSchema],

    // Syllabus information

    syllabus: [syllabusSchema],

    // Important dates

    importantDates: [importantDateSchema],

    // Additional information

    applicationDetails: localizedTextSchema,

    otherInformation: localizedTextSchema,

    // Official source

    officialNotificationURL: {
      type: String,
      trim: true,
      default: null,

      validate: {
        validator: function (value) {
          if (value === null) return true;

          try {
            const url = new URL(value);

            return ["http:", "https:"].includes(url.protocol);
          } catch {
            return false;
          }
        },

        message: "Invalid official notification URL",
      },
    },

    publishedAt: {
      type: Date,
      default: null,
    },

    // Record status

    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      default: "draft",
    },
  },

  {
    timestamps: true,

    toJSON: {
      virtuals: true,

      transform: function (doc, ret) {
        ret.examDetailsID = ret._id;

        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

// ========================================
// Database Indexes
// ========================================

// Prevent duplicate versions

ExamDetailsSchema.index(
  {
    examID: 1,
    year: 1,
    version: 1,
  },
  {
    unique: true,
  },
);

// Fetch latest published details efficiently

ExamDetailsSchema.index({
  examID: 1,
  status: 1,
  year: -1,
  version: -1,
});

export default mongoose.model("ExamDetails", ExamDetailsSchema);

```


#### `models\common\mediaSchema.js`

```js
import mongoose from "mongoose";

const mediaSchema = new mongoose.Schema(
  {
    url: {
      type: String,
      required: true,
      trim: true,
    },

    publicID: {
      type: String,
      default: null,
    },

    altText: {
      type: String,
      default: "",
    },
  },
  {
    _id: false,
  },
);

export default mediaSchema;

```


### A2. V2 model files


#### `models\v2\Subject.js`

```js
import mongoose from "mongoose";
import mediaSchema from "../common/mediaSchema.js";

const { Schema } = mongoose;

const localizedTextSchema = new Schema(
  {
    en: {
      type: String,
      trim: true,
      default: "",
    },
    hi: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { _id: false },
);

const SubjectSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      unique: true,
    },
    localizedName: {
      type: localizedTextSchema,
      default: () => ({ en: "", hi: "" }),
    },
    description: {
      type: localizedTextSchema,
      default: () => ({ en: "", hi: "" }),
    },
    media: {
      logo: {
        type: mediaSchema,
        default: null,
      },
      coverImage: {
        type: mediaSchema,
        default: null,
      },
    },
    displayOrder: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isInteger,
    },
    isFeatured: {
      type: Boolean,
      default: false,
    },
    status: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: function (doc, ret) {
        ret.subjectID = ret._id;
        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

SubjectSchema.index({ status: 1, isFeatured: 1, displayOrder: 1 });
SubjectSchema.index({ name: 1, displayOrder: 1 });

export default mongoose.model("Subject", SubjectSchema);

```


#### `models\v2\Topic.js`

```js
import mongoose from "mongoose";
import mediaSchema from "../common/mediaSchema.js";

const { Schema } = mongoose;

const localizedTextSchema = new Schema(
  {
    en: {
      type: String,
      trim: true,
      default: "",
    },
    hi: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { _id: false },
);

const TopicSchema = new Schema(
  {
    subjectID: {
      type: Schema.Types.ObjectId,
      ref: "Subject",
      required: true,
      immutable: true,
    },
    parentTopicID: {
      type: Schema.Types.ObjectId,
      ref: "Topic",
      default: null,
      immutable: true,
    },
    ancestorIDs: {
      type: [
        {
          type: Schema.Types.ObjectId,
          ref: "Topic",
        },
      ],
      default: [],
      immutable: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    localizedName: {
      type: localizedTextSchema,
      default: () => ({ en: "", hi: "" }),
    },
    description: {
      type: localizedTextSchema,
      default: () => ({ en: "", hi: "" }),
    },
    media: {
      logo: {
        type: mediaSchema,
        default: null,
      },
      coverImage: {
        type: mediaSchema,
        default: null,
      },
    },
    displayOrder: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isInteger,
    },
    isFeatured: {
      type: Boolean,
      default: false,
    },
    status: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: function (doc, ret) {
        ret.topicID = ret._id;
        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

TopicSchema.index({ subjectID: 1, slug: 1 }, { unique: true });
TopicSchema.index({ subjectID: 1, status: 1, displayOrder: 1, name: 1 });
TopicSchema.index({ subjectID: 1, parentTopicID: 1, status: 1, displayOrder: 1 });
TopicSchema.index({ subjectID: 1, ancestorIDs: 1 });
TopicSchema.index({ status: 1, isFeatured: 1, displayOrder: 1 });

export default mongoose.model("Topic", TopicSchema);

```


#### `models\v2\ExamPattern.js`

```js
import mongoose from "mongoose";

const { Schema } = mongoose;

// ========================================
// LOCALIZED TEXT SCHEMA
// ========================================

const localizedTextSchema = new Schema(
  {
    en: {
      type: String,
      trim: true,
      default: "",
    },

    hi: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { _id: false },
);

// ========================================
// LANGUAGE VALIDATION
// ========================================

const validateLanguages = (languages) => {
  return (
    Array.isArray(languages) &&
    languages.length > 0 &&
    languages.every((lang) => ["en", "hi"].includes(lang)) &&
    new Set(languages).size === languages.length
  );
};

// ========================================
// SECTION MARKING SCHEMA
// ========================================

const markingSchema = new Schema(
  {
    correctMarks: {
      type: Number,
      required: true,
      min: 0.001,
      validate: Number.isFinite,
    },

    negativeMarks: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isFinite,
    },

    unattemptedMarks: {
      type: Number,
      enum: [0],
      default: 0,
    },
  },
  { _id: false },
);

// ========================================
// EXAM SECTION SCHEMA
// ========================================

const sectionSchema = new Schema({
  key: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
    match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
  },

  subjectID: {
    type: Schema.Types.ObjectId,
    ref: "Subject",
    required: true,
  },

  name: {
    type: String,
    required: true,
    trim: true,
  },

  localizedName: {
    type: localizedTextSchema,
    default: () => ({}),
  },

  totalQuestions: {
    type: Number,
    required: true,
    min: 1,
    validate: Number.isInteger,
  },

  marking: {
    type: markingSchema,
    required: true,
  },

  // If omitted, inherit exam languages
  availableLanguages: {
    type: [
      {
        type: String,
        enum: ["en", "hi"],
      },
    ],

    default: undefined,

    validate: {
      validator: validateLanguages,
      message: "Invalid section languages",
    },
  },
});

// ========================================
// TIMING GROUP SCHEMA
// ========================================

const timingGroupSchema = new Schema(
  {
    key: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    },

    name: {
      type: String,
      required: true,
      trim: true,
    },

    sectionKeys: {
      type: [String],
      default: undefined,
      required: true,

      validate: {
        validator: (keys) =>
          Array.isArray(keys) &&
          keys.length > 0 &&
          keys.every((key) => typeof key === "string" && key.length > 0) &&
          new Set(keys).size === keys.length,

        message: "Timing group must contain unique section keys",
      },
    },

    durationSeconds: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isInteger,
    },
  },
  { _id: false },
);

// ========================================
// EXAM TIMING SCHEMA
// ========================================

const timingSchema = new Schema(
  {
    mode: {
      type: String,
      enum: ["overall", "grouped"],
      required: true,
    },

    // Used only for overall timing mode
    durationSeconds: {
      type: Number,
      default: null,
      min: 1,

      validate: {
        validator: (value) => value === null || Number.isInteger(value),

        message: "Duration must be an integer",
      },
    },

    // Used only for grouped timing mode
    groups: {
      type: [timingGroupSchema],
      default: [],
    },

    allowEarlyGroupSubmit: {
      type: Boolean,
      default: false,
    },
  },
  { _id: false },
);

// ========================================
// EXAM INTERFACE AND NAVIGATION RULES
// ========================================

const rulesSchema = new Schema(
  {
    showInstructions: {
      type: Boolean,
      default: true,
    },

    allowMarkForReview: {
      type: Boolean,
      default: true,
    },

    allowClearResponse: {
      type: Boolean,
      default: true,
    },

    allowLanguageSwitch: {
      type: Boolean,
      default: true,
    },

    navigationWithinGroup: {
      type: String,
      enum: ["free", "sequential"],
      default: "free",
    },

    showQuestionPalette: {
      type: Boolean,
      default: true,
    },

    autoSubmitOnTimeout: {
      type: Boolean,
      default: true,
    },
  },
  { _id: false },
);

// ========================================
// MAIN EXAM PATTERN SCHEMA
// ========================================

const ExamPatternSchema = new Schema(
  {
    examID: {
      type: Schema.Types.ObjectId,
      ref: "Exam",
      required: true,
      immutable: true,
    },

    name: {
      type: String,
      required: true,
      trim: true,
    },

    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      immutable: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    },

    localizedName: {
      type: localizedTextSchema,
      default: () => ({}),
    },

    stage: {
      type: String,
      trim: true,
      default: "",
    },

    version: {
      type: Number,
      default: 1,
      min: 1,
      immutable: true,
      validate: Number.isInteger,
    },

    basedOnPatternID: {
      type: Schema.Types.ObjectId,
      ref: "ExamPattern",
      default: null,
      immutable: true,
    },

    availableLanguages: {
      type: [
        {
          type: String,
          enum: ["en", "hi"],
        },
      ],
      required: true,

      validate: {
        validator: validateLanguages,
        message: "At least one valid language is required",
      },
    },

    defaultLanguage: {
      type: String,
      enum: ["en", "hi"],
      required: true,
    },

    sections: {
      type: [sectionSchema],
      required: true,
      default: undefined,

      validate: {
        validator: (sections) =>
          Array.isArray(sections) &&
          sections.length > 0 &&
          sections.every((section) => section != null),

        message: "At least one valid section is required",
      },
    },

    timing: {
      type: timingSchema,
      required: true,
    },

    rules: {
      type: rulesSchema,
      default: () => ({}),
    },

    instructions: {
      type: [localizedTextSchema],
      default: [],
    },

    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      default: "draft",
      required: true,
    },

    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "userModel",
      default: null,
    },

    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: "userModel",
      default: null,
    },

    schemaVersion: {
      type: Number,
      default: 2,
    },
  },
  {
    timestamps: true,

    optimisticConcurrency: true,

    collection: "exam_patterns",

    toJSON: {
      virtuals: true,

      transform: function (doc, ret) {
        ret.patternID = ret._id;

        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

// ========================================
// CROSS-FIELD VALIDATION
// ========================================

ExamPatternSchema.pre("validate", function () {
  const sections = this.sections || [];
  const languages = this.availableLanguages || [];

  // Validate default language
  if (!languages.includes(this.defaultLanguage)) {
    this.invalidate(
      "defaultLanguage",
      "Default language must be available in the exam",
    );
  }

  if (!sections.length || sections.some((section) => !section)) {
    return;
  }

  const sectionKeys = sections.map((section) => section.key);

  // Section keys must be unique
  if (new Set(sectionKeys).size !== sectionKeys.length) {
    this.invalidate("sections", "Section keys must be unique");
  }

  // Validate section languages
  for (const section of sections) {
    if (section.availableLanguages !== undefined) {
      if (
        !validateLanguages(section.availableLanguages) ||
        !section.availableLanguages.every((lang) => languages.includes(lang))
      ) {
        this.invalidate(
          "sections",
          "Section languages must belong to the exam languages",
        );
      }
    }
  }

  const timing = this.timing;

  if (!timing) return;

  const groups = timing.groups || [];

  // ========================================
  // OVERALL TIMING VALIDATION
  // ========================================

  if (timing.mode === "overall") {
    if (
      !Number.isInteger(timing.durationSeconds) ||
      timing.durationSeconds <= 0
    ) {
      this.invalidate(
        "timing.durationSeconds",
        "Overall exam duration is required",
      );
    }

    if (groups.length > 0) {
      this.invalidate(
        "timing.groups",
        "Overall timing cannot contain timing groups",
      );
    }

    if (timing.allowEarlyGroupSubmit) {
      this.invalidate(
        "timing.allowEarlyGroupSubmit",
        "Early group submission applies only to grouped timing",
      );
    }
  }

  // ========================================
  // GROUPED TIMING VALIDATION
  // ========================================

  if (timing.mode === "grouped") {
    if (timing.durationSeconds != null) {
      this.invalidate(
        "timing.durationSeconds",
        "Grouped duration must be calculated from groups",
      );
    }

    if (!groups.length || groups.some((group) => !group)) {
      this.invalidate(
        "timing.groups",
        "At least one valid timing group is required",
      );

      return;
    }

    const groupKeys = groups.map((group) => group.key);

    if (new Set(groupKeys).size !== groupKeys.length) {
      this.invalidate("timing.groups", "Timing group keys must be unique");
    }

    const assignedSections = [];

    for (const group of groups) {
      for (const sectionKey of group.sectionKeys || []) {
        if (!sectionKeys.includes(sectionKey)) {
          this.invalidate("timing.groups", `Unknown section: ${sectionKey}`);
        }

        assignedSections.push(sectionKey);
      }
    }

    // A section can belong to only one group
    if (new Set(assignedSections).size !== assignedSections.length) {
      this.invalidate(
        "timing.groups",
        "A section cannot belong to multiple timing groups",
      );
    }

    // Every section must belong to a group
    for (const key of sectionKeys) {
      if (!assignedSections.includes(key)) {
        this.invalidate(
          "timing.groups",
          `Section ${key} has no assigned timing group`,
        );
      }
    }
  }
});

// ========================================
// CALCULATED TOTAL QUESTIONS
// ========================================

ExamPatternSchema.virtual("totalQuestions").get(function () {
  return (this.sections || []).reduce(
    (total, section) => total + (section?.totalQuestions || 0),

    0,
  );
});

// ========================================
// CALCULATED TOTAL MARKS
// ========================================

ExamPatternSchema.virtual("totalMarks").get(function () {
  return (this.sections || []).reduce(
    (total, section) =>
      total +
      (section?.totalQuestions || 0) * (section?.marking?.correctMarks || 0),

    0,
  );
});

// ========================================
// CALCULATED EXAM DURATION
// ========================================

ExamPatternSchema.virtual("totalDurationSeconds").get(function () {
  if (this.timing?.mode === "overall") {
    return this.timing.durationSeconds || 0;
  }

  return (this.timing?.groups || []).reduce(
    (total, group) => total + (group?.durationSeconds || 0),

    0,
  );
});

// ========================================
// EXAM PATTERN INDEXES
// ========================================

ExamPatternSchema.index(
  {
    examID: 1,
    slug: 1,
    version: 1,
  },
  {
    unique: true,
  },
);

ExamPatternSchema.index({
  examID: 1,
  status: 1,
  createdAt: -1,
});

export default mongoose.model("ExamPattern", ExamPatternSchema);

```


#### `models\v2\Question.js`

```js
import mongoose from "mongoose";
import mediaSchema from "../common/mediaSchema.js";
import { generateQuestionFingerprints } from "../../library/questionFingerprint/index.js";

const { Schema } = mongoose;

const contentItemSchema = new Schema(
  {
    text: {
      type: String,
      trim: true,
    },
    image: {
      type: mediaSchema,
      default: null,
    },
  },
  { _id: false },
);

const optionSchema = new Schema(
  {
    key: {
      type: String,
      required: true,
      trim: true,
      match: /^[A-Za-z0-9_-]+$/,
    },
    content: {
      type: contentItemSchema,
      required: true,
    },
  },
  { _id: false },
);

const languageContentSchema = new Schema(
  {
    question: {
      type: contentItemSchema,
      required: true,
    },
    options: {
      type: [optionSchema],
      required: true,
      default: undefined,
      validate: [
        {
          validator: (options) => Array.isArray(options),
          message: "Each language must provide an options array",
        },
        {
          validator: (options) => Array.isArray(options) && options.length >= 2,
          message: "Each language must have at least two answer options",
        },
      ],
    },
    explanation: {
      type: contentItemSchema,
      default: undefined,
    },
  },
  { _id: false },
);

const previousYearReferenceSchema = new Schema(
  {
    examID: {
      type: Schema.Types.ObjectId,
      ref: "Exam",
      required: true,
    },
    year: {
      type: Number,
      required: true,
      min: 1900,
      max: 2100,
      validate: Number.isInteger,
    },
    examDate: {
      type: Date,
      default: null,
    },
    shift: {
      type: String,
      trim: true,
    },
    stage: {
      type: String,
      trim: true,
    },
    paper: {
      type: String,
      trim: true,
    },
    sourceReference: {
      type: String,
      trim: true,
    },
  },
  { _id: false },
);

const sourceMetadataSchema = new Schema(
  {
    sourceName: {
      type: String,
      trim: true,
    },
    reference: {
      type: String,
      trim: true,
    },
    url: {
      type: String,
      trim: true,
    },
    notes: {
      type: String,
      trim: true,
    },
  },
  { _id: false },
);

const legacyReferenceSchema = new Schema(
  {
    testID: {
      type: Schema.Types.ObjectId,
      ref: "Test",
      required: true,
    },
    subjectID: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    questionID: {
      type: Schema.Types.ObjectId,
      required: true,
    },
  },
  { _id: false },
);

const QuestionSchema = new Schema(
  {
    subjectID: {
      type: Schema.Types.ObjectId,
      ref: "Subject",
      required: true,
    },
    // The controller validates that this topic belongs to subjectID.
    topicID: {
      type: Schema.Types.ObjectId,
      ref: "Topic",
      default: null,
    },
    tags: {
      type: [
        {
          type: String,
          trim: true,
          lowercase: true,
        },
      ],
      default: [],
      validate: {
        validator: (tags) =>
          Array.isArray(tags) &&
          tags.every((tag) => tag.length > 0) &&
          new Set(tags).size === tags.length,
        message: "Tags must be non-empty and unique after normalization",
      },
    },
    availableLanguages: {
      type: [
        {
          type: String,
          trim: true,
          lowercase: true,
          enum: ["en", "hi"],
        },
      ],
      required: true,
      validate: [
        {
          validator: (languages) =>
            Array.isArray(languages) && languages.length > 0,
          message: "At least one available language is required",
        },
        {
          validator: (languages) =>
            Array.isArray(languages) &&
            new Set(languages).size === languages.length,
          message: "availableLanguages must not contain duplicates",
        },
      ],
    },
    questionImage: {
      type: mediaSchema,
      default: null,
    },
    content: {
      en: {
        type: languageContentSchema,
        default: undefined,
      },
      hi: {
        type: languageContentSchema,
        default: undefined,
      },
    },
    questionType: {
      type: String,
      enum: ["single_choice"],
      default: "single_choice",
      required: true,
    },
    correctOptionKey: {
      type: String,
      trim: true,
      select: false,
      required: function () {
        return this.status === "published";
      },
    },
    difficulty: {
      type: String,
      enum: ["unspecified", "easy", "medium", "hard"],
      default: "unspecified",
    },
    examIDs: {
      type: [
        {
          type: Schema.Types.ObjectId,
          ref: "Exam",
        },
      ],
      default: [],
      validate: {
        validator: (examIDs) =>
          Array.isArray(examIDs) &&
          examIDs.every(
            (examID) => examID instanceof mongoose.Types.ObjectId,
          ) &&
          new Set(examIDs.map((examID) => examID.toHexString())).size ===
            examIDs.length,
        message: "examIDs must contain non-null, unique ObjectIds",
      },
    },
    sourceMetadata: {
      type: sourceMetadataSchema,
      default: undefined,
    },
    previousYearReferences: {
      type: [previousYearReferenceSchema],
      default: [],
    },
    legacyReference: {
      type: legacyReferenceSchema,
      default: undefined,
    },
    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      default: "draft",
      required: true,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "userModel",
      default: null,
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: "userModel",
      default: null,
    },
    revision: {
      type: Number,
      min: 1,
      validate: Number.isInteger,
      default: 1,
    },
    schemaVersion: {
      type: Number,
      min: 1,
      validate: Number.isInteger,
      default: 2,
    },

    fingerprints: {
      en: {
        type: String,
        default: undefined,
        match: /^[a-f0-9]{64}$/,
      },

      hi: {
        type: String,
        default: undefined,
        match: /^[a-f0-9]{64}$/,
      },
    },

    duplicateOf: {
      type: Schema.Types.ObjectId,
      ref: "Question",
      default: null,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
    collection: "questions_v2",
    toJSON: {
      virtuals: true,
      transform: function (doc, ret) {
        ret.questionID = ret._id;
        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

const hasText = (value) =>
  typeof value?.text === "string" && value.text.trim().length > 0;

const hasImage = (value) =>
  typeof value?.image?.url === "string" && value.image.url.trim().length > 0;

const normalizedOccurrenceText = (value) =>
  typeof value === "string"
    ? value.trim().toLowerCase().replace(/\s+/g, " ")
    : "";

const getPreviousYearOccurrenceKey = (occurrence) => {
  if (!occurrence || typeof occurrence !== "object") return null;

  const examID = occurrence.examID;
  if (!(examID instanceof mongoose.Types.ObjectId) || occurrence.year == null) {
    return null;
  }

  const examDate =
    occurrence.examDate instanceof Date &&
    !Number.isNaN(occurrence.examDate.valueOf())
      ? occurrence.examDate.toISOString().slice(0, 10)
      : "";

  return JSON.stringify([
    examID.toHexString(),
    String(occurrence.year),
    examDate,
    normalizedOccurrenceText(occurrence.shift),
    normalizedOccurrenceText(occurrence.stage),
    normalizedOccurrenceText(occurrence.paper),
  ]);
};

// Answer-dependent admin, validation, migration, and scoring paths must explicitly
// select correctOptionKey. Public APIs must shape responses to omit it and explanations.
// Cross-field edits must load a document, apply changes, and save; runValidators on
// findByIdAndUpdate does not run this document-level validation.
QuestionSchema.pre("validate", function () {
  const declaredLanguages = Array.isArray(this.availableLanguages)
    ? this.availableLanguages
    : [];
  const languageSet = new Set(declaredLanguages);
  const questionContent =
    this.content &&
    typeof this.content === "object" &&
    !Array.isArray(this.content)
      ? this.content
      : {};
  const hasCorrectOptionKey =
    typeof this.correctOptionKey === "string" &&
    this.correctOptionKey.trim().length > 0;

  if (
    this.correctOptionKey !== undefined &&
    this.correctOptionKey !== null &&
    !hasCorrectOptionKey
  ) {
    this.invalidate("correctOptionKey", "correctOptionKey cannot be empty");
  }

  for (const language of ["en", "hi"]) {
    const languageContent = questionContent[language];
    if (!languageSet.has(language)) {
      if (languageContent) {
        this.invalidate(
          `content.${language}`,
          `${language} content is not listed in availableLanguages`,
        );
      }
      continue;
    }

    if (
      !languageContent ||
      typeof languageContent !== "object" ||
      Array.isArray(languageContent)
    ) {
      this.invalidate(
        `content.${language}`,
        `Content is required for available language ${language}`,
      );
      continue;
    }

    const questionItem = languageContent.question;
    const hasCommonQuestionImage =
      typeof this.questionImage?.url === "string" &&
      this.questionImage.url.trim().length > 0;
    if (
      !hasText(questionItem) &&
      !hasImage(questionItem) &&
      !hasCommonQuestionImage
    ) {
      this.invalidate(
        `content.${language}.question`,
        "Question content must include text or an image",
      );
    }

    const options = languageContent.options;
    if (!Array.isArray(options)) {
      this.invalidate(
        `content.${language}.options`,
        "Each language must provide an options array",
      );
      continue;
    }
    if (options.length < 2) {
      this.invalidate(
        `content.${language}.options`,
        "Each language must have at least two answer options",
      );
    }

    const optionKeys = [];
    for (const [index, option] of options.entries()) {
      if (!option || typeof option !== "object" || Array.isArray(option)) {
        this.invalidate(
          `content.${language}.options.${index}`,
          "Option cannot be null and must be an object",
        );
        continue;
      }

      if (typeof option.key === "string" && option.key.length > 0) {
        optionKeys.push(option.key);
      }

      if (
        !option.content ||
        typeof option.content !== "object" ||
        Array.isArray(option.content)
      ) {
        this.invalidate(
          `content.${language}.options.${index}.content`,
          "Option content must be an object",
        );
        continue;
      }

      if (!hasText(option.content) && !hasImage(option.content)) {
        this.invalidate(
          `content.${language}.options.${index}.content`,
          "Each option must include text or an image",
        );
      }
    }

    if (new Set(optionKeys).size !== optionKeys.length) {
      this.invalidate(
        `content.${language}.options`,
        "Option keys must be unique within each language",
      );
    }

    if (
      languageContent.explanation !== undefined &&
      languageContent.explanation !== null
    ) {
      if (
        typeof languageContent.explanation !== "object" ||
        Array.isArray(languageContent.explanation) ||
        (!hasText(languageContent.explanation) &&
          !hasImage(languageContent.explanation))
      ) {
        this.invalidate(
          `content.${language}.explanation`,
          "Explanation content must include text or an image",
        );
      }
    }

    if (hasCorrectOptionKey && !optionKeys.includes(this.correctOptionKey)) {
      this.invalidate(
        "correctOptionKey",
        `Correct option key is missing from ${language} options`,
      );
    }
  }

  if (languageSet.has("en") && languageSet.has("hi")) {
    const getOptionKeys = (language) => {
      const options = questionContent[language]?.options;
      if (!Array.isArray(options)) return [];
      return options
        .filter(
          (option) =>
            option &&
            typeof option === "object" &&
            typeof option.key === "string" &&
            option.key.length > 0,
        )
        .map((option) => option.key);
    };
    const englishKeys = getOptionKeys("en");
    const hindiKeys = getOptionKeys("hi");
    if (
      englishKeys.length !== hindiKeys.length ||
      englishKeys.some((key) => !hindiKeys.includes(key))
    ) {
      this.invalidate(
        "content.hi.options",
        "English and Hindi versions must use matching option keys",
      );
    }
  }

  if (this.status === "published" && !this.correctOptionKey) {
    this.invalidate(
      "correctOptionKey",
      "Published questions require a correct option key",
    );
  }

  if (this.legacyReference === null) {
    this.invalidate(
      "legacyReference",
      "legacyReference must be omitted or contain all three legacy IDs",
    );
  }

  const previousYearReferences = Array.isArray(this.previousYearReferences)
    ? this.previousYearReferences
    : [];
  const seenOccurrences = new Set();
  for (const [index, occurrence] of previousYearReferences.entries()) {
    if (!occurrence || typeof occurrence !== "object") {
      this.invalidate(
        `previousYearReferences.${index}`,
        "Previous-year occurrence cannot be null",
      );
      continue;
    }

    const occurrenceKey = getPreviousYearOccurrenceKey(occurrence);
    if (occurrenceKey && seenOccurrences.has(occurrenceKey)) {
      this.invalidate(
        `previousYearReferences.${index}`,
        "Duplicate previous-year occurrence",
      );
    } else if (occurrenceKey) {
      seenOccurrences.add(occurrenceKey);
    }
  }
});

QuestionSchema.index({
  subjectID: 1,
  status: 1,
  difficulty: 1,
  createdAt: -1,
  _id: -1,
});
QuestionSchema.index({
  topicID: 1,
  status: 1,
  createdAt: -1,
  _id: -1,
});
QuestionSchema.index({
  status: 1,
  createdAt: -1,
  _id: -1,
});
QuestionSchema.index({
  examIDs: 1,
  status: 1,
  createdAt: -1,
  _id: -1,
});
QuestionSchema.index({
  "previousYearReferences.examID": 1,
  "previousYearReferences.year": -1,
  status: 1,
});
QuestionSchema.index({
  availableLanguages: 1,
  status: 1,
  createdAt: -1,
  _id: -1,
});
QuestionSchema.index(
  {
    "legacyReference.testID": 1,
    "legacyReference.subjectID": 1,
    "legacyReference.questionID": 1,
  },
  {
    unique: true,
    partialFilterExpression: {
      "legacyReference.testID": { $exists: true },
      "legacyReference.subjectID": { $exists: true },
      "legacyReference.questionID": { $exists: true },
    },
  },
);

// ========================================
// GENERATE QUESTION FINGERPRINTS
// ========================================

QuestionSchema.pre("validate", function () {
  // Historical duplicate records
  if (this.duplicateOf) {
    if (this.status !== "archived") {
      this.invalidate("duplicateOf", "Duplicate records must remain archived");
    }

    if (this.duplicateOf.equals(this._id)) {
      this.invalidate(
        "duplicateOf",
        "A question cannot be a duplicate of itself",
      );
    }

    this.set("fingerprints.en", undefined);
    this.set("fingerprints.hi", undefined);

    return;
  }

  // Generate fingerprints from the final document
  const fingerprints = generateQuestionFingerprints(this);

  // Replace previous fingerprint values
  this.set("fingerprints.en", fingerprints.en);

  this.set("fingerprints.hi", fingerprints.hi);

  // Every declared language needs a fingerprint
  for (const language of this.availableLanguages || []) {
    if (!fingerprints[language]) {
      this.invalidate(
        `fingerprints.${language}`,
        `Unable to generate fingerprint for ${language}`,
      );
    }
  }
});

// Tests and attempts must pin this revision or store a content snapshot.
export default mongoose.model("Question", QuestionSchema, "questions_v2");

```


### A1. Legacy model source (continued)

#### `models\AttemptSchema.js`

```js
import mongoose from "mongoose";

const AttemptSchema = mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "userModel",
    required: true,
  },
  testID: { type: mongoose.Schema.Types.ObjectId, ref: "Test", required: true },
  answers: [
    {
      subjectId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Test.subjects",
        required: true,
      },
      questionId: { type: mongoose.Schema.Types.ObjectId, required: true },
      selectedOptionIndex: { type: Number, required: true },
    },
  ],
  score:{type:Number, default:0},
  submittedAt: { type: Date, default: Date.now },
});

export default mongoose.model("Attempt", AttemptSchema)
```

### A2. V2 model source (continued)

#### `models\v2\Test.js`

```js
import mongoose from "mongoose";
import mediaSchema from "../common/mediaSchema.js";

const { Schema } = mongoose;

// ========================================
// LOCALIZED TEXT
// ========================================

const localizedTextSchema = new Schema(
  {
    en: {
      type: String,
      trim: true,
      default: "",
    },

    hi: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { _id: false },
);

// ========================================
// QUESTION REFERENCE
// ========================================

const testQuestionSchema = new Schema(
  {
    questionID: {
      type: Schema.Types.ObjectId,
      ref: "Question",
      required: true,
    },

    // Question revision used by this test
    questionRevision: {
      type: Number,
      default: null,
      min: 1,

      validate: {
        validator: (value) => value === null || Number.isInteger(value),
      },
    },

    order: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isInteger,
    },
  },
  { _id: false },
);

// ========================================
// TEST SECTION
// ========================================

const testSectionSchema = new Schema({
  // Embedded section ID from ExamPattern
  patternSectionID: {
    type: Schema.Types.ObjectId,
    default: null,
  },

  subjectID: {
    type: Schema.Types.ObjectId,
    ref: "Subject",
    required: true,
  },

  name: {
    type: String,
    required: true,
    trim: true,
  },

  order: {
    type: Number,
    required: true,
    min: 1,
    validate: Number.isInteger,
  },

  questions: {
    type: [testQuestionSchema],
    default: [],
  },
});

// ========================================
// PRACTICE TEST SETTINGS
// ========================================

const practiceSettingsSchema = new Schema(
  {
    // Null means no time limit
    durationSeconds: {
      type: Number,
      default: null,
      min: 1,

      validate: {
        validator: (value) => value === null || Number.isInteger(value),
      },
    },

    correctMarks: {
      type: Number,
      default: 1,
      min: 0.001,
      validate: Number.isFinite,
    },

    negativeMarks: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isFinite,
    },

    showExplanationAfterAnswer: {
      type: Boolean,
      default: true,
    },
  },
  { _id: false },
);

const submissionSettingsSchema = new Schema(
  {
    autoSubmitOnTimeout: {
      type: Boolean,
      default: null,
    },
  },
  { _id: false },
);

// ========================================
// PREVIOUS YEAR PAPER METADATA
// ========================================

const pyqDetailsSchema = new Schema(
  {
    year: {
      type: Number,
      required: true,
      min: 1900,
      max: 2100,
      validate: Number.isInteger,
    },

    examDate: {
      type: Date,
      default: null,
    },

    shift: {
      type: String,
      trim: true,
      default: "",
    },

    stage: {
      type: String,
      trim: true,
      default: "",
    },

    paper: {
      type: String,
      trim: true,
      default: "",
    },

    sourceReference: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { _id: false },
);

// ========================================
// MAIN TEST SCHEMA
// ========================================

const TestSchema = new Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },

    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,

      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    },

    localizedTitle: {
      type: localizedTextSchema,
      default: () => ({}),
    },

    description: {
      type: localizedTextSchema,
      default: () => ({}),
    },

    testType: {
      type: String,

      enum: ["mock", "pyq", "sectional", "practice"],

      required: true,
    },

    examID: {
      type: Schema.Types.ObjectId,
      ref: "Exam",
      default: null,
    },

    patternID: {
      type: Schema.Types.ObjectId,
      ref: "ExamPattern",
      default: null,
    },

    patternVersion: {
      type: Number,
      default: null,
      min: 1,

      validate: {
        validator: (value) => value === null || Number.isInteger(value),
      },
    },

    // For independent subject practice tests
    subjectID: {
      type: Schema.Types.ObjectId,
      ref: "Subject",
      default: null,
    },

    topicID: {
      type: Schema.Types.ObjectId,
      ref: "Topic",
      default: null,
    },

    availableLanguages: {
      type: [
        {
          type: String,
          enum: ["en", "hi"],
        },
      ],

      required: true,

      validate: {
        validator: (languages) =>
          Array.isArray(languages) &&
          languages.length > 0 &&
          new Set(languages).size === languages.length,

        message: "Invalid test languages",
      },
    },

    defaultLanguage: {
      type: String,
      enum: ["en", "hi"],
      required: true,
    },

    sections: {
      type: [testSectionSchema],
      default: [],
    },

    practiceSettings: {
      type: practiceSettingsSchema,
      default: null,
    },

    submissionSettings: {
      type: submissionSettingsSchema,
      default: () => ({}),
    },

    pyqDetails: {
      type: pyqDetailsSchema,
      default: null,
    },

    media: {
      logo: {
        type: mediaSchema,
        default: null,
      },

      coverImage: {
        type: mediaSchema,
        default: null,
      },
    },

    // Future paid test compatibility
    accessType: {
      type: String,
      enum: ["free", "paid"],
      default: "free",
    },

    pricePaise: {
      type: Number,
      min: 0,
      default: 0,
      validate: Number.isInteger,
    },

    displayOrder: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isInteger,
    },

    isFeatured: {
      type: Boolean,
      default: false,
    },

    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      default: "draft",
      required: true,
    },

    // Existing test migration compatibility
    legacyTestID: {
      type: Schema.Types.ObjectId,
      ref: "Test",
      default: null,
    },

    publishedAt: {
      type: Date,
      default: null,
    },

    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "userModel",
      default: null,
    },

    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: "userModel",
      default: null,
    },

    schemaVersion: {
      type: Number,
      default: 2,
    },
  },

  {
    timestamps: true,

    optimisticConcurrency: true,

    collection: "tests_v2",

    toJSON: {
      virtuals: true,

      transform: function (doc, ret) {
        ret.testID = ret._id;

        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

// ========================================
// TEST VALIDATION
// ========================================

TestSchema.pre("validate", function () {
  const isPractice = this.testType === "practice";

  const sections = this.sections || [];

  // Validate default language
  if (!this.availableLanguages?.includes(this.defaultLanguage)) {
    this.invalidate(
      "defaultLanguage",
      "Default language must be available in the test",
    );
  }

  // ========================================
  // PRACTICE TEST VALIDATION
  // ========================================

  if (isPractice) {
    if (!this.subjectID) {
      this.invalidate("subjectID", "Subject is required for practice tests");
    }

    if (this.examID || this.patternID || this.patternVersion != null) {
      this.invalidate("patternID", "Practice tests cannot use an exam pattern");
    }

    if (!this.practiceSettings) {
      this.invalidate("practiceSettings", "Practice settings are required");
    }
  }

  // ========================================
  // GOVERNMENT EXAM TEST VALIDATION
  // ========================================

  if (!isPractice) {
    if (!this.examID) {
      this.invalidate("examID", "Exam ID is required");
    }

    if (!this.patternID) {
      this.invalidate("patternID", "Exam pattern is required");
    }

    if (!this.patternVersion) {
      this.invalidate("patternVersion", "Pattern version is required");
    }

    if (this.practiceSettings) {
      this.invalidate(
        "practiceSettings",
        "Government exam tests use pattern settings",
      );
    }

    if (this.subjectID || this.topicID) {
      this.invalidate(
        "subjectID",
        "Government exam subjects are defined through sections",
      );
    }
  }

  // ========================================
  // PYQ VALIDATION
  // ========================================

  if (this.testType === "pyq" && !this.pyqDetails) {
    this.invalidate("pyqDetails", "Previous year paper details are required");
  }

  if (this.testType !== "pyq" && this.pyqDetails) {
    this.invalidate(
      "pyqDetails",
      "PYQ details are only allowed for previous year papers",
    );
  }

  // ========================================
  // PRICE VALIDATION
  // ========================================

  if (this.accessType === "free" && this.pricePaise !== 0) {
    this.invalidate("pricePaise", "Free tests must have zero price");
  }

  if (this.accessType === "paid" && this.pricePaise <= 0) {
    this.invalidate("pricePaise", "Paid tests must have a positive price");
  }

  // ========================================
  // SECTION AND QUESTION VALIDATION
  // ========================================

  const usedQuestionIDs = new Set();
  const usedSectionOrders = new Set();
  const usedPatternSections = new Set();

  if (sections.some((section) => !section)) {
    this.invalidate("sections", "Invalid test section");

    return;
  }

  for (const section of sections) {
    if (usedSectionOrders.has(section.order)) {
      this.invalidate("sections", "Section orders must be unique");
    }

    usedSectionOrders.add(section.order);

    // Government exam section
    if (!isPractice) {
      if (!section.patternSectionID) {
        this.invalidate("sections", "Pattern section ID is required");
      } else {
        const sectionID = section.patternSectionID.toString();

        if (usedPatternSections.has(sectionID)) {
          this.invalidate("sections", "Pattern sections must be unique");
        }

        usedPatternSections.add(sectionID);
      }
    }

    // Practice test section
    if (isPractice) {
      if (section.patternSectionID) {
        this.invalidate(
          "sections",
          "Practice sections cannot reference an exam pattern",
        );
      }

      if (this.subjectID && !section.subjectID?.equals(this.subjectID)) {
        this.invalidate(
          "sections",
          "Practice sections must belong to the selected subject",
        );
      }
    }

    const questionOrders = new Set();

    // Check every selected question
    for (const question of section.questions || []) {
      if (!question?.questionID) {
        this.invalidate("sections", "Invalid question reference");

        continue;
      }

      const questionID = question.questionID.toString();

      // Same question cannot occur twice in one test
      if (usedQuestionIDs.has(questionID)) {
        this.invalidate(
          "sections",
          "Duplicate questions are not allowed in a test",
        );
      }

      usedQuestionIDs.add(questionID);

      if (questionOrders.has(question.order)) {
        this.invalidate(
          "sections",
          "Question orders must be unique within a section",
        );
      }

      questionOrders.add(question.order);

      if (this.status === "published" && !question.questionRevision) {
        this.invalidate(
          "sections",
          "Published tests must pin question revisions",
        );
      }
    }

    if (this.status === "published" && !section.questions?.length) {
      this.invalidate("sections", "Published test sections cannot be empty");
    }
  }

  if (this.status === "published" && sections.length === 0) {
    this.invalidate("sections", "Published tests require at least one section");
  }
});
// ========================================
// TOTAL QUESTIONS - CALCULATED
// ========================================

TestSchema.virtual("totalQuestions").get(function () {
  return (this.sections || []).reduce(
    (total, section) => total + (section?.questions?.length || 0),
    0,
  );
});

// ========================================
// TEST INDEXES
// ========================================

TestSchema.index(
  {
    examID: 1,
    subjectID: 1,
    topicID: 1,
    slug: 1,
  },
  {
    unique: true,
  },
);

TestSchema.index({
  examID: 1,
  status: 1,
  testType: 1,
  displayOrder: 1,
});

TestSchema.index({
  subjectID: 1,
  topicID: 1,
  status: 1,
  displayOrder: 1,
});

TestSchema.index({
  testType: 1,
  status: 1,
  displayOrder: 1,
});

TestSchema.index({
  examID: 1,
  "pyqDetails.year": -1,
  status: 1,
});

TestSchema.index(
  {
    legacyTestID: 1,
  },
  {
    unique: true,

    partialFilterExpression: {
      legacyTestID: {
        $type: "objectId",
      },
    },
  },
);

// ========================================
// EXPORT MODEL
// ========================================

export default mongoose.model("TestV2", TestSchema, "tests_v2");
```

#### `models\v2\Attempt.js`

```js
import mongoose from "mongoose";

const { Schema } = mongoose;

// ========================================
// QUESTION SNAPSHOT SCHEMA
// ========================================

const questionSnapshotSchema = new Schema(
  {
    questionID: {
      type: Schema.Types.ObjectId,
      ref: "Question",
      required: true,
    },

    questionRevision: {
      type: Number,
      required: true,
      min: 1,
    },

    order: {
      type: Number,
      required: true,
      min: 1,
    },

    availableLanguages: {
      type: [String],
      required: true,
    },

    questionType: {
      type: String,
      enum: ["single_choice"],
      default: "single_choice",
    },

    content: {
      type: Schema.Types.Mixed,
      required: true,
    },

    questionImage: {
      type: Schema.Types.Mixed,
      default: null,
    },

    correctOptionKey: {
      type: String,
      required: true,
    },
  },
  { _id: false },
);

// ========================================
// SECTION SNAPSHOT SCHEMA
// ========================================

const sectionSnapshotSchema = new Schema(
  {
    sectionID: {
      type: Schema.Types.ObjectId,
      required: true,
    },

    patternSectionID: {
      type: Schema.Types.ObjectId,
      default: null,
    },

    subjectID: {
      type: Schema.Types.ObjectId,
      ref: "Subject",
      required: true,
    },

    key: {
      type: String,
      default: null,
    },

    name: {
      type: String,
      required: true,
    },

    localizedName: {
      type: Schema.Types.Mixed,
      default: null,
    },

    order: {
      type: Number,
      required: true,
      min: 1,
    },

    marking: {
      correctMarks: {
        type: Number,
        required: true,
        min: 0,
      },

      negativeMarks: {
        type: Number,
        default: 0,
        min: 0,
      },

      unattemptedMarks: {
        type: Number,
        default: 0,
      },
    },

    questions: {
      type: [questionSnapshotSchema],
      required: true,
    },
  },
  { _id: false },
);

// ========================================
// TEST SNAPSHOT SCHEMA
// ========================================

const testSnapshotSchema = new Schema(
  {
    title: {
      type: String,
      required: true,
    },

    localizedTitle: {
      type: Schema.Types.Mixed,
      default: null,
    },

    examName: {
      type: String,
      default: null,
    },

    availableLanguages: {
      type: [String],
      required: true,
    },

    defaultLanguage: {
      type: String,
      enum: ["en", "hi"],
      required: true,
    },

    totalQuestions: {
      type: Number,
      required: true,
      min: 1,
    },

    totalMarks: {
      type: Number,
      required: true,
      min: 0,
    },

    rules: {
      type: Schema.Types.Mixed,
      required: true,
    },

    timing: {
      type: Schema.Types.Mixed,
      required: true,
    },

    sections: {
      type: [sectionSnapshotSchema],
      required: true,
    },
  },
  { _id: false },
);

// ========================================
// STUDENT RESPONSE SCHEMA
// ========================================

const responseSchema = new Schema(
  {
    sectionID: {
      type: Schema.Types.ObjectId,
      required: true,
    },

    questionID: {
      type: Schema.Types.ObjectId,
      ref: "Question",
      required: true,
    },

    selectedOptionKey: {
      type: String,
      default: null,
    },

    isVisited: {
      type: Boolean,
      default: false,
    },

    isMarkedForReview: {
      type: Boolean,
      default: false,
    },

    isAnswerLocked: {
      type: Boolean,
      default: false,
    },

    answeredAt: {
      type: Date,
      default: null,
    },

    lastSavedAt: {
      type: Date,
      default: null,
    },
  },
  { _id: false },
);

// ========================================
// TIMING GROUP SCHEMA
// ========================================

const timingGroupSchema = new Schema(
  {
    key: {
      type: String,
      required: true,
    },

    name: {
      type: String,
      required: true,
    },

    sectionIDs: [
      {
        type: Schema.Types.ObjectId,
        required: true,
      },
    ],

    order: {
      type: Number,
      required: true,
      min: 1,
    },

    durationSeconds: {
      type: Number,
      required: true,
      min: 1,
    },

    status: {
      type: String,
      enum: ["locked", "active", "completed"],
      default: "locked",
    },

    startedAt: {
      type: Date,
      default: null,
    },

    deadlineAt: {
      type: Date,
      default: null,
    },

    completedAt: {
      type: Date,
      default: null,
    },
  },
  { _id: false },
);

// ========================================
// SECTION RESULT SCHEMA
// ========================================

const sectionResultSchema = new Schema(
  {
    sectionID: {
      type: Schema.Types.ObjectId,
      required: true,
    },

    sectionName: {
      type: String,
      required: true,
    },

    totalQuestions: {
      type: Number,
      required: true,
    },

    attempted: {
      type: Number,
      default: 0,
    },

    correct: {
      type: Number,
      default: 0,
    },

    wrong: {
      type: Number,
      default: 0,
    },

    unattempted: {
      type: Number,
      default: 0,
    },

    marksObtained: {
      type: Number,
      default: 0,
    },

    maximumMarks: {
      type: Number,
      default: 0,
    },

    accuracy: {
      type: Number,
      default: 0,
    },

    percentage: {
      type: Number,
      default: 0,
    },
  },
  { _id: false },
);

// ========================================
// FINAL RESULT SCHEMA
// ========================================

const resultSchema = new Schema(
  {
    totalQuestions: Number,

    attempted: Number,

    correct: Number,

    wrong: Number,

    unattempted: Number,

    marksObtained: Number,

    maximumMarks: Number,

    accuracy: Number,

    percentage: Number,

    timeTakenSeconds: Number,

    sectionWiseResults: {
      type: [sectionResultSchema],
      default: [],
    },

    calculatedAt: Date,
  },
  { _id: false },
);

// ========================================
// MAIN ATTEMPT SCHEMA
// ========================================

const AttemptSchema = new Schema(
  {
    // STUDENT REFERENCE

    userId: {
      type: Schema.Types.ObjectId,
      ref: "userModel",
      required: true,
      immutable: true,
    },

    // TEST REFERENCES

    testID: {
      type: Schema.Types.ObjectId,
      ref: "TestV2",
      required: true,
      immutable: true,
    },

    examID: {
      type: Schema.Types.ObjectId,
      ref: "Exam",
      default: null,
      immutable: true,
    },

    patternID: {
      type: Schema.Types.ObjectId,
      ref: "ExamPattern",
      default: null,
      immutable: true,
    },

    patternVersion: {
      type: Number,
      default: null,
      immutable: true,
    },

    testType: {
      type: String,
      enum: ["mock", "pyq", "sectional", "practice"],
      required: true,
      immutable: true,
    },

    // PRIVATE TEST SNAPSHOT

    testSnapshot: {
      type: testSnapshotSchema,
      required: true,
      immutable: true,
      select: false,
    },

    // LANGUAGE

    selectedLanguage: {
      type: String,
      enum: ["en", "hi"],
      required: true,
    },

    // ATTEMPT STATUS

    status: {
      type: String,
      enum: ["in_progress", "submitted", "abandoned"],
      default: "in_progress",
    },

    // ====================================
    // TIMING STATE
    // ====================================

    timingState: {
      mode: {
        type: String,
        enum: ["overall", "grouped", "untimed"],
        required: true,
      },

      deadlineAt: {
        type: Date,
        default: null,
      },

      currentGroupKey: {
        type: String,
        default: null,
      },

      groups: {
        type: [timingGroupSchema],
        default: [],
      },
    },

    // ====================================
    // ANSWERS AND NAVIGATION
    // ====================================

    responses: {
      type: [responseSchema],
      default: [],
    },

    currentSectionID: {
      type: Schema.Types.ObjectId,
      default: null,
    },

    currentQuestionID: {
      type: Schema.Types.ObjectId,
      default: null,
    },

    // ====================================
    // ATTEMPT TIMESTAMPS
    // ====================================

    startedAt: {
      type: Date,
      required: true,
      immutable: true,
    },

    lastActivityAt: {
      type: Date,
      default: Date.now,
    },

    submittedAt: {
      type: Date,
      default: null,
    },

    abandonedAt: {
      type: Date,
      default: null,
    },

    submissionReason: {
      type: String,
      enum: ["manual", "timeout", null],
      default: null,
    },

    // ====================================
    // RESULT
    // ====================================

    result: {
      type: resultSchema,
      default: null,
    },

    schemaVersion: {
      type: Number,
      default: 2,
      immutable: true,
    },
  },

  {
    timestamps: true,

    collection: "attempts_v2",

    optimisticConcurrency: true,

    toJSON: {
      virtuals: true,

      transform: function (doc, ret) {
        ret.attemptID = ret._id;

        delete ret._id;
        delete ret.__v;

        // Protect correct answers and explanations
        delete ret.testSnapshot;
      },
    },
  },
);

// ========================================
// INDEXES
// ========================================

// Student attempt history

AttemptSchema.index({
  userId: 1,
  status: 1,
  createdAt: -1,
});

// Test-wise attempts

AttemptSchema.index({
  testID: 1,
  status: 1,
});

// Prevent duplicate active attempts

AttemptSchema.index(
  {
    userId: 1,
    testID: 1,
  },
  {
    unique: true,
    name: "unique_active_attempt",

    partialFilterExpression: {
      status: "in_progress",
    },
  },
);

// Overall timer lookup

AttemptSchema.index({
  status: 1,
  "timingState.deadlineAt": 1,
});

// Group timer lookup

AttemptSchema.index({
  status: 1,
  "timingState.groups.deadlineAt": 1,
});

// ========================================
// MODEL EXPORT
// ========================================

export default mongoose.model("AttemptV2", AttemptSchema, "attempts_v2");
```

### B1. Fingerprint helper, existing migration scripts, and DB connector

#### `library\questionFingerprint\index.js`

```js
import { createHash } from "node:crypto";

const normalizeText = (value) => {
  if (typeof value !== "string") return "";

  return value.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
};

const generateHash = (value) => {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
};

const normalizeMedia = (image) => {
  if (!image) return null;

  return image.publicID || image.url || null;
};

export const generateLanguageFingerprint = (question, language) => {
  const content = question.content?.[language];

  if (!content || !question.subjectID) {
    return undefined;
  }

  if (
    !Array.isArray(content.options) ||
    content.options.length < 2 ||
    content.options.some((option) => !option?.content)
  ) {
    return undefined;
  }

  const normalizedOptions = content.options
    .map((option) =>
      JSON.stringify({
        text: normalizeText(option.content.text),
        image: normalizeMedia(option.content.image),
      }),
    )
    .sort();

  return generateHash({
    subjectID: question.subjectID.toString(),
    language,
    questionType: question.questionType || "single_choice",
    question: normalizeText(content.question?.text),
    commonImage: normalizeMedia(question.questionImage),
    questionImage: normalizeMedia(content.question?.image),
    options: normalizedOptions,
  });
};

export const generateQuestionFingerprints = (question) => {
  const fingerprints = {};

  for (const language of ["en", "hi"]) {
    if (question.availableLanguages?.includes(language)) {
      const fingerprint = generateLanguageFingerprint(question, language);

      if (fingerprint) {
        fingerprints[language] = fingerprint;
      }
    }
  }

  return fingerprints;
};
```

#### `scripts\backfillQuestionFingerprints.js`

```js
import "dotenv/config";
import mongoose from "mongoose";
import dns from "node:dns";

import { generateQuestionFingerprints } from "../library/questionFingerprint/index.js";

// Reuse existing backend DNS configuration
dns.setServers(["8.8.8.8", "1.1.1.1"]);

// ========================================
// FINGERPRINT MIGRATION - DRY RUN
// ========================================

const runMigration = async () => {
  try {
    const expectedDB = process.argv
      .find((arg) => arg.startsWith("--db="))
      ?.split("=")[1];

    if (!expectedDB || expectedDB !== process.env.DB_NAME) {
      throw new Error(
        "Provide the correct development database name using --db=YOUR_DB_NAME",
      );
    }

    if (!process.env.MONGO_URI) {
      throw new Error("MONGO_URI is missing");
    }

    // Connect without modifying model indexes
    await mongoose.connect(process.env.MONGO_URI, {
      dbName: expectedDB,
      autoIndex: false,
      autoCreate: false,
    });

    console.log("Database connected:", mongoose.connection.name);

    const collection = mongoose.connection.collection("questions_v2");

    const questions = await collection
      .find({})
      .sort({
        createdAt: 1,
        _id: 1,
      })
      .toArray();

    const fingerprintGroups = new Map();

    const invalidQuestions = [];
    const existingDuplicates = [];

    let validQuestions = 0;

    // ========================================
    // SCAN ALL QUESTIONS
    // ========================================

    for (const question of questions) {
      const questionID = question._id.toString();

      // Skip previously linked duplicates
      if (question.duplicateOf) {
        existingDuplicates.push({
          questionID,

          duplicateOf: question.duplicateOf.toString(),

          status: question.status,
        });

        continue;
      }

      const fingerprints = generateQuestionFingerprints(question);

      const languages = question.availableLanguages || [];

      const missingLanguages = languages.filter((lang) => !fingerprints[lang]);

      if (languages.length === 0 || missingLanguages.length > 0) {
        invalidQuestions.push({
          questionID,

          reason: "Unable to generate all language fingerprints",

          missingLanguages,
        });

        continue;
      }

      validQuestions++;

      // Group fingerprints by language
      for (const [language, fingerprint] of Object.entries(fingerprints)) {
        const groupKey = `${language}:${fingerprint}`;

        if (!fingerprintGroups.has(groupKey)) {
          fingerprintGroups.set(groupKey, []);
        }

        fingerprintGroups.get(groupKey).push({
          questionID,

          language,

          question: question.content?.[language]?.question?.text || "",

          correctAnswer:
            question.content?.[language]?.options?.find(
              (option) => option.key === question.correctOptionKey,
            )?.content || null,

          status: question.status,

          createdAt: question.createdAt,
        });
      }
    }

    // ========================================
    // IDENTIFY DUPLICATE GROUPS
    // ========================================

    const duplicateGroups = [];

    for (const [key, records] of fingerprintGroups.entries()) {
      if (records.length > 1) {
        duplicateGroups.push({
          fingerprint: key,
          records,
        });
      }
    }

    // ========================================
    // MIGRATION REPORT
    // ========================================

    const report = {
      mode: "DRY_RUN",

      database: mongoose.connection.name,

      totalQuestions: questions.length,

      validQuestions,

      existingLinkedDuplicates: existingDuplicates.length,

      duplicateGroups: duplicateGroups.length,

      invalidQuestions: invalidQuestions.length,

      details: {
        duplicateGroups,
        invalidQuestions,
        existingDuplicates,
      },
    };

    console.log(JSON.stringify(report, null, 2));

    console.log("\nDry run completed. No database records modified.");
  } catch (error) {
    console.error("Migration failed:", error.message);

    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

runMigration();
```

#### `scripts\applyQuestionFingerprintMigration.js`

```js
import "dotenv/config";
import mongoose from "mongoose";
import dns from "node:dns";

import { generateQuestionFingerprints } from "../library/questionFingerprint/index.js";

dns.setServers(["8.8.8.8", "1.1.1.1"]);

// ========================================
// REVIEWED DUPLICATE MAPPING
// Duplicate ID -> Original ID
// ========================================

const duplicateMapping = new Map([
  ["6b277ab943ef8e24e3d92d8a", "6b277a8343ef8e24e3d92d81"],
  ["6b277ae843ef8e24e3d92d9b", "6b277a8343ef8e24e3d92d81"],
  ["6b277ab943ef8e24e3d92d8e", "6b277a8343ef8e24e3d92d85"],
  ["6b277ac443ef8e24e3d92d96", "6b277a8343ef8e24e3d92d85"],
  ["6b277ae943ef8e24e3d92d9f", "6b277a8343ef8e24e3d92d85"],
]);

// ========================================
// COMPARE COMPLETE QUESTION DATA
// ========================================

const comparableQuestionData = (question) => ({
  subjectID: question.subjectID,
  topicID: question.topicID ?? null,
  tags: question.tags ?? [],
  availableLanguages: question.availableLanguages,
  questionImage: question.questionImage ?? null,
  content: question.content,
  questionType: question.questionType,
  correctOptionKey: question.correctOptionKey,
  difficulty: question.difficulty,
  examIDs: question.examIDs ?? [],
  sourceMetadata: question.sourceMetadata ?? null,
  previousYearReferences: question.previousYearReferences ?? [],
  legacyReference: question.legacyReference ?? null,
  schemaVersion: question.schemaVersion,
});

const stableJSON = (value) => {
  const plain = JSON.parse(JSON.stringify(value));

  const sortKeys = (item) => {
    if (Array.isArray(item)) {
      return item.map(sortKeys);
    }

    if (item && typeof item === "object") {
      return Object.fromEntries(
        Object.keys(item)
          .sort()
          .map((key) => [key, sortKeys(item[key])]),
      );
    }

    return item;
  };

  return JSON.stringify(sortKeys(plain));
};

// ========================================
// APPLY MIGRATION
// ========================================

const runMigration = async () => {
  let session;

  try {
    const expectedDB = process.argv
      .find((arg) => arg.startsWith("--db="))
      ?.split("=")[1];

    const shouldApply = process.argv.includes("--apply");

    // Restrict migration to development database
    if (expectedDB !== "testpro_v2_dev" || expectedDB !== process.env.DB_NAME) {
      throw new Error("Migration is restricted to testpro_v2_dev");
    }

    if (!process.env.MONGO_URI) {
      throw new Error("MONGO_URI is missing");
    }

    await mongoose.connect(process.env.MONGO_URI, {
      dbName: expectedDB,
      autoIndex: false,
      autoCreate: false,
    });

    console.log("Database connected:", mongoose.connection.name);

    const collection = mongoose.connection.collection("questions_v2");

    const questions = await collection.find({}).toArray();

    // Stop if database changed since review
    if (questions.length !== 11) {
      throw new Error(
        "Question count changed. Run a new duplicate audit before migration.",
      );
    }

    const questionMap = new Map(
      questions.map((question) => [question._id.toString(), question]),
    );

    const operations = [];
    const fingerprintOwners = new Map();

    let canonicalCount = 0;
    let duplicateCount = 0;

    // ========================================
    // PREPARE MIGRATION OPERATIONS
    // ========================================

    for (const question of questions) {
      const questionID = question._id.toString();

      const originalID = duplicateMapping.get(questionID);

      // ----------------------------------------
      // Process verified duplicate
      // ----------------------------------------

      if (originalID) {
        const original = questionMap.get(originalID);

        if (!original) {
          throw new Error(`Original question not found: ${originalID}`);
        }

        if (original.duplicateOf) {
          throw new Error(
            "Original question cannot itself be a linked duplicate",
          );
        }

        // Compare actual content and metadata before linking
        const sameData =
          stableJSON(comparableQuestionData(question)) ===
          stableJSON(comparableQuestionData(original));

        if (!sameData) {
          throw new Error(
            `Question metadata or content differs: ${questionID}`,
          );
        }

        // Handle previously migrated duplicate
        if (question.duplicateOf) {
          if (
            question.duplicateOf.toString() !== originalID ||
            question.status !== "archived"
          ) {
            throw new Error(
              `Unexpected existing duplicate link: ${questionID}`,
            );
          }

          if (question.fingerprints?.en || question.fingerprints?.hi) {
            throw new Error(
              `Linked duplicate still has fingerprints: ${questionID}`,
            );
          }

          duplicateCount++;
          continue;
        }

        // Only archive the reviewed draft copies
        if (question.status !== "draft" || original.status !== "draft") {
          throw new Error(`Question status has changed: ${questionID}`);
        }

        operations.push({
          updateOne: {
            filter: {
              _id: question._id,
              __v: question.__v ?? 0,
              status: "draft",
            },

            update: {
              $set: {
                status: "archived",
                duplicateOf: original._id,
                updatedAt: new Date(),
              },

              $unset: {
                fingerprints: "",
              },

              $inc: {
                __v: 1,
              },
            },
          },
        });

        duplicateCount++;

        continue;
      }

      // ----------------------------------------
      // Process original question
      // ----------------------------------------

      if (question.duplicateOf) {
        throw new Error(`Unexpected duplicate mapping: ${questionID}`);
      }

      const fingerprints = generateQuestionFingerprints(question);

      const languages = question.availableLanguages || [];

      if (
        languages.length === 0 ||
        languages.some((lang) => !fingerprints[lang])
      ) {
        throw new Error(`Fingerprint generation failed: ${questionID}`);
      }

      // Check remaining canonical records
      for (const [language, fingerprint] of Object.entries(fingerprints)) {
        const key = `${language}:${fingerprint}`;

        if (fingerprintOwners.has(key)) {
          throw new Error(
            `Unresolved duplicate: ${questionID} and ${fingerprintOwners.get(key)}`,
          );
        }

        fingerprintOwners.set(key, questionID);
      }

      canonicalCount++;

      // Skip already updated fingerprints
      if (
        stableJSON(question.fingerprints ?? {}) === stableJSON(fingerprints)
      ) {
        continue;
      }

      operations.push({
        updateOne: {
          filter: {
            _id: question._id,
            __v: question.__v ?? 0,
          },

          update: {
            $set: {
              fingerprints,
            },

            $inc: {
              __v: 1,
            },
          },
        },
      });
    }

    // ========================================
    // SHOW MIGRATION PLAN
    // ========================================

    console.log({
      mode: shouldApply ? "APPLY" : "DRY_RUN",

      totalQuestions: questions.length,

      canonicalQuestions: canonicalCount,

      duplicateQuestions: duplicateCount,

      pendingOperations: operations.length,
    });

    // No writes without --apply
    if (!shouldApply) {
      console.log("Plan verified. No database records modified.");

      return;
    }

    if (operations.length === 0) {
      console.log("Migration already completed.");

      return;
    }

    // ========================================
    // EXECUTE DATABASE TRANSACTION
    // ========================================

    session = await mongoose.startSession();

    await session.withTransaction(async () => {
      const result = await collection.bulkWrite(operations, {
        ordered: true,
        session,
      });

      if (result.matchedCount !== operations.length) {
        throw new Error("Database records changed during migration");
      }
    });

    console.log("Fingerprint migration completed successfully.");

    console.log({
      totalQuestions: questions.length,

      canonicalQuestions: canonicalCount,

      archivedDuplicates: duplicateCount,

      processedOperations: operations.length,
    });

    console.log("No questions were permanently deleted.");
  } catch (error) {
    console.error("Migration failed:", error.message);

    process.exitCode = 1;
  } finally {
    if (session) {
      await session.endSession();
    }

    await mongoose.disconnect();
  }
};

runMigration();
```

#### `config\db.js`

```js
import mongoose, { mongo } from "mongoose";
import userModel from "../models/User.js";
const connectDB = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI, {
      dbName: process.env.DB_NAME,
    });
    // Sync indexes for userModel (ensures sparse unique indexes are applied)
    await userModel.syncIndexes();

    console.log("Connected Database:", mongoose.connection.name);

    console.log("User indexes synced");

    console.log("database connected successfully");
  } catch (error) {
    console.error("database connection failed:", error.message);
    process.exit(1);
  }
};

export default connectDB;
```
