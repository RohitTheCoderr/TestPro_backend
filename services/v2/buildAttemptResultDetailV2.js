import mongoose from "mongoose";
import {
  AttemptResultCalculationError,
  evaluateAttemptQuestionV2,
} from "./calculateAttemptResultV2.js";

export class AttemptResultDetailError extends Error {
  constructor(message = "Submitted result is inconsistent with attempt data") {
    super(message);
    this.name = "AttemptResultDetailError";
    this.statusCode = 409;
  }
}

const requireObjectIdKey = (value) => {
  if (!mongoose.isObjectIdOrHexString(value)) {
    throw new AttemptResultDetailError();
  }
  return String(value).toLowerCase();
};

const toPlainObject = (value) =>
  value?.toObject ? value.toObject() : value;

const pickMedia = (media) => {
  const value = toPlainObject(media);
  if (!value || typeof value !== "object" || typeof value.url !== "string") {
    return null;
  }

  return {
    url: value.url,
    altText: typeof value.altText === "string" ? value.altText : "",
  };
};

const pickContentItem = (item) => {
  const value = toPlainObject(item);
  if (!value || typeof value !== "object") {
    return null;
  }

  return {
    text: typeof value.text === "string" ? value.text : null,
    image: pickMedia(value.image),
  };
};

const pickLocalizedTitle = (localizedTitle) => {
  const value = toPlainObject(localizedTitle);
  if (!value || typeof value !== "object") {
    return null;
  }

  return {
    en: typeof value.en === "string" ? value.en : "",
    hi: typeof value.hi === "string" ? value.hi : "",
  };
};

const sameNumber = (left, right) =>
  Number.isFinite(left) &&
  Number.isFinite(right) &&
  Math.abs(left - right) <=
    Math.max(1e-8, Math.max(Math.abs(left), Math.abs(right)) * 1e-12);

const requireMetricMatch = (actual, expected, isCount = false) => {
  if (
    (isCount && actual !== expected) ||
    (!isCount && !sameNumber(actual, expected))
  ) {
    throw new AttemptResultDetailError();
  }
};

const pickSectionResult = (result) => ({
  sectionID: result.sectionID,
  sectionName: result.sectionName,
  totalQuestions: result.totalQuestions,
  attempted: result.attempted,
  correct: result.correct,
  wrong: result.wrong,
  unattempted: result.unattempted,
  marksObtained: result.marksObtained,
  maximumMarks: result.maximumMarks,
  accuracy: result.accuracy,
  percentage: result.percentage,
});

export const buildAttemptResultDetailV2 = (attempt, requestedLanguage) => {
  const snapshot = attempt?.testSnapshot;
  const result = toPlainObject(attempt?.result);

  if (
    !snapshot ||
    !Array.isArray(snapshot.sections) ||
    !snapshot.sections.length ||
    !Array.isArray(attempt.responses) ||
    !result ||
    !Array.isArray(result.sectionWiseResults)
  ) {
    throw new AttemptResultDetailError();
  }

  const snapshotLanguages = snapshot.availableLanguages;
  if (
    !Array.isArray(snapshotLanguages) ||
    !snapshotLanguages.length ||
    !snapshotLanguages.includes(requestedLanguage)
  ) {
    throw new AttemptResultDetailError();
  }

  const responseByPair = new Map();
  for (const response of attempt.responses) {
    const pair = `${requireObjectIdKey(response.sectionID)}:${requireObjectIdKey(
      response.questionID,
    )}`;
    if (responseByPair.has(pair)) {
      throw new AttemptResultDetailError();
    }
    responseByPair.set(pair, response);
  }

  const savedSectionResults = new Map();
  for (const sectionResult of result.sectionWiseResults) {
    const sectionID = requireObjectIdKey(sectionResult?.sectionID);
    if (savedSectionResults.has(sectionID)) {
      throw new AttemptResultDetailError();
    }
    savedSectionResults.set(sectionID, sectionResult);
  }

  const seenSectionIDs = new Set();
  const sectionTotals = {
    totalQuestions: 0,
    attempted: 0,
    correct: 0,
    wrong: 0,
    unattempted: 0,
    marksObtained: 0,
    maximumMarks: 0,
  };
  const expectedQuestionPairs = new Set();

  const sections = [...snapshot.sections]
    .sort((left, right) => left.order - right.order)
    .map((section) => {
      const sectionID = requireObjectIdKey(section.sectionID);
      if (
        seenSectionIDs.has(sectionID) ||
        !Array.isArray(section.questions) ||
        !section.questions.length ||
        !section.marking
      ) {
        throw new AttemptResultDetailError();
      }
      seenSectionIDs.add(sectionID);

      const savedSectionResult = savedSectionResults.get(sectionID);
      if (!savedSectionResult) {
        throw new AttemptResultDetailError();
      }

      const sectionTotalsForSavedResult = {
        totalQuestions: 0,
        attempted: 0,
        correct: 0,
        wrong: 0,
        unattempted: 0,
        marksObtained: 0,
        maximumMarks: 0,
      };

      const seenQuestions = new Set();
      const questions = [...section.questions]
        .sort((left, right) => left.order - right.order)
        .map((question) => {
          const questionID = requireObjectIdKey(question.questionID);
          const pair = `${sectionID}:${questionID}`;
          if (seenQuestions.has(questionID)) {
            throw new AttemptResultDetailError();
          }
          seenQuestions.add(questionID);
          expectedQuestionPairs.add(pair);

          const availableLanguages = question.availableLanguages;
          if (
            !Array.isArray(availableLanguages) ||
            !availableLanguages.length ||
            availableLanguages.some(
              (language) => !snapshotLanguages.includes(language),
            )
          ) {
            throw new AttemptResultDetailError();
          }

          const displayLanguage = availableLanguages.includes(requestedLanguage)
            ? requestedLanguage
            : availableLanguages.includes(snapshot.defaultLanguage)
              ? snapshot.defaultLanguage
              : availableLanguages[0];
          const languageContent = question.content?.[displayLanguage];

          if (!languageContent || !Array.isArray(languageContent.options)) {
            throw new AttemptResultDetailError();
          }

          const response = responseByPair.get(pair);
          let evaluation;
          try {
            evaluation = evaluateAttemptQuestionV2(
              question,
              response,
              section.marking,
            );
          } catch (error) {
            if (error instanceof AttemptResultCalculationError) {
              throw new AttemptResultDetailError();
            }
            throw error;
          }
          const attempted = evaluation.status !== "unattempted";

          sectionTotalsForSavedResult.totalQuestions += 1;
          sectionTotalsForSavedResult.attempted += Number(attempted);
          sectionTotalsForSavedResult.correct +=
            evaluation.status === "correct" ? 1 : 0;
          sectionTotalsForSavedResult.wrong +=
            evaluation.status === "incorrect" ? 1 : 0;
          sectionTotalsForSavedResult.unattempted +=
            evaluation.status === "unattempted" ? 1 : 0;
          sectionTotalsForSavedResult.marksObtained +=
            evaluation.marksObtained;
          sectionTotalsForSavedResult.maximumMarks +=
            evaluation.maximumMarks;

          const options = languageContent.options.map((option) => ({
            key: option.key,
            content: pickContentItem(option.content),
          }));

          return {
            sectionID: section.sectionID,
            questionID: question.questionID,
            questionRevision: question.questionRevision,
            order: question.order,
            questionType: question.questionType,
            availableLanguages: [...availableLanguages],
            displayLanguage,
            question: pickContentItem(languageContent.question),
            questionImage: pickMedia(question.questionImage),
            options,
            selectedOptionKey: response?.selectedOptionKey ?? null,
            correctOptionKey: question.correctOptionKey,
            status: evaluation.status,
            isCorrect: evaluation.isCorrect,
            marksObtained: evaluation.marksObtained,
            maximumMarks: evaluation.maximumMarks,
            explanation: pickContentItem(languageContent.explanation),
            isVisited: response?.isVisited ?? false,
            isMarkedForReview: response?.isMarkedForReview ?? false,
          };
        });

      const counts = sectionTotalsForSavedResult;
      counts.attempted = counts.correct + counts.wrong;

      for (const field of [
        "totalQuestions",
        "attempted",
        "correct",
        "wrong",
        "unattempted",
      ]) {
        requireMetricMatch(counts[field], savedSectionResult[field], true);
      }
      requireMetricMatch(
        counts.marksObtained,
        savedSectionResult.marksObtained,
      );
      requireMetricMatch(
        counts.maximumMarks,
        savedSectionResult.maximumMarks,
      );

      for (const field of Object.keys(sectionTotals)) {
        sectionTotals[field] += counts[field];
      }

      return {
        sectionID: section.sectionID,
        name: section.name,
        localizedName: pickLocalizedTitle(section.localizedName),
        key: section.key ?? null,
        order: section.order,
        marking: {
          correctMarks: section.marking.correctMarks,
          negativeMarks: section.marking.negativeMarks,
          unattemptedMarks: section.marking.unattemptedMarks,
        },
        result: pickSectionResult(savedSectionResult),
        questions,
      };
    });

  if (
    savedSectionResults.size !== snapshot.sections.length ||
    [...responseByPair.keys()].some((pair) => !expectedQuestionPairs.has(pair))
  ) {
    throw new AttemptResultDetailError();
  }

  for (const field of [
    "totalQuestions",
    "attempted",
    "correct",
    "wrong",
    "unattempted",
  ]) {
    requireMetricMatch(sectionTotals[field], result[field], true);
  }
  requireMetricMatch(sectionTotals.marksObtained, result.marksObtained);
  requireMetricMatch(sectionTotals.maximumMarks, result.maximumMarks);

  return {
    title: snapshot.title,
    localizedTitle: pickLocalizedTitle(snapshot.localizedTitle),
    selectedLanguage: requestedLanguage,
    result: {
      totalQuestions: result.totalQuestions,
      attempted: result.attempted,
      correct: result.correct,
      wrong: result.wrong,
      unattempted: result.unattempted,
      maximumMarks: result.maximumMarks,
      marksObtained: result.marksObtained,
      accuracy: result.accuracy,
      percentage: result.percentage,
      timeTakenSeconds: result.timeTakenSeconds,
      calculatedAt: result.calculatedAt ?? null,
      sectionWiseResults: result.sectionWiseResults.map(pickSectionResult),
    },
    sections,
  };
};
