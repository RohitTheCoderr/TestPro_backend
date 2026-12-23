import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { getAuditErrorInfo } from "./lib/auditLegacyDataHelpers.js";
import {
  buildCategoryExamPlan,
  buildCategoryExamSummary,
  buildStateFingerprint,
} from "./lib/categoryExamMigrationPlanner.js";

const SOURCE_DB_NAME = "TestProUpdate";
const TARGET_DB_NAME = "testpro_v2_dev";
const AUDIT_URI_ENV = "AUDIT_MONGO_URI";
const COLLECTIONS = {
  categories: "categories",
  exams: "exams",
};
const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(scriptDirectory, "..");
const mappingDirectory = path.join(projectDirectory, "migration", "mapping");
const outputDirectory = path.join(projectDirectory, "migration", "plans");
const batchSize = 250;

mongoose.set("autoIndex", false);
mongoose.set("autoCreate", false);

class PlannerFailure extends Error {
  constructor({ phase, database, operation, collection, cause }) {
    super("Category and exam migration dry-run failed");
    this.name = "PlannerFailure";
    this.phase = phase;
    this.database = database;
    this.operation = operation;
    this.collection = collection;
    this.cause = cause;
  }
}

async function readJsonInput(filePath) {
  try {
    const contents = await readFile(filePath, "utf8");
    try {
      return { contents, value: JSON.parse(contents) };
    } catch (cause) {
      throw new PlannerFailure({
        phase: "local_input",
        operation: "parse_json",
        collection: path.basename(filePath),
        cause,
      });
    }
  } catch (cause) {
    if (cause instanceof PlannerFailure) throw cause;
    throw new PlannerFailure({
      phase: "local_input",
      operation: "read_file",
      collection: path.basename(filePath),
      cause,
    });
  }
}

async function readText(filePath) {
  try {
    return await readFile(filePath, "utf8");
  } catch (cause) {
    throw new PlannerFailure({
      phase: "local_input",
      operation: "read_text",
      collection: path.basename(filePath),
      cause,
    });
  }
}

async function readCollection(connection, database, collectionName) {
  try {
    const records = [];
    const cursor = connection
      .collection(collectionName)
      .find({}, { batchSize });
    for await (const record of cursor) records.push(record);
    return records;
  } catch (cause) {
    throw new PlannerFailure({
      phase: "database_operation",
      database,
      operation: "find",
      collection: collectionName,
      cause,
    });
  }
}

async function connectReadOnly(uri, database, label, statuses) {
  statuses[label] = "connecting";
  console.log(`MongoDB ${label} connection: connecting (${database}).`);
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
  } catch (cause) {
    statuses[label] = "failed";
    await connection.close().catch(() => {});
    throw new PlannerFailure({
      phase: "connection",
      database,
      operation: "connect",
      cause,
    });
  }
  if (connection.name !== database) {
    statuses[label] = "failed";
    await connection.close();
    const cause = new Error("Connected database scope mismatch");
    cause.name = "DatabaseScopeError";
    cause.code = "DATABASE_SCOPE_MISMATCH";
    throw new PlannerFailure({
      phase: "connection",
      database,
      operation: "verify_database_scope",
      cause,
    });
  }
  statuses[label] = "connected";
  console.log(`MongoDB ${label} connection: connected (${database}).`);
  return connection;
}

function prepareSchemaValidators(connection, CategoryModel, ExamModel) {
  const CategoryValidator = connection.model(
    "CategoryM3AValidation",
    CategoryModel.schema,
    COLLECTIONS.categories,
  );
  const ExamValidator = connection.model(
    "ExamM3AValidation",
    ExamModel.schema,
    COLLECTIONS.exams,
  );

  const validate = (Model, data) => {
    const input = { ...data };
    for (const field of ["_id", "categoryID"]) {
      if (typeof input[field] !== "string") continue;
      if (!/^[a-f\d]{24}$/i.test(input[field])) {
        return {
          valid: false,
          errors: [{ path: field, code: "invalid_object_id" }],
        };
      }
      input[field] = new mongoose.Types.ObjectId(input[field]);
    }
    const validationError = new Model(input).validateSync();
    if (!validationError) return { valid: true, errors: [] };
    return {
      valid: false,
      errors: Object.values(validationError.errors || {}).map((error) => ({
        path: error.path,
        kind: error.kind || "validation",
        errorName: error.name || "ValidatorError",
      })),
    };
  };

  return {
    category: (document) => validate(CategoryValidator, document),
    exam: (document) => validate(ExamValidator, document),
  };
}

function fingerprintInput(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

function getErrorSummary(error, statuses) {
  const failure = error instanceof PlannerFailure
    ? error
    : new PlannerFailure({
        phase: "planner",
        operation: "build_plan",
        cause: error,
      });
  const cause = failure.cause || failure;
  const errorInfo = getAuditErrorInfo(
    cause,
    failure.phase === "database_operation" ? "database_operation" :
      failure.phase === "connection" ? "connection" :
        failure.phase,
  );
  return {
    failure,
    errorInfo,
    statuses: `source=${statuses.source},target=${statuses.target}`,
  };
}

function logFailure(error, statuses) {
  const { failure, errorInfo, statuses: connectionStatuses } =
    getErrorSummary(error, statuses);
  console.error(
    "Category/exam dry-run failed: " +
      `phase=${failure.phase}; ` +
      `database=${failure.database || "not_applicable"}; ` +
      `operation=${failure.operation || "not_applicable"}; ` +
      `collection=${failure.collection || "not_applicable"}; ` +
      `category=${errorInfo.category}; ` +
      `errorName=${errorInfo.errorName}; ` +
      `errorCode=${errorInfo.errorCode}; ` +
      `connections(${connectionStatuses}).`,
  );
}

async function loadSchemas() {
  const [{ default: CategoryModel }, { default: ExamModel }] =
    await Promise.all([
      import("../models/examModel/categorymodel.js"),
      import("../models/examModel/Exammodel.js"),
    ]);
  return { CategoryModel, ExamModel };
}

export async function runCategoryExamPlan(options = {}) {
  const statuses = { source: "not_started", target: "not_started" };
  const uri = process.env[AUDIT_URI_ENV];
  const activeMappingDirectory = options.mappingDirectory || mappingDirectory;
  const planFileName = options.planFileName || "category-exam-plan.json";
  const summaryFileName = options.summaryFileName || "category-exam-plan-summary.md";
  let sourceConnection;
  let targetConnection;

  console.log(
    `Environment: AUDIT_MONGO_URI=${uri?.trim() ? "available" : "missing"}; ` +
      "MONGO_URI fallback=disabled; application connectDB()=unused.",
  );

  try {
    if (!uri?.trim()) {
      const cause = new Error("Required audit URI is missing");
      cause.name = "ConfigurationError";
      cause.code = "AUDIT_MONGO_URI_MISSING";
      throw new PlannerFailure({
        phase: "configuration",
        operation: "validate_environment",
        cause,
      });
    }
    if (!/^mongodb(?:\+srv)?:\/\//i.test(uri.trim())) {
      const cause = new Error("Audit URI format is invalid");
      cause.name = "ConfigurationError";
      cause.code = "AUDIT_MONGO_URI_INVALID";
      throw new PlannerFailure({
        phase: "configuration",
        operation: "validate_environment",
        cause,
      });
    }

    const connectionResults = await Promise.allSettled([
      connectReadOnly(uri.trim(), SOURCE_DB_NAME, "source", statuses),
      connectReadOnly(uri.trim(), TARGET_DB_NAME, "target", statuses),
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
    if (connectionFailures.length) {
      connectionFailures.forEach((error) => logFailure(error, statuses));
      process.exitCode = 1;
      return null;
    }

    const inputPaths = {
      categoryMapping: path.join(activeMappingDirectory, "category-mapping.json"),
      examMapping: path.join(activeMappingDirectory, "exam-mapping.json"),
      blockers: path.join(activeMappingDirectory, "migration-blockers.json"),
      mappingReview: path.join(activeMappingDirectory, "mapping-review.md"),
    };
    const [
      categoryMappingInput,
      examMappingInput,
      blockerInput,
      mappingReviewContents,
    ] = await Promise.all([
      readJsonInput(inputPaths.categoryMapping),
      readJsonInput(inputPaths.examMapping),
      readJsonInput(inputPaths.blockers),
      readText(inputPaths.mappingReview),
    ]);
    const categoryMappingReport = categoryMappingInput.value;
    const examMappingReport = examMappingInput.value;
    const blockers = blockerInput.value;
    console.log(`Dry-run: reading source (${SOURCE_DB_NAME}) categories and exams.`);
    const [sourceCategories, sourceExams] = await Promise.all([
      readCollection(sourceConnection, SOURCE_DB_NAME, COLLECTIONS.categories),
      readCollection(sourceConnection, SOURCE_DB_NAME, COLLECTIONS.exams),
    ]);
    console.log(`Dry-run: reading target (${TARGET_DB_NAME}) categories and exams.`);
    const [targetCategories, targetExams] = await Promise.all([
      readCollection(targetConnection, TARGET_DB_NAME, COLLECTIONS.categories),
      readCollection(targetConnection, TARGET_DB_NAME, COLLECTIONS.exams),
    ]);

    const schemas = await loadSchemas();
    const schemaValidators = prepareSchemaValidators(
      sourceConnection,
      schemas.CategoryModel,
      schemas.ExamModel,
    );
    const plan = buildCategoryExamPlan({
      sourceCategories,
      sourceExams,
      targetCategories,
      targetExams,
      categoryMappingReport,
      examMappingReport,
      blockers,
      sourceFingerprint: buildStateFingerprint(sourceCategories, sourceExams),
      targetFingerprint: buildStateFingerprint(targetCategories, targetExams),
      inputFingerprints: {
        categoryMapping: fingerprintInput(categoryMappingInput.contents),
        examMapping: fingerprintInput(examMappingInput.contents),
        blockers: fingerprintInput(blockerInput.contents),
        mappingReview: fingerprintInput(mappingReviewContents),
      },
      schemaValidators,
    });
    plan.sourceDatabase = SOURCE_DB_NAME;
    plan.targetDatabase = TARGET_DB_NAME;
    plan.connectionStatuses = {
      source: "connected_read_only",
      target: "connected_read_only",
    };
    plan.collectionsRead = {
      source: [
        `${SOURCE_DB_NAME}.${COLLECTIONS.categories}`,
        `${SOURCE_DB_NAME}.${COLLECTIONS.exams}`,
      ],
      target: [
        `${TARGET_DB_NAME}.${COLLECTIONS.categories}`,
        `${TARGET_DB_NAME}.${COLLECTIONS.exams}`,
      ],
    };
    Object.assign(plan, options.planMetadata || {});
    const summary = buildCategoryExamSummary(plan);

    await mkdir(outputDirectory, { recursive: true });
    await Promise.all([
      writeFile(
        path.join(outputDirectory, planFileName),
        `${JSON.stringify(plan, null, 2)}\n`,
        { encoding: "utf8", flag: "w" },
      ),
      writeFile(
        path.join(outputDirectory, summaryFileName),
        summary,
        { encoding: "utf8", flag: "w" },
      ),
    ]);

    console.log(
      `Category/exam dry-run completed. Proposed category operations: ${plan.categoryOperations.length}; ` +
      `proposed exam operations: ${plan.examOperations.length}; deferred categories: ${plan.deferredCategories.length}; ` +
      `deferred exams: ${plan.deferredExams.length}. No database writes performed.`,
    );
    return plan;
  } catch (error) {
    logFailure(error, statuses);
    process.exitCode = 1;
    return null;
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
}

if (process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await runCategoryExamPlan();
}
