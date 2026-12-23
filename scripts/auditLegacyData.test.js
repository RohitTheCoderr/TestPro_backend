import assert from "node:assert/strict";
import test from "node:test";

import {
  findMissingAndDuplicateSlugs,
  getAuditErrorInfo,
  inspectLegacyTest,
  proposeTestMappings,
} from "./lib/auditLegacyDataHelpers.js";

const objectId = (digit) => digit.repeat(24);

test("legacy test inspection reports malformed question data without question text or image URLs", () => {
  const imageURL = "https://cdn.example.invalid/private-image?token=secret";
  const audit = inspectLegacyTest({
    _id: objectId("1"),
    title: "Illustrative test",
    test_type: "mock",
    duration: 60,
    price: 0,
    subjects: [
      {
        _id: objectId("2"),
        name: "General Knowledge",
        questions: [
          {
            _id: objectId("3"),
            question: "Private prompt text",
            options: ["", "B"],
            answer: 4,
            image: imageURL,
            isImage: true,
          },
          {
            question: "No stable id",
            options: ["A"],
            answer: -1,
            details: " ",
          },
        ],
      },
    ],
  });

  const subject = audit.subjects[0];
  assert.equal(subject.questionCount, 2);
  assert.equal(subject.missingQuestionIDs.length, 1);
  assert.equal(subject.invalidAnswerIndexes.length, 2);
  assert.equal(subject.invalidOptions.length, 2);
  assert.equal(subject.missingExplanationCount, 2);
  assert.equal(subject.questionsContainingImages.length, 1);
  assert.equal(subject.questionsContainingImages[0].imageUrlPresent, true);

  const serialized = JSON.stringify(audit);
  assert.equal(serialized.includes(imageURL), false);
  assert.equal(serialized.includes("Private prompt text"), false);
  assert.equal(serialized.includes("No stable id"), false);
});

test("practice suggestions use test type and embedded content signals, and stay unapproved", () => {
  const [mapping] = proposeTestMappings(
    {
      _id: objectId("4"),
      examID: objectId("5"),
      title: "SQL Commands Test",
      test_type: "practice",
      subjects: [
        {
          _id: objectId("6"),
          name: "DBMS",
          questions: [],
        },
      ],
    },
    { name: "Context exam" },
  );

  assert.equal(mapping.suggestedTestType, "practice");
  assert.equal(mapping.classification, "independent_learning");
  assert.equal(mapping.legacyTestTitle, "SQL Commands Test");
  assert.equal(mapping.legacyExamName, "Context exam");
  assert.equal(mapping.suggestedSubject, "Database Management Systems");
  assert.equal(mapping.suggestedTopic, "SQL Commands");
  assert.equal(mapping.reviewRequired, true);
  assert.equal(mapping.approved, false);
  assert.match(mapping.mappingReason, /exam reference/);
});

test("unknown test types are not inferred from titles", () => {
  const [mapping] = proposeTestMappings({
    _id: objectId("7"),
    title: "Previous Year Paper",
    test_type: "legacy value",
    subjects: [],
  });

  assert.equal(mapping.suggestedTestType, null);
  assert.equal(mapping.classification, "manual_review");
  assert.equal(mapping.reviewRequired, true);
  assert.equal(mapping.approved, false);
  assert.match(mapping.mappingReason, /title alone was not used/);
});

test("government classifications require a resolved exam and do not infer topics", () => {
  const [unresolved] = proposeTestMappings({
    _id: objectId("c"),
    examID: objectId("d"),
    title: "Illustrative mock",
    test_type: "mock",
    subjects: [{ _id: objectId("e"), name: "General Studies", questions: [] }],
  });
  const [resolved] = proposeTestMappings(
    {
      _id: objectId("f"),
      examID: objectId("1"),
      title: "Illustrative mock",
      test_type: "mock",
      subjects: [{ _id: objectId("2"), name: "General Studies", questions: [] }],
    },
    { name: "Resolved exam context" },
  );

  assert.equal(unresolved.classification, "manual_review");
  assert.equal(resolved.classification, "government_exam");
  assert.equal(resolved.suggestedTopic, null);
  assert.match(resolved.mappingReason, /topicID should remain null/);
});

test("slug audit identifies missing, malformed, and duplicate slugs", () => {
  const result = findMissingAndDuplicateSlugs([
    { _id: objectId("8"), slug: "same-slug" },
    { _id: objectId("9"), slug: "same-slug" },
    { _id: objectId("a"), slug: "Bad Slug" },
    { _id: objectId("b") },
  ]);

  assert.equal(result.missing.length, 1);
  assert.equal(result.invalid.length, 1);
  assert.equal(result.duplicates.length, 1);
  assert.equal(result.duplicates[0].normalizedSlug, "same-slug");
});

test("database error diagnostics classify auth failures without returning messages", () => {
  const authentication = Object.assign(
    new Error("Authentication failed for user secret-user"),
    { name: "MongoServerError", code: 18 },
  );
  const authorization = Object.assign(
    new Error("not authorized using credential secret"),
    { name: "MongoServerError", code: 13 },
  );

  const authInfo = getAuditErrorInfo(authentication, "connection");
  const authorizationInfo = getAuditErrorInfo(
    authorization,
    "database_operation",
  );

  assert.equal(authInfo.category, "authentication_failure");
  assert.equal(authInfo.errorCode, "18");
  assert.equal(authorizationInfo.category, "database_authorization_failure");
  assert.equal(authorizationInfo.errorCode, "13");
  assert.equal(JSON.stringify([authInfo, authorizationInfo]).includes("secret"), false);
});
