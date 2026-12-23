const normalizeText = (value) =>
  typeof value === "string"
    ? value.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ")
    : "";

const getIdText = (value) => {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value.trim().slice(0, 120) || null;
  if (typeof value.toHexString === "function") return value.toHexString();
  return null;
};

const isValidObjectIdValue = (value) =>
  (value &&
    typeof value.toHexString === "function" &&
    /^[a-f\d]{24}$/i.test(value.toHexString())) ||
  (typeof value === "string" && /^[a-f\d]{24}$/i.test(value));

const getLanguageSignals = (question) => {
  const text = [
    question?.question,
    question?.details,
    ...(Array.isArray(question?.options) ? question.options : []),
  ]
    .filter((part) => typeof part === "string")
    .join(" ");

  return {
    latinScriptPresent: /[A-Za-z]/.test(text),
    devanagariScriptPresent: /[\u0900-\u097f]/.test(text),
  };
};

const inspectLegacyQuestion = (question, location) => {
  const questionID = getIdText(question?._id);
  const options = question?.options;
  const invalidOptionIndexes = [];

  if (!Array.isArray(options)) {
    invalidOptionIndexes.push({ index: null, reason: "options_not_array" });
  } else {
    if (options.length < 2) {
      invalidOptionIndexes.push({ index: null, reason: "fewer_than_two_options" });
    }
    options.forEach((option, index) => {
      if (typeof option !== "string" || option.trim().length === 0) {
        invalidOptionIndexes.push({ index, reason: "option_not_nonempty_string" });
      }
    });
  }

  const answerValid =
    Number.isInteger(question?.answer) &&
    Array.isArray(options) &&
    question.answer >= 0 &&
    question.answer < options.length;

  const imageUrlPresent =
    typeof question?.image === "string" && question.image.trim().length > 0;
  const imageFieldPresent =
    question?.image !== undefined && question.image !== null && question.image !== "";
  const isImageFlag = question?.isImage === true;
  const rawLanguages = Array.isArray(question?.languages)
    ? question.languages
    : typeof question?.language === "string"
      ? [question.language]
      : [];

  return {
    ...location,
    questionID,
    questionIDStatus:
      questionID === null
        ? "missing"
        : isValidObjectIdValue(question?._id)
          ? "valid"
          : "invalid",
    answerIndex: Number.isFinite(question?.answer) ? question.answer : null,
    answerIndexStatus: answerValid ? "valid" : "invalid",
    optionCount: Array.isArray(options) ? options.length : null,
    invalidOptions: invalidOptionIndexes,
    explanationPresent:
      typeof question?.details === "string" && question.details.trim().length > 0,
    declaredLanguageFieldPresent:
      question?.language !== undefined || question?.languages !== undefined,
    declaredLanguages: [...new Set(
      rawLanguages.filter((language) => ["en", "hi"].includes(language)),
    )],
    imageUrlPresent,
    imageFieldPresent,
    imageFieldType: question?.image === null ? "null" : typeof question?.image,
    isImageFlag,
    languageSignals: getLanguageSignals(question),
  };
};

const getSafePyqMetadata = (test) => {
  const source = test?.pyqDetails;
  const fields = [
    "year",
    "examYear",
    "examDate",
    "shift",
    "stage",
    "paper",
    "sourceReference",
  ];
  const availableFields = [];
  const metadata = {};

  for (const field of fields) {
    const value = source?.[field] ?? test?.[field];
    if (value === undefined || value === null || value === "") continue;
    availableFields.push(field);

    if (field === "year" || field === "examYear") {
      if (Number.isInteger(value)) metadata[field] = value;
    } else if (field === "examDate") {
      const date = value instanceof Date ? value : new Date(value);
      if (!Number.isNaN(date.valueOf())) metadata[field] = date.toISOString();
    } else if (field === "sourceReference") {
      metadata.sourceReferencePresent = true;
    } else if (typeof value === "string") {
      metadata[field] = value.trim().slice(0, 120);
    } else {
      metadata[`${field}Type`] = typeof value;
    }
  }

  return { availableFields, metadata };
};

export const inspectLegacyTest = (test) => {
  const testID = getIdText(test?._id);
  const subjects = Array.isArray(test?.subjects) ? test.subjects : [];
  const subjectSummaries = subjects.map((subject, subjectIndex) => {
    const embeddedSubjectID = getIdText(subject?._id);
    const questions = Array.isArray(subject?.questions) ? subject.questions : [];
    const questionDetails = questions.map((question, questionIndex) =>
      inspectLegacyQuestion(question, {
        embeddedSubjectID,
        subjectIndex,
        questionIndex,
      }),
    );

    return {
      embeddedSubjectID,
      name: typeof subject?.name === "string" ? subject.name.trim() : null,
      questionCount: questions.length,
      missingQuestionIDs: questionDetails
        .filter((question) => question.questionIDStatus === "missing")
        .map((question) => ({
          subjectIndex,
          questionIndex: question.questionIndex,
        })),
      invalidQuestionIDs: questionDetails
        .filter((question) => question.questionIDStatus === "invalid")
        .map((question) => ({
          questionID: question.questionID,
          subjectIndex,
          questionIndex: question.questionIndex,
        })),
      invalidAnswerIndexes: questionDetails
        .filter((question) => question.answerIndexStatus === "invalid")
        .map((question) => ({
          questionID: question.questionID,
          answerIndex: question.answerIndex,
          optionCount: question.optionCount,
          subjectIndex,
          questionIndex: question.questionIndex,
        })),
      invalidOptions: questionDetails
        .filter((question) => question.invalidOptions.length > 0)
        .map((question) => ({
          questionID: question.questionID,
          subjectIndex,
          questionIndex: question.questionIndex,
          issues: question.invalidOptions,
        })),
      missingExplanationCount: questionDetails.filter(
        (question) => !question.explanationPresent,
      ).length,
      questionsContainingImages: questionDetails
        .filter(
          (question) => question.imageFieldPresent || question.isImageFlag,
        )
        .map((question) => ({
          questionID: question.questionID,
          questionIndex: question.questionIndex,
          imageUrlPresent: question.imageUrlPresent,
          imageFieldType: question.imageFieldType,
          isImageFlag: question.isImageFlag,
        })),
      questionLanguageSignals: questionDetails.map((question) => ({
        questionID: question.questionID,
        questionIndex: question.questionIndex,
        declaredLanguageFieldPresent: question.declaredLanguageFieldPresent,
        declaredLanguages: question.declaredLanguages,
        ...question.languageSignals,
      })),
      languageSignals: questionDetails.reduce(
        (counts, question) => {
          if (question.languageSignals.latinScriptPresent) counts.latin += 1;
          if (question.languageSignals.devanagariScriptPresent) {
            counts.devanagari += 1;
          }
          if (
            !question.languageSignals.latinScriptPresent &&
            !question.languageSignals.devanagariScriptPresent
          ) {
            counts.noRecognizedScriptSignal += 1;
          }
          return counts;
        },
        { latin: 0, devanagari: 0, noRecognizedScriptSignal: 0 },
      ),
    };
  });
  const pyq = getSafePyqMetadata(test);
  const duration =
    typeof test?.duration === "number" && Number.isFinite(test.duration)
      ? { value: test.duration, type: "number" }
      : { value: null, type: test?.duration === null ? "null" : typeof test?.duration };
  const price =
    typeof test?.price === "number" && Number.isFinite(test.price)
      ? { value: test.price, type: "number" }
      : { value: null, type: test?.price === null ? "null" : typeof test?.price };

  return {
    legacyTestID: testID,
    legacyTestIDStatus: isValidObjectIdValue(test?._id) ? "valid" : "invalid",
    title: typeof test?.title === "string" ? test.title : null,
    testType: typeof test?.test_type === "string" ? test.test_type : null,
    testTypeValueType: typeof test?.test_type,
    legacyType: typeof test?.type === "string" ? test.type : null,
    status: typeof test?.status === "boolean" ? test.status : null,
    examID: getIdText(test?.examID),
    duration,
    price,
    pyqMetadata: pyq,
    questionCount: subjectSummaries.reduce(
      (total, subject) => total + subject.questionCount,
      0,
    ),
    subjects: subjectSummaries,
  };
};

const classifyLegacyTestType = (testType) => {
  const normalized = normalizeText(testType);
  if (/\b(mock|mock test)\b/.test(normalized)) return "mock";
  if (
    /\b(pyq|previous year|previous-year|previousyear|past year|past-year)\b/.test(
      normalized,
    )
  ) {
    return "pyq";
  }
  if (/\b(sectional|section test)\b/.test(normalized)) return "sectional";
  if (/\b(practice|practice test)\b/.test(normalized)) return "practice";
  return null;
};

const inferLearningLabels = (title, embeddedSubjectName) => {
  const combined = `${normalizeText(title)} ${normalizeText(embeddedSubjectName)}`;
  let subject = embeddedSubjectName?.trim() || null;
  let topic = null;
  const reasons = [];

  if (/\b(dbms|database|sql|normalization)\b/.test(combined)) {
    subject = "Database Management Systems";
    reasons.push("title or embedded subject contains a database/SQL signal");
    if (/\bsql\s+commands?\b/.test(combined)) topic = "SQL Commands";
    else if (/\bnormalization\b/.test(combined)) topic = "Normalization";
  } else if (/\bpython\b/.test(combined)) {
    subject = "Python Programming";
    reasons.push("title or embedded subject contains a Python signal");
    if (/\bpy(?:thon)?\s+loops?\b/.test(combined) || /\bpython\b.*\bloop\b/.test(combined)) {
      topic = "Loops";
    }
  } else if (/\bjava\b/.test(combined)) {
    subject = "Java Programming";
    reasons.push("title or embedded subject contains a Java signal");
    if (/\b(oop|object[- ]oriented)\b/.test(combined)) {
      topic = "Object-Oriented Programming";
    }
  } else if (subject) {
    reasons.push("subject suggestion retains the embedded subject name");
  }

  return { subject, topic, reasons };
};

export const proposeTestMappings = (test, examContext = {}) => {
  const sourceType = classifyLegacyTestType(test?.test_type);
  const testID = getIdText(test?._id);
  const subjects = Array.isArray(test?.subjects) ? test.subjects : [];
  const mappingSubjects = subjects.length > 0 ? subjects : [null];

  return mappingSubjects.map((subject, subjectIndex) => {
    const embeddedSubjectID = getIdText(subject?._id);
    const embeddedSubjectName =
      typeof subject?.name === "string" ? subject.name.trim() : null;
    const learning = inferLearningLabels(test?.title, embeddedSubjectName);
    const examID = getIdText(test?.examID);
    const hasExamReference = examID !== null;
    const isRecognized = sourceType !== null;
    let classification = "manual_review";
    const reasons = [];

    if (sourceType === "mock" || sourceType === "pyq" || sourceType === "sectional") {
      const hasResolvedExamContext = Boolean(examContext.name);
      classification =
        hasExamReference && hasResolvedExamContext
          ? "government_exam"
          : "manual_review";
      reasons.push(`legacy test_type maps conservatively to ${sourceType}`);
      if (!hasExamReference) {
        reasons.push("government test type has no exam reference");
      } else if (!hasResolvedExamContext) {
        reasons.push("exam reference is missing or unresolved");
      }
      reasons.push(
        "legacy schema has no topic structure; V2 topicID should remain null unless reviewed",
      );
    } else if (sourceType === "practice") {
      classification = "independent_learning";
      reasons.push("legacy test_type explicitly indicates practice");
      if (learning.reasons.length > 0) reasons.push(...learning.reasons);
      if (hasExamReference) {
        reasons.push("practice test also has an exam reference; V2 reference shape needs review");
      }
    } else {
      reasons.push("legacy test_type is missing or does not map to a V2 test type");
      reasons.push("title alone was not used to assign a test type");
    }

    if (examContext.name) reasons.push(`exam context: ${examContext.name}`);
    if (
      subjectIndex === 0 &&
      !isValidObjectIdValue(subject?._id) &&
      subjects.length > 0
    ) {
      reasons.push("embedded subject ID is missing or invalid");
    }
    if (subjects.length === 0) reasons.push("legacy test has no embedded subjects");

    const suggestedTestType = isRecognized ? sourceType : null;
    return {
      legacyTestID: testID,
      legacyTestTitle: typeof test?.title === "string" ? test.title : null,
      legacyTestType:
        typeof test?.test_type === "string" ? test.test_type : null,
      legacyExamID: examID,
      legacyExamName: examContext.name ?? null,
      legacyEmbeddedSubjectID: embeddedSubjectID,
      legacyEmbeddedSubjectName: embeddedSubjectName,
      suggestedTestType,
      classification,
      suggestedSubject: sourceType === "practice" ? learning.subject : null,
      suggestedTopic: sourceType === "practice" ? learning.topic : null,
      mappingReason: reasons.join("; "),
      reviewRequired: true,
      approved: false,
    };
  });
};

const normalizeSlug = (value) =>
  normalizeText(value).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const findMissingAndDuplicateSlugs = (records) => {
  const missing = [];
  const invalid = [];
  const slugGroups = new Map();

  for (const record of records) {
    const id = getIdText(record?._id);
    const slug = typeof record?.slug === "string" ? record.slug.trim() : "";
    if (!slug) {
      missing.push(id);
      continue;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) invalid.push({ id, slug });
    const key = normalizeSlug(slug);
    if (!slugGroups.has(key)) slugGroups.set(key, []);
    slugGroups.get(key).push(id);
  }

  const duplicates = [...slugGroups.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([normalizedSlug, ids]) => ({ normalizedSlug, ids }));

  return { missing, invalid, duplicates };
};

export const normalizeIdentity = (value) => normalizeText(value);

export const getIdString = getIdText;

export const isValidObjectId = isValidObjectIdValue;

const safeDiagnosticToken = (value, fallback) =>
  String(value ?? fallback)
    .replace(/[^A-Za-z0-9_.-]/g, "")
    .slice(0, 48) || fallback;

export const getAuditErrorInfo = (error, phase) => {
  const name = error?.name ?? "UnknownError";
  const code = error?.code ?? error?.codeName ?? "none";
  const searchable =
    `${name} ${error?.codeName ?? ""} ${error?.message ?? ""}`.toLowerCase();
  let category = "unexpected_failure";

  if (
    error?.code === 18 ||
    /authenticationfailed|authentication error|bad auth|auth failed/.test(
      searchable,
    )
  ) {
    category = "authentication_failure";
  } else if (
    error?.code === 13 ||
    /unauthorized|not authorized|authorization failure/.test(searchable)
  ) {
    category = "database_authorization_failure";
  } else if (phase === "connection") {
    category = "connection_failure";
  } else if (phase === "database_operation") {
    category = "database_operation_failure";
  } else if (phase === "configuration") {
    category = "configuration_failure";
  } else if (phase === "report_write") {
    category = "local_report_failure";
  }

  return {
    category,
    errorName: safeDiagnosticToken(name, "UnknownError"),
    errorCode: safeDiagnosticToken(code, "none"),
  };
};
