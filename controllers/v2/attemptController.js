import mongoose from "mongoose";

import AttemptV2 from "../../models/v2/Attempt.js";
import TestV2 from "../../models/v2/Test.js";
import Question from "../../models/v2/Question.js";
import ExamPattern from "../../models/v2/ExamPattern.js";

import { getEligibleQuestionFilter } from "./testController.js";
import { reconcileExpiredTimingGroups } from "../../services/v2/timingGroupTransition.js";
import { finalizeAttemptV2 } from "../../services/v2/finalizeAttemptV2.js";
import { resolveAutoSubmitPolicyV2 } from "../../services/v2/autoSubmitPolicyV2.js";
import { buildAttemptResultDetailV2 } from "../../services/v2/buildAttemptResultDetailV2.js";

class RequestError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

const handleError = (res, error) => {
  if (
    Number.isInteger(error.statusCode) &&
    error.statusCode >= 400 &&
    error.statusCode < 500
  ) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
    });
  }

  if (error.code === 11000) {
    return res.status(409).json({
      success: false,
      message: "An active attempt already exists",
    });
  }

  if (error.name === "VersionError") {
    return res.status(409).json({
      success: false,
      message: "Attempt changed during the request; retry",
    });
  }

  if (error.name === "ValidationError" || error.name === "CastError") {
    return res.status(400).json({
      success: false,
      message: error.message,
    });
  }

  console.error("Attempt controller error:", error);

  return res.status(500).json({
    success: false,
    message: "Internal server error",
  });
};

const validateActiveAttempt = (attempt) => {
  if (attempt.status !== "in_progress") {
    throw new RequestError("Attempt is no longer active", 409);
  }

  const remainingSeconds = getRemainingTime(attempt);

  if (remainingSeconds === 0) {
    throw new RequestError("Test or timing group has expired", 409);
  }
};

const getVersionFilter = (attempt) =>
  attempt.__v === undefined
    ? { __v: { $exists: false } }
    : { __v: attempt.__v };

const getActiveAttemptWriteFilter = (attempt, userId, now) => {
  const { timingState } = attempt;
  const filter = {
    _id: attempt._id,
    userId,
    status: "in_progress",
    ...getVersionFilter(attempt),
    "timingState.mode": timingState.mode,
  };

  if (timingState.mode === "overall") {
    filter["timingState.deadlineAt"] = { $gt: now };
  }

  if (timingState.mode === "grouped") {
    filter["timingState.currentGroupKey"] = timingState.currentGroupKey;
    filter["timingState.groups"] = {
      $elemMatch: {
        key: timingState.currentGroupKey,
        status: "active",
        deadlineAt: { $gt: now },
      },
    };
  }

  return filter;
};

const validateSectionAccess = (attempt, sectionID) => {
  if (attempt.timingState.mode !== "grouped") {
    return;
  }

  const activeGroup = attempt.timingState.groups.find(
    (group) =>
      group.key === attempt.timingState.currentGroupKey &&
      group.status === "active",
  );

  if (!activeGroup) {
    throw new RequestError("No active timing group", 409);
  }

  const isAccessible = activeGroup.sectionIDs.some(
    (id) => String(id) === sectionID,
  );

  if (!isAccessible) {
    throw new RequestError("This section is locked", 403);
  }
};

const getPracticeFeedback = (attempt, question, response) => {
  if (
    attempt.testType !== "practice" ||
    !attempt.testSnapshot.rules.showExplanationAfterAnswer ||
    !response.isAnswerLocked
  ) {
    return null;
  }

  const explanation = {};

  for (const language of question.availableLanguages) {
    explanation[language] = question.content[language]?.explanation ?? null;
  }

  return {
    isCorrect: response.selectedOptionKey === question.correctOptionKey,

    correctOptionKey: question.correctOptionKey,

    explanation,
  };
};

const getOwnedAttempt = async (attemptID, userId) => {
  if (!mongoose.isObjectIdOrHexString(attemptID)) {
    throw new RequestError("Invalid attempt ID");
  }

  if (!mongoose.isObjectIdOrHexString(userId)) {
    throw new RequestError("Authentication required", 401);
  }

  const attempt = await AttemptV2.findOne({
    _id: attemptID,
    userId,
  }).select("+testSnapshot");

  if (!attempt) {
    throw new RequestError("Attempt not found", 404);
  }

  return attempt;
};

const parsePaginationValue = (value, name, defaultValue, maximum) => {
  if (value === undefined) {
    return defaultValue;
  }

  if (
    (typeof value !== "string" && typeof value !== "number") ||
    !/^[1-9]\d*$/.test(String(value))
  ) {
    throw new RequestError(`${name} must be a positive integer`);
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > maximum) {
    throw new RequestError(`${name} must not exceed ${maximum}`);
  }

  return parsed;
};

const getAttemptResultFilter = (req) => {
  const filter = {
    userId: req.userId,
    status: "submitted",
  };

  if (req.query?.testType !== undefined) {
    if (
      typeof req.query.testType !== "string" ||
      !["mock", "pyq", "sectional", "practice"].includes(req.query.testType)
    ) {
      throw new RequestError("Invalid testType filter");
    }
    filter.testType = req.query.testType;
  }

  for (const field of ["examID", "testID"]) {
    const value = req.query?.[field];
    if (value !== undefined) {
      if (
        typeof value !== "string" ||
        !mongoose.isObjectIdOrHexString(value)
      ) {
        throw new RequestError(`Invalid ${field} filter`);
      }
      filter[field] = value;
    }
  }

  return filter;
};

const resultSummaryProjection =
  "_id testID examID testType status submissionReason startedAt submittedAt " +
  "result.totalQuestions result.attempted result.correct result.wrong " +
  "result.unattempted result.maximumMarks result.marksObtained " +
  "result.accuracy result.percentage result.timeTakenSeconds " +
  "+testSnapshot.title +testSnapshot.localizedTitle";

const getRemainingTime = (attempt, now = new Date()) => {
  const { timingState } = attempt;

  if (timingState.mode === "untimed") {
    return null;
  }

  let deadlineAt;

  if (timingState.mode === "overall") {
    deadlineAt = timingState.deadlineAt;
  }

  if (timingState.mode === "grouped") {
    const activeGroup = timingState.groups.find(
      (group) =>
        group.key === timingState.currentGroupKey && group.status === "active",
    );

    if (!activeGroup) {
      throw new RequestError("No active timing group found", 409);
    }

    deadlineAt = activeGroup.deadlineAt;
  }

  if (!deadlineAt) {
    throw new RequestError("Invalid attempt timing configuration", 409);
  }

  return Math.max(0, Math.ceil((deadlineAt.getTime() - now.getTime()) / 1000));
};

const toPlainObject = (value) => (value?.toObject ? value.toObject() : value);

const formatStudentQuestion = (question) => {
  const content = {};

  for (const language of question.availableLanguages) {
    const languageContent = question.content[language];

    if (!languageContent) continue;

    content[language] = {
      question: languageContent.question,

      options: languageContent.options.map((option) => ({
        key: option.key,
        content: option.content,
      })),
    };
  }

  return {
    questionID: question.questionID,
    order: question.order,
    questionType: question.questionType,
    availableLanguages: question.availableLanguages,
    questionImage: question.questionImage,
    content,
  };
};

const formatActiveSections = (attempt) => {
  const { timingState, testSnapshot } = attempt;

  let allowedSections = testSnapshot.sections;

  if (timingState.mode === "grouped") {
    const activeGroup = timingState.groups.find(
      (group) =>
        group.key === timingState.currentGroupKey && group.status === "active",
    );

    if (!activeGroup) return [];

    const allowedIDs = new Set(activeGroup.sectionIDs.map(String));

    allowedSections = allowedSections.filter((section) =>
      allowedIDs.has(String(section.sectionID)),
    );
  }

  return allowedSections.map((section) => ({
    sectionID: section.sectionID,
    name: section.name,
    key: section.key,
    order: section.order,
    marking: section.marking,
    totalQuestions: section.questions.length,
    questions: section.questions.map(formatStudentQuestion),
  }));
};

const getQuestionResponse = (attempt, sectionID, questionID) => {
  if (
    !mongoose.isObjectIdOrHexString(sectionID) ||
    !mongoose.isObjectIdOrHexString(questionID)
  ) {
    throw new RequestError("Invalid section or question ID");
  }

  validateActiveAttempt(attempt);

  const section = attempt.testSnapshot.sections.find(
    (item) => String(item.sectionID) === String(sectionID).toLowerCase(),
  );

  if (!section) {
    throw new RequestError("Section not found", 404);
  }

  validateSectionAccess(attempt, String(section.sectionID));

  const question = section.questions.find(
    (item) => String(item.questionID) === String(questionID).toLowerCase(),
  );

  if (!question) {
    throw new RequestError("Question not found in section", 404);
  }

  if (
    attempt.testSnapshot.rules.navigationWithinGroup !== "free" &&
    String(attempt.currentQuestionID) !== String(question.questionID)
  ) {
    throw new RequestError("Question navigation is restricted", 403);
  }

  const response = attempt.responses.find(
    (item) =>
      String(item.sectionID) === String(section.sectionID) &&
      String(item.questionID) === String(question.questionID),
  );

  if (!response) {
    throw new RequestError("Question response not found", 404);
  }

  return { section, question, response };
};

export const startTestV2 = async (req, res) => {
  try {
    const { testID } = req.params;
    const userId = req.userId;

    // ====================================
    // 1. VALIDATE REQUEST
    // ====================================

    if (!mongoose.isObjectIdOrHexString(testID)) {
      throw new RequestError("Invalid test ID");
    }

    if (!mongoose.isObjectIdOrHexString(userId)) {
      throw new RequestError("Authentication required", 401);
    }

    // ====================================
    // 2. FETCH PUBLISHED TEST
    // ====================================

    const test = await TestV2.findOne({
      _id: testID,
      status: "published",
    });

    if (!test) {
      throw new RequestError("Published test not found", 404);
    }

    // Payment module is not implemented yet
    if (test.accessType !== "free") {
      throw new RequestError("Paid test access is not available yet", 403);
    }

    const selectedLanguage = req.body?.language ?? test.defaultLanguage;

    if (!test.availableLanguages.includes(selectedLanguage)) {
      throw new RequestError("Selected language is not available");
    }

    // ====================================
    // 3. CHECK EXISTING ACTIVE ATTEMPT
    // ====================================

    const existingAttempt = await AttemptV2.findOne({
      userId,
      testID,
      status: "in_progress",
    }).select("_id status startedAt");

    if (existingAttempt) {
      return res.status(409).json({
        success: false,
        message: "You already have an active attempt",

        data: {
          attemptID: existingAttempt._id,
          startedAt: existingAttempt.startedAt,
          resumeAvailable: true,
        },
      });
    }

    // ====================================
    // 4. PREPARE TEST CONFIGURATION
    // ====================================

    let pattern = null;
    let rules;
    let timing;

    if (test.testType === "practice") {
      const settings = test.practiceSettings;

      if (!settings) {
        throw new RequestError("Practice settings are missing", 409);
      }

      timing = {
        mode: settings.durationSeconds ? "overall" : "untimed",

        durationSeconds: settings.durationSeconds,

        groups: [],
        allowEarlyGroupSubmit: false,
      };

      rules = {
        showInstructions: false,
        allowMarkForReview: false,
        allowClearResponse: true,

        allowLanguageSwitch: test.availableLanguages.length > 1,

        navigationWithinGroup: "free",
        showQuestionPalette: false,

        showExplanationAfterAnswer: settings.showExplanationAfterAnswer,
      };
    } else {
      pattern = await ExamPattern.findOne({
        _id: test.patternID,
        examID: test.examID,
        version: test.patternVersion,
        status: "published",
      });

      if (!pattern) {
        throw new RequestError("Exam pattern is unavailable", 409);
      }

      timing = toPlainObject(pattern.timing);
      rules = toPlainObject(pattern.rules);

      rules.showExplanationAfterAnswer = false;
    }

    rules.autoSubmitOnTimeout = resolveAutoSubmitPolicyV2({
      test,
      timing,
      pattern,
    });

    // ====================================
    // 5. CREATE QUESTION SNAPSHOTS
    // ====================================

    const sectionSnapshots = [];
    const responses = [];
    const usedQuestionIDs = new Set();

    let totalMarks = 0;
    let totalQuestions = 0;

    const orderedSections = [...test.sections].sort(
      (a, b) => a.order - b.order,
    );

    for (const section of orderedSections) {
      const { filter, maxQuestions } = await getEligibleQuestionFilter(
        test,
        section,
      );

      if (
        section.questions.length === 0 ||
        section.questions.length > maxQuestions ||
        (test.testType !== "practice" &&
          section.questions.length !== maxQuestions)
      ) {
        throw new RequestError(
          `Invalid questions in section '${section.name}'`,
          409,
        );
      }

      const questionIDs = section.questions.map(
        (question) => question.questionID,
      );

      const questions = await Question.find({
        ...filter,
        _id: { $in: questionIDs },
      })
        .select("+correctOptionKey")
        .lean();

      if (questions.length !== questionIDs.length) {
        throw new RequestError("Some test questions are unavailable", 409);
      }

      const questionMap = new Map(
        questions.map((question) => [String(question._id), question]),
      );

      // Section marking rules
      let marking;
      let patternSection = null;

      if (test.testType === "practice") {
        marking = {
          correctMarks: test.practiceSettings.correctMarks,

          negativeMarks: test.practiceSettings.negativeMarks,

          unattemptedMarks: 0,
        };
      } else {
        patternSection = pattern.sections.id(section.patternSectionID);

        if (!patternSection) {
          throw new RequestError("Invalid pattern section", 409);
        }

        marking = toPlainObject(patternSection.marking);
      }

      const questionSnapshots = [];

      const orderedQuestions = [...section.questions].sort(
        (a, b) => a.order - b.order,
      );

      for (const reference of orderedQuestions) {
        const questionID = String(reference.questionID);

        const question = questionMap.get(questionID);

        if (
          !question ||
          question.revision !== reference.questionRevision ||
          !question.correctOptionKey
        ) {
          throw new RequestError("Question revision or answer is invalid", 409);
        }

        if (usedQuestionIDs.has(questionID)) {
          throw new RequestError("Duplicate question found in test", 409);
        }

        usedQuestionIDs.add(questionID);

        questionSnapshots.push({
          questionID: question._id,
          questionRevision: question.revision,

          order: reference.order,

          availableLanguages: question.availableLanguages,

          questionType: question.questionType,
          content: question.content,
          questionImage: question.questionImage,

          correctOptionKey: question.correctOptionKey,
        });

        // Initialize empty student response
        responses.push({
          sectionID: section._id,
          questionID: question._id,

          selectedOptionKey: null,
          isVisited: false,
          isMarkedForReview: false,
          isAnswerLocked: false,
        });
      }

      totalQuestions += questionSnapshots.length;

      totalMarks += questionSnapshots.length * marking.correctMarks;

      sectionSnapshots.push({
        sectionID: section._id,
        patternSectionID: section.patternSectionID,

        subjectID: section.subjectID,

        key: patternSection?.key ?? null,

        name: section.name,

        localizedName: patternSection?.localizedName ?? null,

        order: section.order,
        marking,
        questions: questionSnapshots,
      });
    }

    if (totalQuestions === 0) {
      throw new RequestError("Test contains no questions", 409);
    }

    // ====================================
    // 6. INITIALIZE SERVER TIMER
    // ====================================

    const startedAt = new Date();

    const timingState = {
      mode: timing.mode,
      deadlineAt: null,
      currentGroupKey: null,
      groups: [],
    };

    if (timing.mode === "overall") {
      if (
        !Number.isInteger(timing.durationSeconds) ||
        timing.durationSeconds < 1
      ) {
        throw new RequestError("Invalid test duration", 409);
      }

      timingState.deadlineAt = new Date(
        startedAt.getTime() + timing.durationSeconds * 1000,
      );
    }

    if (timing.mode === "grouped") {
      if (!timing.groups?.length) {
        throw new RequestError("Timing groups are missing", 409);
      }

      const assignedSections = new Set();

      timingState.groups = timing.groups.map((group, index) => {
        const sectionIDs = group.sectionKeys.map((key) => {
          const matchingSection = sectionSnapshots.find(
            (section) => section.key === key,
          );

          if (!matchingSection) {
            throw new RequestError(`Invalid timing section: ${key}`, 409);
          }

          const id = String(matchingSection.sectionID);

          if (assignedSections.has(id)) {
            throw new RequestError(
              "Section belongs to multiple timing groups",
              409,
            );
          }

          assignedSections.add(id);

          return matchingSection.sectionID;
        });

        if (
          !sectionIDs.length ||
          !Number.isInteger(group.durationSeconds) ||
          group.durationSeconds < 1
        ) {
          throw new RequestError("Invalid timing group", 409);
        }

        const isFirstGroup = index === 0;

        return {
          key: group.key,
          name: group.name,
          sectionIDs,

          order: index + 1,

          durationSeconds: group.durationSeconds,

          status: isFirstGroup ? "active" : "locked",

          startedAt: isFirstGroup ? startedAt : null,

          deadlineAt: isFirstGroup
            ? new Date(startedAt.getTime() + group.durationSeconds * 1000)
            : null,
        };
      });

      if (assignedSections.size !== sectionSnapshots.length) {
        throw new RequestError(
          "Some sections are missing from timing groups",
          409,
        );
      }

      timingState.currentGroupKey = timingState.groups[0].key;
    }

    if (!["overall", "grouped", "untimed"].includes(timing.mode)) {
      throw new RequestError("Invalid timing mode", 409);
    }

    // ====================================
    // 7. SET FIRST ACCESSIBLE QUESTION
    // ====================================

    let firstSection = sectionSnapshots[0];

    if (timing.mode === "grouped") {
      const activeSectionIDs = new Set(
        timingState.groups[0].sectionIDs.map(String),
      );

      firstSection = sectionSnapshots.find((section) =>
        activeSectionIDs.has(String(section.sectionID)),
      );
    }

    const firstQuestion = firstSection.questions[0];

    // ====================================
    // 8. SAVE ATTEMPT
    // ====================================

    const attempt = await AttemptV2.create({
      userId,
      testID: test._id,

      examID: test.examID,
      patternID: test.patternID,
      patternVersion: test.patternVersion,

      testType: test.testType,

      selectedLanguage,
      status: "in_progress",

      testSnapshot: {
        title: test.title,
        localizedTitle: test.localizedTitle,

        availableLanguages: test.availableLanguages,

        defaultLanguage: test.defaultLanguage,

        totalQuestions,
        totalMarks,
        rules,
        timing,

        sections: sectionSnapshots,
      },

      timingState,
      responses,

      currentSectionID: firstSection.sectionID,
      currentQuestionID: firstQuestion.questionID,

      startedAt,
      lastActivityAt: startedAt,
    });

    // ====================================
    // 9. SAFE STUDENT RESPONSE
    // ====================================

    return res.status(201).json({
      success: true,
      message: "Test started successfully",

      data: {
        attemptID: attempt._id,
        testID: test._id,
        title: test.title,
        testType: test.testType,

        selectedLanguage,

        availableLanguages: test.availableLanguages,

        status: attempt.status,

        totalQuestions,
        totalMarks,

        rules,

        timingState: attempt.timingState,

        startedAt: attempt.startedAt,
        serverTime: new Date(),

        currentSectionID: attempt.currentSectionID,

        currentQuestionID: attempt.currentQuestionID,

        sections: formatActiveSections(attempt),

        responses: attempt.responses,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

export const getAttemptResultsV2 = async (req, res) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.userId)) {
      throw new RequestError("Authentication required", 401);
    }

    const page = parsePaginationValue(
      req.query?.page,
      "page",
      1,
      Number.MAX_SAFE_INTEGER,
    );
    const limit = parsePaginationValue(req.query?.limit, "limit", 10, 50);
    const skip = (page - 1) * limit;
    if (!Number.isSafeInteger(skip)) {
      throw new RequestError("Invalid pagination values");
    }

    const filter = getAttemptResultFilter(req);
    const [attempts, totalResults] = await Promise.all([
      AttemptV2.find(filter)
        .select(resultSummaryProjection)
        .sort({ submittedAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      AttemptV2.countDocuments(filter),
    ]);

    const results = attempts.map((attempt) => {
      const savedResult = attempt.result || {};
      return {
        attemptID: attempt._id,
        testID: attempt.testID,
        title: attempt.testSnapshot?.title ?? null,
        localizedTitle: attempt.testSnapshot?.localizedTitle ?? null,
        testType: attempt.testType,
        examID: attempt.examID ?? null,
        status: attempt.status,
        submissionReason: attempt.submissionReason,
        startedAt: attempt.startedAt,
        submittedAt: attempt.submittedAt,
        totalQuestions: savedResult.totalQuestions ?? null,
        attempted: savedResult.attempted ?? null,
        correct: savedResult.correct ?? null,
        wrong: savedResult.wrong ?? null,
        unattempted: savedResult.unattempted ?? null,
        maximumMarks: savedResult.maximumMarks ?? null,
        marksObtained: savedResult.marksObtained ?? null,
        accuracy: savedResult.accuracy ?? null,
        percentage: savedResult.percentage ?? null,
        timeTakenSeconds: savedResult.timeTakenSeconds ?? null,
      };
    });

    const totalPages = Math.ceil(totalResults / limit);
    return res.status(200).json({
      success: true,
      message: "Attempt results fetched successfully",
      data: {
        results,
        pagination: {
          currentPage: page,
          limit,
          totalResults,
          totalPages,
          hasNextPage: page < totalPages,
          hasPreviousPage: page > 1,
        },
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

export const getResultDetailV2 = async (req, res) => {
  try {
    const attempt = await getOwnedAttempt(req.params.attemptID, req.userId);

    if (attempt.status !== "submitted") {
      throw new RequestError(
        "Result details are available only after successful submission",
        409,
      );
    }
    if (!attempt.result) {
      throw new RequestError("Submitted attempt has no saved result", 409);
    }

    const requestedLanguage = req.query?.language;
    const availableLanguages = attempt.testSnapshot.availableLanguages;
    let displayLanguage;

    if (requestedLanguage !== undefined) {
      if (
        typeof requestedLanguage !== "string" ||
        !["en", "hi"].includes(requestedLanguage)
      ) {
        throw new RequestError("language must be en or hi");
      }
      if (!availableLanguages.includes(requestedLanguage)) {
        throw new RequestError(
          "Requested language is not available for this attempt",
        );
      }
      displayLanguage = requestedLanguage;
    } else {
      displayLanguage =
        attempt.selectedLanguage || attempt.testSnapshot.defaultLanguage;
      if (!availableLanguages.includes(displayLanguage)) {
        displayLanguage = availableLanguages.includes(
          attempt.testSnapshot.defaultLanguage,
        )
          ? attempt.testSnapshot.defaultLanguage
          : availableLanguages[0];
      }
    }

    const detail = buildAttemptResultDetailV2(attempt, displayLanguage);
    return res.status(200).json({
      success: true,
      message: "Attempt result details fetched successfully",
      data: {
        attemptID: attempt._id,
        testID: attempt.testID,
        title: detail.title,
        localizedTitle: detail.localizedTitle,
        testType: attempt.testType,
        examID: attempt.examID ?? null,
        status: attempt.status,
        submissionReason: attempt.submissionReason,
        startedAt: attempt.startedAt,
        submittedAt: attempt.submittedAt,
        selectedLanguage: detail.selectedLanguage,
        result: {
          ...detail.result,
          submissionReason: attempt.submissionReason,
          submittedAt: attempt.submittedAt,
        },
        sections: detail.sections,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

export const getAttemptV2 = async (req, res) => {
  try {
    const { attemptID } = req.params;
    const userId = req.userId;

    // Fetch student's attempt
    let attempt = await getOwnedAttempt(attemptID, userId);

    // Check attempt status
    if (attempt.status !== "in_progress") {
      return res.status(409).json({
        success: false,
        message: "Attempt is no longer active",

        data: {
          attemptID: attempt._id,
          status: attempt.status,
          submittedAt: attempt.submittedAt,
        },
      });
    }

    const serverTime = new Date();
    let requiresSubmission = false;
    const autoSubmitOnTimeout =
      attempt.testSnapshot.rules.autoSubmitOnTimeout;

    if (attempt.timingState.mode === "grouped") {
      const reconciliation = await reconcileExpiredTimingGroups(
        attempt,
        userId,
        serverTime,
      );
      attempt = reconciliation.attempt;
      requiresSubmission = reconciliation.requiresSubmission;

      if (attempt.status !== "in_progress") {
        return res.status(409).json({
          success: false,
          message: "Attempt is no longer active",
        });
      }
    }

    if (requiresSubmission) {
      return res.status(409).json({
        success: false,
        message: "All timing groups are complete. Submit your attempt.",
        data: {
          attemptID: attempt._id,
          currentGroupKey: attempt.timingState.currentGroupKey,
          timingState: attempt.timingState,
          currentSectionID: attempt.currentSectionID,
          currentQuestionID: attempt.currentQuestionID,
          remainingSeconds: 0,
          serverTime,
          requiresSubmission: true,
          timingExpired: true,
          canEditAnswers: false,
          autoSubmitOnTimeout,
          rules: attempt.testSnapshot.rules,
        },
      });
    }

    const remainingSeconds = getRemainingTime(attempt, serverTime);

    // Do not expose expired test content
    if (remainingSeconds === 0) {
      return res.status(409).json({
        success: false,

        message: "Current test or timing group has expired",

        data: {
          attemptID: attempt._id,
          currentGroupKey: attempt.timingState.currentGroupKey,
          timingState: attempt.timingState,
          timingMode: attempt.timingState.mode,
          currentSectionID: attempt.currentSectionID,
          currentQuestionID: attempt.currentQuestionID,
          remainingSeconds: 0,
          timingExpired: true,
          requiresSubmission: true,
          canEditAnswers: false,
          autoSubmitOnTimeout,
          rules: attempt.testSnapshot.rules,
          serverTime,
        },
      });
    }

    const activeSections = formatActiveSections(attempt);

    const activeSectionIDs = new Set(
      activeSections.map((section) => String(section.sectionID)),
    );

    // Metadata of all sections
    const sectionSummary = attempt.testSnapshot.sections.map((section) => ({
      sectionID: section.sectionID,
      name: section.name,
      localizedName: section.localizedName,
      order: section.order,

      totalQuestions: section.questions.length,

      isLocked: !activeSectionIDs.has(String(section.sectionID)),
    }));

    // Return a safe response
    return res.status(200).json({
      success: true,
      message: "Attempt fetched successfully",

      data: {
        attemptID: attempt._id,
        testID: attempt.testID,

        title: attempt.testSnapshot.title,
        testType: attempt.testType,

        status: attempt.status,

        selectedLanguage: attempt.selectedLanguage,

        availableLanguages: attempt.testSnapshot.availableLanguages,

        totalQuestions: attempt.testSnapshot.totalQuestions,

        totalMarks: attempt.testSnapshot.totalMarks,

        rules: attempt.testSnapshot.rules,

        timingState: attempt.timingState,

        remainingSeconds,
        timingExpired: false,
        requiresSubmission: false,
        canEditAnswers: true,
        autoSubmitOnTimeout,

        startedAt: attempt.startedAt,
        serverTime,

        currentSectionID: attempt.currentSectionID,

        currentQuestionID: attempt.currentQuestionID,

        sectionSummary,

        sections: activeSections,

        responses: attempt.responses.filter((response) =>
          activeSectionIDs.has(String(response.sectionID)),
        ),
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

export const transitionTimingGroupV2 = async (req, res) => {
  try {
    const { attemptID } = req.params;
    const userId = req.userId;
    const attempt = await getOwnedAttempt(attemptID, userId);

    if (attempt.status !== "in_progress") {
      throw new RequestError("Attempt is no longer active", 409);
    }

    if (attempt.timingState.mode !== "grouped") {
      throw new RequestError(
        "Timing group transitions require grouped timing",
        409,
      );
    }

    const serverTime = new Date();
    const activeGroup = attempt.timingState.groups.find(
      (group) =>
        group.key === attempt.timingState.currentGroupKey &&
        group.status === "active",
    );

    if (!activeGroup) {
      const reconciliation = await reconcileExpiredTimingGroups(
        attempt,
        userId,
        serverTime,
      );
      if (!reconciliation.requiresSubmission) {
        throw new RequestError("No active timing group", 409);
      }

      return res.status(200).json({
        success: true,
        message: "All timing groups are complete. Submit your attempt.",
        data: {
          attemptID: reconciliation.attempt._id,
          currentGroupKey: reconciliation.attempt.timingState.currentGroupKey,
          timingState: reconciliation.attempt.timingState,
          currentSectionID: reconciliation.attempt.currentSectionID,
          currentQuestionID: reconciliation.attempt.currentQuestionID,
          remainingSeconds: 0,
          serverTime,
          requiresSubmission: true,
          autoSubmitOnTimeout:
            reconciliation.attempt.testSnapshot.rules.autoSubmitOnTimeout,
          canEditAnswers: false,
          rules: reconciliation.attempt.testSnapshot.rules,
        },
      });
    }

    if (
      !(activeGroup.deadlineAt instanceof Date) ||
      Number.isNaN(activeGroup.deadlineAt.getTime())
    ) {
      throw new RequestError("Invalid timing group deadline", 409);
    }

    if (serverTime < activeGroup.deadlineAt) {
      throw new RequestError("Current timing group has not expired", 409);
    }

    const reconciliation = await reconcileExpiredTimingGroups(
      attempt,
      userId,
      serverTime,
    );
    const updatedAttempt = reconciliation.attempt;

    if (updatedAttempt.status !== "in_progress") {
      throw new RequestError("Attempt is no longer active", 409);
    }

    const remainingSeconds = reconciliation.requiresSubmission
      ? 0
      : getRemainingTime(updatedAttempt, serverTime);

    return res.status(200).json({
      success: true,
      message: reconciliation.requiresSubmission
        ? "All timing groups are complete. Submit your attempt."
        : "Timing group transitioned successfully",
      data: {
        attemptID: updatedAttempt._id,
        currentGroupKey: updatedAttempt.timingState.currentGroupKey,
        timingState: updatedAttempt.timingState,
        currentSectionID: updatedAttempt.currentSectionID,
        currentQuestionID: updatedAttempt.currentQuestionID,
        remainingSeconds,
        serverTime,
        requiresSubmission: reconciliation.requiresSubmission,
        autoSubmitOnTimeout:
          updatedAttempt.testSnapshot.rules.autoSubmitOnTimeout,
        canEditAnswers: !reconciliation.requiresSubmission,
        rules: updatedAttempt.testSnapshot.rules,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

export const submitTestV2 = async (req, res) => {
  try {
    const { attemptID } = req.params;
    const attempt = await getOwnedAttempt(attemptID, req.userId);
    const finalization = await finalizeAttemptV2(
      attemptID,
      req.userId,
      attempt,
    );
    const submittedAttempt = finalization.attempt;

    return res.status(200).json({
      success: true,
      message: finalization.alreadySubmitted
        ? "Test was already submitted"
        : "Test submitted successfully",
      data: {
        attemptID: submittedAttempt._id,
        status: submittedAttempt.status,
        submissionReason: submittedAttempt.submissionReason,
        submittedAt: submittedAttempt.submittedAt,
        result: submittedAttempt.result?.toObject
          ? submittedAttempt.result.toObject()
          : submittedAttempt.result,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

export const saveAnswerV2 = async (req, res) => {
  try {
    const { attemptID } = req.params;

    const { sectionID, questionID, selectedOptionKey } = req.body || {};

    // ====================================
    // 1. VALIDATE REQUEST
    // ====================================

    if (
      !mongoose.isObjectIdOrHexString(sectionID) ||
      !mongoose.isObjectIdOrHexString(questionID)
    ) {
      throw new RequestError("Invalid section or question ID");
    }

    if (typeof selectedOptionKey !== "string" || !selectedOptionKey.trim()) {
      throw new RequestError("Valid selected option key is required");
    }

    // ====================================
    // 2. FETCH STUDENT ATTEMPT
    // ====================================

    const attempt = await getOwnedAttempt(attemptID, req.userId);

    validateActiveAttempt(attempt);

    // ====================================
    // 3. FIND SECTION AND QUESTION
    // ====================================

    const section = attempt.testSnapshot.sections.find(
      (item) => String(item.sectionID) === String(sectionID).toLowerCase(),
    );

    if (!section) {
      throw new RequestError("Section not found in this attempt", 404);
    }

    validateSectionAccess(attempt, String(section.sectionID));

    const question = section.questions.find(
      (item) => String(item.questionID) === String(questionID).toLowerCase(),
    );

    if (!question) {
      throw new RequestError("Question not found in this section", 404);
    }

    // ====================================
    // 4. VALIDATE SELECTED OPTION
    // ====================================

    const languageContent =
      question.content[attempt.selectedLanguage] ??
      question.content[question.availableLanguages[0]];

    const validOption = languageContent?.options.some(
      (option) => option.key === selectedOptionKey,
    );

    if (!validOption) {
      throw new RequestError("Invalid selected option");
    }

    // ====================================
    // 5. VALIDATE NAVIGATION
    // ====================================

    if (
      attempt.testSnapshot.rules.navigationWithinGroup !== "free" &&
      String(attempt.currentQuestionID) !== String(question.questionID)
    ) {
      throw new RequestError("Question navigation is restricted", 403);
    }

    // ====================================
    // 6. FIND QUESTION RESPONSE
    // ====================================

    const response = attempt.responses.find(
      (item) =>
        String(item.sectionID) === String(section.sectionID) &&
        String(item.questionID) === String(question.questionID),
    );

    if (!response) {
      throw new RequestError("Question response not found", 409);
    }

    // ====================================
    // 7. CHECK ANSWER LOCK
    // ====================================

    if (response.isAnswerLocked) {
      if (response.selectedOptionKey === selectedOptionKey) {
        return res.status(200).json({
          success: true,
          message: "Answer is already saved",

          data: {
            attemptID: attempt._id,
            response,

            feedback: getPracticeFeedback(attempt, question, response),
          },
        });
      }

      throw new RequestError(
        "This answer is locked and cannot be changed",
        409,
      );
    }

    // ====================================
    // 8. SAVE SELECTED ANSWER
    // ====================================

    validateActiveAttempt(attempt);

    const now = new Date();
    const filter = getActiveAttemptWriteFilter(attempt, req.userId, now);
    filter.responses = {
      $elemMatch: {
        sectionID: section.sectionID,
        questionID: question.questionID,
        isAnswerLocked: false,
      },
    };

    if (attempt.testSnapshot.rules.navigationWithinGroup !== "free") {
      filter.currentSectionID = attempt.currentSectionID;
      filter.currentQuestionID = attempt.currentQuestionID;
    }

    const update = {
      $set: {
        "responses.$.selectedOptionKey": selectedOptionKey,
        "responses.$.isVisited": true,
        "responses.$.answeredAt": now,
        "responses.$.lastSavedAt": now,
        currentSectionID: section.sectionID,
        currentQuestionID: question.questionID,
        lastActivityAt: now,
      },
      $inc: { __v: 1 },
    };

    if (
      attempt.testType === "practice" &&
      attempt.testSnapshot.rules.showExplanationAfterAnswer
    ) {
      update.$set["responses.$.isAnswerLocked"] = true;
    }

    const updatedAttempt = await AttemptV2.findOneAndUpdate(
      filter,
      update,
      { new: true, runValidators: true },
    );

    if (!updatedAttempt) {
      throw new RequestError(
        "Attempt or question is no longer active",
        409,
      );
    }

    const updatedResponse = updatedAttempt.responses.find(
      (item) =>
        String(item.sectionID) === String(section.sectionID) &&
        String(item.questionID) === String(question.questionID),
    );

    // ====================================
    // 9. RETURN SAFE RESPONSE
    // ====================================

    return res.status(200).json({
      success: true,
      message: "Answer saved successfully",

      data: {
        attemptID: updatedAttempt._id,
        response: updatedResponse,
        remainingSeconds: getRemainingTime(updatedAttempt),
        feedback: getPracticeFeedback(attempt, question, updatedResponse),
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

export const clearResponseV2 = async (req, res) => {
  try {
    const { attemptID } = req.params;

    const { sectionID, questionID } = req.body || {};

    const attempt = await getOwnedAttempt(attemptID, req.userId);

    const { section, question, response } = getQuestionResponse(
      attempt,
      sectionID,
      questionID,
    );

    // Check exam rules
    if (!attempt.testSnapshot.rules.allowClearResponse) {
      throw new RequestError("Clear response is not allowed in this test", 403);
    }

    // Prevent clearing locked practice answers
    if (response.isAnswerLocked) {
      throw new RequestError("Locked answer cannot be cleared", 409);
    }

    validateActiveAttempt(attempt);

    const now = new Date();
    const filter = getActiveAttemptWriteFilter(attempt, req.userId, now);
    filter.responses = {
      $elemMatch: {
        sectionID: section.sectionID,
        questionID: question.questionID,
        isAnswerLocked: false,
      },
    };

    const updatedAttempt = await AttemptV2.findOneAndUpdate(
      filter,
      {
        $set: {
          "responses.$.selectedOptionKey": null,
          "responses.$.answeredAt": null,
          "responses.$.isVisited": true,
          "responses.$.lastSavedAt": now,
          currentSectionID: section.sectionID,
          currentQuestionID: question.questionID,
          lastActivityAt: now,
        },
        $inc: { __v: 1 },
      },
      { new: true, runValidators: true },
    );

    if (!updatedAttempt) {
      throw new RequestError(
        "Attempt or question is no longer active",
        409,
      );
    }

    const updatedResponse = updatedAttempt.responses.find(
      (item) =>
        String(item.sectionID) === String(section.sectionID) &&
        String(item.questionID) === String(question.questionID),
    );

    return res.status(200).json({
      success: true,
      message: "Response cleared successfully",

      data: {
        attemptID: updatedAttempt._id,
        response: updatedResponse,
        remainingSeconds: getRemainingTime(updatedAttempt),
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

export const markForReviewV2 = async (req, res) => {
  try {
    const { attemptID } = req.params;

    const { sectionID, questionID, isMarkedForReview } = req.body || {};

    if (typeof isMarkedForReview !== "boolean") {
      throw new RequestError("isMarkedForReview must be a boolean");
    }

    const attempt = await getOwnedAttempt(attemptID, req.userId);

    const { section, question, response } = getQuestionResponse(
      attempt,
      sectionID,
      questionID,
    );

    // Check exam rules
    if (!attempt.testSnapshot.rules.allowMarkForReview) {
      throw new RequestError(
        "Mark for review is not allowed in this test",
        403,
      );
    }

    if (response.isAnswerLocked) {
      throw new RequestError("This response is locked", 409);
    }

    validateActiveAttempt(attempt);

    const now = new Date();
    const filter = getActiveAttemptWriteFilter(attempt, req.userId, now);
    filter.responses = {
      $elemMatch: {
        sectionID: section.sectionID,
        questionID: question.questionID,
        isAnswerLocked: false,
      },
    };

    const updatedAttempt = await AttemptV2.findOneAndUpdate(
      filter,
      {
        $set: {
          "responses.$.isMarkedForReview": isMarkedForReview,
          "responses.$.isVisited": true,
          "responses.$.lastSavedAt": now,
          currentSectionID: section.sectionID,
          currentQuestionID: question.questionID,
          lastActivityAt: now,
        },
        $inc: { __v: 1 },
      },
      { new: true, runValidators: true },
    );

    if (!updatedAttempt) {
      throw new RequestError(
        "Attempt or question is no longer active",
        409,
      );
    }

    const updatedResponse = updatedAttempt.responses.find(
      (item) =>
        String(item.sectionID) === String(section.sectionID) &&
        String(item.questionID) === String(question.questionID),
    );

    return res.status(200).json({
      success: true,

      message: isMarkedForReview
        ? "Question marked for review successfully"
        : "Question removed from review successfully",

      data: {
        attemptID: updatedAttempt._id,
        response: updatedResponse,
        remainingSeconds: getRemainingTime(updatedAttempt),
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

export const visitQuestionV2 = async (req, res) => {
  try {
    const { attemptID } = req.params;
    const { sectionID, questionID } = req.body || {};

    // 1. VALIDATE REQUEST
    if (
      !mongoose.isObjectIdOrHexString(sectionID) ||
      !mongoose.isObjectIdOrHexString(questionID)
    ) {
      throw new RequestError("Invalid section or question ID");
    }

    // 2. FETCH STUDENT ATTEMPT
    const attempt = await getOwnedAttempt(attemptID, req.userId);

    validateActiveAttempt(attempt);

    // 3. FIND SECTION
    const section = attempt.testSnapshot.sections.find(
      (item) => String(item.sectionID) === String(sectionID).toLowerCase(),
    );

    if (!section) {
      throw new RequestError("Section not found in this attempt", 404);
    }

    // 4. VALIDATE SECTION ACCESS
    validateSectionAccess(attempt, String(section.sectionID));

    // 5. FIND QUESTION
    const question = section.questions.find(
      (item) => String(item.questionID) === String(questionID).toLowerCase(),
    );

    if (!question) {
      throw new RequestError("Question not found in this section", 404);
    }

    // 6. FIND QUESTION RESPONSE
    const response = attempt.responses.find(
      (item) =>
        String(item.sectionID) === String(section.sectionID) &&
        String(item.questionID) === String(question.questionID),
    );

    if (!response) {
      throw new RequestError("Question response not found", 409);
    }

    // 7. VALIDATE SEQUENTIAL NAVIGATION
    const timing = attempt.timingState;

    const activeGroup =
      timing.mode === "grouped"
        ? timing.groups.find(
            (group) =>
              group.key === timing.currentGroupKey && group.status === "active",
          )
        : null;

    if (timing.mode === "grouped" && !activeGroup) {
      throw new RequestError("No active timing group", 409);
    }

    const isSequential =
      attempt.testSnapshot.rules.navigationWithinGroup === "sequential";

    if (isSequential) {
      const activeSections = [...attempt.testSnapshot.sections]
        .filter(
          (item) =>
            timing.mode !== "grouped" ||
            activeGroup.sectionIDs.some(
              (id) => String(id) === String(item.sectionID),
            ),
        )
        .sort((a, b) => a.order - b.order);

      const orderedQuestions = activeSections.flatMap((item) =>
        [...item.questions]
          .sort((a, b) => a.order - b.order)
          .map((q) => String(q.questionID)),
      );

      const currentIndex = orderedQuestions.indexOf(
        String(attempt.currentQuestionID),
      );

      const requestedIndex = orderedQuestions.indexOf(
        String(question.questionID),
      );

      if (
        currentIndex === -1 ||
        requestedIndex === -1 ||
        (requestedIndex !== currentIndex && requestedIndex !== currentIndex + 1)
      ) {
        throw new RequestError("Question navigation is restricted", 403);
      }
    }

    // 8. RECHECK TIMER BEFORE UPDATE
    validateActiveAttempt(attempt);

    const now = new Date();

    const filter = {
      _id: attempt._id,
      userId: req.userId,
      status: "in_progress",
      ...getVersionFilter(attempt),

      "timingState.mode": timing.mode,

      responses: {
        $elemMatch: {
          sectionID: section.sectionID,
          questionID: question.questionID,
        },
      },
    };

    // Check overall timer
    if (timing.mode === "overall") {
      filter["timingState.deadlineAt"] = {
        $gt: now,
      };
    }

    // Check current timing group
    if (timing.mode === "grouped") {
      filter["timingState.currentGroupKey"] = activeGroup.key;

      filter["timingState.groups"] = {
        $elemMatch: {
          key: activeGroup.key,
          status: "active",
          deadlineAt: { $gt: now },
          sectionIDs: section.sectionID,
        },
      };
    }

    // Prevent stale sequential navigation
    if (isSequential) {
      filter.currentQuestionID = attempt.currentQuestionID;

      filter.currentSectionID = attempt.currentSectionID;
    }

    // 9. UPDATE VISIT STATUS
    const updatedAttempt = await AttemptV2.findOneAndUpdate(
      filter,
      {
        $set: {
          "responses.$.isVisited": true,

          currentSectionID: section.sectionID,
          currentQuestionID: question.questionID,

          lastActivityAt: now,
        },
        $inc: { __v: 1 },
      },
      {
        new: true,
      },
    );

    if (!updatedAttempt) {
      throw new RequestError(
        "Attempt or question is no longer accessible",
        409,
      );
    }

    const updatedResponse = updatedAttempt.responses.find(
      (item) =>
        String(item.sectionID) === String(section.sectionID) &&
        String(item.questionID) === String(question.questionID),
    );

    // 10. RETURN SAFE RESPONSE
    return res.status(200).json({
      success: true,
      message: "Question visited successfully",

      data: {
        attemptID: updatedAttempt._id,
        currentSectionID: updatedAttempt.currentSectionID,
        currentQuestionID: updatedAttempt.currentQuestionID,

        response: updatedResponse,

        remainingSeconds: getRemainingTime(updatedAttempt),
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

export const switchLanguageV2 = async (req, res) => {
  try {
    const { attemptID } = req.params;
    const { language } = req.body || {};

    // ====================================
    // 1. VALIDATE REQUEST
    // ====================================

    if (typeof language !== "string" || !language.trim()) {
      throw new RequestError("Valid language is required");
    }

    // ====================================
    // 2. FETCH STUDENT ATTEMPT
    // ====================================

    const attempt = await getOwnedAttempt(attemptID, req.userId);

    validateActiveAttempt(attempt);

    // ====================================
    // 3. CHECK EXAM RULES
    // ====================================

    if (!attempt.testSnapshot.rules.allowLanguageSwitch) {
      throw new RequestError(
        "Language switching is not allowed in this test",
        403,
      );
    }

    // ====================================
    // 4. VALIDATE AVAILABLE LANGUAGES
    // ====================================

    if (!attempt.testSnapshot.availableLanguages.includes(language)) {
      throw new RequestError("Selected language is not available in this test");
    }

    // ====================================
    // 5. PREPARE ATOMIC UPDATE FILTER
    // ====================================

    validateActiveAttempt(attempt);

    const now = new Date();
    const timing = attempt.timingState;

    const filter = {
      _id: attempt._id,
      userId: req.userId,
      status: "in_progress",
      ...getVersionFilter(attempt),
      "timingState.mode": timing.mode,
    };

    // Overall timer validation
    if (timing.mode === "overall") {
      filter["timingState.deadlineAt"] = {
        $gt: now,
      };
    }

    // Grouped timer validation
    if (timing.mode === "grouped") {
      filter["timingState.currentGroupKey"] = timing.currentGroupKey;

      filter["timingState.groups"] = {
        $elemMatch: {
          key: timing.currentGroupKey,
          status: "active",
          deadlineAt: { $gt: now },
        },
      };
    }

    // ====================================
    // 6. UPDATE SELECTED LANGUAGE
    // ====================================

    const updatedAttempt = await AttemptV2.findOneAndUpdate(
      filter,
      {
        $set: {
          selectedLanguage: language,
          lastActivityAt: now,
        },
        $inc: { __v: 1 },
      },
      {
        new: true,
      },
    );

    if (!updatedAttempt) {
      throw new RequestError("Attempt is no longer active", 409);
    }

    // ====================================
    // 7. RETURN SAFE RESPONSE
    // ====================================

    return res.status(200).json({
      success: true,
      message: "Language switched successfully",

      data: {
        attemptID: updatedAttempt._id,

        selectedLanguage: updatedAttempt.selectedLanguage,

        currentSectionID: updatedAttempt.currentSectionID,

        currentQuestionID: updatedAttempt.currentQuestionID,

        remainingSeconds: getRemainingTime(updatedAttempt),
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};
