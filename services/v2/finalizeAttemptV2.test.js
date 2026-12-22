import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import mongoose from "mongoose";

import AttemptV2 from "../../models/v2/Attempt.js";
import {
  clearResponseV2,
  markForReviewV2,
  saveAnswerV2,
  submitTestV2,
  switchLanguageV2,
  visitQuestionV2,
} from "../../controllers/v2/attemptController.js";
import {
  AttemptFinalizationError,
  finalizeAttemptV2,
} from "./finalizeAttemptV2.js";

const userId = new mongoose.Types.ObjectId();
const otherUserId = new mongoose.Types.ObjectId();
const attemptID = new mongoose.Types.ObjectId();

let storedAttempt;
let originalFindOne;
let originalFindOneAndUpdate;
let beforeFinalUpdate;
let successfulFinalizationCount;

const cloneAttempt = (attempt) =>
  attempt ? new AttemptV2(attempt.toObject()) : null;

const makeAttempt = ({
  mode = "overall",
  status = "in_progress",
  deadlineAt = new Date(Date.now() + 60_000),
  groupCount = 1,
  allowEarlyGroupSubmit = false,
  autoSubmitOnTimeout = true,
  answers = ["A", "B"],
} = {}) => {
  const sectionID = new mongoose.Types.ObjectId();
  const questionIDs = [
    new mongoose.Types.ObjectId(),
    new mongoose.Types.ObjectId(),
  ];
  const startedAt = new Date(Date.now() - 120_000);
  const questions = questionIDs.map((questionID, index) => ({
    questionID,
    questionRevision: 1,
    order: index + 1,
    availableLanguages: ["en"],
    content: {
      en: {
        question: { text: `Question ${index + 1}` },
        options: ["A", "B"].map((key) => ({
          key,
          content: { text: `Option ${key}` },
        })),
        explanation: { text: "Private explanation" },
      },
    },
    correctOptionKey: index === 0 ? "A" : "B",
  }));
  const sections = [
    {
      sectionID,
      subjectID: new mongoose.Types.ObjectId(),
      key: "section-one",
      name: "Section One",
      order: 1,
      marking: {
        correctMarks: 2,
        negativeMarks: 0.5,
        unattemptedMarks: 0,
      },
      questions,
    },
  ];
  const responses = questions.map((question, index) => ({
    sectionID,
    questionID: question.questionID,
    selectedOptionKey: answers[index] ?? null,
    isVisited: true,
    isMarkedForReview: false,
    isAnswerLocked: false,
  }));
  let groups = [];
  let currentGroupKey = null;
  if (mode === "grouped") {
    groups = Array.from({ length: groupCount }, (_, index) => {
      const start = new Date(
        deadlineAt.getTime() - (groupCount - index) * 10_000,
      );
      return {
        key: `group-${index + 1}`,
        name: `Group ${index + 1}`,
        sectionIDs: [sectionID],
        order: index + 1,
        durationSeconds: 10,
        status: index === 0 ? "active" : "locked",
        startedAt: index === 0 ? start : null,
        deadlineAt:
          index === 0
            ? deadlineAt
            : null,
        completedAt: null,
      };
    });
    currentGroupKey = "group-1";
  }

  const attempt = new AttemptV2({
    _id: attemptID,
    userId,
    testID: new mongoose.Types.ObjectId(),
    testType: "mock",
    selectedLanguage: "en",
    status,
    testSnapshot: {
      title: "Test",
      availableLanguages: ["en"],
      defaultLanguage: "en",
      totalQuestions: questions.length,
      totalMarks: 4,
      rules: {
        navigationWithinGroup: "free",
        autoSubmitOnTimeout,
      },
      timing: {
        mode,
        allowEarlyGroupSubmit,
      },
      sections,
    },
    timingState: {
      mode,
      deadlineAt: mode === "overall" ? deadlineAt : null,
      currentGroupKey,
      groups,
    },
    responses,
    currentSectionID: sectionID,
    currentQuestionID: questionIDs[0],
    startedAt,
    lastActivityAt: startedAt,
    submittedAt: status === "submitted" ? startedAt : null,
    submissionReason: status === "submitted" ? "manual" : null,
  });
  attempt.__v = 0;

  if (status === "submitted") {
    attempt.result = {
      totalQuestions: 2,
      attempted: 2,
      correct: 2,
      wrong: 0,
      unattempted: 0,
      marksObtained: 4,
      maximumMarks: 4,
      accuracy: 100,
      percentage: 100,
      timeTakenSeconds: 120,
      sectionWiseResults: [
        {
          sectionID,
          sectionName: "Section One",
          totalQuestions: 2,
          attempted: 2,
          correct: 2,
          wrong: 0,
          unattempted: 0,
          marksObtained: 4,
          maximumMarks: 4,
          accuracy: 100,
          percentage: 100,
        },
      ],
      calculatedAt: startedAt,
    };
  }

  return attempt;
};

const invoke = async (
  controller,
  {
    requestUserId = userId,
    body = {},
  } = {},
) => {
  const response = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };

  await controller(
    {
      params: { attemptID: String(attemptID) },
      userId: requestUserId,
      body,
    },
    response,
  );
  return response;
};

const versionMatches = (filter) => {
  if (!Object.hasOwn(filter, "__v")) {
    return true;
  }
  if (filter.__v?.$exists === false) {
    return storedAttempt.__v === undefined;
  }
  return storedAttempt.__v === filter.__v;
};

beforeEach(() => {
  originalFindOne = AttemptV2.findOne;
  originalFindOneAndUpdate = AttemptV2.findOneAndUpdate;
  storedAttempt = makeAttempt();
  beforeFinalUpdate = null;
  successfulFinalizationCount = 0;

  AttemptV2.findOne = (filter) => ({
    select: async () => {
      if (
        String(filter._id) !== String(storedAttempt?._id) ||
        (filter.userId &&
          String(filter.userId) !== String(storedAttempt?.userId))
      ) {
        return null;
      }
      return cloneAttempt(storedAttempt);
    },
  });

  AttemptV2.findOneAndUpdate = (filter, update) => {
    const execute = async () => {
      if (
        update.$set?.status === "submitted" &&
        beforeFinalUpdate
      ) {
        const hook = beforeFinalUpdate;
        beforeFinalUpdate = null;
        hook();
      }

      const groupMatch = filter["timingState.groups"]?.$elemMatch;
      const matchesGroup = !groupMatch ||
        storedAttempt.timingState.groups.some(
          (group) =>
            group.key === groupMatch.key &&
            group.status === groupMatch.status &&
            group.deadlineAt.getTime() ===
              groupMatch.deadlineAt.getTime(),
        );
      const matches =
        String(filter._id) === String(storedAttempt._id) &&
        (!filter.userId ||
          String(filter.userId) === String(storedAttempt.userId)) &&
        storedAttempt.status === filter.status &&
        versionMatches(filter) &&
        (!filter["timingState.currentGroupKey"] ||
          storedAttempt.timingState.currentGroupKey ===
            filter["timingState.currentGroupKey"]) &&
        (!filter["timingState.mode"] ||
          storedAttempt.timingState.mode === filter["timingState.mode"]) &&
        matchesGroup;

      if (!matches) {
        return null;
      }

      storedAttempt.set(update.$set);
      if (update.$inc?.__v) {
        storedAttempt.__v = (storedAttempt.__v ?? 0) + update.$inc.__v;
      }
      if (update.$set.status === "submitted") {
        successfulFinalizationCount += 1;
      }
      return cloneAttempt(storedAttempt);
    };

    return {
      select() {
        return this;
      },
      then(resolve, reject) {
        return execute().then(resolve, reject);
      },
    };
  };
});

afterEach(() => {
  AttemptV2.findOne = originalFindOne;
  AttemptV2.findOneAndUpdate = originalFindOneAndUpdate;
});

test("submits an overall attempt manually using server time", async () => {
  storedAttempt = makeAttempt({
    mode: "overall",
    deadlineAt: new Date(Date.now() + 60_000),
    answers: ["A", "A"],
  });
  const response = await invoke(submitTestV2, {
    body: {
      submissionReason: "timeout",
      effectiveCompletionAt: "2000-01-01T00:00:00.000Z",
      answers: [],
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.status, "submitted");
  assert.equal(response.body.data.submissionReason, "manual");
  assert.equal(response.body.data.result.marksObtained, 1.5);
  assert.equal(response.body.data.result.sectionWiseResults[0].wrong, 1);
  assert.ok(response.body.data.submittedAt instanceof Date);
  assert.equal("testSnapshot" in response.body.data, false);
  assert.equal("correctOptionKey" in response.body.data.result, false);
});

test("submits an overall timeout using its original deadline", async () => {
  const attempt = makeAttempt({
    mode: "overall",
    deadlineAt: new Date(Date.now() - 30_000),
  });
  storedAttempt = attempt;

  const response = await invoke(submitTestV2);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.submissionReason, "timeout");
  assert.equal(
    response.body.data.result.timeTakenSeconds,
    (attempt.timingState.deadlineAt.getTime() - attempt.startedAt.getTime()) /
      1000,
  );
});

test("submits an active untimed attempt manually", async () => {
  storedAttempt = makeAttempt({ mode: "untimed" });

  const response = await invoke(submitTestV2);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.submissionReason, "manual");
  assert.ok(response.body.data.result.timeTakenSeconds >= 120);
});

test("submits an expired grouped attempt after strict group reconciliation", async () => {
  const deadlineAt = new Date(Date.now() - 10_000);
  storedAttempt = makeAttempt({
    mode: "grouped",
    deadlineAt,
  });

  const response = await invoke(submitTestV2);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.submissionReason, "timeout");
  assert.equal(storedAttempt.timingState.groups[0].status, "completed");
  assert.equal(
    storedAttempt.timingState.groups[0].completedAt.getTime(),
    deadlineAt.getTime(),
  );
});

test("reconciles delayed grouped expirations and caps time at the final deadline", async () => {
  const deadlineAt = new Date(Date.now() - 60_000);
  storedAttempt = makeAttempt({
    mode: "grouped",
    deadlineAt,
    groupCount: 2,
  });
  const finalDeadline = new Date(deadlineAt.getTime() + 10_000);

  const response = await invoke(submitTestV2);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.submissionReason, "timeout");
  assert.equal(
    response.body.data.result.timeTakenSeconds,
    (finalDeadline.getTime() - storedAttempt.startedAt.getTime()) / 1000,
  );
  assert.ok(
    storedAttempt.timingState.groups.every(
      (group) => group.status === "completed",
    ),
  );
});

test("rejects manual grouped submission before the final deadline", async () => {
  storedAttempt = makeAttempt({
    mode: "grouped",
    deadlineAt: new Date(Date.now() + 60_000),
  });

  const response = await invoke(submitTestV2);

  assert.equal(response.statusCode, 409);
  assert.equal(response.body.message, "The final timing group has not expired");
  assert.equal(storedAttempt.status, "in_progress");
});

test("permits early final-group submission only when the snapshot rule enables it", async () => {
  storedAttempt = makeAttempt({
    mode: "grouped",
    deadlineAt: new Date(Date.now() + 60_000),
    allowEarlyGroupSubmit: true,
  });

  const response = await invoke(submitTestV2);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.submissionReason, "manual");
  assert.equal(storedAttempt.timingState.groups[0].status, "completed");
});

test("rejects another user's attempt", async () => {
  const response = await invoke(submitTestV2, { requestUserId: otherUserId });

  assert.equal(response.statusCode, 404);
  assert.equal(response.body.message, "Attempt not found");
});

test("does not submit an abandoned attempt", async () => {
  storedAttempt = makeAttempt({ status: "abandoned" });

  const response = await invoke(submitTestV2);

  assert.equal(response.statusCode, 409);
  assert.equal(storedAttempt.status, "abandoned");
});

test("returns the saved result idempotently without changing submission metadata", async () => {
  const deadlineAt = new Date(Date.now() + 60_000);
  storedAttempt = makeAttempt({ mode: "overall", deadlineAt });
  await invoke(submitTestV2);
  const savedResult = storedAttempt.result.toObject();
  const savedSubmittedAt = storedAttempt.submittedAt;
  const savedReason = storedAttempt.submissionReason;

  const response = await invoke(submitTestV2);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.message, "Test was already submitted");
  assert.deepEqual(response.body.data.result, savedResult);
  assert.equal(response.body.data.submittedAt.getTime(), savedSubmittedAt.getTime());
  assert.equal(response.body.data.submissionReason, savedReason);
  assert.equal(successfulFinalizationCount, 1);
});

test("concurrent submissions finalize once and return the same saved result", async () => {
  storedAttempt = makeAttempt();

  const [first, second] = await Promise.all([
    invoke(submitTestV2),
    invoke(submitTestV2),
  ]);

  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);
  assert.equal(successfulFinalizationCount, 1);
  assert.deepEqual(first.body.data.result, second.body.data.result);
});

test("reloads and recalculates when a concurrent answer save changes the version", async () => {
  storedAttempt = makeAttempt({ answers: ["A", "B"] });
  beforeFinalUpdate = () => {
    storedAttempt.responses[0].selectedOptionKey = "B";
    storedAttempt.__v += 1;
  };

  const response = await invoke(submitTestV2);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.result.correct, 1);
  assert.equal(response.body.data.result.wrong, 1);
  assert.equal(response.body.data.result.marksObtained, 1.5);
});

test("rejects answer, clear, review, visit, and language writes after submission", async () => {
  storedAttempt = makeAttempt();
  await invoke(submitTestV2);

  const sectionID = storedAttempt.testSnapshot.sections[0].sectionID;
  const questionID = storedAttempt.testSnapshot.sections[0].questions[0].questionID;
  const requests = [
    ["answer", saveAnswerV2, { sectionID, questionID, selectedOptionKey: "B" }],
    ["clear", clearResponseV2, { sectionID, questionID }],
    ["review", markForReviewV2, { sectionID, questionID, isMarkedForReview: true }],
    ["visit", visitQuestionV2, { sectionID, questionID }],
    ["language", switchLanguageV2, { language: "en" }],
  ];

  for (const [name, controller, body] of requests) {
    const originalResponses = storedAttempt.responses.map((response) =>
      response.toObject(),
    );
    const response = await invoke(controller, { body });

    assert.equal(response.statusCode, 409, `${name}: ${response.body.message}`);
    assert.deepEqual(
      storedAttempt.responses.map((item) => item.toObject()),
      originalResponses,
    );
  }
});

test("does not recalculate when the attempt was already submitted", async () => {
  storedAttempt = makeAttempt({ status: "submitted" });
  const originalResult = storedAttempt.result.toObject();

  const output = await finalizeAttemptV2(
    attemptID,
    userId,
    cloneAttempt(storedAttempt),
  );

  assert.equal(output.alreadySubmitted, true);
  assert.deepEqual(output.attempt.result.toObject(), originalResult);
  assert.equal(successfulFinalizationCount, 0);
});

test("reports invalid timing configurations without finalizing", async () => {
  storedAttempt = makeAttempt({ mode: "overall" });
  storedAttempt.timingState.deadlineAt = null;

  await assert.rejects(
    finalizeAttemptV2(attemptID, userId, cloneAttempt(storedAttempt)),
    (error) =>
      error instanceof AttemptFinalizationError &&
      /Invalid overall deadline/.test(error.message),
  );
  assert.equal(storedAttempt.status, "in_progress");
});

test("automatic timeout finalization requires the saved policy to be enabled", async () => {
  storedAttempt = makeAttempt({
    mode: "overall",
    deadlineAt: new Date(Date.now() - 1_000),
    autoSubmitOnTimeout: false,
  });

  await assert.rejects(
    finalizeAttemptV2(attemptID, userId, cloneAttempt(storedAttempt), {
      automatic: true,
    }),
    (error) =>
      error instanceof AttemptFinalizationError &&
      error.statusCode === 403 &&
      /disabled/.test(error.message),
  );
  assert.equal(storedAttempt.status, "in_progress");
});

test("manual submission remains available after expiry when auto-submit is disabled", async () => {
  storedAttempt = makeAttempt({
    mode: "overall",
    deadlineAt: new Date(Date.now() - 1_000),
    autoSubmitOnTimeout: false,
  });

  const response = await invoke(submitTestV2);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.submissionReason, "timeout");
  assert.equal(storedAttempt.status, "submitted");
});

test("automatic finalization rejects attempts whose saved deadline is not expired", async () => {
  storedAttempt = makeAttempt({
    mode: "overall",
    deadlineAt: new Date(Date.now() + 60_000),
    autoSubmitOnTimeout: true,
  });

  await assert.rejects(
    finalizeAttemptV2(attemptID, userId, cloneAttempt(storedAttempt), {
      automatic: true,
    }),
    (error) =>
      error instanceof AttemptFinalizationError &&
      /deadline has not expired/.test(error.message),
  );
  assert.equal(storedAttempt.status, "in_progress");
});

test("automatic timeout finalization uses the saved snapshot policy and effective deadline", async () => {
  const deadlineAt = new Date(Date.now() - 1_000);
  storedAttempt = makeAttempt({
    mode: "overall",
    deadlineAt,
    autoSubmitOnTimeout: true,
  });
  const savedSnapshotPolicy = storedAttempt.testSnapshot.rules.autoSubmitOnTimeout;

  const output = await finalizeAttemptV2(
    attemptID,
    userId,
    cloneAttempt(storedAttempt),
    { automatic: true },
  );

  assert.equal(output.attempt.status, "submitted");
  assert.equal(output.attempt.submissionReason, "timeout");
  assert.equal(
    output.effectiveCompletionAt.getTime(),
    deadlineAt.getTime(),
  );
  assert.equal(savedSnapshotPolicy, true);
});
