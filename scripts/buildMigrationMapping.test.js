import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMigrationMapping,
  outputDocuments,
  slugify,
} from "./lib/migrationMapping.js";

const sourceCategoryID = "legacy-ssc";
const otherCategoryID = "legacy-other";

function signal(questionID, questionIndex, extras = {}) {
  return {
    questionID,
    questionIndex,
    declaredLanguageFieldPresent: false,
    declaredLanguages: [],
    latinScriptPresent: true,
    devanagariScriptPresent: false,
    ...extras,
  };
}

function group(id, name, signals) {
  return {
    embeddedSubjectID: id,
    name,
    questionCount: signals.length,
    missingQuestionIDs: [],
    invalidQuestionIDs: [],
    invalidAnswerIndexes: [],
    invalidOptions: [],
    missingExplanationCount: 0,
    questionsContainingImages: 0,
    questionLanguageSignals: signals,
    languageSignals: { latin: signals.length, devanagari: 0 },
  };
}

function fixture() {
  const tests = [
    {
      legacyTestID: "ds-test",
      title: "DS Mixed Set 1",
      testType: "mock",
      legacyType: "free",
      status: "published",
      examID: "ds-exam",
      duration: { value: 30, type: "number" },
      price: { value: 0, type: "number" },
      pyqMetadata: { availableFields: [], metadata: {} },
      questionCount: 3,
      subjects: [
        group("ds-linked", "Linked List", [
          signal("q-1", 0),
          signal("q-2", 1),
        ]),
        group("ds-mixed", "Data Structures - Mixed Set 1", [
          signal("q-3", 0),
        ]),
      ],
    },
    {
      legacyTestID: "cgl-test",
      title: "CGL Test 1",
      testType: "mock",
      legacyType: "free",
      status: "published",
      examID: "cgl-exam",
      duration: { value: 60, type: "number" },
      price: { value: 0, type: "number" },
      pyqMetadata: { availableFields: [], metadata: {} },
      questionCount: 1,
      subjects: [
        group("cgl-reasoning", "General Intelligence and Reasoning.", [
          signal("q-4", 0),
        ]),
      ],
    },
    {
      legacyTestID: "mts-test",
      title: "MTS Test 1",
      testType: "practice",
      legacyType: "free",
      status: "published",
      examID: "mts-exam",
      duration: { value: 45, type: "number" },
      price: { value: 0, type: "number" },
      pyqMetadata: { availableFields: [], metadata: {} },
      questionCount: 1,
      subjects: [
        group("mts-english", "English Comprehension", [
          signal("q-5", 0),
        ]),
      ],
    },
    {
      legacyTestID: "broken-test",
      title: "Unresolved Test",
      testType: "mock",
      legacyType: "free",
      status: "published",
      examID: "missing-exam",
      duration: { value: 30, type: "number" },
      price: { value: 0, type: "number" },
      pyqMetadata: { availableFields: [], metadata: {} },
      questionCount: 1,
      subjects: [
        group("broken-subject", "Primary question", [
          signal("q-6", 0),
        ]),
      ],
    },
  ];

  const audit = {
    generatedAt: "2025-01-01T00:00:00.000Z",
    readOnly: true,
    sourceDatabase: "TestProUpdate",
    targetDatabase: "testpro_v2_dev",
    legacy: {
      categories: [
        { id: sourceCategoryID, name: "SSC", slug: "ssc" },
        { id: otherCategoryID, name: "Other Legacy", slug: "other legacy" },
        { id: "legacy-other-duplicate", name: "Other-Legacy", slug: "other-legacy" },
      ],
      exams: [
        { id: "cgl-exam", name: "CGL", slug: "cgl", categoryID: sourceCategoryID },
        { id: "mts-exam", name: "MTS", slug: "mts", categoryID: sourceCategoryID },
        { id: "ds-exam", name: "Data Structures", slug: "data structures", categoryID: otherCategoryID },
      ],
      tests,
      brokenReferences: {
        testExamReferences: [{ testID: "broken-test", examID: "missing-exam" }],
      },
      slugAudit: {
        categories: { invalid: [], duplicates: [] },
        exams: { invalid: [], duplicates: [] },
      },
    },
    v2: {
      categories: [
        { id: "6b26b10e64dd5196f6d22353", name: "SSC", slug: "ssc" },
        { id: "existing-category", name: "Existing", slug: "other-legacy" },
      ],
      exams: [
        {
          id: "6b26c074f844180bc0c98817",
          name: "SSC CGL",
          slug: "cgl",
          categoryID: "6b26b10e64dd5196f6d22353",
        },
      ],
      subjects: [],
      topics: [],
      tests: [],
    },
  };

  const mappings = tests.flatMap((sourceTest) =>
    sourceTest.subjects.map((subject) => ({
      legacyTestID: sourceTest.legacyTestID,
      legacyEmbeddedSubjectID: subject.embeddedSubjectID,
      classification: "manual_review",
      suggestedTestType: null,
      suggestedSubject: null,
      suggestedTopic: null,
      mappingReason: "Fixture suggestion for offline mapping helper tests.",
      reviewRequired: true,
      approved: false,
    })),
  );
  const proposal = { mappings };
  const expectedCounts = {
    tests: 4,
    questions: 6,
    subjectGroups: 5,
    categories: 3,
    exams: 3,
  };
  return { audit, proposal, expectedCounts };
}

test("slugify generates deterministic lowercase slugs and declines unsupported transliteration", () => {
  assert.equal(slugify("  ER Model & ER Diagram  "), "er-model-and-er-diagram");
  assert.equal(slugify("Modern Indian History"), "modern-indian-history");
  assert.equal(slugify("हिंदी भाषा"), null);
});

test("classification uses exam context and preserves ordered legacy question references", () => {
  const { audit, proposal, expectedCounts } = fixture();
  const result = buildMigrationMapping(audit, proposal, { expectedCounts });
  const byID = new Map(result.testMappings.map((item) => [item.sourceID, item]));

  assert.equal(byID.get("ds-test").classification, "independent_learning");
  assert.equal(byID.get("ds-test").suggestedTestType, "practice");
  assert.deepEqual(
    byID.get("ds-test").subjectGroups[0].questionReferences.map((item) => item.legacyQuestionID),
    ["q-1", "q-2"],
  );
  assert.deepEqual(
    byID.get("ds-test").subjectGroups[0].questionReferences.map((item) => item.questionIndex),
    [0, 1],
  );
  assert.equal(byID.get("ds-test").subjectGroups[0].proposedTopicName, "Linked List");
  assert.equal(byID.get("ds-test").subjectGroups[1].proposedTopicName, null);
  assert.equal(byID.get("cgl-test").classification, "government_exam");
  assert.equal(byID.get("cgl-test").subjectGroups[0].canonicalSubjectName, "Reasoning");

  const mts = byID.get("mts-test");
  assert.equal(mts.classification, "government_exam");
  assert.equal(mts.sourceTestType, "practice");
  assert.equal(mts.suggestedTestType, null);
  assert.equal(mts.action, "manual_review");
  assert.equal(byID.get("broken-test").classification, "manual_review");
  assert.equal(result.subjectMappings.length, 5);
  assert.ok(result.testMappings.every((item) => item.approved === false));
  assert.ok(result.subjectMappings.every((item) => item.approved === false));
});

test("existing identity candidates and conflicting slugs are surfaced for review", () => {
  const { audit, proposal, expectedCounts } = fixture();
  const result = buildMigrationMapping(audit, proposal, { expectedCounts });
  const ssc = result.categoryMappings.find((item) => item.sourceID === sourceCategoryID);
  const other = result.categoryMappings.find((item) => item.sourceID === otherCategoryID);
  const cgl = result.examMappings.find((item) => item.sourceID === "cgl-exam");

  assert.equal(ssc.action, "reuse");
  assert.equal(ssc.proposedTargetID, "6b26b10e64dd5196f6d22353");
  assert.equal(cgl.action, "reuse");
  assert.equal(cgl.proposedTargetID, "6b26c074f844180bc0c98817");
  assert.equal(other.slugAudit.status, "potential_slug_collision");
  assert.equal(result.slugCollisionAudit.totalProposedSlugCollisions, 1);
  assert.equal(
    result.slugCollisionAudit.internalCollisions[0].entity,
    "category",
  );
  assert.equal(other.approved, false);
});

test("input validation rejects incomplete question and subject-group coverage", () => {
  const { audit, proposal, expectedCounts } = fixture();
  audit.legacy.tests[0].subjects[0].questionLanguageSignals.pop();
  assert.throws(
    () => buildMigrationMapping(audit, proposal, { expectedCounts }),
    /Question references do not cover/,
  );
});

test("output documents explicitly remain offline and unapproved", () => {
  const { audit, proposal, expectedCounts } = fixture();
  const result = buildMigrationMapping(audit, proposal, { expectedCounts });
  const documents = outputDocuments(audit, result);

  assert.equal(documents["migration-blockers.json"].databaseConnected, false);
  assert.equal(documents["migration-blockers.json"].databaseWritesPerformed, false);
  assert.equal(documents["test-mapping.json"].approved, false);
  assert.match(documents["mapping-review.md"], /Database connections and writes: none/);
});
