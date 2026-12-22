# TestPro V2 Schema and Implementation Guide

**Project:** TestPro Backend  
**Schema version:** 2  
**Last updated:** 2026-12-22

This document describes the V2 implementation currently present in the TestPro backend. V2 is a separate, additive data model: the old collections and routes are retained for compatibility while the new implementation uses dedicated V2 collections and `/v2` routes.

---

## 1. Implementation Status

### Implemented

- Subject and topic hierarchy
- English and Hindi localized content
- Cloudinary media references
- Exam pattern definition and versioning
- Government exam, PYQ, sectional, and practice test types
- Question bank with revisions and duplicate fingerprints
- Question image and media management
- Pinned question revisions in tests
- Automatic test-question selection
- Test publishing and archiving
- Public test catalog and instructions
- Attempt creation and resumption
- Overall, grouped, and untimed attempt timers
- Answer save, clear, and mark-for-review operations
- Private test snapshots in attempts
- Section-wise and overall attempt result structures
- One active attempt per student per test
- Duplicate-question migration and fingerprint scripts

### Not implemented or not exposed yet

- Paid-test payment and access enforcement
- Attempt submit endpoint and automatic timeout submission endpoint
- Server-side final result calculation endpoint
- Abandoned-attempt lifecycle endpoint
- Public V2 subject/topic routes are live, but V2 question and exam-pattern public routes are admin-only

The Attempt model defines submitted/abandoned states and result fields, but no currently registered route calls a controller method that changes an active attempt to `submitted` or `abandoned`.

---

## 2. V2 Collections

| Model | Collection | Purpose |
|---|---|---|
| `Subject` | default Mongoose collection, normally `subjects` | Exam subjects |
| `Topic` | default Mongoose collection, normally `topics` | Subject topic hierarchy |
| `ExamPattern` | `exam_patterns` | Exam structure, sections, timing, and rules |
| `Question` | `questions_v2` | Versioned question bank |
| `TestV2` | `tests_v2` | Mock, PYQ, sectional, and practice tests |
| `AttemptV2` | `attempts_v2` | Student attempt state, responses, snapshots, and results |

---

## 3. Shared Media Schema

V2 media fields use `models/common/mediaSchema.js`.

```js
{
  url: String,       // required
  publicID: String,  // optional Cloudinary public ID
  altText: String    // default ""
}
```

Used by subjects, topics, tests, and questions.

---

## 4. Subject and Topic Schema

### Subject

File: `models/v2/Subject.js`

Fields:

- `name`
- `slug` - unique, lowercase
- `localizedName` - `{ en, hi }`
- `description` - `{ en, hi }`
- `media.logo`
- `media.coverImage`
- `displayOrder`
- `isFeatured`
- `status`
- `createdAt`, `updatedAt`

Output transform:

- `_id` is converted to `subjectID`
- `__v` is removed

Indexes:

- `status`, `isFeatured`, `displayOrder`
- `name`, `displayOrder`
- unique slug

### Topic

File: `models/v2/Topic.js`

Fields:

- `subjectID` - required Subject reference
- `parentTopicID` - parent topic or `null`
- `ancestorIDs` - immutable topic ancestry
- `name`
- `slug`
- `localizedName` - `{ en, hi }`
- `description` - `{ en, hi }`
- `media.logo`
- `media.coverImage`
- `displayOrder`
- `isFeatured`
- `status`

Rules and indexes:

- Topic slug is unique within a subject
- `subjectID + parentTopicID + status + displayOrder`
- `subjectID + ancestorIDs`

### Subject and Topic Methods

Admin:

| Method | Endpoint | Controller |
|---|---|---|
| Create subject | `POST /api/admin/subjects` | `createSubject` |
| List subjects | `GET /api/admin/subjects` | `getAdminSubjects` |
| Update subject | `PATCH /api/admin/subjects/:subjectID` | `updateSubject` |
| Upload/update subject media | `PATCH /api/admin/subjects/:subjectID/media/:mediaType` | `updateSubjectMedia` |
| Create topic | `POST /api/admin/topics` | `createTopic` |
| List topics | `GET /api/admin/subjects/:subjectID/topics` | `getAdminTopics` |
| Update topic | `PATCH /api/admin/topics/:topicID` | `updateTopic` |
| Upload/update topic media | `PATCH /api/admin/topics/:topicID/media/:mediaType` | `updateTopicMedia` |

Public:

| Method | Endpoint | Controller |
|---|---|---|
| List public subjects | `GET /api/subjects` | `getPublicSubjects` |
| List public topics | `GET /api/subjects/:subjectID/topics` | `getPublicTopics` |

Media types are `logo` and `coverImage`. Upload field name: `image`.

---

## 5. Exam Pattern Schema

File: `models/v2/ExamPattern.js`

### Main fields

- `examID` - immutable Exam reference
- `name`
- `slug` - immutable lowercase pattern key
- `localizedName`
- `stage`
- `version` - immutable numeric version
- `basedOnPatternID`
- `availableLanguages` - `en`, `hi`; at least one
- `defaultLanguage`
- `sections`
- `timing`
- `rules`
- `instructions`
- `status` - `draft`, `published`, `archived`
- `createdBy`, `updatedBy`
- `schemaVersion` - defaults to `2`
- optimistic concurrency enabled

### Section structure

Each section contains:

- `key`
- `subjectID`
- `name`
- `localizedName`
- `totalQuestions`
- `marking.correctMarks`
- `marking.negativeMarks`
- `marking.unattemptedMarks` - fixed to `0`
- `availableLanguages` - optional; otherwise inherits exam languages

Section keys must be unique and contain lowercase alphanumeric characters separated by hyphens.

### Overall timing

```js
timing.mode = "overall"
timing.durationSeconds = <positive integer>
timing.groups = []
```

`allowEarlyGroupSubmit` must be false.

### Grouped timing

```js
timing.mode = "grouped"
timing.groups = [
  {
    key,
    name,
    sectionKeys,
    durationSeconds
  }
]
```

Rules:

- At least one timing group is required
- Group keys must be unique
- Section keys must exist in the pattern
- Every section belongs to exactly one group
- Group duration must be a positive integer
- `durationSeconds` must be omitted/null for grouped timing

### Interface rules

- `showInstructions`
- `allowMarkForReview`
- `allowClearResponse`
- `allowLanguageSwitch`
- `navigationWithinGroup`: `free` or `sequential`
- `showQuestionPalette`
- `autoSubmitOnTimeout`: inherited default for timed tests; admin-configurable
  and copied into each attempt snapshot

Calculated virtual values:

- `totalQuestions`
- `totalMarks`
- `totalDurationSeconds`

Indexes:

- unique `examID + slug + version`
- `examID + status + createdAt`

### Exam Pattern Methods

| Method | Endpoint | Controller |
|---|---|---|
| Create | `POST /api/admin/exam-patterns` | `createExamPattern` |
| List | `GET /api/admin/exam-patterns` | `getAdminExamPatterns` |
| Get by ID | `GET /api/admin/exam-patterns/:patternID` | `getAdminExamPatternByID` |
| Update draft | `PATCH /api/admin/exam-patterns/:patternID` | `updateExamPattern` |
| Publish | `PATCH /api/admin/exam-patterns/:patternID/publish` | `publishExamPattern` |
| Archive | `PATCH /api/admin/exam-patterns/:patternID/archive` | `archiveExamPattern` |
| Create version | `POST /api/admin/exam-patterns/:patternID/versions` | `createExamPatternVersion` |

Version creation copies the pattern structure and increments the pattern version, using `basedOnPatternID` for lineage.

---

## 6. Question Bank Schema

File: `models/v2/Question.js`

### Main fields

- `subjectID`
- `topicID`
- `tags`
- `availableLanguages`
- `questionImage`
- `content.en`
- `content.hi`
- `questionType` - only `single_choice`
- `correctOptionKey` - answer-dependent field, hidden from normal queries
- `difficulty` - `unspecified`, `easy`, `medium`, `hard`
- `examIDs`
- `sourceMetadata`
- `previousYearReferences`
- `legacyReference`
- `status` - `draft`, `published`, `archived`
- `createdBy`, `updatedBy`
- `revision`
- `schemaVersion`
- `fingerprints.en`
- `fingerprints.hi`
- `duplicateOf`

### Localized content

Each language contains:

- `question.text`
- `question.image`
- `options[]` with `key` and text/image content
- optional `explanation.text`
- optional `explanation.image`

Validation:

- At least one language is required
- Language content must exist for every declared language
- Question content needs text or an image
- At least two options are required
- Options need text or an image
- Option keys must be unique within a language
- English and Hindi option keys must match
- Published questions require `correctOptionKey`
- The correct key must exist in every available language
- `legacyReference` cannot be a partial/null migration reference
- Previous-year references cannot contain duplicate occurrences

### Revisions

- Every content-changing update increments `revision`
- Unnecessary updates do not increment revision
- A test pins the revision of each question
- Published tests reject question references that do not pin a revision

### Fingerprints and duplicates

Question fingerprints are generated from normalized final content. Fingerprints are SHA-256 values stored per language.

- Duplicate records use `duplicateOf`
- Linked duplicate records remain `archived`
- Linked duplicates cannot point to themselves
- Linked duplicates do not retain fingerprints
- Controllers and migration paths detect duplicate fingerprints
- The answer key and duplicate state are protected from public shaping

### Question Methods

| Method | Endpoint | Controller |
|---|---|---|
| Create | `POST /api/admin/questions` | `createQuestion` |
| Bulk create | `POST /api/admin/questions/bulk` | `bulkCreateQuestions` |
| List/filter | `GET /api/admin/questions` | `getAdminQuestions` |
| Get by ID | `GET /api/admin/questions/:questionID` | `getAdminQuestionByID` |
| Update | `PATCH /api/admin/questions/:questionID` | `updateQuestion` |
| Publish | `PATCH /api/admin/questions/:questionID/publish` | `publishQuestion` |
| Archive | `PATCH /api/admin/questions/:questionID/archive` | `archiveQuestion` |
| Upload/update media | `PATCH /api/admin/questions/:questionID/media/:mediaType` | `updateQuestionMedia` |

Question media field types are:

- `question` - common question image
- `option` - an option image
- `explanation` - a language explanation image

Public question APIs must not expose `correctOptionKey` or explanations.

---

## 7. Test V2 Schema

File: `models/v2/Test.js`

Collection: `tests_v2`

### Main fields

- `title`
- `slug`
- `localizedTitle`
- `description`
- `testType`: `mock`, `pyq`, `sectional`, `practice`
- `examID`
- `patternID`
- `patternVersion`
- `subjectID`
- `topicID`
- `availableLanguages`
- `defaultLanguage`
- `sections`
- `practiceSettings`
- `submissionSettings.autoSubmitOnTimeout`
- `pyqDetails`
- `media.logo`
- `media.coverImage`
- `accessType`: `free`, `paid`
- `pricePaise`
- `displayOrder`
- `isFeatured`
- `status`: `draft`, `published`, `archived`
- `legacyTestID`
- `publishedAt`
- `createdBy`, `updatedBy`
- `schemaVersion`

### Test section

Each section contains:

- `patternSectionID` - embedded ExamPattern section ID for government exams
- `subjectID`
- `name`
- `order`
- `questions[]`

Each question reference contains:

- `questionID`
- `questionRevision`
- `order`

### Practice settings

Used only for `testType = practice`:

- `durationSeconds`, or `null` for untimed practice
- `correctMarks`
- `negativeMarks`
- `showExplanationAfterAnswer`

### Auto-submission policy

`submissionSettings.autoSubmitOnTimeout` is an optional test-level override.
When omitted or `null`, timed practice tests default to `false`; timed
government tests inherit the selected ExamPattern rule (default `true`).
Untimed tests always resolve to `false`; configuring an explicit `true` for an
untimed test is rejected. The effective value is copied into the private
attempt snapshot at start, so later test or pattern changes do not affect a
running attempt.

The admin test creation endpoint accepts this override. There is no general
test-settings update endpoint; add the override when creating a draft test.
### PYQ details

Required only for `testType = pyq`:

- `year`
- `examDate`
- `shift`
- `stage`
- `paper`
- `sourceReference`

### Validation

Practice tests:

- Require `subjectID`
- Cannot use exam or pattern references
- Require `practiceSettings`

Government exam tests:

- Require `examID`
- Require `patternID`
- Require `patternVersion`
- Cannot use practice settings
- Subjects come from test sections

Other validation:

- Default language must be available
- Free tests have zero price
- Paid tests require a positive price
- Section and question order values must be unique
- Government sections cannot repeat a pattern section
- Duplicate question IDs are forbidden in a test
- Published test sections cannot be empty
- Published tests must pin question revisions

Calculated virtual:

- `totalQuestions`

Indexes include exam, subject/topic, status, test type, display order, PYQ year, and a partial unique legacy test reference.

### Test V2 Methods

Admin:

| Method | Endpoint | Controller |
|---|---|---|
| Create | `POST /api/admin/v2/tests` | `createTestV2` |
| List | `GET /api/admin/v2/tests` | `getAdminTestsV2` |
| Get by ID | `GET /api/admin/v2/tests/:testID` | `getAdminTestByIDV2` |
| Replace section questions | `PUT /api/admin/v2/tests/:testID/sections/:sectionID/questions` | `updateTestSectionQuestions` |
| Auto-select questions | `POST /api/admin/v2/tests/:testID/sections/:sectionID/auto-select` | `autoSelectTestQuestions` |
| Publish | `POST /api/admin/v2/tests/:testID/publish` | `publishTestV2` |
| Archive | `POST /api/admin/v2/tests/:testID/archive` | `archiveTestV2` |

Public/student:

| Method | Endpoint | Controller |
|---|---|---|
| List published tests | `GET /api/v2/tests` | `getPublicTestsV2` |
| Get instructions | `GET /api/v2/tests/:testID/instructions` | `getTestInstructionsV2` |
| Start/resume gate | `POST /api/v2/tests/:testID/start` | `startTestV2` |

### Section question selection

The eligible-question filter validates:

- Subject
- Optional topic
- Published status
- Difficulty
- Tags
- Linked exam IDs
- Available languages
- PYQ metadata
- Exclusion of questions already used elsewhere in the test
- Exclusion of question records marked `duplicateOf`

The manual section method preserves request order and pins each question revision.

Auto-selection:

- Uses a server-side eligibility filter
- Uses a cursor-based selection strategy
- Preserves candidate order
- Pins selected revisions
- Revalidates revisions and published test constraints

---

## 8. Attempt V2 Schema

File: `models/v2/Attempt.js`

Collection: `attempts_v2`

### References

- `userId` - immutable student reference
- `testID` - immutable TestV2 reference
- `examID`
- `patternID`
- `patternVersion`
- `testType`

### Private test snapshot

`testSnapshot` is immutable and hidden from normal JSON response output.

It contains:

- Test title and localized title
- Exam name
- Available and default languages
- Total questions and total marks
- Interface rules
- Timing configuration
- Section snapshots
- Question snapshots

Each question snapshot includes:

- Question ID and pinned revision
- Order
- Available languages
- Question type
- Full content
- Common question image
- Correct option key

This snapshot prevents later test/question edits from changing an existing attempt.

### Language and status

- `selectedLanguage`
- `status`: `in_progress`, `submitted`, `abandoned`
- `schemaVersion`

### Timing state

Timing modes:

- `overall`
- `grouped`
- `untimed`

Overall/grouped state includes:

- `deadlineAt`
- `currentGroupKey`
- Timing groups with key, name, section IDs, order, duration, status, start/deadline/completion timestamps

### Student response

Each response contains:

- `sectionID`
- `questionID`
- `selectedOptionKey`
- `isVisited`
- `isMarkedForReview`
- `isAnswerLocked`
- `answeredAt`
- `lastSavedAt`

The attempt also stores:

- `currentSectionID`
- `currentQuestionID`
- `startedAt`
- `lastActivityAt`
- `submittedAt`
- `abandonedAt`
- `submissionReason`: `manual`, `timeout`, or `null`

### Result structure

The model stores:

- Total questions
- Attempted, correct, wrong, unattempted
- Marks obtained and maximum marks
- Accuracy and percentage
- Time taken
- Section-wise results
- `calculatedAt`

### Attempt indexes

- Student history: `userId + status + createdAt`
- Test attempts: `testID + status`
- One partial unique active attempt: `userId + testID` where status is `in_progress`
- Overall deadline lookup
- Group deadline lookup

### Attempt Methods

All attempt routes require a valid JWT.

| Method | Endpoint | Controller |
|---|---|---|
| List submitted result summaries | `GET /api/v2/attempts/results` | `getAttemptResultsV2` |
| Get submitted attempt result detail | `GET /api/v2/attempts/:attemptID/result` | `getResultDetailV2` |
| Start | `POST /api/v2/tests/:testID/start` | `startTestV2` |
| Get/resume | `GET /api/v2/attempts/:attemptID` | `getAttemptV2` |
| Save answer | `PATCH /api/v2/attempts/:attemptID/answer` | `saveAnswerV2` |
| Clear response | `PATCH /api/v2/attempts/:attemptID/clear-response` | `clearResponseV2` |
| Mark/unmark review | `PATCH /api/v2/attempts/:attemptID/mark-for-review` | `markForReviewV2` |

### Submitted result APIs

Both result endpoints require the student's JWT and read only submitted
`AttemptV2` documents owned by `req.userId`.

`GET /api/v2/attempts/results` returns paginated summary cards. It accepts
`page` (default `1`), `limit` (default `10`, maximum `50`), and optional
`testType`, `examID`, and `testID` filters. Results sort by `submittedAt`
descending, then attempt ID descending. Titles come from the saved private
snapshot; only the title and localized title are selected from that snapshot.
Question content, responses, and answer keys are not included.

`GET /api/v2/attempts/:attemptID/result` returns the saved overall and
section-wise result plus question-wise detail from that submitted attempt's
immutable snapshot. Optional `language=en|hi` selects display language;
unavailable question languages fall back to the snapshot default or a
question-supported language. This read-only view does not change the
attempt's saved language or result.

Question-level marks use the shared attempt-question evaluator and the
snapshot's section marking rules. The endpoint verifies that the question
details agree with the saved result and returns a conflict if persisted data
is inconsistent. It never fetches current Question or ExamPattern documents.

### Start behavior

The start method:

1. Validates the test and student IDs
2. Requires a published test
3. Rejects paid tests because payment is not implemented
4. Uses request language or test default language
5. Resumes is prevented if an active attempt already exists
6. Builds the private attempt snapshot
7. Creates overall or grouped timing state
8. Creates untimed state for untimed practice tests
9. Initializes responses for active test questions

Government timing comes from the selected ExamPattern. Practice timing comes from `practiceSettings.durationSeconds`.
The effective auto-submission policy is resolved from the test override,
timing mode, test type, and (for government tests) the pattern rule. This policy
controls only automatic timeout finalization; manual submission remains
available after timeout.

### Active attempt behavior

`getAttemptV2`:

- Verifies the attempt belongs to the authenticated student
- Rejects submitted or abandoned attempts
- Calculates server-side remaining time
- Reconciles expired intermediate timing groups and returns submission-required
  and answer-editability flags for expired attempts without exposing question
  content
- Returns only sections active for the current timing group
- Returns section summary and active-section responses

### Save answer behavior

`saveAnswerV2`:

- Verifies attempt ownership
- Requires an active, unexpired attempt
- Confirms section and question belong to the snapshot
- Confirms section access is active
- Validates the option key against the selected language
- Updates or creates the response
- Sets `isVisited`, `isAnswerLocked`, `answeredAt`, `lastSavedAt`, and `lastActivityAt`

### Clear response behavior

`clearResponseV2`:

- Verifies ownership and active section access
- Clears `selectedOptionKey`
- Retains visited and review state
- Sets `answeredAt` and `lastSavedAt` to `null`
- Updates `lastActivityAt`

### Mark for review behavior

`markForReviewV2`:

- Verifies ownership and active section access
- Toggles `isMarkedForReview`
- Uses `isMarkedForReview = true/false` or a boolean request
- Updates `lastActivityAt`

---

## 9. Route Mounting

Main backend route file: `routes/mainRoute.js`

Mount points:

- `/api/subjects`
- `/api/admin`
- `/api/v2/tests`
- `/api/v2/attempts`

All `/api/admin` routes are protected by `verifyAdmin`.

JWT-protected student attempt routes use `verifyJwtToken`.

---

## 10. Security and Data Protection

### Answer protection

- `correctOptionKey` is `select: false`
- Answer-dependent admin/scoring code must explicitly select it
- Attempt JSON transform deletes `testSnapshot`
- Public test and attempt responses must omit correct answers and explanations
- Fingerprint and duplicate processing runs in backend-only scripts

### Ownership protection

Attempt reads and writes verify:

- Attempt ownership by `req.userId`
- Published test status
- Active attempt status
- Timing expiry
- Section access
- Question membership in the private snapshot

### Cross-field validation

Mongoose document validation is used for:

- Exam pattern default language
- Exam pattern section and timing consistency
- Test type-specific fields
- Test section and question uniqueness
- Question content and answer consistency

Find/update paths that modify cross-field data must load and save the document because `findByIdAndUpdate(..., runValidators)` does not execute all document-level validation consistently.

---

## 11. Fingerprint Migration

### Dry-run audit

Script:

```bash
node scripts/backfillQuestionFingerprints.js --db=testpro_v2_dev
```

The script:

- Connects only to the named database
- Disables model auto-index creation
- Scans `questions_v2`
- Generates English/Hindi fingerprints
- Detects duplicate groups
- Reports invalid questions
- Reports existing duplicate links
- Does not modify records

### Reviewed migration

Script:

```bash
node scripts/applyQuestionFingerprintMigration.js --db=testpro_v2_dev
```

Options:

- Without `--apply`: review/dry-run behavior
- With `--apply`: executes reviewed migration

Safety restrictions:

- Database must be `testpro_v2_dev`
- Database name must match `process.env.DB_NAME`
- Expected question count must remain `11`
- `MONGO_URI` is required
- Migration code contains a reviewed duplicate ID mapping
- Complete question data is compared before applying changes
- The migration uses a MongoDB transaction
- It aborts if unresolved duplicates or unexpected data changes are found

---

## 12. Test Coverage

The V2 Question model test file is:

`models/v2/Question.test.js`

It covers:

- Collection name
- Draft versus published answer requirements
- Duplicate option keys
- Duplicate/invalid exam IDs
- Duplicate previous-year occurrences
- Distinct previous-year shifts
- Matching English/Hindi option keys
- Legacy reference uniqueness rules
- Draft/published content validation

The backend `package.json` currently does not define an actual test runner command; `npm test` is a placeholder.

---

## 13. Known Implementation Gaps

1. No submit attempt route or controller.
2. No timeout job or timeout submit operation.
3. No server-calculated final result endpoint.
4. No abandoned-attempt endpoint.
5. No paid-test payment verification.
6. No public V2 exam-pattern route.
7. No public V2 question route.
8. Frontend integration should use private attempt snapshots and not request answer keys.
9. `testSnapshot.correctOptionKey` exists in the database snapshot and must remain server-only.
10. Final result calculation is modeled but not yet exposed by a registered V2 route.
