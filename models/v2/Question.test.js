import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import Question from "./Question.js";

const objectId = () => new mongoose.Types.ObjectId();
const subjectID = objectId();
const examID = objectId();

const options = (firstText = "Option A", secondText = "Option B") => [
  { key: "A", content: { text: firstText } },
  { key: "B", content: { text: secondText } },
];

const englishContent = () => ({
  question: { text: "Which option is correct?" },
  options: options(),
  explanation: { text: "The first option is correct." },
});

const hindiContent = () => ({
  question: { text: "कौन-सा विकल्प सही है?" },
  options: options("पहला विकल्प", "दूसरा विकल्प"),
  explanation: { text: "पहला विकल्प सही है।" },
});

const englishQuestion = (overrides = {}) =>
  new Question({
    subjectID,
    availableLanguages: ["en"],
    content: { en: englishContent() },
    correctOptionKey: "A",
    ...overrides,
  });

const validationError = async (document) => {
  try {
    await document.validate();
  } catch (error) {
    return error;
  }
  assert.fail("Expected document validation to fail");
};

test("validates an English-only question", async () => {
  await englishQuestion().validate();
});

test("validates a Hindi-only question", async () => {
  await new Question({
    subjectID,
    availableLanguages: ["hi"],
    content: { hi: hindiContent() },
    correctOptionKey: "A",
  }).validate();
});

test("validates a bilingual question with shared option keys", async () => {
  await new Question({
    subjectID,
    availableLanguages: ["en", "hi"],
    content: {
      en: englishContent(),
      hi: hindiContent(),
    },
    correctOptionKey: "A",
  }).validate();
});

test("requires options for every declared language", async () => {
  const error = await validationError(
    englishQuestion({
      content: { en: { question: { text: "Question without options" } } },
    }),
  );
  assert.ok(error.errors["content.en.options"]);
});

test("rejects null option elements without throwing a TypeError", async () => {
  const error = await validationError(
    englishQuestion({
      content: {
        en: {
          question: { text: "Question?" },
          options: [null, { key: "B", content: { text: "Option B" } }],
        },
      },
    }),
  );
  assert.ok(
    Object.keys(error.errors).some((path) =>
      path.startsWith("content.en.options"),
    ),
  );
});

test("rejects malformed option content without throwing a TypeError", async () => {
  const error = await validationError(
    englishQuestion({
      content: {
        en: {
          question: { text: "Question?" },
          options: [
            { key: "A", content: null },
            { key: "B", content: { text: "Option B" } },
          ],
        },
      },
    }),
  );
  assert.ok(
    Object.keys(error.errors).some((path) =>
      path.startsWith("content.en.options"),
    ),
  );
});

test("rejects duplicate option keys", async () => {
  const error = await validationError(
    englishQuestion({
      content: {
        en: {
          question: { text: "Question?" },
          options: [
            { key: "A", content: { text: "Option A" } },
            { key: "A", content: { text: "Option B" } },
          ],
        },
      },
    }),
  );
  assert.ok(error.errors["content.en.options"]);
});

test("rejects mismatched bilingual option keys", async () => {
  const error = await validationError(
    new Question({
      subjectID,
      availableLanguages: ["en", "hi"],
      content: {
        en: englishContent(),
        hi: {
          question: { text: "कौन-सा विकल्प सही है?" },
          options: [
            { key: "A", content: { text: "पहला विकल्प" } },
            { key: "C", content: { text: "दूसरा विकल्प" } },
          ],
        },
      },
      correctOptionKey: "A",
    }),
  );
  assert.ok(error.errors["content.hi.options"]);
});

test("rejects a correct option key missing from the language options", async () => {
  const error = await validationError(
    englishQuestion({ correctOptionKey: "C" }),
  );
  assert.ok(error.errors.correctOptionKey);
});

test("requires a correct option key for published questions", async () => {
  const error = await validationError(
    englishQuestion({
      correctOptionKey: undefined,
      status: "published",
    }),
  );
  assert.ok(error.errors.correctOptionKey);
});

test("validates image-only question and option content", async () => {
  const image = { url: "https://cdn.example.test/question.png" };
  await englishQuestion({
    questionImage: image,
    content: {
      en: {
        question: { image },
        options: [
          { key: "A", content: { image } },
          { key: "B", content: { image } },
        ],
        explanation: { image },
      },
    },
  }).validate();
});

test("rejects duplicate and null associated exam IDs", async () => {
  const duplicateError = await validationError(
    englishQuestion({ examIDs: [examID, examID] }),
  );
  assert.ok(duplicateError.errors.examIDs);

  const nullError = await validationError(
    englishQuestion({ examIDs: [examID, null] }),
  );
  assert.ok(nullError.errors.examIDs);
});

test("rejects null and incomplete legacy references", async () => {
  const nullError = await validationError(
    englishQuestion({ legacyReference: null }),
  );
  assert.ok(nullError.errors.legacyReference);

  const incompleteError = await validationError(
    englishQuestion({ legacyReference: {} }),
  );
  assert.ok(
    Object.keys(incompleteError.errors).some((path) =>
      path.startsWith("legacyReference."),
    ),
  );
});

test("rejects duplicate normalized previous-year occurrences but allows distinct shifts", async () => {
  const occurrence = {
    examID,
    year: 2024,
    examDate: "2024-06-10T00:00:00.000Z",
    shift: "Shift 1",
    stage: "Tier I",
    paper: "Paper A",
  };
  const duplicateError = await validationError(
    englishQuestion({
      previousYearReferences: [
        occurrence,
        {
          ...occurrence,
          examDate: "2024-06-10",
          shift: " shift   1 ",
          stage: "tier i",
          paper: "paper a",
        },
      ],
    }),
  );
  assert.ok(
    Object.keys(duplicateError.errors).some((path) =>
      path.startsWith("previousYearReferences."),
    ),
  );

  await englishQuestion({
    previousYearReferences: [
      occurrence,
      { ...occurrence, shift: "Shift 2" },
    ],
  }).validate();
});

test("uses registered model names, hides the answer by default, and keeps legacy index partial", () => {
  assert.equal(Question.schema.path("createdBy").options.ref, "userModel");
  assert.equal(Question.schema.path("updatedBy").options.ref, "userModel");
  assert.equal(
    Question.schema.path("previousYearReferences").schema.path("examID").options
      .ref,
    "Exam",
  );
  assert.equal(
    Question.schema.path("legacyReference").schema.path("testID").options.ref,
    "Test",
  );
  assert.equal(Question.schema.path("correctOptionKey").options.select, false);
  assert.equal(Question.collection.name, "questions_v2");

  const legacyIndex = Question.schema.indexes().find(
    ([keys, options]) =>
      keys["legacyReference.testID"] === 1 &&
      keys["legacyReference.subjectID"] === 1 &&
      keys["legacyReference.questionID"] === 1 &&
      options.unique === true,
  );
  assert.ok(legacyIndex);
  assert.ok(legacyIndex[1].partialFilterExpression);
});
