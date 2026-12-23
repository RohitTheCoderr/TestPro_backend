import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import {
  buildCategoryExamPlan,
  buildStateFingerprint,
  detectIdentityConflicts,
  detectPlannedSlugCollisions,
  normalizeSlug,
  transformCategoryDocument,
  transformExamDocument,
} from "./lib/categoryExamMigrationPlanner.js";

mongoose.set("autoIndex", false);
mongoose.set("autoCreate", false);
const [{ default: CategoryModel }, { default: ExamModel }] = await Promise.all([
  import("../models/examModel/categorymodel.js"),
  import("../models/examModel/Exammodel.js"),
]);

const oid = (tail) => new mongoose.Types.ObjectId(tail.padStart(24, "0"));
const id = (value) => value.toHexString();

function schemaValidator(Model, document) {
  const input = { ...document };
  for (const field of ["_id", "categoryID"]) {
    if (typeof input[field] === "string" && /^[a-f\d]{24}$/i.test(input[field])) {
      input[field] = new mongoose.Types.ObjectId(input[field]);
    }
  }
  const error = new Model(input).validateSync();
  return {
    valid: !error,
    errors: Object.values(error?.errors || {}).map((item) => ({
      path: item.path,
      kind: item.kind || "validation",
    })),
  };
}

function makeFixture(overrides = {}) {
  const sourceSSC = oid("101");
  const sourceRailway = oid("102");
  const sourceState = oid("103");
  const sourcePractice = oid("104");
  const targetSSC = oid("201");
  const sourceCGL = oid("301");
  const sourceCHSL = oid("302");
  const sourceMTS = oid("303");
  const sourceRailwayExam = oid("304");
  const sourceBPSC = oid("305");
  const sourceSTET = oid("306");
  const sourcePracticeExam = oid("307");
  const sourceUnusedExam = oid("308");

  const sourceCategories = [
    {
      _id: sourceSSC,
      name: "SSC",
      slug: "ssc",
      categoryDetails: { details: "Legacy SSC description", otherdetails: "Legacy detail" },
      localizedName: { en: "SSC", hi: "एसएससी" },
      media: {
        logo: { url: "https://example.test/ssc.png", publicID: "ssc-logo", altText: "SSC" },
        coverImage: null,
      },
      status: true,
      displayOrder: 2,
      isFeatured: true,
      createdAt: new Date("2020-01-02T03:04:05.000Z"),
      updatedAt: new Date("2021-02-03T04:05:06.000Z"),
    },
    {
      _id: sourceRailway,
      name: "INDIAN RAILWAY",
      slug: "indian railway",
      status: true,
    },
    {
      _id: sourceState,
      name: "State Exams",
      slug: "state exams",
      categoryDetails: { details: "State exam details" },
      status: true,
      createdAt: new Date("2022-01-01T00:00:00.000Z"),
    },
    {
      _id: sourcePractice,
      name: "Computer Science",
      slug: "computer science",
      status: true,
    },
  ];

  const sourceExams = [
    {
      _id: sourceCGL,
      categoryID: sourceSSC,
      name: "CGL",
      slug: "cgl",
      status: true,
    },
    {
      _id: sourceCHSL,
      categoryID: sourceSSC,
      name: "CHSL",
      slug: "chsl",
      localizedName: { en: "CHSL", hi: "सीएचएसएल" },
      fullName: { en: "Combined Higher Secondary Level", hi: "" },
      description: { en: "Source description", hi: "" },
      media: {
        logo: { url: "https://example.test/chsl.png", publicID: "chsl-logo", altText: "CHSL" },
        coverImage: null,
      },
      officialWebsite: "https://example.test",
      displayOrder: 3,
      isFeatured: true,
      examDetails: {
        details: ["One mark per correct answer"],
        negativeMark: 0.25,
        permark: 1,
        totalQuestion: 100,
        totalmarks: 100,
        otherdetails: "Keep source marking details",
      },
      status: true,
      createdAt: new Date("2020-02-01T00:00:00.000Z"),
      updatedAt: new Date("2021-02-01T00:00:00.000Z"),
    },
    {
      _id: sourceMTS,
      categoryID: sourceSSC,
      name: "MTS ",
      slug: "mts ",
      status: true,
    },
    {
      _id: sourceRailwayExam,
      categoryID: sourceRailway,
      name: "Railway Group-D",
      slug: "rrb",
      status: true,
    },
    {
      _id: sourceBPSC,
      categoryID: sourceState,
      name: "(BPSC) School Teacher TRE 4.0",
      slug: "(bpsc) tre 4.0",
      status: true,
    },
    {
      _id: sourceSTET,
      categoryID: sourceState,
      name: "Bihar STET",
      slug: "bihar stet",
      status: true,
    },
    {
      _id: sourcePracticeExam,
      categoryID: sourcePractice,
      name: "Data Structures",
      slug: "data structures",
      status: true,
    },
    {
      _id: sourceUnusedExam,
      categoryID: sourceState,
      name: "BPSC Inter-level",
      slug: "bpsc",
      status: true,
    },
  ];

  const targetCategories = [];
  const targetExams = [];

  const categoryMappingReport = {
    mappings: [
      {
        mappingKey: `category:${id(sourceSSC)}`,
        sourceID: id(sourceSSC),
        sourceName: "SSC",
        sourceSlug: "ssc",
        proposedTargetID: null,
        proposedCanonicalSlug: "ssc",
        action: "create",
        approved: false,
      },
      {
        mappingKey: `category:${id(sourceRailway)}`,
        sourceID: id(sourceRailway),
        sourceName: "INDIAN RAILWAY",
        sourceSlug: "indian railway",
        proposedTargetID: null,
        proposedCanonicalSlug: "railway",
        action: "create",
        approved: false,
      },
      {
        mappingKey: `category:${id(sourceState)}`,
        sourceID: id(sourceState),
        sourceName: "State Exams",
        sourceSlug: "state exams",
        proposedTargetID: null,
        proposedCanonicalSlug: "state-exams",
        action: "create",
        approved: false,
      },
      {
        mappingKey: `category:${id(sourcePractice)}`,
        sourceID: id(sourcePractice),
        sourceName: "Computer Science",
        sourceSlug: "computer science",
        proposedTargetID: null,
        action: "manual_review",
        approved: false,
      },
    ],
  };

  const examMappingReport = {
    mappings: [
      {
        sourceID: id(sourceCGL),
        sourceName: "CGL",
        sourceSlug: "cgl",
        sourceCategoryID: id(sourceSSC),
        sourceTestCount: 1,
        recordRole: "government_exam",
        proposedTargetID: null,
        action: "create",
        proposedCanonicalName: "SSC CGL",
        proposedCanonicalSlug: "cgl",
      },
      {
        sourceID: id(sourceCHSL),
        sourceName: "CHSL",
        sourceSlug: "chsl",
        sourceCategoryID: id(sourceSSC),
        sourceTestCount: 1,
        recordRole: "government_exam",
        proposedCanonicalName: "CHSL",
        proposedCanonicalSlug: "chsl",
      },
      {
        sourceID: id(sourceMTS),
        sourceName: "MTS ",
        sourceSlug: "mts ",
        sourceCategoryID: id(sourceSSC),
        sourceTestCount: 1,
        recordRole: "government_exam",
        proposedCanonicalName: "MTS",
        proposedCanonicalSlug: "mts",
      },
      {
        sourceID: id(sourceRailwayExam),
        sourceName: "Railway Group-D",
        sourceSlug: "rrb",
        sourceCategoryID: id(sourceRailway),
        sourceTestCount: 1,
        recordRole: "government_exam",
        proposedCanonicalName: "Railway Group-D",
        proposedCanonicalSlug: "railway-group-d",
      },
      {
        sourceID: id(sourceBPSC),
        sourceName: "(BPSC) School Teacher TRE 4.0",
        sourceSlug: "(bpsc) tre 4.0",
        sourceCategoryID: id(sourceState),
        sourceTestCount: 1,
        recordRole: "government_exam",
        proposedCanonicalName: "(BPSC) School Teacher TRE 4.0",
        proposedCanonicalSlug: "bpsc-school-teacher-tre-4-0",
      },
      {
        sourceID: id(sourceSTET),
        sourceName: "Bihar STET",
        sourceSlug: "bihar stet",
        sourceCategoryID: id(sourceState),
        sourceTestCount: 1,
        recordRole: "government_exam",
        proposedCanonicalName: "Bihar STET",
        proposedCanonicalSlug: "bihar-stet",
      },
      {
        sourceID: id(sourcePracticeExam),
        sourceName: "Data Structures",
        sourceSlug: "data structures",
        sourceCategoryID: id(sourcePractice),
        sourceTestCount: 1,
        recordRole: "practice_subject_container",
      },
      {
        sourceID: id(sourceUnusedExam),
        sourceName: "BPSC Inter-level",
        sourceSlug: "bpsc",
        sourceCategoryID: id(sourceState),
        sourceTestCount: 0,
        recordRole: "unresolved",
      },
    ],
  };

  const schemaValidators = {
    category: (document) => schemaValidator(CategoryModel, document),
    exam: (document) => schemaValidator(ExamModel, document),
  };
  return {
    input: {
      sourceCategories,
      sourceExams,
      targetCategories,
      targetExams,
      categoryMappingReport,
      examMappingReport,
      blockers: {
        blockers: [{
          blockerKey: "later-question-blocker",
          type: "invalid_answer_indexes",
          severity: "blocking",
          count: 5,
          requiredResolution: "Review source answers.",
        }],
      },
      sourceFingerprint: buildStateFingerprint(sourceCategories, sourceExams),
      targetFingerprint: buildStateFingerprint(targetCategories, targetExams),
      schemaValidators,
      generatedAt: "2026-01-01T00:00:00.000Z",
      ...overrides,
    },
    ids: {
      sourceSSC,
      sourceRailway,
      sourceState,
      sourcePractice,
      targetSSC,
      sourceCGL,
      sourceCHSL,
      sourceMTS,
      sourceRailwayExam,
      sourceBPSC,
      sourceSTET,
      sourcePracticeExam,
      sourceUnusedExam,
    },
  };
}

test("slug normalization is deterministic and valid for target schema slugs", () => {
  assert.equal(normalizeSlug(" State Exams "), "state-exams");
  assert.equal(normalizeSlug("(BPSC) School Teacher TRE 4.0"), "bpsc-school-teacher-tre-4-0");
  assert.match(normalizeSlug("Railway Group-D"), /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
});

test("identity checks detect ObjectId and normalized slug collisions", () => {
  const candidateID = id(oid("501"));
  const records = [
    { _id: oid("502"), name: "Different Record", slug: "state exams" },
  ];
  const collisions = detectIdentityConflicts(records, {
    id: candidateID,
    name: "State Exams",
    slug: "state-exams",
  });

  assert.deepEqual(collisions.idMatches, []);
  assert.deepEqual(collisions.slugMatches, [id(records[0]._id)]);
  assert.ok(collisions.conflicts.some((item) => item.code === "normalized_slug_collision"));
});

test("planned creates with the same normalized slug in one scope are blocked", () => {
  const operations = [
    {
      operationKey: "exam:first",
      action: "create",
      sourceID: "source-one",
      targetDocument: { slug: "same-slug" },
      sourceCategoryResolution: { targetCategoryID: "target-category" },
      conflicts: [],
    },
    {
      operationKey: "exam:second",
      action: "create",
      sourceID: "source-two",
      targetDocument: { slug: "Same Slug" },
      sourceCategoryResolution: { targetCategoryID: "target-category" },
      conflicts: [],
    },
  ];
  const collisions = detectPlannedSlugCollisions([], operations);
  assert.equal(collisions.length, 1);
  assert.ok(operations.every((operation) => operation.planStatus === "blocked_conflict"));
  assert.ok(operations.every((operation) =>
    operation.conflicts.some((conflict) => conflict.code === "planned_normalized_slug_collision"),
  ));
});

test("document transforms preserve supported fields and resolve exam category IDs", () => {
  const { input, ids } = makeFixture();
  const state = input.sourceCategories.find((record) => record._id.equals(ids.sourceState));
  const stateTransform = transformCategoryDocument(state, {
    targetID: id(ids.sourceState),
    name: "State Exams",
    slug: "state-exams",
  });
  assert.equal(stateTransform.document._id, id(ids.sourceState));
  assert.equal(stateTransform.document.slug, "state-exams");
  assert.equal(stateTransform.document.categoryDetails.details, "State exam details");
  assert.equal(stateTransform.document.createdAt, "2022-01-01T00:00:00.000Z");

  const chsl = input.sourceExams.find((record) => record._id.equals(ids.sourceCHSL));
  const examTransform = transformExamDocument(chsl, {
    targetID: id(ids.sourceCHSL),
    name: "CHSL",
    slug: "chsl",
    targetCategoryID: id(ids.targetSSC),
    categoryMappingKey: `category:${id(ids.sourceSSC)}`,
  });
  assert.equal(examTransform.document.categoryID, id(ids.targetSSC));
  assert.notEqual(examTransform.document.categoryID, id(chsl.categoryID));
  assert.equal(examTransform.document.description.en, "Source description");
  assert.equal(examTransform.document.media.logo.publicID, "chsl-logo");
  assert.equal(examTransform.document.examDetails.negativeMark, 0.25);
  assert.equal(examTransform.document.createdAt, "2020-02-01T00:00:00.000Z");
  assert.ok(examTransform.transformations.some(
    (item) => item.targetField === "categoryID" &&
      item.categoryMappingKey === `category:${id(ids.sourceSSC)}`,
  ));
});

test("dry-run creates only selected government exams and resolves parents via category mappings", () => {
  const { input, ids } = makeFixture();
  const plan = buildCategoryExamPlan(input);

  assert.equal(plan.categoryOperations.length, 3);
  assert.equal(plan.examOperations.length, 6);
  assert.equal(plan.expectedRecordCounts.proposedCategoryCreates, 3);
  assert.equal(plan.expectedRecordCounts.proposedCategoryReuses, 0);
  assert.equal(plan.expectedRecordCounts.proposedExamCreates, 6);
  assert.equal(plan.expectedRecordCounts.proposedExamReuses, 0);
  assert.equal(plan.deferredCategories.length, 1);
  assert.equal(plan.deferredExams.length, 2);

  const chsl = plan.examOperations.find((operation) => operation.operationKey === "exam:chsl");
  const bpsc = plan.examOperations.find((operation) => operation.operationKey === "exam:bpsc-tre");
  const railway = plan.examOperations.find((operation) => operation.operationKey === "exam:railway-group-d");
  assert.equal(chsl.targetDocument.categoryID, id(ids.sourceSSC));
  assert.equal(chsl.targetDocument.name, "SSC CHSL");
  assert.equal(chsl.sourceCategoryResolution.categoryMappingKey, `category:${id(ids.sourceSSC)}`);
  assert.equal(bpsc.targetDocument.categoryID, id(ids.sourceState));
  assert.equal(bpsc.sourceCategoryResolution.categoryMappingKey, `category:${id(ids.sourceState)}`);
  assert.equal(railway.planStatus, "pending_parent_creation_and_manual_approval");
  assert.equal(railway.targetDocument.categoryID, id(ids.sourceRailway));

  const stateCategory = plan.categoryOperations.find(
    (operation) => operation.operationKey === "category:state-exams",
  );
  assert.equal(stateCategory.targetDocument._id, id(ids.sourceState));
  assert.equal(stateCategory.targetDocument.slug, "state-exams");
  assert.equal(plan.deferredExams[0].sourceDocument._id, id(ids.sourcePracticeExam));
  assert.equal(plan.deferredExams[0].approved, false);
  assert.ok(plan.idMappings.exams.every((mapping) => mapping.reviewRequired));
  assert.ok(
    plan.carriedForwardBlockers.blockers.every(
      (blocker) => blocker.gatesCategoryExamPlanning === false,
    ),
  );
  assert.ok(
    [...plan.categoryOperations, ...plan.examOperations].every(
      (operation) => operation.approved === false,
    ),
  );
});

test("re-running the plan treats an exact legacy-ID match as idempotent reuse", () => {
  const { input, ids } = makeFixture();
  input.targetCategories.push({
    _id: ids.sourceState,
    name: "State Exams",
    slug: "state-exams",
    status: true,
  });
  input.targetExams.push({
    _id: ids.sourceCHSL,
    categoryID: ids.sourceSSC,
    name: "SSC CHSL",
    slug: "chsl",
    status: true,
  });

  const plan = buildCategoryExamPlan(input);
  const state = plan.categoryOperations.find(
    (operation) => operation.operationKey === "category:state-exams",
  );
  const chsl = plan.examOperations.find((operation) => operation.operationKey === "exam:chsl");
  assert.equal(state.action, "reuse");
  assert.equal(state.idempotentReuse, true);
  assert.equal(state.planStatus, "already_present_same_identity");
  assert.equal(chsl.action, "reuse");
  assert.equal(chsl.idempotentReuse, true);
  assert.equal(chsl.planStatus, "pending_parent_creation_and_manual_approval");
});

test("Mongoose validation errors block a candidate create without touching a database", () => {
  const fixture = makeFixture();
  const chsl = fixture.input.sourceExams.find(
    (record) => record._id.equals(fixture.ids.sourceCHSL),
  );
  chsl.displayOrder = -1;

  const plan = buildCategoryExamPlan(fixture.input);
  const operation = plan.examOperations.find(
    (item) => item.operationKey === "exam:chsl",
  );
  assert.equal(operation.schemaValidation.valid, false);
  assert.ok(operation.conflicts.some(
    (item) => item.code === "mongoose_schema_validation_failed",
  ));
  assert.equal(operation.targetID, null);
});

test("state fingerprints are stable for identical records regardless of input order", () => {
  const { input } = makeFixture();
  const forward = buildStateFingerprint(input.sourceCategories, input.sourceExams);
  const reversed = buildStateFingerprint(
    [...input.sourceCategories].reverse(),
    [...input.sourceExams].reverse(),
  );
  assert.equal(forward.sha256, reversed.sha256);
  assert.equal(forward.categoryCount, input.sourceCategories.length);
  assert.equal(forward.examCount, input.sourceExams.length);
});
