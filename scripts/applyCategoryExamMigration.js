import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  buildStateFingerprint,
  normalizeSlug,
  serializeSourceDocument,
} from "./lib/categoryExamMigrationPlanner.js";
import {
  verifyDatabaseReadOnly,
  verifyTargetWriter,
} from "./lib/migrationConnectionGuards.js";

const SOURCE_DB_NAME = "TestProUpdate";
const TARGET_DB_NAME = "testpro_v2_dev";
const PLAN_PATH = "migration/plans/category-exam-plan-empty-target.json";
const SUMMARY_PATH = "migration/plans/category-exam-plan-empty-target-summary.md";
const REPORT_DIRECTORY = "migration/reports";
const RESULT_JSON_FILE = "category-exam-migration-result-empty-target.json";
const RESULT_SUMMARY_FILE = "category-exam-migration-result-empty-target.md";
const ID_MAPPING_FILE = "category-exam-id-mapping-empty-target.json";
const COLLECTIONS = { categories: "categories", exams: "exams" };
const EXPECTED_CATEGORY_ACTIONS = {
  "category:ssc": "create",
  "category:railway": "create",
  "category:state-exams": "create",
};
const EXPECTED_EXAM_ACTIONS = {
  "exam:cgl": "create",
  "exam:chsl": "create",
  "exam:mts": "create",
  "exam:railway-group-d": "create",
  "exam:bpsc-tre": "create",
  "exam:bihar-stet": "create",
};
const EXPECTED_IDENTITIES = {
  "category:ssc": { name: "SSC", slug: "ssc" },
  "category:railway": { name: "Railway", slug: "railway" },
  "category:state-exams": { name: "State Exams", slug: "state-exams" },
  "exam:cgl": { name: "SSC CGL", slug: "cgl" },
  "exam:chsl": { name: "SSC CHSL", slug: "chsl" },
  "exam:mts": { name: "SSC MTS", slug: "mts" },
  "exam:railway-group-d": {
    name: "Railway Group-D",
    slug: "railway-group-d",
  },
  "exam:bpsc-tre": {
    name: "(BPSC) School Teacher TRE 4.0",
    slug: "bpsc-school-teacher-tre-4-0",
  },
  "exam:bihar-stet": { name: "Bihar STET", slug: "bihar-stet" },
};
const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(scriptDirectory, "..");

mongoose.set("autoIndex", false);
mongoose.set("autoCreate", false);

export class MigrationGuardError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "MigrationGuardError";
    this.code = code;
    this.details = details;
  }
}

function objectIDString(value) {
  if (value && typeof value.toHexString === "function") {
    return value.toHexString();
  }
  return typeof value === "string" ? value.toLowerCase() : null;
}

function canonicalize(value) {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date) return { $date: value.toISOString() };
  if (Buffer.isBuffer(value)) return { $binary: value.toString("base64") };
  if (typeof value.toHexString === "function") {
    return { $oid: value.toHexString() };
  }
  if (value._bsontype && typeof value.toString === "function") {
    return { [`$${value._bsontype}`]: value.toString() };
  }
  if (Array.isArray(value)) return value.map(canonicalize);
  const output = {};
  for (const key of Object.keys(value).sort()) {
    output[key] = canonicalize(value[key]);
  }
  return output;
}

function stableStringify(value) {
  return JSON.stringify(canonicalize(value));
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

function recordMatchesDocument(record, expected, kind) {
  if (!record || !expected) return false;
  const actualProjection = serializeSourceDocument(record, kind);
  return stableStringify(actualProjection) === stableStringify(expected) &&
    hasOnlyExpectedFields(record, expected);
}

function hasOnlyExpectedFields(actual, expected) {
  if (!actual || typeof actual !== "object" || Array.isArray(actual)) return true;
  if (!expected || typeof expected !== "object" || Array.isArray(expected)) return true;

  const allowed = new Set([...Object.keys(expected), "__v"]);
  if (Object.keys(actual).some((key) => !allowed.has(key))) return false;
  for (const key of Object.keys(expected)) {
    if (
      actual[key] &&
      expected[key] &&
      typeof actual[key] === "object" &&
      typeof expected[key] === "object" &&
      !Array.isArray(actual[key]) &&
      !Array.isArray(expected[key]) &&
      !hasOnlyExpectedFields(actual[key], expected[key])
    ) {
      return false;
    }
  }
  return true;
}

function restoreExplicitNulls(source, target) {
  if (!source || typeof source !== "object" || Array.isArray(source)) return target;
  for (const [key, value] of Object.entries(source)) {
    if (value === null) {
      target[key] = null;
    } else if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value)
    ) {
      if (!target[key] && containsExplicitNull(value)) {
        target[key] = {};
      }
      if (
        !target[key] ||
        typeof target[key] !== "object" ||
        Array.isArray(target[key])
      ) continue;
      restoreExplicitNulls(value, target[key]);
    }
  }
  return target;
}

function containsExplicitNull(value) {
  if (value === null) return true;
  if (!value || typeof value !== "object") return false;
  return Object.values(value).some(containsExplicitNull);
}

function sha256(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

function operationMap(operations) {
  return new Map(operations.map((operation) => [operation.operationKey, operation]));
}

function assertOperationSet(operations, expected, entity) {
  if (!Array.isArray(operations)) {
    throw new MigrationGuardError(
      "INVALID_PLAN_OPERATIONS",
      `The reviewed plan has no valid ${entity} operation list.`,
    );
  }
  const actual = operationMap(operations);
  const expectedKeys = Object.keys(expected).sort();
  const actualKeys = [...actual.keys()].sort();
  if (
    actual.size !== operations.length ||
    stableStringify(actualKeys) !== stableStringify(expectedKeys)
  ) {
    throw new MigrationGuardError(
      "PLAN_SCOPE_MISMATCH",
      `The reviewed plan ${entity} scope differs from the approved M3B scope.`,
      { entity },
    );
  }
  for (const [key, action] of Object.entries(expected)) {
    const operation = actual.get(key);
    if (operation.action !== action || operation.approved !== false) {
      throw new MigrationGuardError(
        "PLAN_OPERATION_NOT_REVIEWABLE",
        `Plan operation ${key} is not in the expected unapproved state.`,
        { operationKey: key },
      );
    }
    if (
      operation.reviewRequired !== true ||
      !Array.isArray(operation.conflicts) ||
      operation.conflicts.length !== 0 ||
      !/^[a-f\d]{24}$/i.test(operation.targetID || "") ||
      !operation.targetDocument ||
      objectIDString(operation.targetDocument._id) !== operation.targetID.toLowerCase()
    ) {
      throw new MigrationGuardError(
        "PLAN_OPERATION_INVALID",
        `Plan operation ${key} failed structural validation.`,
        { operationKey: key },
      );
    }
  }
  return actual;
}

export function resolveCategoryTargets(plan) {
  const categoryOperations = operationMap(plan.categoryOperations || []);
  const bySourceID = new Map();
  for (const operation of categoryOperations.values()) {
    if (!/^[a-f\d]{24}$/i.test(operation.sourceID || "")) {
      throw new MigrationGuardError(
        "INVALID_SOURCE_CATEGORY_ID",
        `Category operation ${operation.operationKey} has an invalid source ID.`,
        { operationKey: operation.operationKey },
      );
    }
    bySourceID.set(operation.sourceID.toLowerCase(), {
      operationKey: operation.operationKey,
      targetID: operation.targetID,
      action: operation.action,
    });
  }
  for (const operation of plan.examOperations || []) {
    const resolution = operation.sourceCategoryResolution;
    const sourceCategoryID = resolution?.sourceCategoryID?.toLowerCase();
    const mapping = sourceCategoryID ? bySourceID.get(sourceCategoryID) : null;
    if (
      !mapping ||
      resolution.categoryMappingKey !== `category:${sourceCategoryID}` ||
      mapping.targetID !== operation.targetDocument?.categoryID
    ) {
      throw new MigrationGuardError(
        "PARENT_CATEGORY_RESOLUTION_FAILED",
        `Exam operation ${operation.operationKey} does not resolve through its approved category mapping.`,
        { operationKey: operation.operationKey },
      );
    }
  }
  return bySourceID;
}

export function validateReviewedPlan(plan, summary) {
  if (
    !plan ||
    plan.phase !== "M3A" ||
    plan.targetStateMode !== "empty_intentionally_reset" ||
    plan.sourceDatabase !== SOURCE_DB_NAME ||
    plan.targetDatabase !== TARGET_DB_NAME ||
    plan.approved !== false ||
    plan.databaseWritesPerformed !== false ||
    plan.applyCommandCreated !== false
  ) {
    throw new MigrationGuardError(
      "INVALID_REVIEWED_PLAN",
      "The M3A plan identity or safety state is invalid.",
    );
  }
  const categories = assertOperationSet(
    plan.categoryOperations,
    EXPECTED_CATEGORY_ACTIONS,
    "category",
  );
  const exams = assertOperationSet(
    plan.examOperations,
    EXPECTED_EXAM_ACTIONS,
    "exam",
  );
  const seenTargetIDs = { category: new Set(), exam: new Set() };
  const seenSlugs = { category: new Set(), exam: new Set() };
  for (const [operationKey, operation] of [...categories, ...exams]) {
    const expectedIdentity = EXPECTED_IDENTITIES[operationKey];
    if (
      operation.targetDocument.name !== expectedIdentity.name ||
      operation.targetDocument.slug !== expectedIdentity.slug
    ) {
      throw new MigrationGuardError(
        "PLAN_IDENTITY_MISMATCH",
        `Plan operation ${operationKey} does not match the reviewed M3B identity.`,
        { operationKey },
      );
    }
    const kind = operation.kind;
    const targetID = operation.targetID.toLowerCase();
    const slugScope = kind === "category"
      ? normalizeSlug(operation.targetDocument.slug)
      : `${operation.targetDocument.categoryID}:${normalizeSlug(operation.targetDocument.slug)}`;
    if (
      seenTargetIDs[kind].has(targetID) ||
      seenSlugs[kind].has(slugScope)
    ) {
      throw new MigrationGuardError(
        "PLAN_IDENTITY_COLLISION",
        `The reviewed plan contains an ID or normalized slug collision for ${operationKey}.`,
        { operationKey },
      );
    }
    seenTargetIDs[kind].add(targetID);
    seenSlugs[kind].add(slugScope);
  }
  const expectedCounts = plan.expectedRecordCounts || {};
  if (
    expectedCounts.targetCategoriesAfterAllProposedCreates !== 3 ||
    expectedCounts.targetExamsAfterAllProposedCreates !== 6 ||
    expectedCounts.proposedCategoryCreates !== 3 ||
    expectedCounts.proposedCategoryReuses !== 0 ||
    expectedCounts.proposedExamCreates !== 6 ||
    expectedCounts.proposedExamReuses !== 0 ||
    plan.actualCounts?.sourceCategories !== 13 ||
    plan.actualCounts?.sourceExams !== 14 ||
    plan.actualCounts?.targetCategories !== 0 ||
    plan.actualCounts?.targetExams !== 0 ||
    plan.targetFingerprint?.categoryCount !== 0 ||
    plan.targetFingerprint?.examCount !== 0 ||
    plan.targetResetVerification?.intentionalReset !== true ||
    plan.targetResetVerification?.verifiedEmpty !== true ||
    plan.targetResetVerification?.dataBackupStatus !==
      "not_required_intentionally_reset"
  ) {
    throw new MigrationGuardError(
      "PLAN_COUNTS_MISMATCH",
      "The reviewed plan counts do not match the approved M3B scope.",
    );
  }
  if (!summaryIncludesPlan(summary, plan)) {
    throw new MigrationGuardError(
      "PLAN_SUMMARY_MISMATCH",
      "The reviewed plan summary does not match the plan identity and counts.",
    );
  }
  resolveCategoryTargets(plan);
  return { categories, exams };
}

function summaryIncludesPlan(summary, plan) {
  if (typeof summary !== "string") return false;
  return summary.includes(`Source: \`${SOURCE_DB_NAME}\``) &&
    summary.includes(`Target: \`${TARGET_DB_NAME}\``) &&
    summary.includes(plan.generatedAt) &&
    summary.includes(plan.sourceFingerprint?.sha256) &&
    summary.includes(plan.targetFingerprint?.sha256) &&
    summary.includes("Categories | 3 | 0 | 10") &&
    summary.includes("Exams | 6 | 0 | 8") &&
    summary.includes("13 categories, 14 exams") &&
    summary.includes("0 categories, 0 exam records");
}

function validTimestamp(value) {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

export function validateApprovalManifest(manifest, plan, planHash) {
  if (!manifest || typeof manifest !== "object") {
    throw new MigrationGuardError(
      "APPROVAL_REQUIRED",
      "An approval manifest is required for --apply.",
    );
  }
  if (
    manifest.manifestVersion !== 2 ||
    manifest.approved !== true ||
    manifest.planSha256 !== planHash ||
    manifest.sourceDatabase !== SOURCE_DB_NAME ||
    manifest.targetDatabase !== TARGET_DB_NAME ||
    typeof manifest.approvedBy !== "string" ||
    !manifest.approvedBy.trim() ||
    !validTimestamp(manifest.approvedAt)
  ) {
    throw new MigrationGuardError(
      "APPROVAL_MANIFEST_INVALID",
      "The approval manifest is incomplete or does not bind to this exact plan.",
    );
  }

  const expectedKeys = [
    ...Object.keys(EXPECTED_CATEGORY_ACTIONS),
    ...Object.keys(EXPECTED_EXAM_ACTIONS),
  ].sort();
  const approvedKeys = Array.isArray(manifest.approvedOperationKeys)
    ? [...manifest.approvedOperationKeys].sort()
    : [];
  if (stableStringify(approvedKeys) !== stableStringify(expectedKeys)) {
    throw new MigrationGuardError(
      "APPROVED_SCOPE_MISMATCH",
      "The approval manifest must explicitly approve exactly the reviewed M3B operations.",
    );
  }

  const protection = manifest.sourceProtection || {};
  let sourceProtectionMode;
  if (protection.mode === "backup") {
    const backup = protection.sourceBackup;
    if (
      !backup ||
      backup.verified !== true ||
      typeof backup.reference !== "string" ||
      !backup.reference.trim() ||
      !validTimestamp(backup.verifiedAt)
    ) {
      throw new MigrationGuardError(
        "SOURCE_BACKUP_OR_WAIVER_REQUIRED",
        "Source backup verification is required unless a reviewer-approved waiver is supplied.",
      );
    }
    sourceProtectionMode = "verified_source_backup";
  } else if (protection.mode === "reviewer_approved_waiver") {
    const waiver = protection.reviewerApprovedWaiver;
    if (
      !waiver ||
      waiver.approved !== true ||
      typeof waiver.approvedBy !== "string" ||
      !waiver.approvedBy.trim() ||
      waiver.approvedBy.trim() !== manifest.approvedBy.trim() ||
      !validTimestamp(waiver.approvedAt) ||
      typeof waiver.reason !== "string" ||
      !waiver.reason.trim()
    ) {
      throw new MigrationGuardError(
        "SOURCE_BACKUP_OR_WAIVER_REQUIRED",
        "A reviewer-approved source backup waiver must include approver, timestamp, and reason.",
      );
    }
    if (protection.sourceBackup?.verified === true) {
      throw new MigrationGuardError(
        "BACKUP_STATUS_INCONSISTENT",
        "A backup-waiver manifest must not also claim that the source backup was verified.",
      );
    }
    sourceProtectionMode = "reviewer_approved_source_backup_waiver";
  } else {
    throw new MigrationGuardError(
      "SOURCE_BACKUP_OR_WAIVER_REQUIRED",
      "Choose either verified source backup protection or an explicit reviewer-approved waiver.",
    );
  }

  const reset = manifest.targetResetVerification;
  if (
    !reset ||
    reset.intentionalReset !== true ||
    reset.verifiedEmpty !== true ||
    reset.dataBackupRequired !== false ||
    reset.dataBackupStatus !== "not_required_intentionally_reset" ||
    reset.targetFingerprintSha256 !== plan.targetFingerprint.sha256 ||
    reset.emptyRecordCounts?.categories !== 0 ||
    reset.emptyRecordCounts?.exams !== 0 ||
    reset.emptyRecordCounts?.total !== 0 ||
    !validTimestamp(reset.verifiedAt) ||
    typeof reset.verifiedBy !== "string" ||
    !reset.verifiedBy.trim() ||
    reset.verifiedBy.trim() !== manifest.approvedBy.trim() ||
    reset.backupVerified === true
  ) {
    throw new MigrationGuardError(
      "TARGET_RESET_VERIFICATION_REQUIRED",
      "Approval must confirm the intentionally reset target is still empty; no target backup may be represented as verified.",
    );
  }
  if (manifest.targetWritesQuiesced !== true) {
    throw new MigrationGuardError(
      "TARGET_WRITE_FREEZE_REQUIRED",
      "Target category and exam writes must be quiesced during the migration.",
    );
  }

  return {
    approvedBy: manifest.approvedBy.trim(),
    approvedAt: manifest.approvedAt,
    sourceProtectionMode,
    targetDataBackupStatus: "not_required_intentionally_reset",
    targetDataBackupVerified: false,
    targetResetVerified: true,
    targetWritesQuiesced: true,
  };
}

export function validateTargetDatabaseURI(uri, expectedDatabase = TARGET_DB_NAME) {
  if (typeof uri !== "string" || !/^mongodb(?:\+srv)?:\/\//i.test(uri.trim())) {
    throw new MigrationGuardError(
      "MIGRATION_TARGET_URI_INVALID",
      "MIGRATION_TARGET_URI is missing or is not a valid MongoDB URI.",
    );
  }
  let uriDatabase;
  try {
    const client = new mongoose.mongo.MongoClient(uri.trim());
    uriDatabase = client.options.dbName;
  } catch {
    throw new MigrationGuardError(
      "MIGRATION_TARGET_URI_INVALID",
      "MIGRATION_TARGET_URI could not be parsed.",
    );
  }
  if (uriDatabase !== expectedDatabase) {
    throw new MigrationGuardError(
      "WRONG_TARGET_DATABASE",
      `MIGRATION_TARGET_URI resolves to ${uriDatabase}; writes are allowed only to ${expectedDatabase}.`,
      { configuredDatabase: uriDatabase, expectedDatabase },
    );
  }
  return expectedDatabase;
}

export function currentFingerprints(plan, sourceCategories, sourceExams, targetCategories, targetExams) {
  const source = buildStateFingerprint(sourceCategories, sourceExams);
  const target = buildStateFingerprint(targetCategories, targetExams);
  return {
    source,
    target,
    sourceMatchesPlan: source.sha256 === plan.sourceFingerprint?.sha256 &&
      source.categoryCount === plan.sourceFingerprint?.categoryCount &&
      source.examCount === plan.sourceFingerprint?.examCount,
    targetMatchesPlan: target.sha256 === plan.targetFingerprint?.sha256 &&
      target.categoryCount === plan.targetFingerprint?.categoryCount &&
      target.examCount === plan.targetFingerprint?.examCount,
  };
}

function expectedCount(plan, kind) {
  return kind === "category" ? 3 : 6;
}

function expectedOperations(plan, kind) {
  return kind === "category" ? plan.categoryOperations : plan.examOperations;
}

function indexByID(records) {
  return new Map(records.map((record) => [objectIDString(record?._id), record]));
}

function recordIDSet(records) {
  return records.map((record) => objectIDString(record?._id)).sort();
}

function operationIDSet(operations) {
  return operations.map((operation) => operation.targetID.toLowerCase()).sort();
}

export function detectAlreadyApplied(plan, targetCategories, targetExams) {
  if (
    targetCategories.length !== expectedCount(plan, "category") ||
    targetExams.length !== expectedCount(plan, "exam")
  ) {
    return { complete: false, conflicts: [] };
  }
  const categoryOperations = plan.categoryOperations || [];
  const examOperations = plan.examOperations || [];
  const conflicts = [];
  if (
    stableStringify(recordIDSet(targetCategories)) !==
      stableStringify(operationIDSet(categoryOperations)) ||
    stableStringify(recordIDSet(targetExams)) !==
      stableStringify(operationIDSet(examOperations))
  ) {
    return {
      complete: false,
      conflicts: [{ code: "already_applied_target_id_set_mismatch" }],
    };
  }

  const targetCategoryByID = indexByID(targetCategories);
  const targetExamByID = indexByID(targetExams);
  for (const operation of categoryOperations) {
    if (!recordMatchesDocument(
      targetCategoryByID.get(operation.targetID.toLowerCase()),
      operation.targetDocument,
      "category",
    )) {
      conflicts.push({
        code: "already_applied_category_document_mismatch",
        operationKey: operation.operationKey,
        targetID: operation.targetID,
      });
    }
  }
  for (const operation of examOperations) {
    const record = targetExamByID.get(operation.targetID.toLowerCase());
    if (!recordMatchesDocument(record, operation.targetDocument, "exam")) {
      conflicts.push({
        code: "already_applied_exam_document_mismatch",
        operationKey: operation.operationKey,
        targetID: operation.targetID,
      });
    }
    const expectedParent = operation.targetDocument?.categoryID;
    if (
      !targetCategoryByID.has(String(expectedParent).toLowerCase()) ||
      objectIDString(record?.categoryID) !== String(expectedParent).toLowerCase()
    ) {
      conflicts.push({
        code: "already_applied_exam_parent_mismatch",
        operationKey: operation.operationKey,
        targetID: operation.targetID,
      });
    }
  }
  return { complete: conflicts.length === 0, conflicts };
}

export function inspectTargetConflicts(plan, targetCategories, targetExams) {
  const conflicts = [];
  const categoryByID = indexByID(targetCategories);
  const examByID = indexByID(targetExams);
  const plannedCategoryIDs = new Set(
    plan.categoryOperations.map((operation) => operation.targetID.toLowerCase()),
  );

  for (const operation of plan.categoryOperations) {
    const existing = targetCategories.filter((record) =>
      objectIDString(record?._id) === operation.targetID.toLowerCase(),
    );
    const sameSlug = targetCategories.filter((record) =>
      normalizeSlug(record?.slug) === normalizeSlug(operation.targetDocument?.slug),
    );
    const sameName = targetCategories.filter((record) =>
      normalizeName(record?.name) === normalizeName(operation.targetDocument?.name),
    );
    if (operation.action === "create") {
      if (existing.length) {
        conflicts.push({
          code: "category_object_id_collision",
          operationKey: operation.operationKey,
          targetID: operation.targetID,
        });
      }
      if (sameSlug.length) {
        conflicts.push({
          code: "category_slug_collision",
          operationKey: operation.operationKey,
          targetIDs: sameSlug.map((record) => objectIDString(record._id)),
        });
      }
      if (sameName.length) {
        conflicts.push({
          code: "category_name_collision",
          operationKey: operation.operationKey,
          targetIDs: sameName.map((record) => objectIDString(record._id)),
        });
      }
    } else {
      const actual = categoryByID.get(operation.targetID.toLowerCase());
      if (
        existing.length !== 1 ||
        !recordMatchesDocument(actual, operation.targetDocument, "category")
      ) {
        conflicts.push({
          code: "reused_category_changed_or_missing",
          operationKey: operation.operationKey,
          targetID: operation.targetID,
        });
      }
      if (sameSlug.length !== 1 || sameName.length !== 1) {
        conflicts.push({
          code: "reused_category_identity_not_unique",
          operationKey: operation.operationKey,
          targetID: operation.targetID,
        });
      }
    }
  }

  for (const operation of plan.examOperations) {
    const expectedParent = String(operation.targetDocument.categoryID).toLowerCase();
    if (!plannedCategoryIDs.has(expectedParent)) {
      conflicts.push({
        code: "exam_parent_not_in_category_mapping",
        operationKey: operation.operationKey,
      });
    }
    const existing = targetExams.filter((record) =>
      objectIDString(record?._id) === operation.targetID.toLowerCase(),
    );
    const sameScope = (record) =>
      objectIDString(record?.categoryID) === expectedParent;
    const sameSlug = targetExams.filter((record) =>
      sameScope(record) &&
      normalizeSlug(record?.slug) === normalizeSlug(operation.targetDocument?.slug),
    );
    const sameName = targetExams.filter((record) =>
      sameScope(record) &&
      normalizeName(record?.name) === normalizeName(operation.targetDocument?.name),
    );
    if (operation.action === "create") {
      if (existing.length) {
        conflicts.push({
          code: "exam_object_id_collision",
          operationKey: operation.operationKey,
          targetID: operation.targetID,
        });
      }
      if (sameSlug.length) {
        conflicts.push({
          code: "exam_slug_collision",
          operationKey: operation.operationKey,
          targetIDs: sameSlug.map((record) => objectIDString(record._id)),
        });
      }
      if (sameName.length) {
        conflicts.push({
          code: "exam_name_collision",
          operationKey: operation.operationKey,
          targetIDs: sameName.map((record) => objectIDString(record._id)),
        });
      }
    } else {
      const actual = examByID.get(operation.targetID.toLowerCase());
      if (
        existing.length !== 1 ||
        !recordMatchesDocument(actual, operation.targetDocument, "exam") ||
        objectIDString(actual?.categoryID) !== expectedParent
      ) {
        conflicts.push({
          code: "reused_exam_changed_or_missing",
          operationKey: operation.operationKey,
          targetID: operation.targetID,
        });
      }
      if (sameSlug.length !== 1 || sameName.length !== 1) {
        conflicts.push({
          code: "reused_exam_identity_not_unique",
          operationKey: operation.operationKey,
          targetID: operation.targetID,
        });
      }
    }
  }

  const plannedCategoryCreates = new Set(
    plan.categoryOperations
      .filter((operation) => operation.action === "create")
      .map((operation) => operation.targetID.toLowerCase()),
  );
  for (const operation of plan.examOperations) {
    const parentID = String(operation.targetDocument.categoryID).toLowerCase();
    if (!categoryByID.has(parentID) && !plannedCategoryCreates.has(parentID)) {
      conflicts.push({
        code: "exam_parent_category_missing",
        operationKey: operation.operationKey,
        targetCategoryID: parentID,
      });
    }
  }
  return conflicts;
}

export function assertFreshFingerprints(plan, fingerprints) {
  if (!fingerprints.sourceMatchesPlan) {
    throw new MigrationGuardError(
      "STALE_SOURCE_PLAN",
      "Source categories or exams changed after the reviewed plan was generated.",
    );
  }
  if (!fingerprints.targetMatchesPlan) {
    throw new MigrationGuardError(
      "STALE_TARGET_PLAN",
      "Target categories or exams differ from the reviewed pre-migration plan.",
    );
  }
}

export function buildInsertOperations(plan) {
  const categoryCreates = plan.categoryOperations
    .filter((operation) => operation.action === "create")
    .map((operation) => ({ kind: "category", operation }));
  const examCreates = plan.examOperations
    .filter((operation) => operation.action === "create")
    .map((operation) => ({ kind: "exam", operation }));
  return [...categoryCreates, ...examCreates];
}

export function castAndValidateDocument(operation, Model) {
  if (operation.action !== "create") {
    throw new MigrationGuardError(
      "REUSE_OPERATION_CANNOT_INSERT",
      `Reuse operation ${operation.operationKey} must never be inserted.`,
      { operationKey: operation.operationKey },
    );
  }
  let castDocument;
  try {
    castDocument = Model.castObject(operation.targetDocument);
    castDocument = restoreExplicitNulls(operation.targetDocument, castDocument);
  } catch {
    throw new MigrationGuardError(
      "SCHEMA_CAST_FAILED",
      `Plan document ${operation.operationKey} could not be cast to its Mongoose schema.`,
      { operationKey: operation.operationKey },
    );
  }
  const validationError = new Model(castDocument).validateSync();
  if (validationError) {
    throw new MigrationGuardError(
      "SCHEMA_VALIDATION_FAILED",
      `Plan document ${operation.operationKey} failed Mongoose validation.`,
      {
        operationKey: operation.operationKey,
        paths: Object.keys(validationError.errors || {}).sort(),
      },
    );
  }
  if (
    objectIDString(castDocument?._id) !== operation.targetID.toLowerCase() ||
    (operation.kind === "exam" &&
      objectIDString(castDocument?.categoryID) !==
        operation.targetDocument.categoryID.toLowerCase())
  ) {
    throw new MigrationGuardError(
      "SCHEMA_CAST_IDENTITY_MISMATCH",
      `Plan document ${operation.operationKey} changed identity during schema casting.`,
      { operationKey: operation.operationKey },
    );
  }
  return castDocument;
}

function countSnapshot(categories, exams) {
  return { categories: categories.length, exams: exams.length };
}

function createIDMappings(plan, status) {
  const categories = [
    ...plan.categoryOperations.map((operation) => ({
      sourceID: operation.sourceID,
      sourceName: operation.sourceName,
      targetID: operation.targetID,
      action: operation.action,
      operationKey: operation.operationKey,
      status,
    })),
    ...plan.deferredCategories.map((record) => ({
      sourceID: record.sourceID,
      sourceName: record.sourceName,
      targetID: null,
      action: "defer",
      status: "deferred",
    })),
  ];
  const exams = [
    ...plan.examOperations.map((operation) => ({
      sourceID: operation.sourceID,
      sourceName: operation.sourceName,
      targetID: operation.targetID,
      targetCategoryID: operation.targetDocument.categoryID,
      action: operation.action,
      operationKey: operation.operationKey,
      status,
    })),
    ...plan.deferredExams.map((record) => ({
      sourceID: record.sourceID,
      sourceName: record.sourceName,
      targetID: null,
      targetCategoryID: null,
      action: "defer",
      status: "deferred",
    })),
  ];
  return { categories, exams };
}

function reportOperationIDs(operations, action) {
  return operations
    .filter((operation) => operation.action === action)
    .map((operation) => ({
      operationKey: operation.operationKey,
      id: operation.targetID,
      name: operation.targetName || operation.targetDocument?.name || operation.sourceName,
    }));
}

export function createMigrationResult(plan, planHash, mode) {
  return {
    phase: "M3B",
    status: "not_started",
    mode,
    generatedAt: new Date().toISOString(),
    plan: {
      path: PLAN_PATH,
      sha256: planHash,
      generatedAt: plan.generatedAt,
    },
    sourceDatabase: SOURCE_DB_NAME,
    targetDatabase: TARGET_DB_NAME,
    connectionStatuses: {
      source: "not_started",
      targetReadOnly: "not_started",
      targetWrite: "not_required",
    },
    connectionPermissions: {
      auditSource: null,
      auditTarget: null,
      migrationTarget: null,
    },
    sourceProtection: null,
    targetDataBackup: {
      required: false,
      status: "not_required_intentionally_reset",
      verified: false,
    },
    targetDatabaseInventory: { before: null, after: null },
    beforeCounts: null,
    afterCounts: null,
    expectedAfterCounts: { categories: 3, exams: 6 },
    plannedCreates: {
      categories: reportOperationIDs(plan.categoryOperations, "create"),
      exams: reportOperationIDs(plan.examOperations, "create"),
    },
    created: { categories: [], exams: [] },
    reused: {
      categories: reportOperationIDs(plan.categoryOperations, "reuse"),
      exams: reportOperationIDs(plan.examOperations, "reuse"),
    },
    deferredRecords: {
      categories: plan.deferredCategories.map((record) => ({
        sourceID: record.sourceID,
        sourceName: record.sourceName,
      })),
      exams: plan.deferredExams.map((record) => ({
        sourceID: record.sourceID,
        sourceName: record.sourceName,
      })),
    },
    transaction: { status: "not_started" },
    sourceFingerprints: { before: null, duringApply: null },
    targetFingerprints: { before: null, after: null },
    idMappings: createIDMappings(plan, "planned"),
    errors: [],
    conflicts: [],
    verification: { passed: false, checks: [] },
  };
}

export function buildMigrationSummary(result) {
  const lines = [
    "# Phase M3B Category and Exam Migration Result",
    "",
    `- Status: **${result.status}**`,
    `- Mode: \`${result.mode}\``,
    `- Plan SHA-256: \`${result.plan.sha256}\``,
    `- Source: \`${result.sourceDatabase}\``,
    `- Target: \`${result.targetDatabase}\``,
    `- Transaction: **${result.transaction.status}**`,
    `- Database writes: ${result.created.categories.length + result.created.exams.length}`,
    `- Source protection: \`${result.approval?.sourceProtectionMode || "not_applicable"}\``,
    `- Target data backup: \`${result.targetDataBackup.status}\` (verified: ${result.targetDataBackup.verified})`,
    "",
    "## Counts",
    "",
    `- Before: ${formatCounts(result.beforeCounts)}`,
    `- After: ${formatCounts(result.afterCounts)}`,
    `- Expected after approved scope: ${formatCounts(result.expectedAfterCounts)}`,
    "",
    "## Created IDs",
    "",
    `- Categories: ${formatIDList(result.created.categories)}`,
    `- Exams: ${formatIDList(result.created.exams)}`,
    "",
    "## Reused IDs",
    "",
    `- Categories: ${formatIDList(result.reused.categories)}`,
    `- Exams: ${formatIDList(result.reused.exams)}`,
    "",
    `- Deferred categories: ${result.deferredRecords.categories.length}`,
    `- Deferred exams: ${result.deferredRecords.exams.length}`,
    "",
    "## Verification",
    "",
    `- Passed: ${result.verification.passed}`,
    `- Checks: ${result.verification.checks.length}`,
    `- Conflicts: ${result.conflicts.length}`,
    `- Errors: ${result.errors.length}`,
    "",
    "The reviewed M3A plan was read-only and was not rewritten.",
    "",
  ];
  return lines.join("\n");
}

function formatCounts(counts) {
  if (!counts) return "not available";
  const categoryLabel = counts.categories === 1 ? "category" : "categories";
  const examLabel = counts.exams === 1 ? "exam" : "exams";
  return `${counts.categories} ${categoryLabel}, ${counts.exams} ${examLabel}`;
}

function formatIDList(items) {
  return items.length
    ? items.map((item) => `\`${item.id}\``).join(", ")
    : "none";
}

async function writeMigrationReports(result) {
  const directory = path.join(projectDirectory, REPORT_DIRECTORY);
  await mkdir(directory, { recursive: true });
  const idMapping = {
    phase: result.phase,
    planSha256: result.plan.sha256,
    sourceDatabase: result.sourceDatabase,
    targetDatabase: result.targetDatabase,
    categories: result.idMappings.categories,
    exams: result.idMappings.exams,
  };
  await Promise.all([
    writeFile(
      path.join(directory, RESULT_JSON_FILE),
      `${JSON.stringify(result, null, 2)}\n`,
      "utf8",
    ),
    writeFile(
      path.join(directory, RESULT_SUMMARY_FILE),
      buildMigrationSummary(result),
      "utf8",
    ),
    writeFile(
      path.join(directory, ID_MAPPING_FILE),
      `${JSON.stringify(idMapping, null, 2)}\n`,
      "utf8",
    ),
  ]);
}

async function connectScoped(uri, database, label, statuses) {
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
    throw new MigrationGuardError(
      "DATABASE_SCOPE_MISMATCH",
      `${label} connection did not resolve to the explicitly configured database.`,
    );
  }
  statuses[label] = "connected";
  return connection;
}

async function readCollection(connection, collectionName, session) {
  const options = { batchSize: 250 };
  if (session) options.session = session;
  const records = [];
  const cursor = connection.db.collection(collectionName).find({}, options);
  for await (const record of cursor) records.push(record);
  return records;
}

async function readSnapshot(connection, session) {
  const [categories, exams] = await Promise.all([
    readCollection(connection, COLLECTIONS.categories, session),
    readCollection(connection, COLLECTIONS.exams, session),
  ]);
  return { categories, exams };
}

async function readDatabaseInventory(connection) {
  const collections = await connection.db
    .listCollections({}, { nameOnly: true })
    .toArray();
  const inventory = [];
  for (const collection of collections) {
    inventory.push({
      name: collection.name,
      documentCount: await connection.db
        .collection(collection.name)
        .countDocuments({}),
    });
  }
  return inventory.sort((left, right) => left.name.localeCompare(right.name));
}

function inventoryDocumentCount(inventory) {
  return inventory.reduce((total, collection) => total + collection.documentCount, 0);
}

export function inventoryMatchesPlan(plan, inventory, state = "empty") {
  const expected = plan.targetEmptySnapshotAfterInitialization;
  if (!expected || !Array.isArray(expected.collectionNames)) return false;
  const names = inventory.map((item) => item.name).sort();
  const expectedNames = [...expected.collectionNames].sort();
  if (stableStringify(names) !== stableStringify(expectedNames)) return false;
  if (state === "empty") {
    return inventoryDocumentCount(inventory) === 0 &&
      inventory.every((item) => item.documentCount === 0);
  }
  const counts = Object.fromEntries(
    inventory.map((item) => [item.name, item.documentCount]),
  );
  return inventoryDocumentCount(inventory) === 9 &&
    counts.categories === 3 &&
    counts.exams === 6 &&
    inventory.every((item) =>
      item.name === "categories" || item.name === "exams"
        ? item.documentCount >= 0
        : item.documentCount === 0,
    );
}

async function ensureTargetCollectionsExist(connection) {
  for (const collectionName of Object.values(COLLECTIONS)) {
    const cursor = connection.db.listCollections(
      { name: collectionName },
      { nameOnly: true },
    );
    if (!(await cursor.hasNext())) {
      throw new MigrationGuardError(
        "TARGET_COLLECTION_MISSING",
        `Required target collection ${collectionName} does not exist; implicit collection creation is disabled.`,
        { collection: collectionName },
      );
    }
  }
}

async function loadModels() {
  const [{ default: CategoryModel }, { default: ExamModel }] = await Promise.all([
    import("../models/examModel/categorymodel.js"),
    import("../models/examModel/Exammodel.js"),
  ]);
  return { category: CategoryModel, exam: ExamModel };
}

function verifyTargetSnapshot(plan, snapshot, { requireExpectedCounts = false } = {}) {
  const { categories, exams } = snapshot;
  const conflicts = requireExpectedCounts
    ? []
    : inspectTargetConflicts(plan, categories, exams);
  const checks = [
    {
      name: "target_category_count",
      passed: categories.length === (requireExpectedCounts ? 3 : 0),
    },
    {
      name: "target_exam_count",
      passed: exams.length === (requireExpectedCounts ? 6 : 0),
    },
    {
      name: "planned_identities_and_slug_collisions",
      passed: conflicts.length === 0,
    },
    {
      name: "all_exam_parent_references",
      passed: conflicts.every((conflict) =>
        !conflict.code.includes("parent"),
      ),
    },
  ];

  if (requireExpectedCounts) {
    const alreadyApplied = detectAlreadyApplied(plan, categories, exams);
    conflicts.push(...alreadyApplied.conflicts);
    checks.push({
      name: "all_expected_records_match_plan",
      passed: alreadyApplied.complete,
    });
  }
  return { passed: checks.every((check) => check.passed) && conflicts.length === 0, checks, conflicts };
}

function sanitizeError(error, phase) {
  const codeValue = error?.code;
  const code = typeof codeValue === "number" || typeof codeValue === "string"
    ? String(codeValue).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60) || null
    : null;
  return {
    phase,
    errorName: String(error?.name || "Error").replace(/[^A-Za-z0-9_]/g, "").slice(0, 60),
    errorCode: code,
    message: error instanceof MigrationGuardError
      ? error.message
      : "Operation failed; sensitive driver details are omitted.",
  };
}

function summarizePlanErrors(error, result, phase) {
  result.errors.push(sanitizeError(error, phase));
  if (error instanceof MigrationGuardError && error.details) {
    result.conflicts.push({
      code: error.code,
      ...error.details,
    });
  }
}

function applyTransactionStatus(error, session, callbackStarted) {
  if (error?.hasErrorLabel?.("UnknownTransactionCommitResult")) return "unknown";
  if (
    error?.code === 20 ||
    error?.codeName === "IllegalOperation" ||
    error?.codeName === "TransactionTooLargeForCache"
  ) {
    return "unavailable";
  }
  if (session?.inTransaction?.()) return "unknown";
  return callbackStarted ? "aborted" : "unavailable";
}

export async function executeInTransaction(session, callback) {
  if (!session || typeof session.withTransaction !== "function") {
    throw new MigrationGuardError(
      "TRANSACTIONS_UNAVAILABLE",
      "The target MongoDB connection does not support transactions.",
    );
  }
  let callbackStarted = false;
  let transactionError;
  let transactionResult;
  try {
    await session.withTransaction(
      async () => {
        callbackStarted = true;
        await callback(session);
      },
      {
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
        readPreference: "primary",
      },
    );
    transactionResult = { status: "committed" };
  } catch (error) {
    error.migrationTransactionStatus =
      applyTransactionStatus(error, session, callbackStarted);
    transactionError = error;
  }
  try {
    await session.endSession();
  } catch (endError) {
    if (!transactionError) {
      endError.migrationTransactionStatus = transactionResult?.status || "unknown";
      transactionError = endError;
    }
  }
  if (transactionError) throw transactionError;
  return transactionResult;
}

function targetIdsMatchExpected(plan, snapshot) {
  return stableStringify(recordIDSet(snapshot.categories)) ===
      stableStringify(operationIDSet(plan.categoryOperations)) &&
    stableStringify(recordIDSet(snapshot.exams)) ===
      stableStringify(operationIDSet(plan.examOperations));
}

function setReportCounts(result, before, after) {
  result.beforeCounts = countSnapshot(before.categories, before.exams);
  result.afterCounts = countSnapshot(after.categories, after.exams);
}

function setCreated(result, plan) {
  result.created.categories = reportOperationIDs(plan.categoryOperations, "create");
  result.created.exams = reportOperationIDs(plan.examOperations, "create");
  result.idMappings = createIDMappings(plan, "created_or_reused");
}

function validateSourceSnapshot(plan, sourceSnapshot) {
  const current = buildStateFingerprint(sourceSnapshot.categories, sourceSnapshot.exams);
  const matches = current.sha256 === plan.sourceFingerprint.sha256 &&
    current.categoryCount === plan.sourceFingerprint.categoryCount &&
    current.examCount === plan.sourceFingerprint.examCount;
  return { current, matches };
}

function targetFingerprintMatches(plan, targetSnapshot) {
  const current = buildStateFingerprint(targetSnapshot.categories, targetSnapshot.exams);
  return {
    current,
    matches: current.sha256 === plan.targetFingerprint.sha256 &&
      current.categoryCount === plan.targetFingerprint.categoryCount &&
      current.examCount === plan.targetFingerprint.examCount,
  };
}

async function applyPlan({
  plan,
  sourceConnection,
  targetReadConnection,
  targetWriteConnection,
  models,
  result,
}) {
  await ensureTargetCollectionsExist(targetWriteConnection);
  const [sourceBefore, targetReadBefore, targetWriteBefore, targetInventory, writeInventory] = await Promise.all([
    readSnapshot(sourceConnection),
    readSnapshot(targetReadConnection),
    readSnapshot(targetWriteConnection),
    readDatabaseInventory(targetReadConnection),
    readDatabaseInventory(targetWriteConnection),
  ]);
  result.targetDatabaseInventory = { before: targetInventory, after: null };
  if (
    stableStringify(targetInventory) !== stableStringify(writeInventory)
  ) {
    throw new MigrationGuardError(
      "TARGET_CONNECTION_INVENTORY_MISMATCH",
      "Read-only and migration target connections observe different database collections or counts.",
    );
  }
  const sourceState = validateSourceSnapshot(plan, sourceBefore);
  result.sourceFingerprints.before = sourceState.current;
  if (!sourceState.matches) {
    throw new MigrationGuardError(
      "STALE_SOURCE_PLAN",
      "Source categories or exams changed after the reviewed plan was generated.",
    );
  }
  const targetReadState = targetFingerprintMatches(plan, targetReadBefore);
  const targetWriteState = targetFingerprintMatches(plan, targetWriteBefore);
  result.targetFingerprints.before = targetReadState.current;
  setReportCounts(result, targetReadBefore, targetReadBefore);
  if (
    targetReadState.current.sha256 !== targetWriteState.current.sha256 ||
    targetReadState.current.categoryCount !== targetWriteState.current.categoryCount ||
    targetReadState.current.examCount !== targetWriteState.current.examCount
  ) {
    throw new MigrationGuardError(
      "TARGET_CONNECTION_STATE_MISMATCH",
      "Read-only and migration target connections observe different category/exam state.",
    );
  }

  if (!targetReadState.matches) {
    const alreadyApplied = detectAlreadyApplied(
      plan,
      targetReadBefore.categories,
      targetReadBefore.exams,
    );
    if (alreadyApplied.complete) {
      if (!inventoryMatchesPlan(plan, targetInventory, "applied")) {
        throw new MigrationGuardError(
          "ALREADY_APPLIED_INVENTORY_MISMATCH",
          "Records match the plan but target collection inventory does not match the verified applied state.",
        );
      }
      result.status = "already_applied";
      result.transaction.status = "not_needed_idempotent";
      result.afterCounts = countSnapshot(
        targetReadBefore.categories,
        targetReadBefore.exams,
      );
      result.targetFingerprints.after = targetReadState.current;
      result.verification = {
        passed: true,
        checks: [
          { name: "plan_identity_matches", passed: true },
          { name: "all_records_match_approved_plan", passed: true },
          { name: "expected_counts", passed: true },
          { name: "all_exam_parent_references", passed: true },
        ],
      };
      return;
    }
    result.conflicts.push(...alreadyApplied.conflicts);
    throw new MigrationGuardError(
      "STALE_TARGET_PLAN",
      "Target state differs from the reviewed pre-migration plan and is not a complete exact application.",
    );
  }

  if (!inventoryMatchesPlan(plan, targetInventory, "empty")) {
    throw new MigrationGuardError(
      "TARGET_DATABASE_NOT_EMPTY",
      "The intentionally reset target no longer has the reviewed empty collection state.",
    );
  }

  const preflight = verifyTargetSnapshot(plan, targetReadBefore);
  result.verification.checks = preflight.checks;
  result.conflicts.push(...preflight.conflicts);
  if (!preflight.passed) {
    throw new MigrationGuardError(
      "TARGET_PREFLIGHT_FAILED",
      "Target identity, collision, schema-plan, or parent-reference checks failed.",
    );
  }
  if (sourceBefore.categories.length !== 13 || sourceBefore.exams.length !== 14) {
    throw new MigrationGuardError(
      "SOURCE_COUNTS_MISMATCH",
      "Source counts differ from the reviewed plan.",
    );
  }
  if (
    targetReadBefore.categories.length !== 0 ||
    targetReadBefore.exams.length !== 0
  ) {
    throw new MigrationGuardError(
      "TARGET_COUNTS_MISMATCH",
      "Target counts differ from the reviewed pre-migration plan.",
    );
  }

  const inserts = buildInsertOperations(plan);
  const session = await targetWriteConnection.startSession();
  try {
    const transactionResult = await executeInTransaction(session, async (transactionSession) => {
      const sourceDuring = await readSnapshot(sourceConnection);
      const sourceDuringState = validateSourceSnapshot(plan, sourceDuring);
      result.sourceFingerprints.duringApply = sourceDuringState.current;
      if (!sourceDuringState.matches) {
        throw new MigrationGuardError(
          "STALE_SOURCE_DURING_APPLY",
          "Source categories or exams changed immediately before transaction inserts.",
        );
      }

      const targetDuring = await readSnapshot(targetWriteConnection, transactionSession);
      const targetDuringState = targetFingerprintMatches(plan, targetDuring);
      if (!targetDuringState.matches) {
        throw new MigrationGuardError(
          "STALE_TARGET_DURING_APPLY",
          "Target categories or exams changed before transaction inserts.",
        );
      }
      const transactionPreflight = verifyTargetSnapshot(plan, targetDuring);
      if (!transactionPreflight.passed) {
        result.conflicts.push(...transactionPreflight.conflicts);
        throw new MigrationGuardError(
          "TARGET_TRANSACTION_PREFLIGHT_FAILED",
          "Target identity or reference checks failed inside the transaction.",
        );
      }

      for (const item of inserts.filter((entry) => entry.kind === "category")) {
        const document = castAndValidateDocument(item.operation, models.category);
        await targetWriteConnection.db
          .collection(COLLECTIONS.categories)
          .insertOne(document, { session: transactionSession });
      }
      for (const item of inserts.filter((entry) => entry.kind === "exam")) {
        const document = castAndValidateDocument(item.operation, models.exam);
        await targetWriteConnection.db
          .collection(COLLECTIONS.exams)
          .insertOne(document, { session: transactionSession });
      }

      const insideAfter = await readSnapshot(targetWriteConnection, transactionSession);
      const verification = verifyTargetSnapshot(plan, insideAfter, {
        requireExpectedCounts: true,
      });
      if (!verification.passed || !targetIdsMatchExpected(plan, insideAfter)) {
        result.conflicts.push(...verification.conflicts);
        throw new MigrationGuardError(
          "TRANSACTION_VERIFICATION_FAILED",
          "In-transaction count, document, or parent-reference verification failed.",
        );
      }
      result.verification = verification;
    });
    result.transaction = transactionResult;
    setCreated(result, plan);
  } catch (error) {
    result.transaction.status =
      error?.migrationTransactionStatus ||
      (error instanceof MigrationGuardError &&
        error.code === "TRANSACTIONS_UNAVAILABLE"
        ? "unavailable"
        : "aborted");
    throw error;
  }

  const after = await readSnapshot(targetReadConnection);
  const afterInventory = await readDatabaseInventory(targetReadConnection);
  result.targetDatabaseInventory.after = afterInventory;
  const afterState = targetFingerprintMatches(plan, after);
  result.afterCounts = countSnapshot(after.categories, after.exams);
  result.targetFingerprints.after = afterState.current;
  const finalVerification = verifyTargetSnapshot(plan, after, {
    requireExpectedCounts: true,
  });
  result.verification = finalVerification;
  result.conflicts.push(...finalVerification.conflicts);
  if (
    !finalVerification.passed ||
    !inventoryMatchesPlan(plan, afterInventory, "applied") ||
    !targetIdsMatchExpected(plan, after) ||
    result.afterCounts.categories !== 3 ||
    result.afterCounts.exams !== 6
  ) {
    throw new MigrationGuardError(
      "POST_COMMIT_VERIFICATION_FAILED",
      "Committed records did not pass final count, identity, or parent-reference verification.",
    );
  }
  result.status = "applied";
}

async function runDryRun({
  plan,
  sourceConnection,
  targetReadConnection,
  result,
}) {
  const [source, target, targetInventory] = await Promise.all([
    readSnapshot(sourceConnection),
    readSnapshot(targetReadConnection),
    readDatabaseInventory(targetReadConnection),
  ]);
  result.targetDatabaseInventory = {
    before: targetInventory,
    after: targetInventory,
  };
  const fingerprints = currentFingerprints(
    plan,
    source.categories,
    source.exams,
    target.categories,
    target.exams,
  );
  result.sourceFingerprints.before = fingerprints.source;
  result.targetFingerprints.before = fingerprints.target;
  result.beforeCounts = countSnapshot(target.categories, target.exams);
  result.afterCounts = result.beforeCounts;

  if (!fingerprints.sourceMatchesPlan) {
    throw new MigrationGuardError(
      "STALE_SOURCE_PLAN",
      "Source categories or exams changed after the reviewed plan was generated.",
    );
  }
  if (!fingerprints.targetMatchesPlan) {
    const alreadyApplied = detectAlreadyApplied(plan, target.categories, target.exams);
    if (alreadyApplied.complete) {
      if (!inventoryMatchesPlan(plan, targetInventory, "applied")) {
        throw new MigrationGuardError(
          "ALREADY_APPLIED_INVENTORY_MISMATCH",
          "Records match the plan but target collection inventory does not match the verified applied state.",
        );
      }
      result.status = "already_applied";
      result.transaction.status = "not_needed_idempotent";
      result.targetFingerprints.after = fingerprints.target;
      result.verification = {
        passed: true,
        checks: [
          { name: "all_records_match_reviewed_plan", passed: true },
          { name: "expected_counts", passed: true },
          { name: "all_exam_parent_references", passed: true },
        ],
      };
      return;
    }
    result.conflicts.push(...alreadyApplied.conflicts);
    throw new MigrationGuardError(
      "STALE_TARGET_PLAN",
      "Target categories or exams differ from the reviewed plan.",
    );
  }

  if (source.categories.length !== 13 || source.exams.length !== 14) {
    throw new MigrationGuardError(
      "SOURCE_COUNTS_MISMATCH",
      "Source counts differ from the reviewed plan.",
    );
  }
  if (!inventoryMatchesPlan(plan, targetInventory, "empty")) {
    throw new MigrationGuardError(
      "TARGET_DATABASE_NOT_EMPTY",
      "The intentionally reset target no longer has the reviewed empty collection state.",
    );
  }
  const verification = verifyTargetSnapshot(plan, target);
  result.verification = verification;
  result.conflicts.push(...verification.conflicts);
  if (target.categories.length !== 0 || target.exams.length !== 0) {
    throw new MigrationGuardError(
      "TARGET_COUNTS_MISMATCH",
      "Target counts differ from the reviewed pre-migration plan.",
    );
  }
  if (!verification.passed) {
    throw new MigrationGuardError(
      "TARGET_PREFLIGHT_FAILED",
      "Target identity, collision, or parent-reference checks failed.",
    );
  }
  result.status = "dry_run_ready";
}

function parseArguments(argv) {
  const result = { apply: false, approvalManifestPath: null };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--apply") {
      if (result.apply) {
        throw new MigrationGuardError("INVALID_ARGUMENTS", "Duplicate --apply flag.");
      }
      result.apply = true;
    } else if (argv[index] === "--approval-manifest") {
      const manifestPath = argv[index + 1];
      if (!manifestPath || manifestPath.startsWith("--")) {
        throw new MigrationGuardError(
          "APPROVAL_MANIFEST_PATH_REQUIRED",
          "--approval-manifest requires a path.",
        );
      }
      result.approvalManifestPath = manifestPath;
      index += 1;
    } else {
      throw new MigrationGuardError(
        "INVALID_ARGUMENTS",
        "Only --apply and --approval-manifest <path> are supported.",
      );
    }
  }
  if (!result.apply && result.approvalManifestPath) {
    throw new MigrationGuardError(
      "INVALID_ARGUMENTS",
      "--approval-manifest is only valid together with --apply.",
    );
  }
  if (result.apply && !result.approvalManifestPath) {
    throw new MigrationGuardError(
      "APPROVAL_REQUIRED",
      "--apply requires --approval-manifest <path>.",
    );
  }
  return result;
}

async function readPlanInputs() {
  const planPath = path.join(projectDirectory, PLAN_PATH);
  const summaryPath = path.join(projectDirectory, SUMMARY_PATH);
  const [planContents, summary] = await Promise.all([
    readFile(planPath, "utf8"),
    readFile(summaryPath, "utf8"),
  ]);
  let plan;
  try {
    plan = JSON.parse(planContents);
  } catch {
    throw new MigrationGuardError(
      "PLAN_JSON_INVALID",
      "The reviewed M3A plan JSON is invalid.",
    );
  }
  validateReviewedPlan(plan, summary);
  return { plan, planHash: sha256(planContents) };
}

async function readApprovalManifest(manifestPath) {
  let content;
  try {
    content = await readFile(path.resolve(process.cwd(), manifestPath), "utf8");
  } catch {
    throw new MigrationGuardError(
      "APPROVAL_MANIFEST_UNREADABLE",
      "The approval manifest could not be read.",
    );
  }
  try {
    return JSON.parse(content);
  } catch {
    throw new MigrationGuardError(
      "APPROVAL_MANIFEST_INVALID_JSON",
      "The approval manifest is not valid JSON.",
    );
  }
}

async function logResult(result) {
  await writeMigrationReports(result);
  console.log(
    `M3B ${result.mode}: status=${result.status}; ` +
      `transaction=${result.transaction.status}; ` +
      `createdCategories=${result.created.categories.length}; ` +
      `createdExams=${result.created.exams.length}; ` +
      `errors=${result.errors.length}; conflicts=${result.conflicts.length}.`,
  );
  if (result.errors.length) {
    for (const error of result.errors) {
      console.error(
        `M3B error: phase=${error.phase}; name=${error.errorName}; code=${error.errorCode || "none"}.`,
      );
    }
  }
}

export async function runCategoryExamMigration(argv = process.argv.slice(2)) {
  let plan;
  let planHash;
  let result;
  let args;
  const statuses = {
    source: "not_started",
    targetReadOnly: "not_started",
    targetWrite: "not_required",
  };
  let sourceConnection;
  let targetReadConnection;
  let targetWriteConnection;
  let phase = "local_preflight";

  try {
    args = parseArguments(argv);
    ({ plan, planHash } = await readPlanInputs());
    result = createMigrationResult(plan, planHash, args.apply ? "apply" : "dry-run");
    result.connectionStatuses = statuses;
    if (args.apply) {
      const manifest = await readApprovalManifest(args.approvalManifestPath);
      result.approval = validateApprovalManifest(manifest, plan, planHash);
      result.sourceProtection = {
        mode: result.approval.sourceProtectionMode,
        sourceBackupVerified:
          result.approval.sourceProtectionMode === "verified_source_backup",
        reviewerApprovedWaiver:
          result.approval.sourceProtectionMode ===
          "reviewer_approved_source_backup_waiver",
      };
    }

    const auditURI = process.env.AUDIT_MONGO_URI;
    if (
      typeof auditURI !== "string" ||
      !/^mongodb(?:\+srv)?:\/\//i.test(auditURI.trim())
    ) {
      throw new MigrationGuardError(
        "AUDIT_MONGO_URI_REQUIRED",
        "AUDIT_MONGO_URI is required for read-only source and target verification.",
      );
    }
    let migrationTargetURI = null;
    if (args.apply) {
      migrationTargetURI = process.env.MIGRATION_TARGET_URI;
      validateTargetDatabaseURI(migrationTargetURI, TARGET_DB_NAME);
    }

    console.log(
      `M3B mode=${result.mode}; AUDIT_MONGO_URI=${auditURI.trim() ? "available" : "missing"}; ` +
        `MIGRATION_TARGET_URI=${args.apply ? "required" : "not_used"}; ` +
        "MONGO_URI fallback=disabled; application connectDB()=unused.",
    );
    phase = "database_connection";
    sourceConnection = await connectScoped(
      auditURI.trim(),
      SOURCE_DB_NAME,
      "source",
      statuses,
    );
    targetReadConnection = await connectScoped(
      auditURI.trim(),
      TARGET_DB_NAME,
      "targetReadOnly",
      statuses,
    );
    result.connectionPermissions.auditSource =
      await verifyDatabaseReadOnly(sourceConnection, SOURCE_DB_NAME);
    result.connectionPermissions.auditTarget =
      await verifyDatabaseReadOnly(targetReadConnection, TARGET_DB_NAME);
    if (args.apply) {
      targetWriteConnection = await connectScoped(
        migrationTargetURI.trim(),
        TARGET_DB_NAME,
        "targetWrite",
        statuses,
      );
      result.connectionPermissions.migrationTarget = await verifyTargetWriter(
        targetWriteConnection,
        TARGET_DB_NAME,
        SOURCE_DB_NAME,
      );
    }
    result.connectionStatuses = { ...statuses };

    if (!args.apply) {
      phase = "dry_run";
      await runDryRun({
        plan,
        sourceConnection,
        targetReadConnection,
        result,
      });
    } else {
      phase = "apply";
      await applyPlan({
        plan,
        sourceConnection,
        targetReadConnection,
        targetWriteConnection,
        models: await loadModels(),
        result,
      });
    }
  } catch (error) {
    if (!result && plan) {
      result = createMigrationResult(plan, planHash || "unavailable", args?.apply ? "apply" : "dry-run");
    }
    if (result) {
      summarizePlanErrors(error, result, phase);
      if (result.transaction.status === "committed") {
        result.status = "post_commit_verification_failed";
      } else if (
        result.status === "not_started" ||
        result.status === "dry_run_ready"
      ) {
        result.status = "blocked";
      }
      result.connectionStatuses = { ...statuses };
    } else {
      console.error(
        `M3B preflight failed: ${sanitizeError(error, phase).errorName}; ` +
          `code=${sanitizeError(error, phase).errorCode || "none"}.`,
      );
    }
    process.exitCode = 1;
  } finally {
    for (const [label, connection] of [
      ["source", sourceConnection],
      ["targetReadOnly", targetReadConnection],
      ["targetWrite", targetWriteConnection],
    ]) {
      if (!connection) continue;
      try {
        await connection.close();
        statuses[label] = "closed";
      } catch (error) {
        if (result) summarizePlanErrors(error, result, "connection_close");
        process.exitCode = 1;
      }
    }
  }

  if (result) {
    result.connectionStatuses = { ...statuses };
    if (result.status === "dry_run_ready" || result.status === "already_applied" || result.status === "applied") {
      result.verification.passed = true;
    }
    try {
      await logResult(result);
    } catch (error) {
      console.error(
        `M3B report writing failed: ${sanitizeError(error, "report_write").errorName}; ` +
          `code=${sanitizeError(error, "report_write").errorCode || "none"}.`,
      );
      process.exitCode = 1;
    }
    if (result.status === "blocked") process.exitCode = 1;
  }
  return result;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  await runCategoryExamMigration();
}
