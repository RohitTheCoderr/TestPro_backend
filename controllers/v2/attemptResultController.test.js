import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import mongoose from "mongoose";

import AttemptV2 from "../../models/v2/Attempt.js";
import Question from "../../models/v2/Question.js";
import {
  getAttemptResultsV2,
  getResultDetailV2,
} from "./attemptController.js";

const userId = new mongoose.Types.ObjectId();
const otherUserId = new mongoose.Types.ObjectId();
const testID = new mongoose.Types.ObjectId();
const examID = new mongoose.Types.ObjectId();
const attemptID = new mongoose.Types.ObjectId();
const submittedAt = new Date("2026-03-01T10:01:30.000Z");
const startedAt = new Date("2026-03-01T10:00:00.000Z");

let storedAttempt;
let attemptsForSummary;
let originalFindOne;
let originalFind;
let originalCountDocuments;
let originalQuestionFind;
let queryDetails;

const ids = {
  sectionOne: new mongoose.Types.ObjectId(),
  sectionTwo: new mongoose.Types.ObjectId(),
  questionOne: new mongoose.Types.ObjectId(),
  questionTwo: new mongoose.Types.ObjectId(),
  questionThree: new mongoose.Types.ObjectId(),
};

const localizedContent = (language, questionText, explanationText) => ({
  question: {
    text: questionText,
    image: {
      url: `https://cdn.example/${language}-question.png`,
      altText: `${language} question image`,
      publicID: "private-question-media-id",
    },
  },
  options: ["A", "B"].map((key) => ({
    key,
    content: {
      text: `${language} option ${key}`,
      image:
        key === "B"
          ? {
              url: `https://cdn.example/${language}-${key}.png`,
              altText: `${language} option ${key}`,
              publicID: "private-option-media-id",
            }
          : null,
    },
  })),
  ...(explanationText
    ? { explanation: { text: explanationText, image: null } }
    : {}),
});

const makeQuestion = ({
  questionID,
  order,
  availableLanguages,
  correctOptionKey,
  questionRevision,
}) => {
  const content = {};
  for (const language of availableLanguages) {
    content[language] = localizedContent(
      language,
      `${language} question ${order}`,
      order === 2 ? null : `${language} explanation ${order}`,
    );
  }
  return {
    questionID,
    questionRevision,
    order,
    availableLanguages,
    questionType: "single_choice",
    questionImage: {
      url: `https://cdn.example/common-${order}.png`,
      altText: `Common image ${order}`,
      publicID: "private-common-media-id",
    },
    content,
    correctOptionKey,
  };
};

const makeAttempt = ({
  ownerID = userId,
  status = "submitted",
  includeResult = true,
} = {}) => {
  const sections = [
    {
      sectionID: ids.sectionOne,
      subjectID: new mongoose.Types.ObjectId(),
      key: "math",
      name: "Mathematics",
      localizedName: { en: "Mathematics", hi: "गणित", ignored: "private" },
      order: 1,
      marking: {
        correctMarks: 2,
        negativeMarks: 0.5,
        unattemptedMarks: 0,
      },
      questions: [
        makeQuestion({
          questionID: ids.questionOne,
          order: 1,
          availableLanguages: ["en", "hi"],
          correctOptionKey: "B",
          questionRevision: 4,
        }),
        makeQuestion({
          questionID: ids.questionTwo,
          order: 2,
          availableLanguages: ["en"],
          correctOptionKey: "A",
          questionRevision: 7,
        }),
      ],
    },
    {
      sectionID: ids.sectionTwo,
      subjectID: new mongoose.Types.ObjectId(),
      key: "science",
      name: "Science",
      localizedName: { en: "Science", hi: "विज्ञान" },
      order: 2,
      marking: {
        correctMarks: 1,
        negativeMarks: 0.25,
        unattemptedMarks: 0,
      },
      questions: [
        makeQuestion({
          questionID: ids.questionThree,
          order: 1,
          availableLanguages: ["hi"],
          correctOptionKey: "A",
          questionRevision: 2,
        }),
      ],
    },
  ];

  const sectionWiseResults = [
    {
      sectionID: ids.sectionOne,
      sectionName: "Mathematics",
      totalQuestions: 2,
      attempted: 2,
      correct: 1,
      wrong: 1,
      unattempted: 0,
      marksObtained: 1.5,
      maximumMarks: 4,
      accuracy: 50,
      percentage: 37.5,
    },
    {
      sectionID: ids.sectionTwo,
      sectionName: "Science",
      totalQuestions: 1,
      attempted: 0,
      correct: 0,
      wrong: 0,
      unattempted: 1,
      marksObtained: 0,
      maximumMarks: 1,
      accuracy: 0,
      percentage: 0,
    },
  ];

  const attempt = new AttemptV2({
    _id: attemptID,
    userId: ownerID,
    testID,
    examID,
    testType: "mock",
    selectedLanguage: "en",
    status,
    testSnapshot: {
      title: "Snapshot title",
      localizedTitle: { en: "Snapshot title", hi: "ऐतिहासिक शीर्षक" },
      availableLanguages: ["en", "hi"],
      defaultLanguage: "en",
      totalQuestions: 3,
      totalMarks: 5,
      rules: {},
      timing: { mode: "overall" },
      sections,
    },
    timingState: {
      mode: "overall",
      deadlineAt: new Date("2026-03-01T10:10:00.000Z"),
      groups: [],
    },
    responses: [
      {
        sectionID: ids.sectionOne,
        questionID: ids.questionOne,
        selectedOptionKey: "B",
        isVisited: true,
        isMarkedForReview: true,
        isAnswerLocked: true,
      },
      {
        sectionID: ids.sectionOne,
        questionID: ids.questionTwo,
        selectedOptionKey: "B",
        isVisited: true,
        isMarkedForReview: false,
        isAnswerLocked: true,
      },
      {
        sectionID: ids.sectionTwo,
        questionID: ids.questionThree,
        selectedOptionKey: null,
        isVisited: false,
        isMarkedForReview: false,
        isAnswerLocked: false,
      },
    ],
    startedAt,
    submittedAt: status === "submitted" ? submittedAt : null,
    submissionReason: status === "submitted" ? "manual" : null,
    result: includeResult
      ? {
          totalQuestions: 3,
          attempted: 2,
          correct: 1,
          wrong: 1,
          unattempted: 1,
          marksObtained: 1.5,
          maximumMarks: 5,
          accuracy: 50,
          percentage: 30,
          timeTakenSeconds: 90,
          sectionWiseResults,
          calculatedAt: submittedAt,
        }
      : null,
  });
  attempt.__v = 2;
  return attempt;
};

const cloneAttempt = (attempt) =>
  attempt ? new AttemptV2(attempt.toObject({ depopulate: true })) : null;

const invoke = async (
  controller,
  {
    requestUserId = userId,
    params = { attemptID: String(attemptID) },
    query = {},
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
    { params, query, userId: requestUserId },
    response,
  );
  return response;
};

const matchesSummaryFilter = (attempt, filter) =>
  String(attempt.userId) === String(filter.userId) &&
  attempt.status === filter.status &&
  (!filter.testType || attempt.testType === filter.testType) &&
  (!filter.examID || String(attempt.examID) === String(filter.examID)) &&
  (!filter.testID || String(attempt.testID) === String(filter.testID));

beforeEach(() => {
  storedAttempt = makeAttempt();
  attemptsForSummary = [storedAttempt];
  queryDetails = {};
  originalFindOne = AttemptV2.findOne;
  originalFind = AttemptV2.find;
  originalCountDocuments = AttemptV2.countDocuments;
  originalQuestionFind = Question.find;

  AttemptV2.findOne = (filter) => ({
    select: async () => {
      if (
        String(filter._id) !== String(storedAttempt._id) ||
        String(filter.userId) !== String(storedAttempt.userId)
      ) {
        return null;
      }
      return cloneAttempt(storedAttempt);
    },
  });

  AttemptV2.find = (filter) => {
    queryDetails.filter = filter;
    return {
      select(projection) {
        queryDetails.projection = projection;
        return this;
      },
      sort(sort) {
        queryDetails.sort = sort;
        return this;
      },
      skip(skip) {
        queryDetails.skip = skip;
        return this;
      },
      limit(limit) {
        queryDetails.limit = limit;
        return this;
      },
      lean: async () =>
        attemptsForSummary
          .filter((attempt) => matchesSummaryFilter(attempt, filter))
          .sort(
            (left, right) =>
              right.submittedAt.getTime() - left.submittedAt.getTime() ||
              String(right._id).localeCompare(String(left._id)),
          )
          .slice(queryDetails.skip, queryDetails.skip + queryDetails.limit)
          .map((attempt) => attempt.toObject({ depopulate: true })),
    };
  };

  AttemptV2.countDocuments = async (filter) =>
    attemptsForSummary.filter((attempt) =>
      matchesSummaryFilter(attempt, filter),
    ).length;

  Question.find = () => {
    throw new Error("Result detail must not query current Question records");
  };
});

afterEach(() => {
  AttemptV2.findOne = originalFindOne;
  AttemptV2.find = originalFind;
  AttemptV2.countDocuments = originalCountDocuments;
  Question.find = originalQuestionFind;
});

test("summary returns only the authenticated student's submitted attempt cards", async () => {
  const secondAttempt = makeAttempt();
  secondAttempt._id = new mongoose.Types.ObjectId();
  secondAttempt.submittedAt = new Date(submittedAt.getTime() - 1_000);
  const otherStudent = makeAttempt({ ownerID: otherUserId });
  const inProgress = makeAttempt({ status: "in_progress" });
  const abandoned = makeAttempt({ status: "abandoned" });
  attemptsForSummary = [
    storedAttempt,
    secondAttempt,
    otherStudent,
    inProgress,
    abandoned,
  ];

  const response = await invoke(getAttemptResultsV2);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.results.length, 2);
  assert.equal(
    String(response.body.data.results[0].attemptID),
    String(storedAttempt._id),
  );
  assert.equal(
    response.body.data.results[0].title,
    "Snapshot title",
  );
  assert.equal(
    response.body.data.results[0].marksObtained,
    1.5,
  );
  assert.equal(response.body.data.pagination.totalResults, 2);
  assert.equal(queryDetails.filter.status, "submitted");
  assert.equal(String(queryDetails.filter.userId), String(userId));
  assert.equal(queryDetails.sort.submittedAt, -1);
  assert.equal(queryDetails.sort._id, -1);
  assert.match(queryDetails.projection, /\+testSnapshot\.title/);
  assert.match(queryDetails.projection, /\+testSnapshot\.localizedTitle/);
  assert.doesNotMatch(queryDetails.projection, /responses|correctOptionKey|sections/);
  assert.equal("sections" in response.body.data.results[0], false);
  assert.equal("testSnapshot" in response.body.data.results[0], false);
});

test("summary validates pagination and filters, and returns an empty page", async () => {
  const response = await invoke(getAttemptResultsV2, {
    query: {
      page: "2",
      limit: "1",
      testType: "mock",
      examID: String(examID),
      testID: String(testID),
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.results.length, 0);
  assert.equal(queryDetails.skip, 1);
  assert.equal(queryDetails.limit, 1);
  assert.equal(queryDetails.filter.testType, "mock");
  assert.equal(String(queryDetails.filter.examID), String(examID));
  assert.equal(String(queryDetails.filter.testID), String(testID));
  assert.deepEqual(response.body.data.pagination, {
    currentPage: 2,
    limit: 1,
    totalResults: 1,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: true,
  });
});

test("summary rejects invalid query values and unauthenticated requests", async () => {
  const invalidPage = await invoke(getAttemptResultsV2, {
    query: { page: "0" },
  });
  assert.equal(invalidPage.statusCode, 400);

  const invalidFilter = await invoke(getAttemptResultsV2, {
    query: { testType: "legacy" },
  });
  assert.equal(invalidFilter.statusCode, 400);

  const unauthenticated = await invoke(getAttemptResultsV2, {
    requestUserId: null,
  });
  assert.equal(unauthenticated.statusCode, 401);
});

test("detail returns saved scores, question-wise marks, review flags, and Hindi fallback", async () => {
  storedAttempt.selectedLanguage = "en";
  const before = storedAttempt.toObject({ depopulate: true });

  const response = await invoke(getResultDetailV2, {
    query: { language: "hi" },
  });

  assert.equal(response.statusCode, 200);
  const data = response.body.data;
  assert.equal(data.title, "Snapshot title");
  assert.equal(data.selectedLanguage, "hi");
  assert.equal(data.result.marksObtained, 1.5);
  assert.equal(data.result.submissionReason, "manual");
  assert.equal(data.sections[0].name, "Mathematics");
  assert.equal(data.sections[0].questions[0].status, "correct");
  assert.equal(data.sections[0].questions[0].isMarkedForReview, true);
  assert.equal(data.sections[0].questions[0].marksObtained, 2);
  assert.equal(data.sections[0].questions[0].displayLanguage, "hi");
  assert.equal(data.sections[0].questions[0].question.text, "hi question 1");
  assert.equal(
    data.sections[0].questions[0].explanation.text,
    "hi explanation 1",
  );
  assert.equal(data.sections[0].questions[1].status, "incorrect");
  assert.equal(data.sections[0].questions[1].isCorrect, false);
  assert.equal(data.sections[0].questions[1].marksObtained, -0.5);
  assert.equal(data.sections[0].questions[1].displayLanguage, "en");
  assert.equal(data.sections[0].questions[1].explanation, null);
  assert.equal(data.sections[1].questions[0].status, "unattempted");
  assert.equal(data.sections[1].questions[0].selectedOptionKey, null);
  assert.equal(data.sections[1].questions[0].isCorrect, null);
  assert.equal(data.sections[1].questions[0].marksObtained, 0);
  assert.equal(data.sections[1].questions[0].displayLanguage, "hi");
  assert.equal(data.sections[0].questions[0].questionRevision, 4);
  assert.equal(
    data.sections[0].questions[0].options[1].content.text,
    "hi option B",
  );
  assert.equal(
    "publicID" in data.sections[0].questions[0].question.image,
    false,
  );
  assert.equal(
    "publicID" in data.sections[0].questions[0].questionImage,
    false,
  );
  assert.deepEqual(storedAttempt.toObject({ depopulate: true }), before);
});

test("detail defaults to saved language and rejects a language outside the attempt", async () => {
  const defaultLanguage = await invoke(getResultDetailV2);
  assert.equal(defaultLanguage.statusCode, 200);
  assert.equal(defaultLanguage.body.data.selectedLanguage, "en");
  assert.equal(
    defaultLanguage.body.data.sections[0].questions[0].displayLanguage,
    "en",
  );

  const unsupported = await invoke(getResultDetailV2, {
    query: { language: "fr" },
  });
  assert.equal(unsupported.statusCode, 400);

  const unavailable = await invoke(getResultDetailV2, {
    query: { language: "hi" },
  });
  assert.equal(unavailable.statusCode, 200);
});

test("detail rejects invalid, missing, foreign, in-progress, and abandoned attempts", async (t) => {
  await t.test("invalid ID", async () => {
    const response = await invoke(getResultDetailV2, {
      params: { attemptID: "not-an-object-id" },
    });
    assert.equal(response.statusCode, 400);
  });

  await t.test("missing or foreign attempt", async () => {
    const previous = storedAttempt;
    storedAttempt = makeAttempt({ ownerID: otherUserId });
    const foreign = await invoke(getResultDetailV2);
    assert.equal(foreign.statusCode, 404);
    storedAttempt = previous;

    const previousFindOne = AttemptV2.findOne;
    AttemptV2.findOne = () => ({ select: async () => null });
    const missing = await invoke(getResultDetailV2);
    assert.equal(missing.statusCode, 404);
    AttemptV2.findOne = previousFindOne;
  });

  for (const status of ["in_progress", "abandoned"]) {
    await t.test(status, async () => {
      storedAttempt = makeAttempt({ status });
      const response = await invoke(getResultDetailV2);
      assert.equal(response.statusCode, 409);
    });
  }
});

test("detail rejects inconsistent saved aggregates without modifying the attempt", async () => {
  storedAttempt.result.marksObtained = 2;
  const before = storedAttempt.toObject({ depopulate: true });

  const response = await invoke(getResultDetailV2);

  assert.equal(response.statusCode, 409);
  assert.equal(response.body.message, "Submitted result is inconsistent with attempt data");
  assert.deepEqual(storedAttempt.toObject({ depopulate: true }), before);
});
