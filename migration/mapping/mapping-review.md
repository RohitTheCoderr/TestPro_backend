# Phase M2 Mapping Review

- Source: `TestProUpdate` (local M1 report only)
- Target: `testpro_v2_dev` (local M1 report only)
- Database connections and writes: none
- Mapping approval: all entries are `approved: false`

## Coverage

| Entity | Proposed rows |
| --- | ---: |
| Legacy categories | 13 |
| Legacy exams | 14 |
| Embedded subject groups | 107 |
| Canonical topic proposals | 20 |
| Legacy tests | 56 |
| Embedded question occurrences preserved | 2948 |
| Duplicate proposed slug groups | 0 |

## Test classification

| Classification | Tests |
| --- | ---: |
| government_exam | 14 |
| independent_learning | 40 |
| manual_review | 2 |

Classification follows the reviewed exam/category context. Data Structures and Operating System tests remain independent practice even when their legacy `test_type` is `mock`. SSC MTS and Railway Group-D remain government-exam candidates even when the legacy type is `practice`. Two broken exam references remain manual review.

## Existing V2 identities

- SSC category and SSC CGL exam are reuse candidates based on name/slug and parent-category identity; both remain unapproved.
- INDIAN RAILWAY versus existing Railway is a potential equivalence only; no merge is approved.
- Existing Computer Subject and its DBMS/SQL Topics are preserved and are not rewritten or repurposed.
- Existing ExamPatterns are not reused; full compatibility is not established.

## Blocking and review items

- Blocking groups: 7
- Review groups: 3
- Broken exam references: 2
- Invalid answer indexes: 5
- Paid tests with zero price: 6
- PYQ tests missing year/metadata: 1
- Subject groups with unverified language: 107
- Mixed/unverified practice topic groups left with null topic: 8

### broken_exam_reference

Identify the correct legacy exam context from source records; do not infer from a nearby ID or title.

### broken_exam_reference

Identify the correct legacy exam context from source records; do not infer from a nearby ID or title.

### invalid_answer_indexes

Review source answer indexes against the original options; do not guess or repair answers.

### paid_test_with_zero_price

Verify intended access type and price units; do not invent pricing.

### missing_pyq_year_and_metadata

Obtain authoritative year and paper metadata before creating V2 pyqDetails.

### ambiguous_question_language

M1 script signals are heuristics, not language labels. Verify language and option equivalence; do not fabricate translations.

### mixed_or_unverified_practice_topic

Leave topicID null unless individual questions have reliable topic evidence.

### bilingual_test_equivalence_unverified

Keep English and Hindi History tests separate until question and option equivalence is verified.

### invalid_legacy_slugs

Review deterministic proposed slugs and any identity collisions before approval.

### unverified_category_identity

Review practice-container and questionable legacy categories; do not create government categories from practice labels.

## Preservation and exclusions

- Legacy test IDs, embedded subject IDs, question IDs, test order, subject order, and question order are preserved in `test-mapping.json`.
- Image presence and missing-explanation counts are carried as source audit metadata; image references are not rewritten.
- Government-exam `topicID` suggestions remain null. Practice topic proposals are group-level candidates only; question-level classification requires review.
- English and Hindi Modern Indian History tests remain separate pending question/option equivalence review.
- Users, attempts, result history, and OTP records are excluded from these mappings.
- No target IDs are generated for proposed new records.

## Review workflow

Review source and target identity, canonical names/slugs, language, pricing, answer-index and PYQ blockers. Update approval fields only through a separately approved workflow. This Phase M2 generator does not connect to MongoDB, create records, or perform a migration.
