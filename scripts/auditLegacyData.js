import mongoose from "mongoose";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  findMissingAndDuplicateSlugs,
  getAuditErrorInfo,
  getIdString,
  inspectLegacyTest,
  isValidObjectId,
  normalizeIdentity,
  proposeTestMappings,
} from "./lib/auditLegacyDataHelpers.js";

const SOURCE_DB_NAME = "TestProUpdate";
const TARGET_DB_NAME = "testpro_v2_dev";
const AUDIT_URI_ENV = "AUDIT_MONGO_URI";
const BATCH_SIZE = 250;
const REPORT_DIRECTORY = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "migration",
  "reports",
);

class AuditFailure extends Error {
  constructor({ phase, database, operation, collection, code, cause }) {
    super("Read-only audit failed");
    this.name = "AuditFailure";
    this.phase = phase;
    this.database = database;
    this.operation = operation;
    this.collection = collection;
    this.code = code;
    this.cause = cause;
  }
}

const runReadOperation = async (
  connection,
  collectionName,
  operation,
  callback,
) => {
  try {
    return await callback();
  } catch (cause) {
    if (cause instanceof AuditFailure) throw cause;
    throw new AuditFailure({
      phase: "database_operation",
      database: connection.name,
      operation,
      collection: collectionName,
      cause,
    });
  }
};

const SOURCE_COLLECTIONS = {
  categories: "categories",
  exams: "exams",
  tests: "tests",
  users: "usermodels",
  attempts: "attempts",
};

const TARGET_COLLECTIONS = {
  categories: "categories",
  exams: "exams",
  subjects: "subjects",
  topics: "topics",
  examPatterns: "exam_patterns",
  questions: "questions_v2",
  tests: "tests_v2",
};

const readAll = async (connection, collectionName, projection) => {
  return runReadOperation(connection, collectionName, "find", async () => {
    const records = [];
    const cursor = connection
      .collection(collectionName)
      .find({}, { projection, batchSize: BATCH_SIZE });

    for await (const record of cursor) records.push(record);
    return records;
  });
};

const toEntity = (record) => ({
  id: getIdString(record?._id),
  name: typeof record?.name === "string" ? record.name : null,
  slug: typeof record?.slug === "string" ? record.slug : null,
});

const collectLegacyQuestionKeys = (test, keys) => {
  const testID = getIdString(test._id);
  for (const subject of Array.isArray(test.subjects) ? test.subjects : []) {
    const subjectID = getIdString(subject?._id);
    for (const question of Array.isArray(subject?.questions) ? subject.questions : []) {
      const questionID = getIdString(question?._id);
      if ([testID, subjectID, questionID].every(isValidObjectId)) {
        keys.add(`${testID}:${subjectID}:${questionID}`.toLowerCase());
      }
    }
  }
};

const groupTests = (tests, exams, categories) => {
  const examByID = new Map(
    exams.map((exam) => [getIdString(exam._id), exam]),
  );
  const categoryByID = new Map(
    categories.map((category) => [getIdString(category._id), category]),
  );
  const examGroups = new Map();
  const categoryGroups = new Map();
  let noExamReferenceCount = 0;
  let brokenExamReferenceCount = 0;

  for (const test of tests) {
    const examID = getIdString(test.examID);
    if (!examID) {
      noExamReferenceCount += 1;
      continue;
    }
    const exam = examByID.get(examID);
    if (!exam) {
      brokenExamReferenceCount += 1;
      continue;
    }
    if (!examGroups.has(examID)) {
      examGroups.set(examID, {
        examID,
        examName: exam.name ?? null,
        categoryID: getIdString(exam.categoryID),
        categoryName:
          categoryByID.get(getIdString(exam.categoryID))?.name ?? null,
        testCount: 0,
        testIDs: [],
      });
    }
    const examGroup = examGroups.get(examID);
    examGroup.testCount += 1;
    examGroup.testIDs.push(getIdString(test._id));

    const categoryID = getIdString(exam.categoryID);
    if (!categoryID) continue;
    if (!categoryGroups.has(categoryID)) {
      categoryGroups.set(categoryID, {
        categoryID,
        categoryName: categoryByID.get(categoryID)?.name ?? null,
        testCount: 0,
        testIDs: [],
      });
    }
    const categoryGroup = categoryGroups.get(categoryID);
    categoryGroup.testCount += 1;
    categoryGroup.testIDs.push(getIdString(test._id));
  }

  return {
    byExam: [...examGroups.values()].sort((a, b) =>
      String(a.examName).localeCompare(String(b.examName)),
    ),
    byCategory: [...categoryGroups.values()].sort((a, b) =>
      String(a.categoryName).localeCompare(String(b.categoryName)),
    ),
    noExamReferenceCount,
    brokenExamReferenceCount,
  };

};

const findIdentityCollisions = (sourceRecords, targetRecords) => {
  const collisions = [];
  const targetByID = new Map(
    targetRecords.map((record) => [getIdString(record._id), record]),
  );
  const targetBySlug = new Map();
  const targetByName = new Map();

  for (const record of targetRecords) {
    const slug = normalizeIdentity(record.slug);
    const name = normalizeIdentity(record.name);
    if (slug) {
      if (!targetBySlug.has(slug)) targetBySlug.set(slug, []);
      targetBySlug.get(slug).push(record);
    }
    if (name) {
      if (!targetByName.has(name)) targetByName.set(name, []);
      targetByName.get(name).push(record);
    }
  }

  for (const source of sourceRecords) {
    const id = getIdString(source._id);
    const slug = normalizeIdentity(source.slug);
    const name = normalizeIdentity(source.name);
    const matches = [];
    const idMatch = targetByID.get(id);
    if (idMatch) {
      matches.push({ reason: "same_id", target: toEntity(idMatch) });
    }
    for (const target of targetBySlug.get(slug) ?? []) {
      if (!matches.some((match) => match.target.id === getIdString(target._id))) {
        matches.push({ reason: "same_slug", target: toEntity(target) });
      }
    }
    for (const target of targetByName.get(name) ?? []) {
      if (!matches.some((match) => match.target.id === getIdString(target._id))) {
        matches.push({ reason: "same_normalized_name", target: toEntity(target) });
      }
    }
    if (matches.length > 0) {
      collisions.push({ source: toEntity(source), matches });
    }
  }
  return collisions;
};

const duplicateLegacyTestIDs = (targetTests) => {
  const groups = new Map();
  for (const test of targetTests) {
    const legacyID = getIdString(test.legacyTestID);
    if (!legacyID) continue;
    if (!groups.has(legacyID)) groups.set(legacyID, []);
    groups.get(legacyID).push(getIdString(test._id));
  }
  return [...groups.entries()]
    .filter(([, testIDs]) => testIDs.length > 1)
    .map(([legacyTestID, testIDs]) => ({ legacyTestID, testIDs }));
};

const toLegacyQuestionKey = (testID, subjectID, questionID) =>
  [testID, subjectID, questionID].every(Boolean)
    ? `${testID}:${subjectID}:${questionID}`.toLowerCase()
    : null;

const auditLegacyReferences = (legacyKeys, targetQuestions) => {
  const linked = [];
  const malformed = [];
  const duplicateGroups = new Map();

  for (const question of targetQuestions) {
    const reference = question.legacyReference;
    if (reference === undefined || reference === null) continue;
    const testID = getIdString(reference.testID);
    const subjectID = getIdString(reference.subjectID);
    const questionID = getIdString(reference.questionID);
    const key = toLegacyQuestionKey(testID, subjectID, questionID);
    const targetQuestionID = getIdString(question._id);
    if (!key || ![testID, subjectID, questionID].every(isValidObjectId)) {
      malformed.push({
        targetQuestionID,
        legacyReference: { testID, subjectID, questionID },
      });
      continue;
    }
    if (!duplicateGroups.has(key)) duplicateGroups.set(key, []);
    duplicateGroups.get(key).push(targetQuestionID);
    linked.push({
      targetQuestionID,
      legacyReference: { testID, subjectID, questionID },
      matchesSourceQuestion: legacyKeys.has(key),
    });
  }

  return {
    count: linked.length + malformed.length,
    validCount: linked.length,
    values: linked,
    malformedCount: malformed.length,
    malformed,
    duplicateValues: [...duplicateGroups.entries()]
      .filter(([, questionIDs]) => questionIDs.length > 1)
      .map(([key, questionIDs]) => ({ legacyReferenceKey: key, questionIDs })),
  };
};

const findMappingNameCollisions = (mappings, subjects, topics) => {
  const matchByName = (name, records) => {
    const normalized = normalizeIdentity(name);
    if (!normalized) return [];
    return records
      .filter(
        (record) =>
          normalizeIdentity(record.name) === normalized ||
          normalizeIdentity(record.slug).replace(/-/g, " ") === normalized,
      )
      .map(toEntity);
  };

  return mappings
    .map((mapping) => ({
      legacyTestID: mapping.legacyTestID,
      legacyEmbeddedSubjectID: mapping.legacyEmbeddedSubjectID,
      suggestedSubject: mapping.suggestedSubject,
      suggestedTopic: mapping.suggestedTopic,
      existingSubjectMatches: matchByName(mapping.suggestedSubject, subjects),
      existingTopicMatches: matchByName(mapping.suggestedTopic, topics),
    }))
    .filter(
      (item) =>
        item.existingSubjectMatches.length > 0 ||
        item.existingTopicMatches.length > 0,
    );
};

export const buildLegacyAudit = async (connection) => {
  const [categories, exams] = await Promise.all([
    readAll(connection, SOURCE_COLLECTIONS.categories, {
      _id: 1,
      name: 1,
      slug: 1,
      categoryDetails: 1,
      status: 1,
    }),
    readAll(connection, SOURCE_COLLECTIONS.exams, {
      _id: 1,
      name: 1,
      slug: 1,
      categoryID: 1,
      status: 1,
    }),
  ]);
  const examByID = new Map(exams.map((exam) => [getIdString(exam._id), exam]));
  const categoryIDs = new Set(categories.map((category) => getIdString(category._id)));
  const examIDs = new Set(exams.map((exam) => getIdString(exam._id)));
  const testIDs = new Set();
  const testAudits = [];
  const testRows = [];
  const mappings = [];
  const legacyQuestionKeys = new Set();
  const testTypesSet = new Set();
  const testExamReferences = [];
  await runReadOperation(
    connection,
    SOURCE_COLLECTIONS.tests,
    "find",
    async () => {
      const testCursor = connection.collection(SOURCE_COLLECTIONS.tests).find(
        {},
        {
          projection: {
            _id: 1,
            examID: 1,
            title: 1,
            test_type: 1,
            type: 1,
            duration: 1,
            price: 1,
            status: 1,
            pyqDetails: 1,
            year: 1,
            examYear: 1,
            examDate: 1,
            shift: 1,
            stage: 1,
            paper: 1,
            sourceReference: 1,
            "subjects._id": 1,
            "subjects.name": 1,
            "subjects.questions._id": 1,
            "subjects.questions.question": 1,
            "subjects.questions.options": 1,
            "subjects.questions.answer": 1,
            "subjects.questions.details": 1,
            "subjects.questions.image": 1,
            "subjects.questions.isImage": 1,
            "subjects.questions.language": 1,
            "subjects.questions.languages": 1,
          },
          batchSize: BATCH_SIZE,
        },
      );
      for await (const test of testCursor) {
        const testID = getIdString(test._id);
        testIDs.add(testID);
        testAudits.push(inspectLegacyTest(test));
        testRows.push({ _id: test._id, examID: test.examID });
        collectLegacyQuestionKeys(test, legacyQuestionKeys);
        testTypesSet.add(
          typeof test.test_type === "string"
            ? test.test_type
            : `[non-string:${test.test_type === null ? "null" : typeof test.test_type}]`,
        );
        mappings.push(
          ...proposeTestMappings(test, {
            name: examByID.get(getIdString(test.examID))?.name ?? null,
          }),
        );
        if (test.examID && !examIDs.has(getIdString(test.examID))) {
          testExamReferences.push({
            testID,
            examID: getIdString(test.examID),
          });
        }
      }
    },
  );
  const brokenExamCategoryReferences = exams
    .filter((exam) => !categoryIDs.has(getIdString(exam.categoryID)))
    .map((exam) => ({
      examID: getIdString(exam._id),
      categoryID: getIdString(exam.categoryID),
    }));
  const testTypes = [...testTypesSet].sort((a, b) =>
    String(a).localeCompare(String(b)),
  );
  const slugAudit = {
    categories: findMissingAndDuplicateSlugs(categories),
    exams: findMissingAndDuplicateSlugs(exams),
  };

  let usersCount = 0;
  let attemptsCount = 0;
  let brokenAttemptUserReferences = 0;
  let brokenAttemptTestReferences = 0;
  const userCollection = connection.collection(SOURCE_COLLECTIONS.users);
  const attemptCollection = connection.collection(SOURCE_COLLECTIONS.attempts);
  [usersCount, attemptsCount] = await Promise.all([
    runReadOperation(
      connection,
      SOURCE_COLLECTIONS.users,
      "countDocuments",
      () => userCollection.countDocuments({}),
    ),
    runReadOperation(
      connection,
      SOURCE_COLLECTIONS.attempts,
      "countDocuments",
      () => attemptCollection.countDocuments({}),
    ),
  ]);
  const userIDs = new Set();
  await runReadOperation(
    connection,
    SOURCE_COLLECTIONS.users,
    "find",
    async () => {
      const userCursor = userCollection.find(
        {},
        { projection: { _id: 1 }, batchSize: BATCH_SIZE },
      );
      for await (const user of userCursor) userIDs.add(getIdString(user._id));
    },
  );
  await runReadOperation(
    connection,
    SOURCE_COLLECTIONS.attempts,
    "find",
    async () => {
      const attemptCursorWithUserCheck = attemptCollection.find(
        {},
        { projection: { userId: 1, testID: 1 }, batchSize: BATCH_SIZE },
      );
      for await (const attempt of attemptCursorWithUserCheck) {
        if (!userIDs.has(getIdString(attempt.userId))) {
          brokenAttemptUserReferences += 1;
        }
        if (!attempt.testID || !testIDs.has(getIdString(attempt.testID))) {
          brokenAttemptTestReferences += 1;
        }
      }
    },
  );

  return {
    counts: {
      categories: categories.length,
      exams: exams.length,
      tests: testAudits.length,
      users: usersCount,
      attempts: attemptsCount,
    },
    categories: categories.map(toEntity),
    exams: exams.map((exam) => ({
      ...toEntity(exam),
      categoryID: getIdString(exam.categoryID),
    })),
    tests: testAudits,
    testTypes,
    testsGroupedBy: groupTests(testRows, exams, categories),
    slugAudit,
    brokenReferences: {
      examCategoryReferences: brokenExamCategoryReferences,
      testExamReferences,
      brokenExamReferenceCount: testExamReferences.length,
      attemptsWithMissingUserReference: brokenAttemptUserReferences,
      attemptsWithMissingTestReference: brokenAttemptTestReferences,
    },
    classificationProposals: mappings,
    _legacyQuestionKeys: legacyQuestionKeys,
  };
};

export const buildV2Audit = async (connection, legacyAudit) => {
  const [
    categories,
    exams,
    subjects,
    topics,
    examPatterns,
    questions,
    tests,
  ] = await Promise.all([
    readAll(connection, TARGET_COLLECTIONS.categories, {
      _id: 1,
      name: 1,
      slug: 1,
    }),
    readAll(connection, TARGET_COLLECTIONS.exams, {
      _id: 1,
      name: 1,
      slug: 1,
      categoryID: 1,
    }),
    readAll(connection, TARGET_COLLECTIONS.subjects, {
      _id: 1,
      name: 1,
      slug: 1,
      status: 1,
    }),
    readAll(connection, TARGET_COLLECTIONS.topics, {
      _id: 1,
      subjectID: 1,
      name: 1,
      slug: 1,
      status: 1,
    }),
    readAll(connection, TARGET_COLLECTIONS.examPatterns, {
      _id: 1,
      examID: 1,
      name: 1,
      slug: 1,
      version: 1,
      status: 1,
    }),
    readAll(connection, TARGET_COLLECTIONS.questions, {
      _id: 1,
      subjectID: 1,
      topicID: 1,
      availableLanguages: 1,
      legacyReference: 1,
    }),
    readAll(connection, TARGET_COLLECTIONS.tests, {
      _id: 1,
      title: 1,
      slug: 1,
      examID: 1,
      patternID: 1,
      subjectID: 1,
      topicID: 1,
      legacyTestID: 1,
    }),
  ]);
  const mappings = legacyAudit.classificationProposals;
  const legacyQuestionReferences = auditLegacyReferences(
    legacyAudit._legacyQuestionKeys,
    questions,
  );
  const legacyTestsByID = new Set(
    legacyAudit.tests.map((test) => test.legacyTestID).filter(Boolean),
  );
  const v2TestIDs = new Set(tests.map((test) => getIdString(test._id)));
  const v2LegacyTestIDs = tests
    .filter((test) => getIdString(test.legacyTestID))
    .map((test) => ({
      testID: getIdString(test._id),
      legacyTestID: getIdString(test.legacyTestID),
      matchesSourceTest: legacyTestsByID.has(getIdString(test.legacyTestID)),
    }));
  const legacyTestIDSet = new Set(
    v2LegacyTestIDs.map((record) => record.legacyTestID),
  );
  const sourceTestIDCollisions = legacyAudit.tests
    .filter((test) => v2TestIDs.has(test.legacyTestID))
    .map((test) => ({
      legacyTestID: test.legacyTestID,
      collisionV2TestID: test.legacyTestID,
    }));
  const sourceLegacyTestIDCollisions = legacyAudit.tests
    .filter((test) => legacyTestIDSet.has(test.legacyTestID))
    .map((test) => ({
      legacyTestID: test.legacyTestID,
      existingV2TestID: v2LegacyTestIDs.find(
        (record) => record.legacyTestID === test.legacyTestID,
      )?.testID,
    }));
  return {
    counts: {
      categories: categories.length,
      exams: exams.length,
      subjects: subjects.length,
      topics: topics.length,
      examPatterns: examPatterns.length,
      questions: questions.length,
      tests: tests.length,
    },
    categories: categories.map(toEntity),
    exams: exams.map((exam) => ({
      ...toEntity(exam),
      categoryID: getIdString(exam.categoryID),
    })),
    subjects: subjects.map(toEntity),
    topics: topics.map((topic) => ({
      ...toEntity(topic),
      subjectID: getIdString(topic.subjectID),
    })),
    examPatterns: examPatterns.map((pattern) => ({
      id: getIdString(pattern._id),
      examID: getIdString(pattern.examID),
      name: pattern.name ?? null,
      slug: pattern.slug ?? null,
      version: pattern.version ?? null,
      status: pattern.status ?? null,
    })),
    questions: questions.map((question) => ({
      questionID: getIdString(question._id),
      subjectID: getIdString(question.subjectID),
      topicID: getIdString(question.topicID),
      availableLanguages: Array.isArray(question.availableLanguages)
        ? question.availableLanguages
        : [],
    })),
    tests: tests.map((test) => ({
      testID: getIdString(test._id),
      title: test.title ?? null,
      slug: test.slug ?? null,
      legacyTestID: getIdString(test.legacyTestID),
      examID: getIdString(test.examID),
      patternID: getIdString(test.patternID),
      subjectID: getIdString(test.subjectID),
      topicID: getIdString(test.topicID),
    })),
    legacyReference: legacyQuestionReferences,
    legacyTestID: {
      count: v2LegacyTestIDs.length,
      values: v2LegacyTestIDs,
      duplicateValues: duplicateLegacyTestIDs(tests),
    },
    potentialCollisions: {
      categories: findIdentityCollisions(
        legacyAudit.categories,
        categories,
      ),
      exams: findIdentityCollisions(legacyAudit.exams, exams),
      testIDs: sourceTestIDCollisions,
      legacyTestIDs: sourceLegacyTestIDCollisions,
      subjectNames: findMappingNameCollisions(mappings, subjects, []),
      topicNames: findMappingNameCollisions(mappings, [], topics),
      legacyQuestionReferences: legacyQuestionReferences.values.filter(
        (reference) => reference.matchesSourceQuestion,
      ),
      duplicateSourceQuestionTriplets:
        legacyQuestionReferences.duplicateValues,
      targetSlugAudit: {
        categories: findMissingAndDuplicateSlugs(categories),
        exams: findMissingAndDuplicateSlugs(exams),
        subjects: findMissingAndDuplicateSlugs(subjects),
        topics: findMissingAndDuplicateSlugs(topics),
        tests: findMissingAndDuplicateSlugs(tests),
      },
    },
  };
};

const createSummaryMarkdown = (legacy, v2, mappingCount, generatedAt) => {
  const collisionCount = Object.values(v2.potentialCollisions)
    .filter(Array.isArray)
    .reduce((count, items) => count + items.length, 0) +
    Object.values(v2.potentialCollisions.targetSlugAudit)
      .reduce((count, audit) => count + audit.duplicates.length, 0);
  const invalidQuestionIDCount = legacy.tests.reduce(
    (total, test) =>
      total +
      test.subjects.reduce(
        (subjectTotal, subject) =>
          subjectTotal +
          subject.missingQuestionIDs.length +
          subject.invalidQuestionIDs.length,
        0,
      ),
    0,
  );
  const invalidAnswerCount = legacy.tests.reduce(
    (total, test) =>
      total +
      test.subjects.reduce(
        (subjectTotal, subject) =>
          subjectTotal + subject.invalidAnswerIndexes.length,
        0,
      ),
    0,
  );
  const lines = [
    "# Legacy Data Audit Summary",
    "",
    `Generated: ${generatedAt}`,
    "",
    "> Read-only audit. No source or target database records were modified. User records were counted only; no personal fields or password hashes are included.",
    "",
    "## Legacy database: TestProUpdate",
    "",
    "| Collection/entity | Count |",
    "|---|---:|",
    ...Object.entries(legacy.counts).map(([name, count]) => `| ${name} | ${count} |`),
    "",
    `Distinct \`test_type\` values: ${JSON.stringify(legacy.testTypes)}`,
    `Legacy tests with missing/broken exam references: ${legacy.testsGroupedBy.noExamReferenceCount} / ${legacy.testsGroupedBy.brokenExamReferenceCount}`,
    `Broken Exam → Category references: ${legacy.brokenReferences.examCategoryReferences.length}`,
    `Broken Attempt → User references: ${legacy.brokenReferences.attemptsWithMissingUserReference}`,
    `Broken Attempt → Test references: ${legacy.brokenReferences.attemptsWithMissingTestReference}`,
    `Question records with missing/invalid IDs: ${invalidQuestionIDCount}`,
    `Question records with invalid answer indexes: ${invalidAnswerCount}`,
    "",
    "### Test distribution by exam",
    "",
    "| Exam ID | Exam | Category | Tests |",
    "|---|---|---|---:|",
    ...legacy.testsGroupedBy.byExam.map(
      (group) =>
        `| ${group.examID} | ${group.examName ?? ""} | ${group.categoryName ?? ""} | ${group.testCount} |`,
    ),
    "",
    "### Test distribution by category",
    "",
    "| Category ID | Category | Tests |",
    "|---|---|---:|",
    ...legacy.testsGroupedBy.byCategory.map(
      (group) =>
        `| ${group.categoryID} | ${group.categoryName ?? ""} | ${group.testCount} |`,
    ),
    "",
    "### Slug checks",
    "",
    "| Entity | Missing | Invalid format | Duplicate normalized slugs |",
    "|---|---:|---:|---:|",
    ...Object.entries(legacy.slugAudit).map(
      ([entity, audit]) =>
        `| ${entity} | ${audit.missing.length} | ${audit.invalid.length} | ${audit.duplicates.length} |`,
    ),
    "",
    "## Existing V2 database: testpro_v2_dev",
    "",
    "| Collection/entity | Count |",
    "|---|---:|",
    ...Object.entries(v2.counts).map(([name, count]) => `| ${name} | ${count} |`),
    "",
    `V2 Question legacyReference values: ${v2.legacyReference.count}`,
    `V2 Test legacyTestID values: ${v2.legacyTestID.count}`,
    `Legacy tests with proposed mapping rows: ${mappingCount}`,
    `Potential collision groups reported: ${collisionCount}`,
    "",
    "## Review guidance",
    "",
    "- Review all entries in `proposed-mapping.json`; every mapping starts with `approved: false` and `reviewRequired: true`.",
    "- Language script signals are heuristics, not language detection. The V1 schema has no language field.",
    "- Confirm duration units, price units, PYQ fields, subject/topic identity, and all ID/slug collisions against source records and application behavior before designing M2.",
    "- Detailed per-test/question diagnostics, safe entity IDs, references, and collision records are in `legacy-audit.json`.",
    "",
  ];
  return lines.join("\n");
};

const writeReports = async (legacy, v2) => {
  const generatedAt = new Date().toISOString();
  const mappingReport = {
    generatedAt,
    sourceDatabase: SOURCE_DB_NAME,
    targetDatabase: TARGET_DB_NAME,
    note: "Proposals only. No subject/topic records were created. Every row requires manual review and starts unapproved.",
    mappings: legacy.classificationProposals,
  };
  const auditReport = {
    generatedAt,
    readOnly: true,
    sourceDatabase: SOURCE_DB_NAME,
    targetDatabase: TARGET_DB_NAME,
    legacy,
    v2,
  };
  const summary = createSummaryMarkdown(
    legacy,
    v2,
    mappingReport.mappings.length,
    generatedAt,
  );
  await mkdir(REPORT_DIRECTORY, { recursive: true });
  await Promise.all([
    writeFile(
      resolve(REPORT_DIRECTORY, "legacy-audit.json"),
      `${JSON.stringify(auditReport, null, 2)}\n`,
      { encoding: "utf8", flag: "w" },
    ),
    writeFile(
      resolve(REPORT_DIRECTORY, "proposed-mapping.json"),
      `${JSON.stringify(mappingReport, null, 2)}\n`,
      { encoding: "utf8", flag: "w" },
    ),
    writeFile(
      resolve(REPORT_DIRECTORY, "legacy-audit-summary.md"),
      summary,
      { encoding: "utf8", flag: "w" },
    ),
  ]);
};

const connectReadOnly = async (uri, dbName, connectionLabel, statuses) => {
  statuses[connectionLabel] = "connecting";
  console.log(`MongoDB ${connectionLabel} connection: connecting (${dbName}).`);
  const connection = mongoose.createConnection(uri, {
    dbName,
    autoIndex: false,
    autoCreate: false,
    bufferCommands: false,
    readPreference: "primary",
    readConcern: { level: "majority" },
    serverSelectionTimeoutMS: 15000,
  });
  try {
    await connection.asPromise();
  } catch (cause) {
    statuses[connectionLabel] = "failed";
    await connection.close().catch(() => {});
    throw new AuditFailure({
      phase: "connection",
      database: dbName,
      operation: "connect",
      cause,
    });
  }
  if (connection.name !== dbName) {
    statuses[connectionLabel] = "failed";
    await connection.close();
    const cause = new Error("Connected database scope mismatch");
    cause.name = "DatabaseScopeError";
    cause.code = "DATABASE_SCOPE_MISMATCH";
    throw new AuditFailure({
      phase: "connection",
      database: dbName,
      operation: "verify_database_scope",
      cause,
    });
  }
  statuses[connectionLabel] = "connected";
  console.log(`MongoDB ${connectionLabel} connection: connected (${dbName}).`);
  return connection;
};

const logAuditFailure = (error, statuses) => {
  const failure =
    error instanceof AuditFailure
      ? error
      : new AuditFailure({
          phase: "audit",
          operation: "run_audit",
          cause: error,
        });
  const rootError = failure.cause ?? failure;
  const details = getAuditErrorInfo(rootError, failure.phase);
  console.error(
    "Read-only audit failed: " +
      `phase=${failure.phase}; ` +
      `database=${failure.database ?? "not_applicable"}; ` +
      `operation=${failure.operation ?? "not_applicable"}; ` +
      `collection=${failure.collection ?? "not_applicable"}; ` +
      `category=${details.category}; ` +
      `errorName=${details.errorName}; ` +
      `errorCode=${details.errorCode}; ` +
      `connections(source=${statuses.source},target=${statuses.target}).`,
  );
};

const runAudit = async () => {
  const uri = process.env[AUDIT_URI_ENV];
  const statuses = { source: "not_started", target: "not_started" };
  console.log(
    `Environment: AUDIT_MONGO_URI=${uri ? "available" : "missing"}; ` +
      `MONGO_URI=${process.env.MONGO_URI ? "available (unused)" : "missing (unused)"}; ` +
      `DB_NAME=${process.env.DB_NAME ? "available (unused)" : "missing (unused)"}.`,
  );
  let sourceConnection;
  let targetConnection;

  try {
    if (!uri) {
      const cause = new Error("Required audit URI is missing");
      cause.name = "ConfigurationError";
      cause.code = "AUDIT_MONGO_URI_MISSING";
      throw new AuditFailure({
        phase: "configuration",
        operation: "validate_environment",
        cause,
      });
    }
    if (!/^mongodb(?:\+srv)?:\/\//i.test(uri)) {
      const cause = new Error("Audit URI format is invalid");
      cause.name = "ConfigurationError";
      cause.code = "AUDIT_MONGO_URI_INVALID";
      throw new AuditFailure({
        phase: "configuration",
        operation: "validate_environment",
        cause,
      });
    }

    const connectionResults = await Promise.allSettled([
      connectReadOnly(uri, SOURCE_DB_NAME, "source", statuses),
      connectReadOnly(uri, TARGET_DB_NAME, "target", statuses),
    ]);
    if (connectionResults[0].status === "fulfilled") {
      sourceConnection = connectionResults[0].value;
    }
    if (connectionResults[1].status === "fulfilled") {
      targetConnection = connectionResults[1].value;
    }
    const connectionFailures = connectionResults
      .filter((result) => result.status === "rejected")
      .map((result) => result.reason);
    if (connectionFailures.length > 0) {
      connectionFailures.forEach((error) => logAuditFailure(error, statuses));
      process.exitCode = 1;
      return;
    }

    console.log(`Database audit: scanning source (${SOURCE_DB_NAME}).`);
    const legacy = await buildLegacyAudit(sourceConnection);
    console.log(`Database audit: scanning target (${TARGET_DB_NAME}).`);
    const v2 = await buildV2Audit(targetConnection, legacy);
    delete legacy._legacyQuestionKeys;

    try {
      await writeReports(legacy, v2);
    } catch (cause) {
      throw new AuditFailure({
        phase: "report_write",
        operation: "write_local_reports",
        cause,
      });
    }

    console.log(
      `Read-only audit completed. Reports written under ${REPORT_DIRECTORY}.`,
    );
  } catch (error) {
    logAuditFailure(error, statuses);
    process.exitCode = 1;
  } finally {
    for (const [label, connection] of [
      ["source", sourceConnection],
      ["target", targetConnection],
    ]) {
      if (!connection) continue;
      try {
        await connection.close();
        statuses[label] = "closed";
      } catch (error) {
        const details = getAuditErrorInfo(error, "connection");
        console.error(
          `MongoDB ${label} connection close failed: ` +
            `errorName=${details.errorName}; errorCode=${details.errorCode}.`,
        );
        process.exitCode = 1;
      }
    }
  }
};

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  await runAudit();
}
