import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import {
  MigrationGuardError,
  assertFreshFingerprints,
  buildInsertOperations,
  castAndValidateDocument,
  detectAlreadyApplied,
  executeInTransaction,
  inventoryMatchesPlan,
  inspectTargetConflicts,
  resolveCategoryTargets,
  validateApprovalManifest,
  validateReviewedPlan,
  validateTargetDatabaseURI,
} from "./applyCategoryExamMigration.js";
import {
  verifyDatabaseReadOnly,
  verifyTargetWriter,
} from "./lib/migrationConnectionGuards.js";

mongoose.set("autoIndex", false);
mongoose.set("autoCreate", false);

const { default: CategoryModel } = await import(
  "../models/examModel/categorymodel.js"
);

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function objectID(tail) {
  return new mongoose.Types.ObjectId(tail.padStart(24, "0"));
}

const categoryData = [
  ["category:ssc", "000000000000000000000101", "SSC", "ssc"],
  ["category:railway", "000000000000000000000102", "Railway", "railway"],
  ["category:state-exams", "000000000000000000000103", "State Exams", "state-exams"],
];
const examData = [
  ["exam:cgl", "000000000000000000000201", "SSC CGL", "cgl", 0],
  ["exam:chsl", "000000000000000000000202", "SSC CHSL", "chsl", 0],
  ["exam:mts", "000000000000000000000203", "SSC MTS", "mts", 0],
  ["exam:railway-group-d", "000000000000000000000204", "Railway Group-D", "railway-group-d", 1],
  ["exam:bpsc-tre", "000000000000000000000205", "(BPSC) School Teacher TRE 4.0", "bpsc-school-teacher-tre-4-0", 2],
  ["exam:bihar-stet", "000000000000000000000206", "Bihar STET", "bihar-stet", 2],
];

function makeOperation(operationKey, kind, sourceID, targetID, targetDocument, sourceCategoryResolution) {
  return {
    operationKey,
    kind,
    action: "create",
    sourceID,
    sourceName: targetDocument.name,
    targetID,
    targetName: targetDocument.name,
    targetSlug: targetDocument.slug,
    targetDocument,
    sourceCategoryResolution,
    reviewRequired: true,
    approved: false,
    conflicts: [],
  };
}

const categoryOperations = categoryData.map(([key, id, name, slug]) =>
  makeOperation(key, "category", id, id, {
    _id: id,
    name,
    slug,
    status: true,
  }),
);
const examOperations = examData.map(([key, id, name, slug, parentIndex]) => {
  const parent = categoryData[parentIndex];
  const categoryID = parent[1];
  return makeOperation(
    key,
    "exam",
    id,
    id,
    { _id: id, categoryID, name, slug, status: true },
    {
      sourceCategoryID: categoryID,
      categoryMappingKey: `category:${categoryID}`,
    },
  );
});
const plan = {
  phase: "M3A",
  targetStateMode: "empty_intentionally_reset",
  sourceDatabase: "TestProUpdate",
  targetDatabase: "testpro_v2_dev",
  generatedAt: "2026-12-23T09:00:00.000Z",
  approved: false,
  databaseWritesPerformed: false,
  applyCommandCreated: false,
  categoryOperations,
  examOperations,
  deferredCategories: Array.from({ length: 10 }, (_, index) => ({
    sourceID: String(index).padStart(24, "0"),
    sourceName: `Deferred category ${index}`,
  })),
  deferredExams: Array.from({ length: 8 }, (_, index) => ({
    sourceID: String(index + 20).padStart(24, "0"),
    sourceName: `Deferred exam ${index}`,
  })),
  actualCounts: {
    sourceCategories: 13,
    sourceExams: 14,
    targetCategories: 0,
    targetExams: 0,
  },
  expectedRecordCounts: {
    proposedCategoryCreates: 3,
    proposedCategoryReuses: 0,
    proposedExamCreates: 6,
    proposedExamReuses: 0,
    targetCategoriesAfterAllProposedCreates: 3,
    targetExamsAfterAllProposedCreates: 6,
  },
  sourceFingerprint: { sha256: "source-fingerprint", categoryCount: 13, examCount: 14 },
  targetFingerprint: { sha256: "target-fingerprint", categoryCount: 0, examCount: 0 },
  targetResetVerification: {
    intentionalReset: true,
    verifiedEmpty: true,
    dataBackupStatus: "not_required_intentionally_reset",
  },
  targetEmptySnapshotAfterInitialization: {
    collectionNames: ["categories", "exams"],
    documentCount: 0,
    documentCounts: { categories: 0, exams: 0 },
  },
};
const summary = [
  "Source: `TestProUpdate`",
  "Target: `testpro_v2_dev`",
  plan.generatedAt,
  plan.sourceFingerprint.sha256,
  plan.targetFingerprint.sha256,
  "| Categories | 3 | 0 | 10 |",
  "| Exams | 6 | 0 | 8 |",
  "Actual source counts: 13 categories, 14 exams.",
  "Target fingerprint (0 categories, 0 exam records).",
].join("\n");

function completeTargetState() {
  return {
    categories: plan.categoryOperations.map((operation) => operation.targetDocument),
    exams: plan.examOperations.map((operation) => operation.targetDocument),
  };
}

function approvalManifest(planHash) {
  return {
    manifestVersion: 2,
    approved: true,
    planSha256: planHash,
    sourceDatabase: "TestProUpdate",
    targetDatabase: "testpro_v2_dev",
    approvedBy: "migration-reviewer",
    approvedAt: "2026-12-23T09:00:00.000Z",
    approvedOperationKeys: [
      ...plan.categoryOperations.map((operation) => operation.operationKey),
      ...plan.examOperations.map((operation) => operation.operationKey),
    ],
    sourceProtection: {
      mode: "reviewer_approved_waiver",
      sourceBackup: { verified: false },
      reviewerApprovedWaiver: {
        approved: true,
        approvedBy: "migration-reviewer",
        approvedAt: "2026-12-23T08:30:00.000Z",
        reason: "Source backup waived for this strictly read-only migration.",
      },
    },
    targetResetVerification: {
      intentionalReset: true,
      verifiedEmpty: true,
      verifiedAt: "2026-12-23T08:35:00.000Z",
      verifiedBy: "migration-reviewer",
      targetFingerprintSha256: plan.targetFingerprint.sha256,
      emptyRecordCounts: { categories: 0, exams: 0, total: 0 },
      dataBackupRequired: false,
      dataBackupStatus: "not_required_intentionally_reset",
    },
    targetWritesQuiesced: true,
  };
}

test("missing approval is rejected before an apply can be authorized", () => {
  assert.throws(
    () => validateApprovalManifest(null, plan, "reviewed-plan-hash"),
    (error) => error instanceof MigrationGuardError &&
      error.code === "APPROVAL_REQUIRED",
  );
});

test("plan validation binds the fresh empty-target scope and leaves every operation unapproved", () => {
  const validated = validateReviewedPlan(plan, summary);
  assert.equal(validated.categories.size, 3);
  assert.equal(validated.exams.size, 6);
  assert.ok([...validated.categories.values(), ...validated.exams.values()]
    .every((operation) => operation.approved === false));
});

test("approval manifest may use an explicit source-backup waiver and must match plan hash", () => {
  const manifest = approvalManifest("expected-plan-hash");
  assert.doesNotThrow(() =>
    validateApprovalManifest(manifest, plan, "expected-plan-hash"),
  );
  assert.throws(
    () => validateApprovalManifest(
      { ...manifest, planSha256: "different-plan-hash" },
      plan,
      "expected-plan-hash",
    ),
    (error) => error.code === "APPROVAL_MANIFEST_INVALID",
  );
  assert.throws(
    () => validateTargetDatabaseURI(
      "mongodb+srv://cluster.example.net/another_database",
      "testpro_v2_dev",
    ),
    (error) => error.code === "WRONG_TARGET_DATABASE",
  );
  assert.equal(
    validateTargetDatabaseURI(
      "mongodb://migration-user:encoded%40password@localhost:27017/testpro_v2_dev",
      "testpro_v2_dev",
    ),
    "testpro_v2_dev",
  );
});

test("stale source or target fingerprints fail closed", () => {
  assert.throws(
    () => assertFreshFingerprints(plan, {
      sourceMatchesPlan: false,
      targetMatchesPlan: true,
    }),
    (error) => error.code === "STALE_SOURCE_PLAN",
  );
  assert.throws(
    () => assertFreshFingerprints(plan, {
      sourceMatchesPlan: true,
      targetMatchesPlan: false,
    }),
    (error) => error.code === "STALE_TARGET_PLAN",
  );
});

test("target preflight detects ID and normalized slug collisions", () => {
  const baseline = { categories: [], exams: [] };
  const stateOperation = plan.categoryOperations.find(
    (operation) => operation.operationKey === "category:state-exams",
  );
  const collidingCategory = {
    _id: objectID("f01"),
    name: "Different category",
    slug: "State Exams",
    status: true,
  };
  const conflicts = inspectTargetConflicts(
    plan,
    [...baseline.categories, collidingCategory],
    baseline.exams,
  );
  assert.ok(conflicts.some((conflict) =>
    conflict.code === "category_slug_collision" &&
    conflict.operationKey === stateOperation.operationKey,
  ));

  const collidingExamOperation = plan.examOperations.find(
    (operation) => operation.operationKey === "exam:chsl",
  );
  const examCollision = {
    _id: objectID("f02"),
    categoryID: collidingExamOperation.targetDocument.categoryID,
    name: "Another Exam",
    slug: "CHSL",
  };
  const examConflicts = inspectTargetConflicts(
    plan,
    baseline.categories,
    [...baseline.exams, examCollision],
  );
  assert.ok(examConflicts.some((conflict) =>
    conflict.code === "exam_slug_collision" &&
    conflict.operationKey === collidingExamOperation.operationKey,
  ));

  const idCollision = {
    ...collidingCategory,
    _id: objectID(stateOperation.targetID),
    slug: "different-slug",
    name: "Different category",
  };
  const idConflicts = inspectTargetConflicts(
    plan,
    [...baseline.categories, idCollision],
    baseline.exams,
  );
  assert.ok(idConflicts.some((conflict) =>
    conflict.code === "category_object_id_collision",
  ));
});

test("an exact complete target state is recognized as an idempotent execution", () => {
  const complete = completeTargetState();
  assert.deepEqual(
    detectAlreadyApplied(plan, complete.categories, complete.exams),
    { complete: true, conflicts: [] },
  );
  const changed = clone(complete);
  changed.exams.find((record) =>
    record._id.toString() === plan.examOperations
      .find((operation) => operation.operationKey === "exam:chsl").targetID,
  ).name = "Modified CHSL";
  assert.equal(
    detectAlreadyApplied(plan, changed.categories, changed.exams).complete,
    false,
  );
});

test("target collection inventory must match the empty reset and applied snapshots", () => {
  assert.equal(
    inventoryMatchesPlan(plan, [
      { name: "categories", documentCount: 0 },
      { name: "exams", documentCount: 0 },
    ]),
    true,
  );
  assert.equal(
    inventoryMatchesPlan(plan, [
      { name: "categories", documentCount: 0 },
      { name: "exams", documentCount: 0 },
      { name: "unexpected", documentCount: 0 },
    ]),
    false,
  );
  assert.equal(
    inventoryMatchesPlan(plan, [
      { name: "categories", documentCount: 3 },
      { name: "exams", documentCount: 6 },
    ], "applied"),
    true,
  );
});

test("transaction failures abort and never report a committed result", async () => {
  const persisted = [];
  const session = {
    active: false,
    async withTransaction(callback) {
      this.active = true;
      const before = [...persisted];
      try {
        await callback(this);
      } catch (error) {
        persisted.splice(0, persisted.length, ...before);
        this.active = false;
        throw error;
      }
      this.active = false;
    },
    inTransaction() {
      return this.active;
    },
    async endSession() {},
  };
  await assert.rejects(
    executeInTransaction(session, async () => {
      persisted.push("category-insert");
      throw new Error("simulated insert failure");
    }),
    (error) => error.migrationTransactionStatus === "aborted",
  );
  assert.deepEqual(persisted, []);
});

test("exam parent IDs resolve only through the planned category mapping", () => {
  const resolved = resolveCategoryTargets(plan);
  const railway = plan.categoryOperations.find(
    (operation) => operation.operationKey === "category:railway",
  );
  const railwayExam = plan.examOperations.find(
    (operation) => operation.operationKey === "exam:railway-group-d",
  );
  assert.equal(
    resolved.get(railway.sourceID).targetID,
    railwayExam.targetDocument.categoryID,
  );

  const invalid = clone(plan);
  invalid.examOperations.find(
    (operation) => operation.operationKey === "exam:railway-group-d",
  ).targetDocument.categoryID = invalid.categoryOperations[0].targetID;
  assert.throws(
    () => resolveCategoryTargets(invalid),
    (error) => error.code === "PARENT_CATEGORY_RESOLUTION_FAILED",
  );
});

test("all approved-scope operations are creates and no existing target is overwritten", () => {
  const inserts = buildInsertOperations(plan);
  assert.equal(inserts.filter((item) => item.kind === "category").length, 3);
  assert.equal(inserts.filter((item) => item.kind === "exam").length, 6);
  assert.ok(inserts.every((item) => item.operation.action === "create"));

  const create = plan.categoryOperations.find(
    (operation) => operation.operationKey === "category:ssc",
  );
  const reused = { ...create, action: "reuse" };
  assert.throws(
    () => castAndValidateDocument(reused, CategoryModel),
    (error) => error.code === "REUSE_OPERATION_CANNOT_INSERT",
  );
  const existing = {
    _id: objectID("f03"),
    name: "Unrelated existing record",
    slug: "ssc",
    status: true,
  };
  const original = {
    ...existing,
    _id: new mongoose.Types.ObjectId(existing._id),
  };
  const conflicts = inspectTargetConflicts(plan, [existing], []);
  assert.ok(conflicts.some((conflict) => conflict.code === "category_slug_collision"));
  assert.deepEqual(existing, original);
});

function fakeConnection(privileges) {
  return {
    db: {
      admin: () => ({
        command: async () => ({
          authInfo: {
            authenticatedUsers: [{ user: "test-user", db: "admin" }],
            authenticatedUserPrivileges: privileges,
          },
        }),
      }),
    },
  };
}

test("source audit permissions are verified read-only without any database writes", async () => {
  const sourceReadOnly = fakeConnection([{
    resource: { db: "TestProUpdate", collection: "" },
    actions: ["find", "listCollections"],
  }]);
  await assert.doesNotReject(() =>
    verifyDatabaseReadOnly(sourceReadOnly, "TestProUpdate"),
  );
  const sourceWritable = fakeConnection([{
    resource: { db: "TestProUpdate", collection: "" },
    actions: ["find", "insert"],
  }]);
  await assert.rejects(
    verifyDatabaseReadOnly(sourceWritable, "TestProUpdate"),
    (error) => error.code === "DATABASE_NOT_READ_ONLY",
  );
});

test("target writer must be scoped away from the source and have required target actions", async () => {
  const safeWriter = fakeConnection([
    {
      resource: { db: "TestProUpdate", collection: "" },
      actions: ["find"],
    },
    {
      resource: { db: "testpro_v2_dev", collection: "" },
      actions: ["insert", "createCollection", "createIndex"],
    },
  ]);
  await assert.doesNotReject(() =>
    verifyTargetWriter(safeWriter, "testpro_v2_dev", "TestProUpdate"),
  );
  const unsafeWriter = fakeConnection([
    {
      resource: { db: "TestProUpdate", collection: "" },
      actions: ["find", "remove"],
    },
    {
      resource: { db: "testpro_v2_dev", collection: "" },
      actions: ["insert", "createCollection", "createIndex"],
    },
  ]);
  await assert.rejects(
    verifyTargetWriter(unsafeWriter, "testpro_v2_dev", "TestProUpdate"),
    (error) => error.code === "TARGET_CREDENTIALS_CAN_WRITE_SOURCE",
  );
});
