import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";

import ExamPattern from "../../models/v2/ExamPattern.js";
import TestV2 from "../../models/v2/Test.js";
import {
  resolveAutoSubmitPolicyV2,
  validateSubmissionSettingsV2,
} from "./autoSubmitPolicyV2.js";

const timed = { mode: "overall", durationSeconds: 60 };
const grouped = { mode: "grouped", groups: [] };
const untimed = { mode: "untimed" };

test("timed government tests inherit the pattern policy and default to enabled", () => {
  for (const testType of ["mock", "pyq", "sectional"]) {
    assert.equal(
      resolveAutoSubmitPolicyV2({
        test: { testType },
        timing: timed,
        pattern: { rules: { autoSubmitOnTimeout: false } },
      }),
      false,
    );
    assert.equal(
      resolveAutoSubmitPolicyV2({
        test: { testType },
        timing: grouped,
        pattern: { rules: {} },
      }),
      true,
    );
  }
});

test("practice tests default to disabled while timed overrides are respected", () => {
  assert.equal(
    resolveAutoSubmitPolicyV2({
      test: { testType: "practice" },
      timing: timed,
    }),
    false,
  );
  assert.equal(
    resolveAutoSubmitPolicyV2({
      test: {
        testType: "practice",
        submissionSettings: { autoSubmitOnTimeout: true },
      },
      timing: timed,
    }),
    true,
  );
  assert.equal(
    resolveAutoSubmitPolicyV2({
      test: {
        testType: "mock",
        submissionSettings: { autoSubmitOnTimeout: false },
      },
      timing: grouped,
      pattern: { rules: { autoSubmitOnTimeout: true } },
    }),
    false,
  );
});

test("untimed tests always disable auto-submit and reject a conflicting true override", () => {
  assert.equal(
    resolveAutoSubmitPolicyV2({
      test: { testType: "practice" },
      timing: untimed,
    }),
    false,
  );
  assert.throws(
    () =>
      resolveAutoSubmitPolicyV2({
        test: {
          testType: "practice",
          submissionSettings: { autoSubmitOnTimeout: true },
        },
        timing: untimed,
      }),
    /cannot be enabled for an untimed test/,
  );
});

test("submission settings validate strictly and preserve explicit false", () => {
  assert.deepEqual(
    validateSubmissionSettingsV2({ autoSubmitOnTimeout: false }),
    { autoSubmitOnTimeout: false },
  );
  assert.throws(
    () => validateSubmissionSettingsV2({ autoSubmitOnTimeout: "false" }),
    /must be a boolean or null/,
  );
  assert.throws(
    () => validateSubmissionSettingsV2({ pauseEnabled: true }),
    /Unsupported submission setting/,
  );
});

test("test schema stores a false override without coercing it to inheritance", () => {
  const testDocument = new TestV2({
    submissionSettings: { autoSubmitOnTimeout: false },
  });

  assert.equal(testDocument.submissionSettings.autoSubmitOnTimeout, false);
});

test("exam pattern schema accepts false for the inherited policy", async () => {
  const pattern = new ExamPattern({
    examID: new mongoose.Types.ObjectId(),
    name: "Policy Pattern",
    slug: "policy-pattern",
    availableLanguages: ["en"],
    defaultLanguage: "en",
    sections: [
      {
        key: "section-one",
        subjectID: new mongoose.Types.ObjectId(),
        name: "Section One",
        totalQuestions: 1,
        marking: {
          correctMarks: 1,
          negativeMarks: 0,
          unattemptedMarks: 0,
        },
      },
    ],
    timing: { mode: "overall", durationSeconds: 60 },
    rules: { autoSubmitOnTimeout: false },
  });

  await assert.doesNotReject(pattern.validate());
  assert.equal(pattern.rules.autoSubmitOnTimeout, false);
});

test("resolved policy is a snapshot value and does not track later pattern changes", () => {
  const pattern = { rules: { autoSubmitOnTimeout: true } };
  const snapshotRules = {
    autoSubmitOnTimeout: resolveAutoSubmitPolicyV2({
      test: { testType: "mock" },
      timing: timed,
      pattern,
    }),
  };

  pattern.rules.autoSubmitOnTimeout = false;

  assert.equal(snapshotRules.autoSubmitOnTimeout, true);
});
