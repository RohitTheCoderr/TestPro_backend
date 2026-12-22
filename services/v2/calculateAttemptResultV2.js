import mongoose from "mongoose";

export class AttemptResultCalculationError extends Error {
  constructor(message) {
    super(message);
    this.name = "AttemptResultCalculationError";
  }
}

const fail = (message) => {
  throw new AttemptResultCalculationError(message);
};

const decimalPlaces = (value) => {
  const [mantissa, exponentText] = value.toString().toLowerCase().split("e");
  const exponent = exponentText ? Number(exponentText) : 0;
  const fractionalDigits = (mantissa.split(".")[1] || "").length;

  return Math.max(0, fractionalDigits - exponent);
};

const toScaledInteger = (value, scale) => {
  if (!Number.isFinite(value)) {
    fail("Marking values must be finite numbers");
  }

  const [mantissa, exponentText] = value.toString().toLowerCase().split("e");
  const exponent = exponentText ? Number(exponentText) : 0;
  const isNegative = mantissa.startsWith("-");
  const unsignedMantissa = isNegative ? mantissa.slice(1) : mantissa;
  const [wholePart, fractionalPart = ""] = unsignedMantissa.split(".");
  const digits = `${wholePart}${fractionalPart}` || "0";
  const power = scale + exponent - fractionalPart.length;

  if (power < 0) {
    fail("Could not represent marking values at a common precision");
  }

  const magnitude = BigInt(digits) * 10n ** BigInt(power);

  return isNegative ? -magnitude : magnitude;
};

const scaledIntegerToNumber = (value, scale) => {
  const isNegative = value < 0n;
  const digits = (isNegative ? -value : value)
    .toString()
    .padStart(scale + 1, "0");
  const numberText =
    scale === 0
      ? digits
      : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
  const number = Number(`${isNegative ? "-" : ""}${numberText}`);

  if (!Number.isFinite(number)) {
    fail("Calculated marks exceed the supported numeric range");
  }

  return number;
};

const percentage = (numerator, denominator) => {
  if (denominator === 0n) {
    return 0;
  }

  const negative = (numerator < 0n) !== (denominator < 0n);
  const absoluteNumerator = numerator < 0n ? -numerator : numerator;
  const absoluteDenominator = denominator < 0n ? -denominator : denominator;
  const percentageHundredths =
    (absoluteNumerator * 10_000n + absoluteDenominator / 2n) /
    absoluteDenominator;

  return scaledIntegerToNumber(
    negative ? -percentageHundredths : percentageHundredths,
    2,
  );
};

const getObjectIdKey = (value, fieldName) => {
  if (!mongoose.isObjectIdOrHexString(value)) {
    fail(`${fieldName} must be a valid ObjectId`);
  }

  return String(value).toLowerCase();
};

const getOptionKeys = (question, questionKey) => {
  if (
    !Array.isArray(question.availableLanguages) ||
    question.availableLanguages.length === 0 ||
    !question.content ||
    typeof question.content !== "object"
  ) {
    fail(`Question ${questionKey} has invalid snapshot content`);
  }

  const optionKeysByLanguage = [];

  for (const language of question.availableLanguages) {
    const options = question.content[language]?.options;

    if (!Array.isArray(options) || options.length === 0) {
      fail(`Question ${questionKey} has no options for ${language}`);
    }

    const optionKeys = new Set();
    for (const option of options) {
      if (typeof option?.key !== "string" || option.key.length === 0) {
        fail(`Question ${questionKey} has an invalid option key`);
      }

      if (optionKeys.has(option.key)) {
        fail(`Question ${questionKey} has duplicate option keys`);
      }
      optionKeys.add(option.key);
    }

    optionKeysByLanguage.push(optionKeys);
  }

  const correctOptionKey = question.correctOptionKey;
  if (
    typeof correctOptionKey !== "string" ||
    correctOptionKey.length === 0 ||
    optionKeysByLanguage.some((keys) => !keys.has(correctOptionKey))
  ) {
    fail(`Question ${questionKey} has an invalid correct option key`);
  }

  return optionKeysByLanguage;
};

const evaluateValidatedQuestion = (
  question,
  response,
  marking,
  optionKeysByLanguage,
  questionKey,
) => {
  if (
    !marking ||
    !Number.isFinite(marking.correctMarks) ||
    marking.correctMarks < 0 ||
    !Number.isFinite(marking.negativeMarks) ||
    marking.negativeMarks < 0 ||
    !Number.isFinite(marking.unattemptedMarks)
  ) {
    fail(`Question ${questionKey} has invalid marking values`);
  }

  const selectedOptionKey = response?.selectedOptionKey;
  let status;
  let marks;

  if (selectedOptionKey === null || selectedOptionKey === undefined) {
    status = "unattempted";
    marks = marking.unattemptedMarks;
  } else {
    if (
      typeof selectedOptionKey !== "string" ||
      selectedOptionKey.length === 0 ||
      optionKeysByLanguage.some((keys) => !keys.has(selectedOptionKey))
    ) {
      fail(`Response has an invalid selectedOptionKey: ${questionKey}`);
    }

    if (selectedOptionKey === question.correctOptionKey) {
      status = "correct";
      marks = marking.correctMarks;
    } else {
      status = "incorrect";
      marks = -marking.negativeMarks;
    }
  }

  const scale = Math.max(
    decimalPlaces(marking.correctMarks),
    decimalPlaces(marking.negativeMarks),
    decimalPlaces(marking.unattemptedMarks),
  );

  return {
    status,
    isCorrect:
      status === "unattempted" ? null : status === "correct",
    marksObtained: scaledIntegerToNumber(
      toScaledInteger(marks, scale),
      scale,
    ),
    maximumMarks: marking.correctMarks,
  };
};

export const evaluateAttemptQuestionV2 = (question, response, marking) => {
  if (!question || typeof question !== "object") {
    fail("A snapshot question is required");
  }

  const questionKey = getObjectIdKey(question.questionID, "questionID");
  const optionKeysByLanguage = getOptionKeys(question, questionKey);

  return evaluateValidatedQuestion(
    question,
    response,
    marking,
    optionKeysByLanguage,
    questionKey,
  );
};

const getDateMilliseconds = (value, fieldName) => {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    fail(`${fieldName} must be a valid Date`);
  }

  return value.getTime();
};

/**
 * Calculates a result exclusively from an attempt's immutable test snapshot.
 * effectiveCompletionAt must be determined by the server (for example, the
 * attempt's exam deadline for a delayed timeout request).
 */
export const calculateAttemptResultV2 = (
  attempt,
  effectiveCompletionAt,
) => {
  if (!attempt || typeof attempt !== "object") {
    fail("An AttemptV2 document is required");
  }

  const snapshot = attempt.testSnapshot;
  if (!snapshot || !Array.isArray(snapshot.sections) || !snapshot.sections.length) {
    fail("Attempt testSnapshot is missing valid sections");
  }

  if (!Array.isArray(attempt.responses)) {
    fail("Attempt responses must be an array");
  }

  if (
    !Number.isInteger(snapshot.totalQuestions) ||
    snapshot.totalQuestions < 1
  ) {
    fail("Attempt testSnapshot has an invalid totalQuestions value");
  }

  const startedAtMilliseconds = getDateMilliseconds(
    attempt.startedAt,
    "startedAt",
  );
  const completionMilliseconds = getDateMilliseconds(
    effectiveCompletionAt,
    "effectiveCompletionAt",
  );

  if (completionMilliseconds < startedAtMilliseconds) {
    fail("effectiveCompletionAt cannot be before startedAt");
  }

  const sectionIDs = new Set();
  const questionLookup = new Map();
  const calculationSections = [];
  let actualTotalQuestions = 0;
  let markingScale = 0;

  for (const section of snapshot.sections) {
    const sectionID = getObjectIdKey(section?.sectionID, "sectionID");
    if (sectionIDs.has(sectionID)) {
      fail(`Duplicate sectionID in testSnapshot: ${sectionID}`);
    }
    sectionIDs.add(sectionID);

    if (
      typeof section.name !== "string" ||
      !section.name.length ||
      !Array.isArray(section.questions) ||
      !section.questions.length
    ) {
      fail(`Section ${sectionID} has invalid snapshot data`);
    }

    const marking = section.marking;
    if (
      !marking ||
      !Number.isFinite(marking.correctMarks) ||
      marking.correctMarks < 0 ||
      !Number.isFinite(marking.negativeMarks) ||
      marking.negativeMarks < 0 ||
      !Number.isFinite(marking.unattemptedMarks)
    ) {
      fail(`Section ${sectionID} has invalid marking values`);
    }

    markingScale = Math.max(
      markingScale,
      decimalPlaces(marking.correctMarks),
      decimalPlaces(marking.negativeMarks),
      decimalPlaces(marking.unattemptedMarks),
    );

    const sectionCalculation = {
      sectionID: section.sectionID,
      sectionName: section.name,
      questions: section.questions,
      marking,
      counts: { correct: 0, wrong: 0, unattempted: 0 },
      marksObtained: 0n,
      maximumMarks: 0n,
    };

    for (const question of section.questions) {
      const questionID = getObjectIdKey(question?.questionID, "questionID");
      const pairKey = `${sectionID}:${questionID}`;

      if (questionLookup.has(pairKey)) {
        fail(`Duplicate question in testSnapshot: ${pairKey}`);
      }

      const optionKeysByLanguage = getOptionKeys(question, pairKey);
      questionLookup.set(pairKey, {
        sectionCalculation,
        question,
        optionKeysByLanguage,
      });
      actualTotalQuestions += 1;
    }

    calculationSections.push(sectionCalculation);
  }

  if (actualTotalQuestions !== snapshot.totalQuestions) {
    fail("testSnapshot.totalQuestions does not match its section questions");
  }

  const responseLookup = new Map();
  for (const response of attempt.responses) {
    const sectionID = getObjectIdKey(response?.sectionID, "response.sectionID");
    const questionID = getObjectIdKey(
      response?.questionID,
      "response.questionID",
    );
    const pairKey = `${sectionID}:${questionID}`;
    const questionEntry = questionLookup.get(pairKey);

    if (!questionEntry) {
      fail(`Response does not match a snapshot question: ${pairKey}`);
    }
    if (responseLookup.has(pairKey)) {
      fail(`Duplicate response for snapshot question: ${pairKey}`);
    }

    const selectedOptionKey = response.selectedOptionKey;
    if (
      selectedOptionKey !== null &&
      selectedOptionKey !== undefined &&
      (typeof selectedOptionKey !== "string" ||
        selectedOptionKey.length === 0 ||
        questionEntry.optionKeysByLanguage.some(
          (keys) => !keys.has(selectedOptionKey),
        ))
    ) {
      fail(`Response has an invalid selectedOptionKey: ${pairKey}`);
    }

    responseLookup.set(pairKey, response);
  }

  let overallCorrect = 0;
  let overallWrong = 0;
  let overallUnattempted = 0;
  let overallMarksObtained = 0n;
  let overallMaximumMarks = 0n;
  const sectionWiseResults = [];

  for (const sectionCalculation of calculationSections) {
    const { marking, questions, counts } = sectionCalculation;
    const correctMarks = toScaledInteger(marking.correctMarks, markingScale);
    let sectionMarksObtained = 0n;
    const sectionMaximumMarks = BigInt(questions.length) * correctMarks;

    for (const question of questions) {
      const sectionID = getObjectIdKey(
        sectionCalculation.sectionID,
        "sectionID",
      );
      const questionID = getObjectIdKey(question.questionID, "questionID");
      const pairKey = `${sectionID}:${questionID}`;
      const response = responseLookup.get(pairKey);
      const questionEntry = questionLookup.get(pairKey);
      const evaluation = evaluateValidatedQuestion(
        question,
        response,
        marking,
        questionEntry.optionKeysByLanguage,
        pairKey,
      );

      if (evaluation.status === "unattempted") {
        counts.unattempted += 1;
      } else if (evaluation.status === "correct") {
        counts.correct += 1;
      } else {
        counts.wrong += 1;
      }
      sectionMarksObtained += toScaledInteger(
        evaluation.marksObtained,
        markingScale,
      );
    }

    const totalQuestions = questions.length;
    const attempted = counts.correct + counts.wrong;
    const marksObtained = scaledIntegerToNumber(
      sectionMarksObtained,
      markingScale,
    );
    const maximumMarks = scaledIntegerToNumber(
      sectionMaximumMarks,
      markingScale,
    );

    sectionCalculation.marksObtained = sectionMarksObtained;
    sectionCalculation.maximumMarks = sectionMaximumMarks;
    overallCorrect += counts.correct;
    overallWrong += counts.wrong;
    overallUnattempted += counts.unattempted;
    overallMarksObtained += sectionMarksObtained;
    overallMaximumMarks += sectionMaximumMarks;

    sectionWiseResults.push({
      sectionID: sectionCalculation.sectionID,
      sectionName: sectionCalculation.sectionName,
      totalQuestions,
      attempted,
      correct: counts.correct,
      wrong: counts.wrong,
      unattempted: counts.unattempted,
      marksObtained,
      maximumMarks,
      accuracy: percentage(BigInt(counts.correct), BigInt(attempted)),
      percentage: percentage(sectionMarksObtained, sectionMaximumMarks),
    });
  }

  const totalQuestions = actualTotalQuestions;
  const attempted = overallCorrect + overallWrong;
  const unattempted = totalQuestions - attempted;

  if (unattempted !== overallUnattempted) {
    fail("Calculated attempted and unattempted totals are inconsistent");
  }

  return {
    totalQuestions,
    attempted,
    correct: overallCorrect,
    wrong: overallWrong,
    unattempted,
    marksObtained: scaledIntegerToNumber(overallMarksObtained, markingScale),
    maximumMarks: scaledIntegerToNumber(overallMaximumMarks, markingScale),
    accuracy: percentage(BigInt(overallCorrect), BigInt(attempted)),
    percentage: percentage(overallMarksObtained, overallMaximumMarks),
    timeTakenSeconds:
      (completionMilliseconds - startedAtMilliseconds) / 1000,
    sectionWiseResults,
    calculatedAt: new Date(),
  };
};
