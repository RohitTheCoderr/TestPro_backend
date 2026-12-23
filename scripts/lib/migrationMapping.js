const EXPECTED_COUNTS = {
  tests: 56,
  questions: 2948,
  subjectGroups: 107,
  categories: 13,
  exams: 14,
};

const PRACTICE_CONTEXTS = new Map([
  ["data structures", "Data Structures"],
  ["operating system", "Operating System"],
  ["dbms", "Database Management Systems"],
  ["database management system dbms", "Database Management Systems"],
  ["quantitative aptitude", "Quantitative Aptitude"],
  ["logical reasoning", "Reasoning"],
  ["modern indian history", "Modern Indian History"],
]);

const PRACTICE_TOPICS = {
  "Data Structures": [
    { name: "Linked List", aliases: ["linked list"] },
    { name: "Stack", aliases: ["stack"] },
    { name: "Array", aliases: ["array"] },
    { name: "Queue", aliases: ["queue"] },
    { name: "Tree", aliases: ["tree"] },
    { name: "Graph", aliases: ["graph"] },
  ],
  "Operating System": [
    { name: "Processes", aliases: ["process"] },
    { name: "Scheduling", aliases: ["scheduling"] },
    { name: "Deadlock", aliases: ["deadlock"] },
    { name: "Memory Management", aliases: ["memory management"] },
    { name: "Paging", aliases: ["paging"] },
    { name: "Synchronization", aliases: ["synchronization"] },
    { name: "Segmentation", aliases: ["segmentation"] },
    { name: "File System", aliases: ["file system"] },
    { name: "I/O", aliases: ["i o", "input output"] },
  ],
  "Database Management Systems": [
    { name: "Introduction to DBMS", aliases: ["dbms introduction", "introduction to dbms"] },
    { name: "ER Model & ER Diagram", aliases: ["er model", "er diagram"] },
  ],
  "Quantitative Aptitude": [{ name: "Percentage", aliases: ["percentage"] }],
  Reasoning: [{ name: "Number and Alphabet Series", aliases: ["number alphabet series", "number and alphabet series"] }],
  "Modern Indian History": [{ name: "Indian National Movement", aliases: ["indian national movement", "national movement"] }],
};

const EXISTING_V2_IDS = {
  sscCategory: "6b26b10e64dd5196f6d22353",
  railwayCategory: "6b26b26edfc568b19be0d166",
  cglExam: "6b26c074f844180bc0c98817",
  computerSubject: "6b27592054915df8ca436afd",
};

const NO_SUBJECT_LABELS = new Set([
  "primary question",
  "computer based question",
]);

function normalizedLabel(value) {
  return String(value || "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function slugify(value) {
  const slug = String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || null;
}

function slugForTest(title, legacyTestID) {
  const base = slugify(title) || "legacy-test";
  return `${base}-${String(legacyTestID).toLowerCase()}`;
}

function byId(values) {
  return new Map((values || []).map((value) => [String(value.id), value]));
}

function contextForTest(test, exams, categories) {
  const exam = exams.get(String(test.examID));
  const category = exam ? categories.get(String(exam.categoryID)) : null;
  return { exam: exam || null, category: category || null };
}

function classifyTest(test, context, brokenTestIDs) {
  if (!context.exam || brokenTestIDs.has(String(test.legacyTestID))) {
    return {
      classification: "manual_review",
      suggestedTestType: mapLegacyTestType(test.testType),
      reason: "The legacy exam reference is broken; exam/category context cannot establish classification.",
    };
  }

  const examName = normalizedLabel(context.exam.name);
  const categoryName = normalizedLabel(context.category?.name);

  if (PRACTICE_CONTEXTS.has(examName)) {
    return {
      classification: "independent_learning",
      suggestedTestType: "practice",
      practiceSubject: PRACTICE_CONTEXTS.get(examName),
      reason: `Exam context identifies ${PRACTICE_CONTEXTS.get(examName)} as an independent-learning container; legacy test_type does not override this classification.`,
    };
  }

  const isHistoryPractice =
    categoryName === "history" &&
    examName === "self topic wise practice" &&
    (test.subjects || []).some((subject) =>
      ["modern indian history", "आधुनिक भारतीय इतिहास"].includes(
        normalizedLabel(subject.name),
      ),
    );
  if (isHistoryPractice) {
    return {
      classification: "independent_learning",
      suggestedTestType: "practice",
      practiceSubject: "Modern Indian History",
      reason: "History category plus the embedded Modern Indian History subject identify an independent-learning test; the generic legacy exam container is not treated as a government Exam.",
    };
  }

  const governmentExam =
    (categoryName === "ssc" && ["cgl", "chsl", "mts"].includes(examName)) ||
    (categoryName === "indian railway" && examName.includes("railway group d")) ||
    (categoryName === "state exams" && (examName.includes("bpsc") || examName.includes("bihar stet")));

  if (!governmentExam) {
    return {
      classification: "manual_review",
      suggestedTestType: mapLegacyTestType(test.testType),
      reason: "Available exam/category context does not match an approved Phase M2 classification rule.",
    };
  }

  const mappedType = mapLegacyTestType(test.testType);
  const title = normalizedLabel(test.title);
  const suggestedTestType =
    mappedType === "practice" && /\bmock\b/.test(title)
      ? "mock"
      : mappedType === "practice"
        ? null
        : mappedType;

  return {
    classification: "government_exam",
    suggestedTestType,
    reason: `Government-exam classification is based on the resolved ${context.category.name} / ${context.exam.name} context, not legacy test_type alone.`,
  };
}

function mapLegacyTestType(value) {
  const type = normalizedLabel(value);
  if (type === "mock") return "mock";
  if (type === "previous year" || type === "pyq") return "pyq";
  if (type === "sectional") return "sectional";
  if (type === "practice") return "practice";
  return null;
}

function mapPracticeTopic(subjectName, canonicalSubjectName) {
  const label = normalizedLabel(subjectName);
  if (!label || /\bmixed\b/.test(label)) return null;

  const options = PRACTICE_TOPICS[canonicalSubjectName] || [];
  const matches = options.filter((topic) =>
    topic.aliases.some((alias) => label.includes(normalizedLabel(alias))),
  );
  return matches.length === 1 ? matches[0].name : null;
}

function mapGovernmentSubject(subjectName) {
  const label = normalizedLabel(subjectName);
  if (!label || NO_SUBJECT_LABELS.has(label)) {
    return {
      name: null,
      targetID: null,
      action: "manual_review",
      reason: "The legacy embedded label does not reliably identify a canonical V2 subject.",
    };
  }

  if (
    label === "general intelligence and reasoning" ||
    label === "logical reasoning"
  ) {
    return {
      name: "Reasoning",
      targetID: null,
      action: "create",
      reason: "Clearly equivalent reasoning labels are proposed under the canonical Reasoning subject.",
    };
  }

  if (label === "computer science") {
    return {
      name: "Computer Science",
      targetID: EXISTING_V2_IDS.computerSubject,
      action: "manual_review",
      reason: "Existing V2 Computer is a possible broad match, but identity is not verified; preserve it unchanged.",
    };
  }

  if (label === "आधुनिक भारतीय इतिहास") {
    return {
      name: "Modern Indian History",
      targetID: null,
      action: "manual_review",
      reason: "Candidate follows the supplied canonical taxonomy; verify language and content equivalence before approval.",
    };
  }

  const name = String(subjectName || "").trim();
  const slug = slugify(name);
  if (!slug) {
    return {
      name: null,
      targetID: null,
      action: "manual_review",
      reason: "A stable V2 slug cannot be derived from this label without an approved language/transliteration decision.",
    };
  }

  return {
    name,
    targetID: null,
    action: "create",
    reason: "Preserve the clearly named government-exam section as a proposed canonical subject; confirm identity and language before approval.",
  };
}

function mapEmbeddedSubject(test, subject, classification) {
  if (classification.practiceSubject) {
    const topic =
      mapPracticeTopic(subject.name, classification.practiceSubject) ||
      (classification.practiceSubject === "Modern Indian History" &&
      normalizedLabel(test.title).includes("indian national movement")
        ? "Indian National Movement"
        : null);
    return {
      canonicalSubjectName: classification.practiceSubject,
      targetSubjectID: null,
      proposedSubjectSlug: slugify(classification.practiceSubject),
      proposedTopicName: topic,
      proposedTopicSlug: topic ? slugify(topic) : null,
      action: "create",
      mappingReason: topic
        ? `Legacy exam context identifies ${classification.practiceSubject}; the embedded label is a candidate ${topic} topic. Assign topicID only after question-level review.`
        : `Legacy exam context identifies ${classification.practiceSubject}; the embedded group is mixed or does not identify one reliable topic, so topicID remains null.`,
    };
  }

  if (classification.classification === "government_exam") {
    const mapped = mapGovernmentSubject(subject.name);
    return {
      canonicalSubjectName: mapped.name,
      targetSubjectID: mapped.targetID,
      proposedSubjectSlug: mapped.name ? slugify(mapped.name) : null,
      proposedTopicName: null,
      proposedTopicSlug: null,
      action: mapped.action,
      mappingReason: `${mapped.reason} Government-exam topicID remains null because the audit has no reliable question-level topic evidence.`,
    };
  }

  return {
    canonicalSubjectName: null,
    targetSubjectID: null,
    proposedSubjectSlug: null,
    proposedTopicName: null,
    proposedTopicSlug: null,
    action: "manual_review",
    mappingReason: "No reliable exam context is available to map this embedded group.",
  };
}

function mappingEntry(fields) {
  return {
    ...fields,
    reviewRequired: true,
    approved: false,
  };
}

function existingSlugStatus(slug, existing, targetID) {
  if (!slug) return { status: "unavailable", conflicts: [] };
  const conflicts = (existing || [])
    .filter((entry) => normalizedLabel(entry.slug) === normalizedLabel(slug))
    .map((entry) => ({ id: entry.id, name: entry.name, slug: entry.slug }));

  if (conflicts.length === 0) return { status: "no_existing_slug_match", conflicts };
  if (targetID && conflicts.some((entry) => String(entry.id) === String(targetID))) {
    return { status: "existing_candidate_identity", conflicts };
  }
  return { status: "potential_slug_collision", conflicts };
}

function countsBy(collection, selector) {
  const counts = new Map();
  for (const item of collection) {
    const key = selector(item);
    if (key == null) continue;
    counts.set(String(key), (counts.get(String(key)) || 0) + 1);
  }
  return counts;
}

function questionReference(test, subject, signal) {
  const id = signal.questionID == null ? null : String(signal.questionID);
  const missingIDs = new Set((subject.missingQuestionIDs || []).map(String));
  const invalidIDs = new Set((subject.invalidQuestionIDs || []).map(String));
  return {
    legacyQuestionID: id,
    questionIndex: signal.questionIndex,
    identityKey: `${test.legacyTestID}:${subject.embeddedSubjectID}:${signal.questionIndex}`,
    questionIDStatus: id == null || missingIDs.has(id)
      ? "missing"
      : invalidIDs.has(id)
        ? "invalid"
        : "present",
    declaredLanguageFieldPresent: Boolean(signal.declaredLanguageFieldPresent),
    declaredLanguages: signal.declaredLanguages || [],
    latinScriptPresent: Boolean(signal.latinScriptPresent),
    devanagariScriptPresent: Boolean(signal.devanagariScriptPresent),
    suggestedLanguage: null,
    languageReviewRequired: true,
  };
}

function buildCategoryMappings(audit) {
  const testsByExam = countsBy(audit.legacy.tests, (test) => test.examID);
  const examByID = byId(audit.legacy.exams);
  const examsByCategory = new Map();
  for (const exam of audit.legacy.exams) {
    const key = String(exam.categoryID);
    const list = examsByCategory.get(key) || [];
    list.push(exam);
    examsByCategory.set(key, list);
  }

  return audit.legacy.categories.map((category) => {
    const normalized = normalizedLabel(category.name);
    const sourceExams = examsByCategory.get(String(category.id)) || [];
    const usedTestCount = sourceExams.reduce(
      (count, exam) => count + (testsByExam.get(String(exam.id)) || 0),
      0,
    );
    let target = null;
    let action = "manual_review";
    let proposedSlug = slugify(category.name);
    let reason = "Category identity and intended V2 role are not established by the audit; review before creating or reusing.";

    if (normalized === "ssc") {
      target = audit.v2.categories.find(
        (item) => normalizedLabel(item.name) === "ssc" && item.slug === "ssc",
      ) || null;
      action = target ? "reuse" : "manual_review";
      proposedSlug = target?.slug || "ssc";
      reason = "Name and normalized slug match the existing V2 SSC category; verify identity, then reuse without altering the existing record.";
    } else if (normalized === "indian railway") {
      target = audit.v2.categories.find(
        (item) => normalizedLabel(item.name) === "railway" || item.slug === "railway",
      ) || null;
      reason = "Potential equivalent of existing V2 Railway; identity is not exact, so do not merge or create until reviewed.";
      proposedSlug = target?.slug || "railway";
    } else if (normalized === "state exams" && usedTestCount > 0) {
      action = "create";
      proposedSlug = "state-exams";
      reason = "Government-exam context for BPSC TRE and Bihar STET uses this legacy container; propose a new category, without assigning an ID.";
    } else if (usedTestCount > 0) {
      reason = "Legacy category is used by tests but does not have a verified V2 identity; preserve provenance and review its role.";
    }

    return mappingEntry({
      mappingKey: `category:${category.id}`,
      sourceID: category.id,
      sourceName: category.name,
      sourceSlug: category.slug,
      sourceExamCount: sourceExams.length,
      sourceTestCount: usedTestCount,
      proposedTargetID: target?.id || null,
      proposedCanonicalName: target?.name || (action === "create" ? category.name.trim() : null),
      proposedCanonicalSlug: proposedSlug,
      action,
      mappingReason: reason,
      slugAudit: existingSlugStatus(proposedSlug, audit.v2.categories, target?.id),
    });
  });
}

function buildExamMappings(audit) {
  const categoryMappings = new Map(
    buildCategoryMappings(audit).map((item) => [String(item.sourceID), item]),
  );
  const testsByExam = countsBy(audit.legacy.tests, (test) => test.examID);
  return audit.legacy.exams.map((exam) => {
    const categoryMapping = categoryMappings.get(String(exam.categoryID));
    const sourceCategory = audit.legacy.categories.find(
      (item) => String(item.id) === String(exam.categoryID),
    );
    const normalized = normalizedLabel(exam.name);
    const testCount = testsByExam.get(String(exam.id)) || 0;
    let action = "manual_review";
    let target = null;
    let role = "unresolved";
    let proposedName = null;
    let proposedSlug = null;
    let reason = "No resolved test use or verified V2 identity supports automatic exam creation.";

    if (PRACTICE_CONTEXTS.has(normalized)) {
      role = "practice_subject_container";
      proposedName = PRACTICE_CONTEXTS.get(normalized);
      reason = "Legacy Exam record is a practice-subject container, not a government Exam; map through V2 Subject instead.";
    } else if (normalized === "self topic wise practice") {
      role = "practice_container_unresolved";
      reason = "This legacy Exam is a practice container without a canonical subject identity; manual review required.";
    } else if (normalized === "cgl") {
      target = audit.v2.exams.find(
        (item) => item.slug === "cgl" &&
          String(item.categoryID) === String(EXISTING_V2_IDS.sscCategory),
      ) || null;
      action = target && categoryMapping?.action === "reuse" ? "reuse" : "manual_review";
      role = "government_exam";
      proposedName = target?.name || "SSC CGL";
      proposedSlug = target?.slug || "cgl";
      reason = "Source CGL has an SSC parent and slug cgl; the existing SSC CGL target is a candidate for reuse after identity verification.";
    } else if (
      ["chsl", "mts", "railway group d", "bihar stet"].includes(normalized) ||
      (normalized.includes("bpsc") && normalized.includes("school teacher tre"))
    ) {
      role = "government_exam";
      action = categoryMapping?.action === "create" ? "create" : "manual_review";
      proposedName = exam.name.trim();
      proposedSlug = slugify(exam.name);
      reason = action === "create"
        ? "Resolved government-exam context supports a new candidate Exam; no target ID or pattern is invented."
        : "Government-exam context is plausible, but its parent category mapping is unresolved; keep this Exam pending review.";
    } else if (testCount > 0) {
      role = "unresolved_exam_with_tests";
      reason = "Tests reference this legacy Exam, but its government-exam role and target identity are not established.";
    }

    const existing = proposedSlug
      ? audit.v2.exams.filter((item) => item.slug === proposedSlug)
      : [];
    return mappingEntry({
      mappingKey: `exam:${exam.id}`,
      sourceID: exam.id,
      sourceName: exam.name,
      sourceSlug: exam.slug,
      sourceCategoryID: exam.categoryID,
      sourceCategoryName: sourceCategory?.name || null,
      sourceTestCount: testCount,
      recordRole: role,
      proposedCategoryID: categoryMapping?.proposedTargetID || null,
      proposedTargetID: target?.id || null,
      proposedCanonicalName: proposedName,
      proposedCanonicalSlug: proposedSlug,
      action,
      mappingReason: reason,
      slugAudit: existingSlugStatus(proposedSlug, existing, target?.id),
    });
  });
}

function buildSubjectMappings(testEntries, existingV2Subjects) {
  const rows = [];
  for (const entry of testEntries) {
    for (const group of entry.subjectGroups) {
      const row = mappingEntry({
        mappingKey: `subject:${entry.sourceID}:${group.sourceID}`,
        sourceTestID: entry.sourceID,
        sourceTestTitle: entry.sourceName,
        sourceExamID: entry.sourceExamID,
        sourceExamName: entry.sourceExamName,
        sourceID: group.sourceID,
        sourceName: group.sourceName,
        sourceOrder: group.sourceOrder,
        sourceQuestionCount: group.questionCount,
        proposedTargetID: group.targetSubjectID,
        proposedCanonicalName: group.canonicalSubjectName,
        proposedCanonicalSlug: group.proposedSubjectSlug,
        proposedTopicName: group.proposedTopicName,
        proposedTopicSlug: group.proposedTopicSlug,
        action: group.action,
        mappingReason: group.mappingReason,
        questionReferences: group.questionReferences,
        missingQuestionIDs: group.missingQuestionIDs,
        invalidQuestionIDs: group.invalidQuestionIDs,
        invalidAnswerIndexes: group.invalidAnswerIndexes,
        invalidOptions: group.invalidOptions,
        missingExplanationCount: group.missingExplanationCount,
        questionsContainingImages: group.questionsContainingImages,
        languageReviewRequired: true,
      });
      row.slugAudit = existingSlugStatus(
        row.proposedCanonicalSlug,
        existingV2Subjects,
        row.proposedTargetID,
      );
      rows.push(row);
    }
  }
  return rows;
}

function buildTopicMappings(subjectMappings, v2Topics) {
  const topics = new Map();
  for (const subject of subjectMappings) {
    if (!subject.proposedTopicName || !subject.proposedCanonicalName) continue;
    const key = `${subject.proposedCanonicalName}:${subject.proposedTopicName}`;
    if (!topics.has(key)) {
      topics.set(key, {
        mappingKey: `topic:${slugify(subject.proposedCanonicalName)}:${slugify(subject.proposedTopicName)}`,
        canonicalSubjectName: subject.proposedCanonicalName,
        proposedTopicName: subject.proposedTopicName,
        proposedSubjectSlug: subject.proposedCanonicalSlug,
        sourceReferences: [],
      });
    }
    topics.get(key).sourceReferences.push({
      sourceTestID: subject.sourceTestID,
      sourceTestTitle: subject.sourceTestTitle,
      legacyExamID: subject.sourceExamID,
      legacyExamName: subject.sourceExamName,
      legacyEmbeddedSubjectID: subject.sourceID,
      legacyEmbeddedSubjectName: subject.sourceName,
      sourceOrder: subject.sourceOrder,
      questionCount: subject.sourceQuestionCount,
    });
  }

  return [...topics.values()].map((topic) => {
    const proposedSlug = slugify(topic.proposedTopicName);
    const existing = (v2Topics || []).filter((item) => item.slug === proposedSlug);
    return mappingEntry({
      ...topic,
      proposedTargetID: null,
      proposedCanonicalSlug: proposedSlug,
      action: "create",
      mappingReason: "Canonical topic proposed from the supplied Phase M2 taxonomy and source embedded-subject labels; question-level assignments remain reviewable.",
      topicIDForQuestions: null,
      slugAudit: existingSlugStatus(proposedSlug, existing, null),
    });
  });
}

function buildBlockers(audit, testEntries, categoryMappings, examMappings, slugCollisionAudit) {
  const blockers = [];
  const legacyTestsByID = new Map(
    audit.legacy.tests.map((test) => [String(test.legacyTestID), test]),
  );
  const add = (blockerKey, type, severity, details) => {
    blockers.push({ blockerKey, type, severity, ...details });
  };
  const brokenRefs = audit.legacy.brokenReferences?.testExamReferences || [];
  for (const reference of brokenRefs) {
    add(`broken-exam-reference:${reference.testID}`, "broken_exam_reference", "blocking", {
      legacyTestID: reference.testID,
      brokenLegacyExamID: reference.examID,
      requiredResolution: "Identify the correct legacy exam context from source records; do not infer from a nearby ID or title.",
    });
  }

  const invalidAnswers = [];
  const missingQuestions = [];
  const invalidQuestions = [];
  const languageAmbiguousGroups = [];
  const mixedTopicGroups = [];
  const zeroPricePaidTests = [];
  const pyqTestsMissingMetadata = [];
  for (const entry of testEntries) {
    const test = legacyTestsByID.get(String(entry.sourceID));
    if (test.legacyType === "paid" && test.price?.value === 0) {
      zeroPricePaidTests.push({
        legacyTestID: test.legacyTestID,
        title: test.title,
        legacyTestType: test.testType,
        legacyPrice: test.price.value,
      });
    }
    if (test.testType === "previous year" &&
      (!test.pyqMetadata?.metadata || Object.keys(test.pyqMetadata.metadata).length === 0)) {
      pyqTestsMissingMetadata.push({
        legacyTestID: test.legacyTestID,
        title: test.title,
        examID: test.examID,
        availableFields: test.pyqMetadata?.availableFields || [],
      });
    }
    for (const group of entry.subjectGroups) {
      for (const issue of group.invalidAnswerIndexes) {
        invalidAnswers.push({
          legacyTestID: entry.sourceID,
          legacyTestTitle: entry.sourceName,
          legacyEmbeddedSubjectID: group.sourceID,
          legacyEmbeddedSubjectName: group.sourceName,
          issue,
        });
      }
      if (group.missingQuestionIDs.length) {
        missingQuestions.push({
          legacyTestID: entry.sourceID,
          legacyEmbeddedSubjectID: group.sourceID,
          missingQuestionIDs: group.missingQuestionIDs,
        });
      }
      if (group.invalidQuestionIDs.length) {
        invalidQuestions.push({
          legacyTestID: entry.sourceID,
          legacyEmbeddedSubjectID: group.sourceID,
          invalidQuestionIDs: group.invalidQuestionIDs,
        });
      }
      if (group.questionReferences.some((question) => question.suggestedLanguage === null)) {
        languageAmbiguousGroups.push({
          legacyTestID: entry.sourceID,
          legacyEmbeddedSubjectID: group.sourceID,
          questionCount: group.questionCount,
        });
      }
      if (!group.proposedTopicName && entry.classification === "independent_learning") {
        mixedTopicGroups.push({
          legacyTestID: entry.sourceID,
          legacyTestTitle: entry.sourceName,
          legacyEmbeddedSubjectID: group.sourceID,
          legacyEmbeddedSubjectName: group.sourceName,
          questionCount: group.questionCount,
          topicID: null,
        });
      }
    }
  }

  if (invalidAnswers.length) {
    add("invalid-answer-indexes", "invalid_answer_indexes", "blocking", {
      count: invalidAnswers.length,
      affected: invalidAnswers,
      requiredResolution: "Review source answer indexes against the original options; do not guess or repair answers.",
    });
  }
  if (zeroPricePaidTests.length) {
    add("paid-tests-zero-price", "paid_test_with_zero_price", "blocking", {
      count: zeroPricePaidTests.length,
      affected: zeroPricePaidTests,
      requiredResolution: "Verify intended access type and price units; do not invent pricing.",
    });
  }
  if (pyqTestsMissingMetadata.length) {
    add("missing-pyq-metadata", "missing_pyq_year_and_metadata", "blocking", {
      count: pyqTestsMissingMetadata.length,
      affected: pyqTestsMissingMetadata,
      requiredResolution: "Obtain authoritative year and paper metadata before creating V2 pyqDetails.",
    });
  }
  if (missingQuestions.length) {
    add("missing-question-ids", "missing_question_ids", "blocking", {
      affected: missingQuestions,
      requiredResolution: "Resolve missing source question identities before mapping those occurrences.",
    });
  }
  if (invalidQuestions.length) {
    add("invalid-question-ids", "invalid_question_ids", "blocking", {
      affected: invalidQuestions,
      requiredResolution: "Validate malformed source question IDs; do not substitute generated IDs.",
    });
  }
  if (languageAmbiguousGroups.length) {
    add("question-language-review", "ambiguous_question_language", "blocking", {
      affectedQuestionCount: languageAmbiguousGroups.reduce((n, item) => n + item.questionCount, 0),
      affectedSubjectGroupCount: languageAmbiguousGroups.length,
      affectedGroups: languageAmbiguousGroups,
      requiredResolution: "M1 script signals are heuristics, not language labels. Verify language and option equivalence; do not fabricate translations.",
    });
  }
  if (mixedTopicGroups.length) {
    add("mixed-practice-topics", "mixed_or_unverified_practice_topic", "review", {
      count: mixedTopicGroups.length,
      affected: mixedTopicGroups,
      requiredResolution: "Leave topicID null unless individual questions have reliable topic evidence.",
    });
  }

  const historyTests = testEntries.filter((entry) =>
    /modern indian history|आधुनिक भारतीय इतिहास/i.test(entry.sourceCategoryName || "") ||
    entry.subjectGroups.some((group) =>
      group.canonicalSubjectName === "Modern Indian History",
    ),
  );
  if (historyTests.length > 1) {
    add("history-language-tests-not-merged", "bilingual_test_equivalence_unverified", "blocking", {
      affectedTests: historyTests.map((entry) => ({
        legacyTestID: entry.sourceID,
        title: entry.sourceName,
        subjectGroupIDs: entry.subjectGroups.map((group) => group.sourceID),
      })),
      requiredResolution: "Keep English and Hindi History tests separate until question and option equivalence is verified.",
    });
  }

  const invalidSourceSlugs = [
    ...(audit.legacy.slugAudit?.categories?.invalid || []).map((item) => ({
      entity: "category",
      ...item,
    })),
    ...(audit.legacy.slugAudit?.exams?.invalid || []).map((item) => ({
      entity: "exam",
      ...item,
    })),
  ];
  if (invalidSourceSlugs.length) {
    add("legacy-slug-normalization", "invalid_legacy_slugs", "review", {
      count: invalidSourceSlugs.length,
      affected: invalidSourceSlugs,
      requiredResolution: "Review deterministic proposed slugs and any identity collisions before approval.",
    });
  }

  const questionableCategories = categoryMappings.filter(
    (item) => item.action === "manual_review",
  );
  if (questionableCategories.length) {
    add("category-identity-review", "unverified_category_identity", "review", {
      affected: questionableCategories.map((item) => ({
        sourceID: item.sourceID,
        sourceName: item.sourceName,
        proposedTargetID: item.proposedTargetID,
        proposedCanonicalSlug: item.proposedCanonicalSlug,
        sourceTestCount: item.sourceTestCount,
      })),
      requiredResolution: "Review practice-container and questionable legacy categories; do not create government categories from practice labels.",
    });
  }

  const slugCollisions = [
    ...categoryMappings,
    ...examMappings,
  ].filter((item) => item.slugAudit?.status === "potential_slug_collision");
  if (slugCollisionAudit.totalProposedSlugCollisions > 0) {
    add("proposed-slug-collisions", "duplicate_proposed_slug", "blocking", {
      count: slugCollisionAudit.totalProposedSlugCollisions,
      affected: slugCollisionAudit.internalCollisions,
      requiredResolution: "Resolve duplicate normalized slugs within the target uniqueness scope before approving any create action.",
    });
  }
  if (slugCollisions.length) {
    add("existing-slug-collisions", "potential_target_slug_collision", "blocking", {
      affected: slugCollisions.map((item) => ({
        mappingKey: item.mappingKey,
        sourceName: item.sourceName,
        proposedCanonicalSlug: item.proposedCanonicalSlug,
        collisions: item.slugAudit.conflicts,
      })),
      requiredResolution: "Resolve the identity collision; do not create a duplicate category or exam.",
    });
  }

  return {
    excludedData: ["legacy users", "attempts", "result history", "OTP records"],
    blockers,
    summary: {
      blocking: blockers.filter((item) => item.severity === "blocking").length,
      review: blockers.filter((item) => item.severity === "review").length,
      brokenExamReferences: brokenRefs.length,
      invalidAnswerIndexes: invalidAnswers.length,
      paidTestsWithZeroPrice: zeroPricePaidTests.length,
      pyqTestsMissingMetadata: pyqTestsMissingMetadata.length,
      ambiguousLanguageGroups: languageAmbiguousGroups.length,
      mixedOrUnverifiedPracticeGroups: mixedTopicGroups.length,
    },
  };
}

function validateInputs(audit, proposal, expectedCounts) {
  if (audit?.readOnly !== true) {
    throw new Error("Expected an M1 report explicitly marked readOnly: true.");
  }
  if (!audit.legacy || !audit.v2 || !Array.isArray(audit.legacy.tests)) {
    throw new Error("M1 audit report is missing legacy or V2 entity data.");
  }
  if (!Array.isArray(proposal?.mappings)) {
    throw new Error("M1 proposed-mapping report is missing its mappings array.");
  }

  const categories = audit.legacy.categories || [];
  const exams = audit.legacy.exams || [];
  const tests = audit.legacy.tests;
  const groups = tests.flatMap((test) => test.subjects || []);
  const questions = groups.reduce((count, group) => count + Number(group.questionCount || 0), 0);
  const actual = {
    tests: tests.length,
    questions,
    subjectGroups: groups.length,
    categories: categories.length,
    exams: exams.length,
  };
  for (const [key, expected] of Object.entries(expectedCounts)) {
    if (actual[key] !== expected) {
      throw new Error(`M1 ${key} count mismatch: expected ${expected}, found ${actual[key]}.`);
    }
  }

  const testIDs = tests.map((test) => String(test.legacyTestID));
  if (new Set(testIDs).size !== testIDs.length) {
    throw new Error("M1 audit contains duplicate legacy test IDs.");
  }

  const expectedGroupKeys = new Set();
  for (const test of tests) {
    for (const group of test.subjects || []) {
      const key = `${test.legacyTestID}:${group.embeddedSubjectID}`;
      if (expectedGroupKeys.has(key)) {
        throw new Error(`Duplicate legacy embedded subject mapping key: ${key}.`);
      }
      expectedGroupKeys.add(key);
      if (!Array.isArray(group.questionLanguageSignals) ||
        group.questionLanguageSignals.length !== Number(group.questionCount)) {
        throw new Error(`Question references do not cover ${key} in original order.`);
      }
    }
  }

  const proposalKeys = new Set();
  for (const row of proposal.mappings) {
    const key = `${row.legacyTestID}:${row.legacyEmbeddedSubjectID}`;
    if (proposalKeys.has(key)) {
      throw new Error(`Duplicate M1 proposed mapping key: ${key}.`);
    }
    proposalKeys.add(key);
  }
  if (
    proposalKeys.size !== expectedGroupKeys.size ||
    [...expectedGroupKeys].some((key) => !proposalKeys.has(key))
  ) {
    throw new Error("M1 proposed mappings do not cover every legacy embedded subject group.");
  }

  for (const test of tests) {
    for (const group of test.subjects || []) {
      for (const signal of group.questionLanguageSignals) {
        if (!Number.isInteger(signal.questionIndex) || signal.questionIndex < 0) {
          throw new Error(`Invalid question order in ${test.legacyTestID}:${group.embeddedSubjectID}.`);
        }
      }
    }
  }
  return actual;
}

function findInternalSlugCollisions(rows, getSlug, getScope, getIdentity) {
  const grouped = new Map();
  for (const row of rows) {
    const slug = getSlug(row);
    if (!slug) continue;
    const key = `${getScope(row)}\u0000${slug}`;
    const group = grouped.get(key) || new Map();
    group.set(getIdentity(row), row);
    grouped.set(key, group);
  }
  return [...grouped.entries()]
    .filter(([, identities]) => identities.size > 1)
    .map(([key, identities]) => ({
      scopeAndSlug: key.replace("\u0000", ":"),
      mappings: [...identities.values()].map((item) => ({
        mappingKey: item.mappingKey,
        sourceID: item.sourceID || item.sourceTestID || null,
        canonicalName: item.proposedCanonicalName || item.canonicalSubjectName || item.proposedTopicName || null,
        proposedCanonicalSlug: item.proposedCanonicalSlug || item.proposedTopicSlug || null,
      })),
    }));
}

function buildSlugCollisionAudit(categoryMappings, examMappings, subjectMappings, topicMappings, testMappings) {
  const uniqueSubjects = new Map();
  for (const row of subjectMappings) {
    if (!row.proposedCanonicalName || !row.proposedCanonicalSlug) continue;
    uniqueSubjects.set(
      `${row.proposedCanonicalName}:${row.proposedCanonicalSlug}`,
      row,
    );
  }

  const collisionGroups = [
    ...findInternalSlugCollisions(
      categoryMappings,
      (row) => row.proposedCanonicalSlug,
      () => "category",
      (row) => row.sourceID,
    ).map((collision) => ({ entity: "category", ...collision })),
    ...findInternalSlugCollisions(
      examMappings,
      (row) => row.proposedCanonicalSlug,
      (row) => row.proposedCategoryID || row.sourceCategoryID || "unresolved-category",
      (row) => row.sourceID,
    ).map((collision) => ({ entity: "exam", ...collision })),
    ...findInternalSlugCollisions(
      [...uniqueSubjects.values()],
      (row) => row.proposedCanonicalSlug,
      () => "subject",
      (row) => row.proposedCanonicalName,
    ).map((collision) => ({ entity: "subject", ...collision })),
    ...findInternalSlugCollisions(
      topicMappings,
      (row) => row.proposedCanonicalSlug,
      (row) => row.canonicalSubjectName,
      (row) => row.proposedTopicName,
    ).map((collision) => ({ entity: "topic", ...collision })),
    ...findInternalSlugCollisions(
      testMappings,
      (row) => row.proposedCanonicalSlug,
      () => "test",
      (row) => row.sourceID,
    ).map((collision) => ({ entity: "test", ...collision })),
  ];

  const existingTargetSlugCollisions = [
    ...categoryMappings,
    ...examMappings,
    ...subjectMappings,
    ...topicMappings,
    ...testMappings,
  ]
    .filter((row) => row.slugAudit?.status === "potential_slug_collision")
    .map((row) => ({
      mappingKey: row.mappingKey,
      sourceName: row.sourceName || row.proposedTopicName || null,
      proposedCanonicalSlug: row.proposedCanonicalSlug || null,
      conflicts: row.slugAudit.conflicts,
    }));

  return {
    uniquenessScopes: {
      category: "global",
      exam: "proposed parent category",
      subject: "global",
      topic: "canonical subject",
      test: "conservative global proposal check",
    },
    totalProposedSlugCollisions: collisionGroups.length,
    internalCollisions: collisionGroups,
    existingTargetSlugCollisionCount: existingTargetSlugCollisions.length,
    existingTargetSlugCollisions,
  };
}

function buildSummaryMarkdown(audit, result) {
  const { counts, categoryMappings, examMappings, subjectMappings, topicMappings, testMappings, blockers, slugCollisionAudit } = result;
  const classificationCounts = testMappings.reduce((summary, item) => {
    summary[item.classification] = (summary[item.classification] || 0) + 1;
    return summary;
  }, {});
  const lines = [
    "# Phase M2 Mapping Review",
    "",
    `- Source: \`${audit.sourceDatabase}\` (local M1 report only)`,
    `- Target: \`${audit.targetDatabase}\` (local M1 report only)`,
    "- Database connections and writes: none",
    "- Mapping approval: all entries are `approved: false`",
    "",
    "## Coverage",
    "",
    "| Entity | Proposed rows |",
    "| --- | ---: |",
    `| Legacy categories | ${categoryMappings.length} |`,
    `| Legacy exams | ${examMappings.length} |`,
    `| Embedded subject groups | ${subjectMappings.length} |`,
    `| Canonical topic proposals | ${topicMappings.length} |`,
    `| Legacy tests | ${testMappings.length} |`,
    `| Embedded question occurrences preserved | ${counts.questions} |`,
    `| Duplicate proposed slug groups | ${slugCollisionAudit.totalProposedSlugCollisions} |`,
    "",
    "## Test classification",
    "",
    "| Classification | Tests |",
    "| --- | ---: |",
    ...Object.entries(classificationCounts).sort(([a], [b]) => a.localeCompare(b))
      .map(([name, count]) => `| ${name} | ${count} |`),
    "",
    "Classification follows the reviewed exam/category context. Data Structures and Operating System tests remain independent practice even when their legacy `test_type` is `mock`. SSC MTS and Railway Group-D remain government-exam candidates even when the legacy type is `practice`. Two broken exam references remain manual review.",
    "",
    "## Existing V2 identities",
    "",
    "- SSC category and SSC CGL exam are reuse candidates based on name/slug and parent-category identity; both remain unapproved.",
    "- INDIAN RAILWAY versus existing Railway is a potential equivalence only; no merge is approved.",
    "- Existing Computer Subject and its DBMS/SQL Topics are preserved and are not rewritten or repurposed.",
    "- Existing ExamPatterns are not reused; full compatibility is not established.",
    "",
    "## Blocking and review items",
    "",
    `- Blocking groups: ${blockers.summary.blocking}`,
    `- Review groups: ${blockers.summary.review}`,
    `- Broken exam references: ${blockers.summary.brokenExamReferences}`,
    `- Invalid answer indexes: ${blockers.summary.invalidAnswerIndexes}`,
    `- Paid tests with zero price: ${blockers.summary.paidTestsWithZeroPrice}`,
    `- PYQ tests missing year/metadata: ${blockers.summary.pyqTestsMissingMetadata}`,
    `- Subject groups with unverified language: ${blockers.summary.ambiguousLanguageGroups}`,
    `- Mixed/unverified practice topic groups left with null topic: ${blockers.summary.mixedOrUnverifiedPracticeGroups}`,
    "",
    ...blockers.blockers.map((item) =>
      `### ${item.type}\n\n${item.requiredResolution || "Review before approval."}\n`,
    ),
    "## Preservation and exclusions",
    "",
    "- Legacy test IDs, embedded subject IDs, question IDs, test order, subject order, and question order are preserved in `test-mapping.json`.",
    "- Image presence and missing-explanation counts are carried as source audit metadata; image references are not rewritten.",
    "- Government-exam `topicID` suggestions remain null. Practice topic proposals are group-level candidates only; question-level classification requires review.",
    "- English and Hindi Modern Indian History tests remain separate pending question/option equivalence review.",
    "- Users, attempts, result history, and OTP records are excluded from these mappings.",
    "- No target IDs are generated for proposed new records.",
    "",
    "## Review workflow",
    "",
    "Review source and target identity, canonical names/slugs, language, pricing, answer-index and PYQ blockers. Update approval fields only through a separately approved workflow. This Phase M2 generator does not connect to MongoDB, create records, or perform a migration.",
    "",
  ];
  return lines.join("\n");
}

export function buildMigrationMapping(audit, proposal, options = {}) {
  const expectedCounts = options.expectedCounts || EXPECTED_COUNTS;
  const counts = validateInputs(audit, proposal, expectedCounts);
  const categories = byId(audit.legacy.categories);
  const exams = byId(audit.legacy.exams);
  const brokenTestIDs = new Set(
    (audit.legacy.brokenReferences?.testExamReferences || []).map((item) => String(item.testID)),
  );
  const invalidAnswerTestIDs = new Set(
    audit.legacy.tests
      .filter((test) => test.subjects.some((subject) => (subject.invalidAnswerIndexes || []).length))
      .map((test) => String(test.legacyTestID)),
  );
  const zeroPriceTestIDs = new Set(
    audit.legacy.tests
      .filter((test) => test.legacyType === "paid" && test.price?.value === 0)
      .map((test) => String(test.legacyTestID)),
  );
  const pyqMetadataMissingIDs = new Set(
    audit.legacy.tests
      .filter((test) => test.testType === "previous year" &&
        (!test.pyqMetadata?.metadata || Object.keys(test.pyqMetadata.metadata).length === 0))
      .map((test) => String(test.legacyTestID)),
  );
  const existingTestByLegacyID = new Map(
    (audit.v2.tests || [])
      .filter((test) => test.legacyTestID)
      .map((test) => [String(test.legacyTestID), test]),
  );
  const proposalByGroup = new Map(
    proposal.mappings.map((row) => [
      `${row.legacyTestID}:${row.legacyEmbeddedSubjectID}`,
      row,
    ]),
  );

  const categoryMappings = buildCategoryMappings(audit);
  const categoryMappingByID = new Map(
    categoryMappings.map((item) => [String(item.sourceID), item]),
  );
  const examMappings = buildExamMappings(audit);
  const testMappings = audit.legacy.tests.map((test, testOrder) => {
    const context = contextForTest(test, exams, categories);
    const classification = classifyTest(test, context, brokenTestIDs);
    const subjectGroups = test.subjects.map((subject, subjectOrder) => {
      const legacySuggestion = proposalByGroup.get(
        `${test.legacyTestID}:${subject.embeddedSubjectID}`,
      );
      const mapping = mapEmbeddedSubject(test, subject, classification);
      return {
        sourceID: subject.embeddedSubjectID,
        sourceName: subject.name,
        sourceOrder: subjectOrder,
        questionCount: subject.questionCount,
        ...mapping,
        questionReferences: subject.questionLanguageSignals.map((signal) =>
          questionReference(test, subject, signal),
        ),
        missingQuestionIDs: subject.missingQuestionIDs || [],
        invalidQuestionIDs: subject.invalidQuestionIDs || [],
        invalidAnswerIndexes: subject.invalidAnswerIndexes || [],
        invalidOptions: subject.invalidOptions || [],
        missingExplanationCount: subject.missingExplanationCount || 0,
        questionsContainingImages: subject.questionsContainingImages || 0,
        m1SuggestedMapping: legacySuggestion ? {
          classification: legacySuggestion.classification,
          suggestedTestType: legacySuggestion.suggestedTestType,
          suggestedSubject: legacySuggestion.suggestedSubject,
          suggestedTopic: legacySuggestion.suggestedTopic,
          mappingReason: legacySuggestion.mappingReason,
        } : null,
      };
    });
    const existingTest = existingTestByLegacyID.get(String(test.legacyTestID));
    const sourceTypeConflict =
      classification.classification === "independent_learning" &&
      mapLegacyTestType(test.testType) !== "practice";
    const requiresManualReview =
      classification.classification === "manual_review" ||
      (classification.classification === "government_exam" && !classification.suggestedTestType) ||
      invalidAnswerTestIDs.has(String(test.legacyTestID)) ||
      zeroPriceTestIDs.has(String(test.legacyTestID)) ||
      pyqMetadataMissingIDs.has(String(test.legacyTestID)) ||
      subjectGroups.some((group) => group.action === "manual_review");
    const categoryMapping = context.category
      ? categoryMappingByID.get(String(context.category.id))
      : null;
    const examMapping = context.exam
      ? examMappings.find((item) => String(item.sourceID) === String(context.exam.id))
      : null;
    const legacyType = mapLegacyTestType(test.testType);
    const legacyAccessType = normalizedLabel(test.legacyType);
    const accessType = ["paid", "free"].includes(legacyAccessType)
      ? legacyAccessType
      : null;
    const slug = slugForTest(test.title, test.legacyTestID);
    const suggestedTopics = new Set(
      subjectGroups.map((group) => group.proposedTopicName).filter(Boolean),
    );
    const suggestedTopicName =
      classification.practiceSubject &&
      subjectGroups.length > 0 &&
      subjectGroups.every((group) => group.proposedTopicName) &&
      suggestedTopics.size === 1
        ? [...suggestedTopics][0]
        : null;
    const testEntry = mappingEntry({
      mappingKey: `test:${test.legacyTestID}`,
      sourceID: test.legacyTestID,
      sourceName: test.title,
      sourceOrder: testOrder,
      sourceTestType: test.testType,
      sourceLegacyType: test.legacyType,
      sourceStatus: test.status,
      sourceCategoryID: context.category?.id || null,
      sourceCategoryName: context.category?.name || null,
      sourceExamID: test.examID,
      sourceExamName: context.exam?.name || null,
      sourceDuration: test.duration,
      proposedDurationSeconds: null,
      durationConversionStatus: test.duration?.value == null ? "missing" : "manual_review_unit",
      sourcePrice: test.price,
      proposedPricePaise: null,
      priceConversionStatus: test.price?.value == null ? "missing" : "manual_review_unit",
      proposedAccessType: accessType,
      proposedTargetID: existingTest?.testID || null,
      proposedCanonicalName: test.title,
      proposedCanonicalSlug: slug,
      classification: classification.classification,
      suggestedTestType: classification.suggestedTestType,
      suggestedSubjectName: classification.practiceSubject || null,
      suggestedTopicName,
      proposedCategoryID: categoryMapping?.proposedTargetID || null,
      proposedExamID: examMapping?.proposedTargetID || null,
      proposedPatternID: null,
      proposedPatternVersion: null,
      languageSignals: subjectGroups.flatMap((group) =>
        group.questionReferences.map((question) => ({
          legacyEmbeddedSubjectID: group.sourceID,
          legacyQuestionID: question.legacyQuestionID,
          questionIndex: question.questionIndex,
          declaredLanguages: question.declaredLanguages,
          latinScriptPresent: question.latinScriptPresent,
          devanagariScriptPresent: question.devanagariScriptPresent,
          proposedLanguage: null,
          reviewRequired: true,
        })),
      ),
      availableLanguages: null,
      defaultLanguage: null,
      pyqMetadata: test.pyqMetadata,
      questionCount: test.questionCount,
      subjectGroups,
      mappingReason: [
        classification.reason,
        sourceTypeConflict ? "Legacy type conflicts with the resolved practice context; V2 practice is proposed from context." : null,
        requiresManualReview ? "One or more identity or data-quality blockers require manual resolution." : null,
      ].filter(Boolean).join(" "),
      action: existingTest
        ? "manual_review"
        : requiresManualReview
          ? "manual_review"
          : "create",
      slugAudit: existingSlugStatus(slug, audit.v2.tests || [], existingTest?.testID),
    });
    return testEntry;
  });

  const subjectMappings = buildSubjectMappings(testMappings, audit.v2.subjects || []);
  const topicMappings = buildTopicMappings(subjectMappings, audit.v2.topics || []);
  const slugCollisionAudit = buildSlugCollisionAudit(
    categoryMappings,
    examMappings,
    subjectMappings,
    topicMappings,
    testMappings,
  );
  const blockers = buildBlockers(
    audit,
    testMappings,
    categoryMappings,
    examMappings,
    slugCollisionAudit,
  );

  const classified = testMappings.reduce((result, item) => {
    result[item.classification] = (result[item.classification] || 0) + 1;
    return result;
  }, {});
  const isProductionReport = Object.entries(EXPECTED_COUNTS).every(
    ([key, value]) => expectedCounts[key] === value,
  );
  if (isProductionReport && (
    classified.independent_learning !== 40 ||
    classified.government_exam !== 14 ||
    classified.manual_review !== 2
  )) {
    throw new Error(
      `Classification rules produced unexpected totals: ${JSON.stringify(classified)}.`,
    );
  }

  return {
    counts,
    categoryMappings,
    examMappings,
    subjectMappings,
    topicMappings,
    testMappings,
    blockers,
    slugCollisionAudit,
    reviewMarkdown: buildSummaryMarkdown(audit, {
      counts,
      categoryMappings,
      examMappings,
      subjectMappings,
      topicMappings,
      testMappings,
      blockers,
      slugCollisionAudit,
    }),
  };
}

export function outputDocuments(audit, result) {
  const metadata = {
    generatedFrom: [
      "migration/reports/legacy-audit.json",
      "migration/reports/proposed-mapping.json",
    ],
    generatedAt: audit.generatedAt,
    sourceDatabase: audit.sourceDatabase,
    targetDatabase: audit.targetDatabase,
    databaseConnected: false,
    databaseWritesPerformed: false,
    approved: false,
    slugCollisionAudit: result.slugCollisionAudit,
  };
  return {
    "category-mapping.json": {
      ...metadata,
      mappings: result.categoryMappings,
      existingV2Candidates: audit.v2.categories,
    },
    "exam-mapping.json": {
      ...metadata,
      mappings: result.examMappings,
      existingV2Candidates: audit.v2.exams,
      note: "ExamPatterns are intentionally not mapped or reused in Phase M2.",
    },
    "subject-mapping.json": {
      ...metadata,
      mappings: result.subjectMappings,
      existingV2Candidates: audit.v2.subjects,
    },
    "topic-mapping.json": {
      ...metadata,
      mappings: result.topicMappings,
      existingV2Candidates: audit.v2.topics,
    },
    "test-mapping.json": {
      ...metadata,
      mappings: result.testMappings,
      existingV2Candidates: audit.v2.tests,
    },
    "migration-blockers.json": {
      ...metadata,
      ...result.blockers,
    },
    "mapping-review.md": result.reviewMarkdown,
  };
}

export { EXPECTED_COUNTS };
