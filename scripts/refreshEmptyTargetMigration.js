import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  buildLegacyAudit,
  buildV2Audit,
} from "./auditLegacyData.js";
import {
  validateTargetDatabaseURI,
} from "./applyCategoryExamMigration.js";
import { runCategoryExamPlan } from "./planCategoryExamMigration.js";
import { buildStateFingerprint } from "./lib/categoryExamMigrationPlanner.js";
import {
  verifyDatabaseReadOnly,
  verifyTargetWriter,
} from "./lib/migrationConnectionGuards.js";

const SOURCE_DB_NAME = "TestProUpdate";
const TARGET_DB_NAME = "testpro_v2_dev";
const OLD_AUDIT_PATH = "migration/reports/legacy-audit.json";
const OLD_PLAN_PATH = "migration/plans/category-exam-plan.json";
const OLD_MAPPING_DIRECTORY = "migration/mapping";
const NEW_MAPPING_DIRECTORY = "migration/mapping/empty-target-refresh";
const NEW_REPORT_DIRECTORY = "migration/reports";
const NEW_AUDIT_FILE = "empty-target-audit.json";
const NEW_SUMMARY_FILE = "empty-target-audit-summary.md";
const NEW_PROPOSED_MAPPING_FILE = "empty-target-proposed-mapping.json";
const NEW_PLAN_FILE = "category-exam-plan-empty-target.json";
const NEW_PLAN_SUMMARY_FILE = "category-exam-plan-empty-target-summary.md";
const APPROVAL_TEMPLATE_FILE =
  "migration/approvals/category-exam-empty-target-approval.template.json";
const COLLECTIONS = {
  categories: "categories",
  exams: "exams",
};
const SELECTED_CATEGORIES = {
  ssc: {
    sourceName: "SSC",
    targetName: "SSC",
    targetSlug: "ssc",
  },
  railway: {
    sourceName: "INDIAN RAILWAY",
    targetName: "Railway",
    targetSlug: "railway",
  },
  "state-exams": {
    sourceName: "State Exams",
    targetName: "State Exams",
    targetSlug: "state-exams",
  },
};
const SELECTED_EXAMS = {
  cgl: {
    matches: (name) => name === "cgl",
    targetName: "SSC CGL",
    targetSlug: "cgl",
  },
  chsl: {
    matches: (name) => name === "chsl",
    targetName: "SSC CHSL",
    targetSlug: "chsl",
  },
  mts: {
    matches: (name) => name === "mts",
    targetName: "SSC MTS",
    targetSlug: "mts",
  },
  "railway-group-d": {
    matches: (name) => name === "railway group d",
    targetName: "Railway Group-D",
    targetSlug: "railway-group-d",
  },
  "bpsc-tre": {
    matches: (name) =>
      name.includes("bpsc") &&
      name.includes("school teacher") &&
      name.includes("tre"),
    targetName: "(BPSC) School Teacher TRE 4.0",
    targetSlug: "bpsc-school-teacher-tre-4-0",
  },
  "bihar-stet": {
    matches: (name) => name === "bihar stet",
    targetName: "Bihar STET",
    targetSlug: "bihar-stet",
  },
};
const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(scriptDirectory, "..");

mongoose.set("autoIndex", false);
mongoose.set("autoCreate", false);

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, stableValue(value[key])]),
  );
}

function stableStringify(value) {
  return JSON.stringify(stableValue(value));
}

function normalizeName(value) {
  return String(value || "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function resetSlugAudit(report) {
  const previous = report?.slugCollisionAudit || {};
  return {
    ...previous,
    existingTargetSlugCollisionCount: 0,
    existingTargetSlugCollisions: [],
    targetState: "empty_intentionally_reset",
  };
}

function resetRowSlugAudit(row) {
  return {
    ...(row?.slugAudit || {}),
    status: "target_empty_no_existing_slug_conflict",
    conflicts: [],
  };
}

function decorateMappingReport(report, generatedAt, sourceFingerprint) {
  return {
    ...report,
    generatedAt,
    sourceDatabase: SOURCE_DB_NAME,
    targetDatabase: TARGET_DB_NAME,
    targetStateMode: "empty_intentionally_reset",
    sourceFingerprint: sourceFingerprint.sha256,
    targetDataBackupStatus: "not_required_intentionally_reset",
    databaseConnected: true,
    databaseWritesPerformed: false,
    approved: false,
    slugCollisionAudit: resetSlugAudit(report),
    existingV2Candidates: [],
    mappings: (report.mappings || []).map((row) => ({
      ...row,
      approved: false,
      reviewRequired: true,
      slugAudit: resetRowSlugAudit(row),
    })),
  };
}

function chooseSourceCategory(categoryReport, sourceName) {
  const matches = (categoryReport.mappings || []).filter(
    (row) => normalizeName(row.sourceName) === normalizeName(sourceName),
  );
  if (matches.length !== 1) {
    throw new Error(`Expected exactly one source category mapping for ${sourceName}.`);
  }
  return matches[0];
}

function chooseSourceExam(examReport, ruleKey, rule) {
  const matches = (examReport.mappings || []).filter(
    (row) =>
      row.recordRole === "government_exam" &&
      Number(row.sourceTestCount) > 0 &&
      rule.matches(normalizeName(row.sourceName)),
  );
  if (matches.length !== 1) {
    throw new Error(`Expected exactly one source exam mapping for ${ruleKey}.`);
  }
  return matches[0];
}

export function refreshEmptyTargetMappings(originals, generatedAt, sourceFingerprint) {
  const categoryReport = decorateMappingReport(
    clone(originals.category),
    generatedAt,
    sourceFingerprint,
  );
  const examReport = decorateMappingReport(
    clone(originals.exam),
    generatedAt,
    sourceFingerprint,
  );
  const subjectReport = decorateMappingReport(
    clone(originals.subject),
    generatedAt,
    sourceFingerprint,
  );
  const topicReport = decorateMappingReport(
    clone(originals.topic),
    generatedAt,
    sourceFingerprint,
  );
  const testReport = decorateMappingReport(
    clone(originals.test),
    generatedAt,
    sourceFingerprint,
  );
  const blockerReport = {
    ...clone(originals.blockers),
    generatedAt,
    sourceDatabase: SOURCE_DB_NAME,
    targetDatabase: TARGET_DB_NAME,
    targetStateMode: "empty_intentionally_reset",
    sourceFingerprint: sourceFingerprint.sha256,
    targetDataBackupStatus: "not_required_intentionally_reset",
    databaseConnected: true,
    databaseWritesPerformed: false,
    approved: false,
  };

  const categoriesBySourceID = new Map();
  for (const [mappingKey, rule] of Object.entries(SELECTED_CATEGORIES)) {
    const row = chooseSourceCategory(categoryReport, rule.sourceName);
    row.action = "create";
    row.proposedTargetID = null;
    row.proposedCanonicalName = rule.targetName;
    row.proposedCanonicalSlug = rule.targetSlug;
    row.targetIDPolicy = "preserve_source_object_id_if_collision_free";
    row.mappingReason =
      "The V2 target was intentionally reset. Create this category using the legacy source ObjectId if it remains collision-free.";
    row.slugAudit = resetRowSlugAudit(row);
    categoriesBySourceID.set(row.sourceID, {
      mappingKey,
      sourceID: row.sourceID,
      targetName: rule.targetName,
      targetSlug: rule.targetSlug,
      action: "create",
    });
  }
  for (const row of categoryReport.mappings) {
    row.proposedTargetID = null;
    if (!categoriesBySourceID.has(row.sourceID) && row.action === "reuse") {
      row.action = "manual_review";
      row.mappingReason =
        "The former V2 target was removed by the intentional reset; determine a new mapping before any later phase.";
    }
  }

  const examsBySourceID = new Map();
  for (const [ruleKey, rule] of Object.entries(SELECTED_EXAMS)) {
    const row = chooseSourceExam(examReport, ruleKey, rule);
    row.action = "create";
    row.proposedTargetID = null;
    row.proposedCanonicalName = rule.targetName;
    row.proposedCanonicalSlug = rule.targetSlug;
    row.proposedCategoryID = categoriesBySourceID.has(row.sourceCategoryID)
      ? row.sourceCategoryID
      : null;
    row.proposedCategoryAction = row.proposedCategoryID ? "create" : null;
    row.targetIDPolicy = "preserve_source_object_id_if_collision_free";
    row.mappingReason =
      "The target is empty. Create this government exam from the reviewed source mapping, resolve its parent through the new category mapping, and preserve its source ObjectId if collision-free.";
    row.slugAudit = resetRowSlugAudit(row);
    examsBySourceID.set(row.sourceID, {
      mappingKey: `exam:${ruleKey}`,
      sourceID: row.sourceID,
      sourceCategoryID: row.sourceCategoryID,
      targetName: rule.targetName,
      targetSlug: rule.targetSlug,
      action: "create",
    });
  }
  for (const row of examReport.mappings) {
    row.proposedTargetID = null;
    if (!examsBySourceID.has(row.sourceID)) {
      row.proposedCategoryID = null;
      row.proposedCategoryAction = null;
      if (row.action === "reuse") row.action = "manual_review";
    }
  }

  for (const row of subjectReport.mappings) {
    if (row.proposedTargetID) {
      row.action = "manual_review";
      row.mappingReason =
        `${row.mappingReason || ""} Previous V2 subject candidates were deleted in the intentional reset; no old target ID is reused.`
          .trim();
    }
    row.proposedTargetID = null;
    row.slugAudit = resetRowSlugAudit(row);
  }
  for (const row of topicReport.mappings) {
    row.proposedTargetID = null;
    if (Object.hasOwn(row, "topicIDForQuestions")) {
      row.topicIDForQuestions = null;
    }
    row.slugAudit = resetRowSlugAudit(row);
  }
  for (const row of testReport.mappings) {
    const selectedExam = examsBySourceID.get(row.sourceExamID);
    row.proposedTargetID = null;
    if (selectedExam) {
      row.proposedExamID = selectedExam.sourceID;
      row.proposedExamIDPolicy = "preserve_mapped_source_exam_object_id";
      row.proposedCategoryID = selectedExam.sourceCategoryID;
      row.proposedCategoryAction = "create";
    } else {
      row.proposedExamID = null;
      row.proposedCategoryID = null;
      row.proposedCategoryAction = null;
    }
    if (Object.hasOwn(row, "proposedPatternID")) row.proposedPatternID = null;
    row.slugAudit = resetRowSlugAudit(row);
  }

  const mappings = {
    "category-mapping.json": categoryReport,
    "exam-mapping.json": examReport,
    "subject-mapping.json": subjectReport,
    "topic-mapping.json": topicReport,
    "test-mapping.json": testReport,
    "migration-blockers.json": blockerReport,
  };
  const mappingReview = [
    "# Empty-Target Mapping Refresh",
    "",
    `Generated: ${generatedAt}`,
    "",
    `Source: \`${SOURCE_DB_NAME}\` (verified unchanged against the historical M1 audit and M3A category/exam fingerprint).`,
    `Target: \`${TARGET_DB_NAME}\` (verified to contain zero documents before initialization).`,
    "",
    "The earlier M1, M2, and M3A files remain unchanged as historical records. These refreshed mapping files replace old V2 reuse candidates with unapproved create proposals. No category, exam, subject, topic, question, pattern, test, user, attempt, result, or OTP documents are migrated by this refresh.",
    "",
    "## Category proposals",
    "",
    "- SSC, Railway, and State Exams are proposed as new categories.",
    "- Their target ObjectIds will preserve the corresponding source category ObjectIds if collision-free.",
    "- All other categories remain deferred or under manual review.",
    "",
    "## Exam proposals",
    "",
    "- SSC CGL, SSC CHSL, SSC MTS, Railway Group-D, BPSC TRE 4.0, and Bihar STET are proposed as new exams.",
    "- Every new exam parent is resolved through the selected source-category mapping; the category source ObjectId is the proposed target parent ID.",
    "- Old V2 candidate IDs for categories, exams, subjects, topics, patterns, and tests are removed from the refreshed mappings.",
    "- All operations remain `approved: false`; the refreshed M3 plan is still dry-run only.",
    "",
    "## Target reset and backup handling",
    "",
    "- Target data backup status: `not_required_intentionally_reset` (not marked as verified).",
    "- Source backup verification or a reviewer-approved source backup waiver is still required separately in the eventual M3B approval manifest.",
    "- Source access remains read-only. Target initialization is limited to empty `categories` and `exams` collections and their declared schema indexes.",
    "",
  ].join("\n");
  return { mappings, mappingReview, categoriesBySourceID, examsBySourceID };
}

async function readJson(filePath) {
  const text = await readFile(filePath, "utf8");
  return JSON.parse(text);
}

async function readMappingInputs() {
  const directory = path.join(projectDirectory, OLD_MAPPING_DIRECTORY);
  const [category, exam, subject, topic, test, blockers, mappingReview] =
    await Promise.all([
      readJson(path.join(directory, "category-mapping.json")),
      readJson(path.join(directory, "exam-mapping.json")),
      readJson(path.join(directory, "subject-mapping.json")),
      readJson(path.join(directory, "topic-mapping.json")),
      readJson(path.join(directory, "test-mapping.json")),
      readJson(path.join(directory, "migration-blockers.json")),
      readFile(path.join(directory, "mapping-review.md"), "utf8"),
    ]);
  return {
    originals: { category, exam, subject, topic, test, blockers },
    mappingReview,
  };
}

async function connectScopedConnection(uri, database, label, statuses) {
  statuses[label] = "connecting";
  const connection = mongoose.createConnection(uri, {
    dbName: database,
    autoIndex: false,
    autoCreate: false,
    bufferCommands: false,
    readPreference: "primary",
    readConcern: { level: "majority" },
    serverSelectionTimeoutMS: 15000,
  });
  try {
    await connection.asPromise();
  } catch (error) {
    statuses[label] = "failed";
    await connection.close().catch(() => {});
    throw error;
  }
  if (connection.name !== database) {
    statuses[label] = "failed";
    await connection.close().catch(() => {});
    throw new Error(`${label} database scope mismatch`);
  }
  statuses[label] = "connected";
  return connection;
}

async function listDatabaseCollections(connection) {
  const listed = await connection.db.listCollections({}, { nameOnly: true }).toArray();
  const entries = [];
  for (const item of listed) {
    const count = await connection.db.collection(item.name).countDocuments({});
    entries.push({ name: item.name, documentCount: count });
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

function totalDocuments(collections) {
  return collections.reduce((sum, item) => sum + item.documentCount, 0);
}

function sourceAuditMatchesHistorical(currentLegacy, historicalLegacy) {
  const current = { ...currentLegacy };
  delete current._legacyQuestionKeys;
  return stableStringify(current) === stableStringify(historicalLegacy);
}

async function writeJson(directory, fileName, value) {
  await writeFile(
    path.join(directory, fileName),
    `${JSON.stringify(value, null, 2)}\n`,
    "utf8",
  );
}

async function writeRefreshedMappings(refreshed) {
  const directory = path.join(projectDirectory, NEW_MAPPING_DIRECTORY);
  await mkdir(directory, { recursive: true });
  await Promise.all([
    ...Object.entries(refreshed.mappings).map(([name, value]) =>
      writeJson(directory, name, value),
    ),
    writeFile(path.join(directory, "mapping-review.md"), refreshed.mappingReview, "utf8"),
  ]);
  return directory;
}

function buildAuditSummary(report) {
  const lines = [
    "# Empty-Target Database Refresh Audit",
    "",
    `Generated: ${report.generatedAt}`,
    "",
    `Source unchanged: ${report.sourceVerification.unchanged}`,
    `Source category/exam fingerprint: \`${report.sourceVerification.categoryExamFingerprint.sha256}\``,
    "",
    "## Source audit",
    "",
    ...Object.entries(report.legacy.counts).map(([name, count]) => `- ${name}: ${count}`),
    "",
    "## Target reset verification",
    "",
    `- Database: \`${report.targetDatabase}\``,
    `- Empty before initialization: ${report.targetResetVerification.emptyBeforeInitialization}`,
    `- Documents before initialization: ${report.targetResetVerification.beforeDocumentCount}`,
    `- Target data backup: \`${report.targetResetVerification.dataBackupStatus}\``,
    `- Initialized collections: ${report.targetInitialization?.collections?.map((item) => item.name).join(", ") || "not initialized"}`,
    `- Documents after initialization: ${report.targetInitialization?.documentCount ?? "not verified"}`,
    `- Verified indexes: ${report.targetInitialization?.indexesVerified?.length ?? 0}`,
    "",
    "No legacy data was written. Only target collection/index initialization is performed by this refresh workflow; category and exam records remain unmigrated.",
    "",
  ];
  return lines.join("\n");
}

async function loadTargetModels() {
  const [{ default: CategoryModel }, { default: ExamModel }] = await Promise.all([
    import("../models/examModel/categorymodel.js"),
    import("../models/examModel/Exammodel.js"),
  ]);
  return { CategoryModel, ExamModel };
}

async function initializeEmptyTarget(connection) {
  const before = await listDatabaseCollections(connection);
  if (totalDocuments(before) !== 0) {
    throw new Error("Target database is no longer empty; initialization stopped.");
  }
  const models = await loadTargetModels();
  const collectionModels = [
    {
      name: COLLECTIONS.categories,
      schema: models.CategoryModel.schema,
      modelName: "EmptyTargetCategoryInitializer",
    },
    {
      name: COLLECTIONS.exams,
      schema: models.ExamModel.schema,
      modelName: "EmptyTargetExamInitializer",
    },
  ];
  const beforeNames = new Set(before.map((item) => item.name));
  const indexesVerified = [];
  for (const entry of collectionModels) {
    if (!beforeNames.has(entry.name)) {
      await connection.db.createCollection(entry.name);
    }
    const Model = connection.model(entry.modelName, entry.schema, entry.name);
    await Model.createIndexes();
    const indexes = await connection.db
      .collection(entry.name)
      .listIndexes()
      .toArray();
    const schemaIndexes = Model.schema.indexes();
    const missingIndexes = schemaIndexes.filter(([keys, options]) =>
      !indexes.some((index) =>
        stableStringify(Object.entries(index.key || {})) ===
          stableStringify(Object.entries(keys)) &&
        Boolean(index.unique) === Boolean(options.unique),
      ),
    );
    if (missingIndexes.length) {
      throw new Error(
        `Schema index verification failed for target collection ${entry.name}.`,
      );
    }
    indexesVerified.push({
      collection: entry.name,
      indexes: indexes.map((index) => index.name).filter(Boolean),
      schemaIndexCount: schemaIndexes.length,
      missingSchemaIndexCount: missingIndexes.length,
    });
  }
  const after = await listDatabaseCollections(connection);
  if (
    totalDocuments(after) !== 0 ||
    after.length !== collectionModels.length ||
    collectionModels.some((entry) => !after.some((item) => item.name === entry.name))
  ) {
    throw new Error("Target initialization verification failed; documents must remain absent.");
  }
  return {
    collections: after,
    documentCount: totalDocuments(after),
    indexesVerified,
  };
}

function buildApprovalTemplate(plan, generatedAt, planHash) {
  return {
    manifestVersion: 2,
    approved: false,
    planSha256: planHash,
    sourceDatabase: SOURCE_DB_NAME,
    targetDatabase: TARGET_DB_NAME,
    approvedBy: "<reviewer>",
    approvedAt: "<ISO-8601 timestamp>",
    approvedOperationKeys: [
      ...plan.categoryOperations.map((operation) => operation.operationKey),
      ...plan.examOperations.map((operation) => operation.operationKey),
    ],
    sourceProtection: {
      mode: "reviewer_approved_waiver",
      sourceBackup: {
        verified: false,
        reference: null,
        verifiedAt: null,
      },
      reviewerApprovedWaiver: {
        approved: false,
        approvedBy: "<reviewer>",
        approvedAt: "<ISO-8601 timestamp>",
        reason: "<explicitly document why a source backup is waived>",
      },
    },
    targetResetVerification: {
      intentionalReset: true,
      verifiedEmpty: true,
      verifiedAt: generatedAt,
      verifiedBy: "<reviewer must confirm current target is still empty>",
      targetFingerprintSha256: plan.targetFingerprint.sha256,
      emptyRecordCounts: { categories: 0, exams: 0, total: 0 },
      dataBackupRequired: false,
      dataBackupStatus: "not_required_intentionally_reset",
    },
    targetWritesQuiesced: false,
  };
}

async function writeRefreshReports(report, plan, planHash) {
  const directory = path.join(projectDirectory, NEW_REPORT_DIRECTORY);
  const approvalPath = path.join(projectDirectory, APPROVAL_TEMPLATE_FILE);
  await mkdir(directory, { recursive: true });
  await mkdir(path.dirname(approvalPath), { recursive: true });
  const proposedMapping = {
    generatedAt: report.generatedAt,
    sourceDatabase: SOURCE_DB_NAME,
    targetDatabase: TARGET_DB_NAME,
    note: "Fresh read-only source classification proposal for an intentionally empty target. No records were inserted.",
    mappings: report.legacy.classificationProposals,
  };
  await Promise.all([
    writeJson(directory, NEW_AUDIT_FILE, report),
    writeFile(
      path.join(directory, NEW_SUMMARY_FILE),
      buildAuditSummary(report),
      "utf8",
    ),
    writeJson(directory, NEW_PROPOSED_MAPPING_FILE, proposedMapping),
    writeFile(
      approvalPath,
      `${JSON.stringify(
        buildApprovalTemplate(plan, report.generatedAt, planHash),
        null,
        2,
      )}\n`,
      "utf8",
    ),
  ]);
}

function makeErrorRecord(error, phase) {
  const code = error?.code;
  return {
    phase,
    name: String(error?.name || "Error").replace(/[^A-Za-z0-9_]/g, "").slice(0, 60),
    code: typeof code === "number" || typeof code === "string"
      ? String(code).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60)
      : null,
    message: error instanceof Error && error.message.startsWith("Target")
      ? error.message
      : "Refresh workflow failed; sensitive driver details are omitted.",
  };
}

export async function runEmptyTargetRefresh() {
  const auditURI = process.env.AUDIT_MONGO_URI;
  const migrationURI = process.env.MIGRATION_TARGET_URI;
  const statuses = {
    sourceReadOnly: "not_started",
    targetReadOnly: "not_started",
    targetWrite: "not_started",
  };
  let sourceConnection;
  let targetReadConnection;
  let targetWriteConnection;
  let report = null;
  let plan = null;
  let mappingDirectory;
  let connectionPermissions = null;
  let phase = "configuration";

  try {
    if (
      typeof auditURI !== "string" ||
      !/^mongodb(?:\+srv)?:\/\//i.test(auditURI.trim())
    ) {
      throw new Error("AUDIT_MONGO_URI is required for read-only source and target auditing.");
    }
    validateTargetDatabaseURI(migrationURI, TARGET_DB_NAME);
    const historicalAudit = await readJson(
      path.join(projectDirectory, OLD_AUDIT_PATH),
    );
    const historicalPlan = await readJson(
      path.join(projectDirectory, OLD_PLAN_PATH),
    );
    const mappingInputs = await readMappingInputs();
    const generatedAt = new Date().toISOString();

    phase = "read_only_audit";
    sourceConnection = await connectScopedConnection(
      auditURI.trim(),
      SOURCE_DB_NAME,
      "sourceReadOnly",
      statuses,
    );
    targetReadConnection = await connectScopedConnection(
      auditURI.trim(),
      TARGET_DB_NAME,
      "targetReadOnly",
      statuses,
    );
    const [sourcePermissions, targetReadPermissions] = await Promise.all([
      verifyDatabaseReadOnly(sourceConnection, SOURCE_DB_NAME),
      verifyDatabaseReadOnly(targetReadConnection, TARGET_DB_NAME),
    ]);
    connectionPermissions = {
      auditSource: sourcePermissions,
      auditTarget: targetReadPermissions,
      migrationTarget: null,
    };
    const [legacy, sourceCategories, sourceExams] = await Promise.all([
      buildLegacyAudit(sourceConnection),
      sourceConnection.db.collection(COLLECTIONS.categories).find({}).toArray(),
      sourceConnection.db.collection(COLLECTIONS.exams).find({}).toArray(),
    ]);
    const sourceFingerprint = buildStateFingerprint(sourceCategories, sourceExams);
    const [targetAudit, targetCollectionsBefore] = await Promise.all([
      buildV2Audit(targetReadConnection, legacy),
      listDatabaseCollections(targetReadConnection),
    ]);
    delete legacy._legacyQuestionKeys;
    const unchangedFromM1 = sourceAuditMatchesHistorical(
      legacy,
      historicalAudit.legacy,
    );
    const unchangedFromM3A =
      sourceFingerprint.sha256 === historicalPlan.sourceFingerprint.sha256 &&
      sourceFingerprint.categoryCount === historicalPlan.sourceFingerprint.categoryCount &&
      sourceFingerprint.examCount === historicalPlan.sourceFingerprint.examCount;
    const targetDocumentCountBefore = totalDocuments(targetCollectionsBefore);
    report = {
      phase: "empty-target-refresh",
      status: "audit_complete",
      generatedAt,
      readOnlySourceAudit: true,
      sourceDatabase: SOURCE_DB_NAME,
      targetDatabase: TARGET_DB_NAME,
      connectionStatuses: { ...statuses },
      connectionPermissions,
      sourceVerification: {
        unchanged: unchangedFromM1 && unchangedFromM3A,
        matchesHistoricalM1SafeAudit: unchangedFromM1,
        matchesHistoricalM3ACategoryExamFingerprint: unchangedFromM3A,
        historicalM1GeneratedAt: historicalAudit.generatedAt,
        historicalM3APlanGeneratedAt: historicalPlan.generatedAt,
        categoryExamFingerprint: sourceFingerprint,
      },
      targetResetVerification: {
        intentionalReset: true,
        emptyBeforeInitialization: targetDocumentCountBefore === 0,
        beforeDocumentCount: targetDocumentCountBefore,
        beforeCollections: targetCollectionsBefore,
        targetDataBackupRequired: false,
        dataBackupStatus: "not_required_intentionally_reset",
      },
      legacy,
      v2: targetAudit,
      targetInitialization: null,
      mappingsRefreshed: false,
      planPath: null,
      errors: [],
      conflicts: [],
    };

    if (!report.sourceVerification.unchanged) {
      throw new Error("Source audit differs from historical M1/M3A evidence; refresh stopped.");
    }
    if (!report.targetResetVerification.emptyBeforeInitialization) {
      throw new Error("Target database contains records; no mapping refresh or initialization was performed.");
    }

    phase = "refresh_mappings";
    const refreshed = refreshEmptyTargetMappings(
      mappingInputs.originals,
      generatedAt,
      sourceFingerprint,
    );
    mappingDirectory = await writeRefreshedMappings(refreshed);
    report.mappingsRefreshed = true;

    phase = "build_empty_target_plan";
    const expectedTargetSnapshot = {
      collectionNames: ["categories", "exams"],
      documentCount: 0,
      documentCounts: { categories: 0, exams: 0 },
      dataBackupStatus: "not_required_intentionally_reset",
    };
    plan = await runCategoryExamPlan({
      mappingDirectory,
      planFileName: NEW_PLAN_FILE,
      summaryFileName: NEW_PLAN_SUMMARY_FILE,
      planMetadata: {
        targetStateMode: "empty_intentionally_reset",
        sourceAuditEvidence: {
          unchangedFromHistoricalM1: unchangedFromM1,
          unchangedFromHistoricalM3A: unchangedFromM3A,
          historicalM1GeneratedAt: historicalAudit.generatedAt,
          sourceAuditFingerprint: sourceFingerprint.sha256,
        },
        targetResetVerification: {
          intentionalReset: true,
          verifiedEmpty: true,
          verifiedAt: generatedAt,
          targetFingerprintSha256: buildStateFingerprint([], []).sha256,
          beforeInitializationCollectionCount: targetCollectionsBefore.length,
          beforeInitializationDocumentCount: targetDocumentCountBefore,
          targetDataBackupRequired: false,
          dataBackupStatus: "not_required_intentionally_reset",
        },
        targetEmptySnapshotAfterInitialization: expectedTargetSnapshot,
        refreshedMappingDirectory: NEW_MAPPING_DIRECTORY,
      },
    });
    if (!plan) {
      throw new Error("The new empty-target M3 plan could not be generated.");
    }
    report.planPath = `migration/plans/${NEW_PLAN_FILE}`;

    phase = "reverify_before_initialization";
    const [legacyBeforeInit, categoriesBeforeInit, examsBeforeInit, targetBeforeInit] =
      await Promise.all([
        buildLegacyAudit(sourceConnection),
        sourceConnection.db.collection(COLLECTIONS.categories).find({}).toArray(),
        sourceConnection.db.collection(COLLECTIONS.exams).find({}).toArray(),
        listDatabaseCollections(targetReadConnection),
      ]);
    delete legacyBeforeInit._legacyQuestionKeys;
    const sourceFingerprintBeforeInit = buildStateFingerprint(
      categoriesBeforeInit,
      examsBeforeInit,
    );
    if (
      !sourceAuditMatchesHistorical(legacyBeforeInit, historicalAudit.legacy) ||
      sourceFingerprintBeforeInit.sha256 !== plan.sourceFingerprint.sha256 ||
      totalDocuments(targetBeforeInit) !== 0
    ) {
      throw new Error("Source or target changed after planning; target initialization stopped.");
    }

    phase = "initialize_target";
    targetWriteConnection = await connectScopedConnection(
      migrationURI.trim(),
      TARGET_DB_NAME,
      "targetWrite",
      statuses,
    );
    connectionPermissions.migrationTarget = await verifyTargetWriter(
      targetWriteConnection,
      TARGET_DB_NAME,
      SOURCE_DB_NAME,
    );
    report.connectionPermissions = connectionPermissions;
    const targetWriteBefore = await listDatabaseCollections(targetWriteConnection);
    if (totalDocuments(targetWriteBefore) !== 0) {
      throw new Error("The migration target is no longer empty; initialization stopped.");
    }
    report.targetInitialization = await initializeEmptyTarget(targetWriteConnection);

    phase = "verify_initialized_target";
    const [targetReadAfter, targetWriteAfter, finalLegacy] = await Promise.all([
      listDatabaseCollections(targetReadConnection),
      listDatabaseCollections(targetWriteConnection),
      buildLegacyAudit(sourceConnection),
    ]);
    delete finalLegacy._legacyQuestionKeys;
    const finalSourceCategories = await sourceConnection.db
      .collection(COLLECTIONS.categories)
      .find({})
      .toArray();
    const finalSourceExams = await sourceConnection.db
      .collection(COLLECTIONS.exams)
      .find({})
      .toArray();
    const finalSourceFingerprint = buildStateFingerprint(
      finalSourceCategories,
      finalSourceExams,
    );
    if (
      totalDocuments(targetReadAfter) !== 0 ||
      totalDocuments(targetWriteAfter) !== 0 ||
      stableStringify(targetReadAfter) !== stableStringify(targetWriteAfter) ||
      !sourceAuditMatchesHistorical(finalLegacy, historicalAudit.legacy) ||
      finalSourceFingerprint.sha256 !== plan.sourceFingerprint.sha256
    ) {
      throw new Error("Post-initialization source or empty-target verification failed.");
    }
    report.targetInitialization.collections = targetReadAfter;
    report.targetInitialization.documentCount = totalDocuments(targetReadAfter);
    report.targetInitialization.targetFingerprint = plan.targetFingerprint;
    report.sourceVerification.finalFingerprint = finalSourceFingerprint;
    report.sourceVerification.unchanged = true;
    report.connectionStatuses = { ...statuses };
    report.status = "empty_target_ready";

    phase = "write_local_reports";
    const planBytes = await readFile(
      path.join(projectDirectory, "migration", "plans", NEW_PLAN_FILE),
    );
    const planHash = createHash("sha256").update(planBytes).digest("hex");
    report.planSha256 = planHash;
    await writeRefreshReports(report, plan, planHash);
    console.log(
      `Empty-target refresh completed. Source unchanged; target documents=${totalDocuments(targetReadAfter)}; ` +
        `initialized collections=${report.targetInitialization.collections.length}; ` +
        `plan=${NEW_PLAN_FILE}. No category or exam records migrated.`,
    );
    return report;
  } catch (error) {
    if (!report) {
      report = {
        phase: "empty-target-refresh",
        status: "failed",
        generatedAt: new Date().toISOString(),
        sourceDatabase: SOURCE_DB_NAME,
        targetDatabase: TARGET_DB_NAME,
        connectionStatuses: { ...statuses },
        errors: [],
        conflicts: [],
      };
    }
    report.status = "failed";
    report.errors.push({
      ...makeErrorRecord(error, phase),
      details: error instanceof Error && error.message.startsWith("Source")
        ? error.message
        : undefined,
    });
    report.connectionStatuses = { ...statuses };
    if (plan) {
      try {
        const planBytes = await readFile(
          path.join(projectDirectory, "migration", "plans", NEW_PLAN_FILE),
        );
        const planHash = createHash("sha256").update(planBytes).digest("hex");
        report.planSha256 = planHash;
        await writeRefreshReports(report, plan, planHash);
      } catch {
        console.error("Could not write the empty-target refresh failure report.");
      }
    } else {
      const reportDirectory = path.join(projectDirectory, NEW_REPORT_DIRECTORY);
      try {
        await mkdir(reportDirectory, { recursive: true });
        await writeJson(reportDirectory, NEW_AUDIT_FILE, report);
        await writeFile(
          path.join(reportDirectory, NEW_SUMMARY_FILE),
          buildAuditSummary({
            ...report,
            sourceVerification: report.sourceVerification || {
              unchanged: false,
              categoryExamFingerprint: { sha256: "unavailable" },
            },
            legacy: report.legacy || { counts: {} },
            targetResetVerification: report.targetResetVerification || {
              emptyBeforeInitialization: false,
              beforeDocumentCount: null,
              dataBackupStatus: "not_required_intentionally_reset",
            },
          }),
          "utf8",
        );
      } catch {
        console.error("Could not write the empty-target audit failure report.");
      }
    }
    console.error(
      `Empty-target refresh failed: phase=${phase}; ` +
        `errorName=${report.errors.at(-1).name}; code=${report.errors.at(-1).code || "none"}.`,
    );
    process.exitCode = 1;
    return report;
  } finally {
    for (const [label, connection] of [
      ["sourceReadOnly", sourceConnection],
      ["targetReadOnly", targetReadConnection],
      ["targetWrite", targetWriteConnection],
    ]) {
      if (!connection) continue;
      try {
        await connection.close();
        statuses[label] = "closed";
      } catch {
        process.exitCode = 1;
      }
    }
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  await runEmptyTargetRefresh();
}
