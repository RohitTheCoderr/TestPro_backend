import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import mongoose from "mongoose";

import AttemptV2 from "../../models/v2/Attempt.js";
import {
  getAttemptV2,
  transitionTimingGroupV2,
} from "./attemptController.js";

const userId = new mongoose.Types.ObjectId();
const otherUserId = new mongoose.Types.ObjectId();
const attemptID = new mongoose.Types.ObjectId();

let storedAttempt;
let originalFindOne;
let originalFindOneAndUpdate;

const cloneAttempt = (attempt) =>
  attempt ? new AttemptV2(attempt.toObject()) : null;

const makeAttempt = ({
  mode = "grouped",
  groupCount = 2,
  firstDeadlineAt = new Date(Date.now() - 5_000),
} = {}) => {
  const sections = [];
  const groups = [];
  const responses = [];

  for (let index = 0; index < groupCount; index += 1) {
    const sectionID = new mongoose.Types.ObjectId();
    const questionID = new mongoose.Types.ObjectId();
    const startedAt =
      index === 0
        ? new Date(firstDeadlineAt.getTime() - 60_000)
        : new Date(groups[index - 1].deadlineAt);
    const deadlineAt =
      index === 0
        ? firstDeadlineAt
        : new Date(startedAt.getTime() + 60_000);

    sections.push({
      sectionID,
      subjectID: new mongoose.Types.ObjectId(),
      key: `section-${index + 1}`,
      name: `Section ${index + 1}`,
      order: index + 1,
      marking: { correctMarks: 1, negativeMarks: 0, unattemptedMarks: 0 },
      questions: [
        {
          questionID,
          questionRevision: 1,
          order: 1,
          availableLanguages: ["en"],
          content: {
            en: {
              question: { text: `Question ${index + 1}` },
              options: [{ key: "A", content: { text: "Option A" } }],
              explanation: { text: "Private explanation" },
            },
          },
          correctOptionKey: "A",
        },
      ],
    });

    groups.push({
      key: `group-${index + 1}`,
      name: `Group ${index + 1}`,
      sectionIDs: [sectionID],
      order: index + 1,
      durationSeconds: index === 2 ? 120 : 60,
      status: index === 0 ? "active" : "locked",
      startedAt: index === 0 ? startedAt : null,
      deadlineAt: index === 0 ? deadlineAt : null,
      completedAt: null,
    });

    responses.push({
      sectionID,
      questionID,
      selectedOptionKey: "A",
      isVisited: true,
      isMarkedForReview: true,
      isAnswerLocked: false,
      answeredAt: startedAt,
      lastSavedAt: startedAt,
    });
  }

  const attempt = new AttemptV2({
    _id: attemptID,
    userId,
    testID: new mongoose.Types.ObjectId(),
    testType: "mock",
    selectedLanguage: "en",
    status: "in_progress",
    testSnapshot: {
      title: "Test",
      availableLanguages: ["en"],
      defaultLanguage: "en",
      totalQuestions: groupCount,
      totalMarks: groupCount,
      rules: {
        navigationWithinGroup: "free",
        autoSubmitOnTimeout: false,
      },
      timing: { mode },
      sections,
    },
    timingState: {
      mode,
      deadlineAt: mode === "overall" ? firstDeadlineAt : null,
      currentGroupKey: mode === "grouped" ? "group-1" : null,
      groups: mode === "grouped" ? groups : [],
    },
    responses,
    currentSectionID: sections[0].sectionID,
    currentQuestionID: sections[0].questions[0].questionID,
    startedAt: new Date(Date.now() - 120_000),
    lastActivityAt: new Date(Date.now() - 120_000),
  });
  attempt.__v = 0;
  return attempt;
};

const invoke = async (controller, requestUserId = userId) => {
  const response = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  await controller(
    { params: { attemptID: String(attemptID) }, userId: requestUserId },
    response,
  );
  return response;
};

beforeEach(() => {
  originalFindOne = AttemptV2.findOne;
  originalFindOneAndUpdate = AttemptV2.findOneAndUpdate;
  storedAttempt = makeAttempt();

  AttemptV2.findOne = (filter) => ({
    select: async () => {
      if (
        String(filter._id) !== String(storedAttempt?._id) ||
        String(filter.userId) !== String(storedAttempt?.userId)
      ) {
        return null;
      }
      return cloneAttempt(storedAttempt);
    },
  });

  AttemptV2.findOneAndUpdate = (filter, update) => ({
    select: async () => {
      const currentGroup = storedAttempt?.timingState.groups.find(
        (group) =>
          group.key === filter["timingState.currentGroupKey"] &&
          group.status === "active" &&
          group.deadlineAt.getTime() ===
            filter["timingState.groups"].$elemMatch.deadlineAt.getTime(),
      );
      const versionMatches =
        filter.__v?.$exists === false
          ? storedAttempt.__v === undefined
          : filter.__v === undefined || storedAttempt.__v === filter.__v;
      if (
        !currentGroup ||
        String(filter._id) !== String(storedAttempt._id) ||
        String(filter.userId) !== String(storedAttempt.userId) ||
        storedAttempt.status !== filter.status ||
        storedAttempt.timingState.mode !== filter["timingState.mode"] ||
        !versionMatches
      ) {
        return null;
      }

      storedAttempt.set(update.$set);
      if (update.$inc?.__v) {
        storedAttempt.__v += update.$inc.__v;
      }
      return cloneAttempt(storedAttempt);
    },
  });
});

afterEach(() => {
  AttemptV2.findOne = originalFindOne;
  AttemptV2.findOneAndUpdate = originalFindOneAndUpdate;
});

test("rejects a transition before the current group deadline", async () => {
  storedAttempt.timingState.groups[0].deadlineAt = new Date(Date.now() + 60_000);

  const response = await invoke(transitionTimingGroupV2);

  assert.equal(response.statusCode, 409);
  assert.equal(response.body.message, "Current timing group has not expired");
  assert.equal(storedAttempt.timingState.currentGroupKey, "group-1");
});

test("transitions an expired group without exposing previous group questions", async () => {
  const originalResponses = storedAttempt.responses.map((response) =>
    response.toObject(),
  );
  const originalSnapshot = storedAttempt.testSnapshot.toObject();
  const originalLanguage = storedAttempt.selectedLanguage;

  const response = await invoke(transitionTimingGroupV2);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.currentGroupKey, "group-2");
  assert.equal(response.body.data.timingState.groups[0].status, "completed");
  assert.equal(response.body.data.timingState.groups[1].status, "active");
  assert.equal(
    String(response.body.data.currentSectionID),
    String(storedAttempt.testSnapshot.sections[1].sectionID),
  );
  assert.equal("sections" in response.body.data, false);
  assert.equal(response.body.data.requiresSubmission, false);
  assert.ok(response.body.data.serverTime instanceof Date);
  assert.deepEqual(
    storedAttempt.responses.map((item) => item.toObject()),
    originalResponses,
  );
  assert.deepEqual(storedAttempt.testSnapshot.toObject(), originalSnapshot);
  assert.equal(storedAttempt.selectedLanguage, originalLanguage);
  assert.equal("testSnapshot" in response.body.data, false);
});

test("resume reconciles all expired groups and anchors new time to prior deadlines", async () => {
  const now = Date.now();
  const deadline1 = new Date(now - 120_000);
  storedAttempt = makeAttempt({
    groupCount: 3,
    firstDeadlineAt: deadline1,
  });
  storedAttempt.timingState.groups[1].deadlineAt = new Date(now - 60_000);

  const response = await invoke(getAttemptV2);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.timingState.currentGroupKey, "group-3");
  assert.equal(response.body.data.timingState.groups[0].status, "completed");
  assert.equal(response.body.data.timingState.groups[1].status, "completed");
  assert.equal(response.body.data.timingState.groups[2].status, "active");
  assert.equal(
    response.body.data.timingState.groups[2].startedAt.getTime(),
    now - 60_000,
  );
  assert.equal(
    response.body.data.timingState.groups[2].deadlineAt.getTime(),
    now + 60_000,
  );
  assert.equal(response.body.data.sections.length, 1);
  assert.equal(response.body.data.rules.autoSubmitOnTimeout, false);
  assert.equal(
    "correctOptionKey" in response.body.data.sections[0].questions[0],
    false,
  );
  assert.equal(
    String(response.body.data.sections[0].sectionID),
    String(storedAttempt.testSnapshot.sections[2].sectionID),
  );
});

test("concurrent duplicate requests cannot skip an unexpired group", async () => {
  const responses = await Promise.all([
    invoke(transitionTimingGroupV2),
    invoke(transitionTimingGroupV2),
  ]);

  assert.deepEqual(
    responses.map((response) => response.body.data.currentGroupKey),
    ["group-2", "group-2"],
  );
  assert.equal(storedAttempt.timingState.groups[1].status, "active");
});

test("rejects attempts owned by another user", async () => {
  const response = await invoke(transitionTimingGroupV2, otherUserId);

  assert.equal(response.statusCode, 404);
  assert.equal(response.body.message, "Attempt not found");
});

test("rejects overall and untimed attempts", async (t) => {
  for (const mode of ["overall", "untimed"]) {
    await t.test(mode, async () => {
      storedAttempt = makeAttempt({ mode });
      const response = await invoke(transitionTimingGroupV2);

      assert.equal(response.statusCode, 409);
      assert.equal(
        response.body.message,
        "Timing group transitions require grouped timing",
      );
    });
  }
});

test("returns a submission-required response when the final group expires", async () => {
  storedAttempt = makeAttempt({ groupCount: 1 });

  const response = await invoke(transitionTimingGroupV2);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.requiresSubmission, true);
  assert.equal(response.body.data.remainingSeconds, 0);
  assert.equal(response.body.data.timingState.groups[0].status, "completed");
  assert.equal(response.body.data.canEditAnswers, false);
  assert.equal(response.body.data.autoSubmitOnTimeout, false);
});

test("expired overall attempts return policy and editability without question content", async () => {
  storedAttempt = makeAttempt({
    mode: "overall",
    firstDeadlineAt: new Date(Date.now() - 1_000),
  });

  const response = await invoke(getAttemptV2);

  assert.equal(response.statusCode, 409);
  assert.equal(response.body.data.requiresSubmission, true);
  assert.equal(response.body.data.canEditAnswers, false);
  assert.equal(response.body.data.autoSubmitOnTimeout, false);
  assert.equal("sections" in response.body.data, false);
});
