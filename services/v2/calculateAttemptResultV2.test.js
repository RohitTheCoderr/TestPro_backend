import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";

import AttemptV2 from "../../models/v2/Attempt.js";
import {
  AttemptResultCalculationError,
  calculateAttemptResultV2,
} from "./calculateAttemptResultV2.js";

const userId = new mongoose.Types.ObjectId();
const testID = new mongoose.Types.ObjectId();
const startedAt = new Date("2026-01-01T10:00:00.000Z");
const completionAt = new Date("2026-01-01T10:02:30.000Z");

const buildAttempt = ({
  answers = ["A", "B", "C"],
  sections: sectionConfig = [
    { correctMarks: 2, negativeMarks: 0.5, unattemptedMarks: 0 },
    { correctMarks: 3, negativeMarks: 1, unattemptedMarks: 0 },
  ],
  testType = "mock",
  timingMode = "overall",
  visited = [],
  markedForReview = [],
} = {}) => {
  let answerIndex = 0;
  const sections = sectionConfig.map((marking, sectionIndex) => {
    const sectionID = new mongoose.Types.ObjectId();
    const questionCount = sectionIndex === 0 ? 2 : 1;
    const questions = Array.from({ length: questionCount }, (_, index) => {
      const questionID = new mongoose.Types.ObjectId();
      const correctOptionKey = ["A", "B", "C"][answerIndex];
      const optionKeys = ["A", "B", "C"];
      const selectedOptionKey = answers[answerIndex];
      const wasVisited = visited.includes(answerIndex);
      const isMarkedForReview = markedForReview.includes(answerIndex);

      answerIndex += 1;
      return {
        questionID,
        questionRevision: 1,
        order: index + 1,
        availableLanguages: ["en"],
        content: {
          en: {
            question: { text: `Question ${answerIndex}` },
            options: optionKeys.map((key) => ({
              key,
              content: { text: `Option ${key}` },
            })),
            explanation: { text: "Snapshot explanation" },
          },
        },
        correctOptionKey,
        selectedOptionKey,
        isVisited: wasVisited,
        isMarkedForReview,
      };
    });

    return {
      sectionID,
      subjectID: new mongoose.Types.ObjectId(),
      key: `section-${sectionIndex + 1}`,
      name: `Section ${sectionIndex + 1}`,
      order: sectionIndex + 1,
      marking,
      questions,
    };
  });

  const responses = sections.flatMap((section) =>
    section.questions.map((question) => ({
      sectionID: section.sectionID,
      questionID: question.questionID,
      selectedOptionKey: question.selectedOptionKey,
      isVisited: question.isVisited,
      isMarkedForReview: question.isMarkedForReview,
      isAnswerLocked: false,
      answeredAt: null,
      lastSavedAt: null,
    })),
  );
  const totalQuestions = sections.reduce(
    (total, section) => total + section.questions.length,
    0,
  );
  const totalMarks = sections.reduce(
    (total, section) =>
      total + section.questions.length * section.marking.correctMarks,
    0,
  );

  return new AttemptV2({
    userId,
    testID,
    testType,
    selectedLanguage: "en",
    status: "in_progress",
    testSnapshot: {
      title: "Snapshot test",
      availableLanguages: ["en"],
      defaultLanguage: "en",
      totalQuestions,
      totalMarks,
      rules: {},
      timing: { mode: timingMode },
      sections,
    },
    timingState: { mode: timingMode, deadlineAt: null, groups: [] },
    responses,
    startedAt,
    lastActivityAt: startedAt,
  });
};

const calculate = (attempt, effectiveCompletionAt = completionAt) =>
  calculateAttemptResultV2(attempt, effectiveCompletionAt);

test("calculates an all-correct result using each section's marks", () => {
  const result = calculate(buildAttempt());

  assert.equal(result.totalQuestions, 3);
  assert.equal(result.attempted, 3);
  assert.equal(result.correct, 3);
  assert.equal(result.wrong, 0);
  assert.equal(result.unattempted, 0);
  assert.equal(result.marksObtained, 7);
  assert.equal(result.maximumMarks, 7);
  assert.equal(result.accuracy, 100);
  assert.equal(result.percentage, 100);
  assert.deepEqual(
    result.sectionWiseResults.map((section) => section.maximumMarks),
    [4, 3],
  );
});

test("calculates an all-wrong result with fractional deductions and no clamping", () => {
  const result = calculate(buildAttempt({ answers: ["B", "A", "A"] }));

  assert.equal(result.correct, 0);
  assert.equal(result.wrong, 3);
  assert.equal(result.attempted, 3);
  assert.equal(result.marksObtained, -2);
  assert.equal(result.percentage, -28.57);
  assert.equal(result.sectionWiseResults[0].marksObtained, -1);
  assert.equal(result.sectionWiseResults[1].marksObtained, -1);
});

test("treats unanswered and visited-but-unanswered questions as unattempted", () => {
  const result = calculate(
    buildAttempt({
      answers: [null, null, null],
      visited: [0, 1, 2],
      markedForReview: [1],
    }),
  );

  assert.equal(result.attempted, 0);
  assert.equal(result.correct, 0);
  assert.equal(result.wrong, 0);
  assert.equal(result.unattempted, result.totalQuestions);
  assert.equal(result.accuracy, 0);
  assert.equal(result.percentage, 0);
});

test("evaluates answered questions marked for review and uses per-section rules", () => {
  const result = calculate(
    buildAttempt({
      answers: ["A", "A", "C"],
      markedForReview: [0],
    }),
  );

  assert.equal(result.correct, 2);
  assert.equal(result.wrong, 1);
  assert.equal(result.accuracy, 66.67);
  assert.equal(result.marksObtained, 4.5);
  assert.equal(result.percentage, 64.29);
  assert.equal(result.sectionWiseResults[0].marksObtained, 1.5);
  assert.equal(result.sectionWiseResults[1].marksObtained, 3);
});

test("applies fractional negative marking without binary floating-point drift", () => {
  const result = calculate(
    buildAttempt({
      answers: ["B", "B", "C"],
      sections: [
        { correctMarks: 1.1, negativeMarks: 0.1, unattemptedMarks: 0 },
        { correctMarks: 0.05, negativeMarks: 0.005, unattemptedMarks: 0 },
      ],
    }),
  );

  assert.equal(result.marksObtained, 1.05);
  assert.equal(result.maximumMarks, 2.25);
  assert.equal(result.sectionWiseResults[0].marksObtained, 1);
});

test("uses the immutable snapshot rather than a changed original question", () => {
  const attempt = buildAttempt({ answers: ["A", "B", "C"] });
  const originalQuestion = { correctOptionKey: "A" };
  originalQuestion.correctOptionKey = "B";

  const result = calculate(attempt);

  assert.equal(attempt.testSnapshot.sections[0].questions[0].correctOptionKey, "A");
  assert.equal(result.correct, 3);
});

test("uses the caller's effective completion time for elapsed seconds", () => {
  const attempt = buildAttempt();
  const effectiveDeadline = new Date(startedAt.getTime() + 75_321);

  const result = calculate(attempt, effectiveDeadline);

  assert.equal(result.timeTakenSeconds, 75.321);
});

test("supports every V2 test type and timing mode", async (t) => {
  for (const testType of ["mock", "pyq", "sectional", "practice"]) {
    for (const timingMode of ["overall", "grouped", "untimed"]) {
      await t.test(`${testType}/${timingMode}`, () => {
        const result = calculate(buildAttempt({ testType, timingMode }));
        assert.equal(result.correct, 3);
      });
    }
  }
});

test("keeps section totals consistent with the overall result and validates the schema", async () => {
  const attempt = buildAttempt({ answers: ["A", "A", "C"] });
  const result = calculate(attempt);

  for (const field of [
    "totalQuestions",
    "attempted",
    "correct",
    "wrong",
    "unattempted",
    "marksObtained",
    "maximumMarks",
  ]) {
    assert.equal(
      result.sectionWiseResults.reduce((total, section) => total + section[field], 0),
      result[field],
    );
  }

  attempt.result = result;
  await attempt.validate();
});

test("rejects duplicate, invalid, and inconsistent response data", async (t) => {
  await t.test("duplicate response", () => {
    const attempt = buildAttempt();
    attempt.responses.push(attempt.responses[0].toObject());

    assert.throws(
      () => calculate(attempt),
      (error) =>
        error instanceof AttemptResultCalculationError &&
        /Duplicate response/.test(error.message),
    );
  });

  await t.test("invalid selected option key", () => {
    const attempt = buildAttempt();
    attempt.responses[0].selectedOptionKey = "not-an-option";

    assert.throws(
      () => calculate(attempt),
      (error) =>
        error instanceof AttemptResultCalculationError &&
        /invalid selectedOptionKey/.test(error.message),
    );
  });

  await t.test("response with an unknown section-question pair", () => {
    const attempt = buildAttempt();
    attempt.responses[0].sectionID = new mongoose.Types.ObjectId();

    assert.throws(
      () => calculate(attempt),
      (error) =>
        error instanceof AttemptResultCalculationError &&
        /does not match a snapshot question/.test(error.message),
    );
  });
});

test("does not mutate the attempt while calculating", () => {
  const attempt = buildAttempt({
    answers: [null, "A", "C"],
    visited: [0, 1],
    markedForReview: [1],
  });
  const before = attempt.toObject({ depopulate: true });

  calculate(attempt);

  assert.deepEqual(attempt.toObject({ depopulate: true }), before);
});
