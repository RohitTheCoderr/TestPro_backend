import { createHash } from "node:crypto";
import {
  getIdString,
  isValidObjectId,
} from "./auditLegacyDataHelpers.js";

const CATEGORY_FIELDS = [
  "name",
  "slug",
  "categoryDetails",
  "status",
  "localizedName",
  "media",
  "displayOrder",
  "isFeatured",
];
const EXAM_FIELDS = [
  "categoryID",
  "name",
  "slug",
  "localizedName",
  "fullName",
  "description",
  "media",
  "officialWebsite",
  "displayOrder",
  "isFeatured",
  "examDetails",
  "status",
];
const TIMESTAMP_FIELDS = ["createdAt", "updatedAt"];
const CATEGORY_RULES = [
  {
    key: "ssc",
    sourceName: "SSC",
    action: "reuse",
    targetName: "SSC",
    targetSlug: "ssc",
  },
  {
    key: "railway",
    sourceName: "INDIAN RAILWAY",
    action: "reuse",
    targetName: "Railway",
    targetSlug: "railway",
    conditional: true,
  },
  {
    key: "state-exams",
    sourceName: "State Exams",
    action: "create",
    targetName: "State Exams",
    targetSlug: "state-exams",
  },
];
const EXAM_RULES = [
  {
    key: "cgl",
    matches: (name) => name === "cgl",
    action: "reuse",
    targetName: "SSC CGL",
    targetSlug: "cgl",
    parentKey: "ssc",
  },
  {
    key: "chsl",
    matches: (name) => name === "chsl",
    action: "create",
    targetName: "SSC CHSL",
    targetSlug: "chsl",
    parentKey: "ssc",
  },
  {
    key: "mts",
    matches: (name) => name === "mts",
    action: "create",
    targetName: "SSC MTS",
    targetSlug: "mts",
    parentKey: "ssc",
  },
  {
    key: "railway-group-d",
    matches: (name) => name === "railway group d",
    action: "create",
    targetName: "Railway Group-D",
    targetSlug: "railway-group-d",
    parentKey: "railway",
    conditional: true,
  },
  {
    key: "bpsc-tre",
    matches: (name) =>
      name.includes("bpsc") &&
      name.includes("school teacher") &&
      name.includes("tre"),
    action: "create",
    targetName: null,
    targetSlug: null,
    parentKey: "state-exams",
  },
  {
    key: "bihar-stet",
    matches: (name) => name === "bihar stet",
    action: "create",
    targetName: "Bihar STET",
    targetSlug: "bihar-stet",
    parentKey: "state-exams",
  },
];

const hasOwn = (value, key) =>
  Object.prototype.hasOwnProperty.call(value || {}, key);

export function normalizeSlug(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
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

function objectIDText(value) {
  return getIdString(value);
}

function toPlanValue(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : String(value);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.valueOf()) ? null : value.toISOString();
  }
  if (Buffer.isBuffer(value)) {
    return { encoding: "base64", value: value.toString("base64") };
  }
  if (typeof value.toHexString === "function") {
    return value.toHexString();
  }
  if (value._bsontype && typeof value.toString === "function") {
    return value.toString();
  }
  if (Array.isArray(value)) return value.map(toPlanValue);
  if (typeof value === "object") {
    const result = {};
    for (const key of Object.keys(value).sort()) {
      const child = toPlanValue(value[key]);
      if (child !== undefined) result[key] = child;
    }
    return result;
  }
  return String(value);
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
  const result = {};
  for (const key of Object.keys(value).sort()) {
    result[key] = canonicalize(value[key]);
  }
  return result;
}

function stableStringify(value) {
  return JSON.stringify(canonicalize(value));
}

export function buildStateFingerprint(categories, exams) {
  const sortByID = (records) =>
    [...records].sort((a, b) =>
      String(objectIDText(a?._id)).localeCompare(String(objectIDText(b?._id))),
    );
  const canonicalSnapshot = {
    categories: sortByID(categories),
    exams: sortByID(exams),
  };
  const digest = createHash("sha256")
    .update(stableStringify(canonicalSnapshot))
    .digest("hex");
  return {
    algorithm: "sha256:stable-json-v1",
    sha256: digest,
    categoryCount: categories.length,
    examCount: exams.length,
  };
}

function supportedFields(kind) {
  return kind === "category" ? CATEGORY_FIELDS : EXAM_FIELDS;
}

function supportedRootFields(kind) {
  return new Set([
    "_id",
    "__v",
    ...supportedFields(kind),
    ...TIMESTAMP_FIELDS,
  ]);
}

function validDateValue(value) {
  if (value === null) return { valid: true, value: null };
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.valueOf())
    ? { valid: false, value: null }
    : { valid: true, value: date };
}

function nestedUnknownFields(kind, source) {
  const allowed = {
    categoryDetails: new Set(["_id", "details", "otherdetails"]),
    localizedName: new Set(["en", "hi"]),
    fullName: new Set(["en", "hi"]),
    description: new Set(["en", "hi"]),
    media: new Set(["logo", "coverImage"]),
    examDetails: new Set([
      "_id",
      "details",
      "negativeMark",
      "permark",
      "totalQuestion",
      "totalmarks",
      "otherdetails",
    ]),
  };
  const issues = [];
  for (const field of Object.keys(allowed)) {
    const value = source?.[field];
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const unknown = Object.keys(value).filter((key) => !allowed[field].has(key));
    for (const key of unknown) issues.push(`${field}.${key}`);
    if (field === "media") {
      for (const mediaField of ["logo", "coverImage"]) {
        const media = value[mediaField];
        if (!media || typeof media !== "object" || Array.isArray(media)) continue;
        const mediaAllowed = new Set(["url", "publicID", "altText"]);
        for (const key of Object.keys(media)) {
          if (!mediaAllowed.has(key)) issues.push(`${field}.${mediaField}.${key}`);
        }
      }
    }
  }
  return issues;
}

export function serializeSourceDocument(source, kind) {
  if (!source) return null;
  const fields = supportedFields(kind);
  const result = { _id: objectIDText(source._id) };
  for (const field of fields) {
    if (!hasOwn(source, field)) continue;
    const value = toPlanValue(source[field]);
    if (value !== undefined) result[field] = value;
  }
  for (const field of TIMESTAMP_FIELDS) {
    if (!hasOwn(source, field)) continue;
    const converted = validDateValue(source[field]);
    result[field] = converted.valid
      ? converted.value === null
        ? null
        : converted.value.toISOString()
      : { invalidTimestampType: typeof source[field] };
  }
  return result;
}

function transformDocument(source, kind, options) {
  const fields = supportedFields(kind);
  const document = { _id: options.targetID };
  const transformations = [
    {
      sourceField: "_id",
      targetField: "_id",
      transformation: options.targetID === objectIDText(source?._id)
        ? "preserve_legacy_id_if_collision_free"
        : "map_to_existing_target_id",
      sourceValue: objectIDText(source?._id),
      targetValue: options.targetID,
    },
  ];
  const conflicts = [];
  const unsupportedFields = Object.keys(source || {})
    .filter((field) => !supportedRootFields(kind).has(field))
    .sort();
  const unsupportedNestedFields = nestedUnknownFields(kind, source);

  if (!isValidObjectId(options.targetID)) {
    conflicts.push({
      code: "invalid_target_object_id",
      field: "_id",
    });
  }

  for (const field of fields) {
    if (field === "categoryID") continue;
    if (field === "name") {
      if (typeof source?.name !== "string" || source.name.trim() === "") {
        conflicts.push({ code: "missing_or_invalid_name", field: "name" });
        continue;
      }
      const value = options.name ?? source.name.trim();
      document.name = value;
      transformations.push({
        sourceField: "name",
        targetField: "name",
        transformation: value === source.name
          ? "preserve"
          : "trim_or_apply_reviewed_canonical_name",
        sourceValue: source.name,
        targetValue: value,
      });
      continue;
    }
    if (field === "slug") {
      const value = options.slug;
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value || "")) {
        conflicts.push({ code: "invalid_proposed_slug", field: "slug" });
        continue;
      }
      document.slug = value;
      transformations.push({
        sourceField: "slug",
        targetField: "slug",
        transformation: value === source.slug
          ? "preserve"
          : "normalize_to_proposed_canonical_slug",
        sourceValue: source.slug ?? null,
        targetValue: value,
      });
      continue;
    }
    if (!hasOwn(source, field)) continue;
    document[field] = toPlanValue(source[field]);
    transformations.push({
      sourceField: field,
      targetField: field,
      transformation: "preserve_supported_source_value",
    });
  }

  if (kind === "exam") {
    if (!options.targetCategoryID || !isValidObjectId(options.targetCategoryID)) {
      conflicts.push({
        code: "unresolved_target_category_id",
        field: "categoryID",
      });
    } else {
      document.categoryID = options.targetCategoryID;
      transformations.push({
        sourceField: "categoryID",
        targetField: "categoryID",
        transformation: objectIDText(source?.categoryID) === options.targetCategoryID
          ? "resolve_through_category_mapping_same_id"
          : "resolve_through_category_mapping",
        sourceValue: objectIDText(source?.categoryID),
        targetValue: options.targetCategoryID,
        categoryMappingKey: options.categoryMappingKey,
      });
    }
  }

  for (const field of TIMESTAMP_FIELDS) {
    if (!hasOwn(source, field)) continue;
    const converted = validDateValue(source[field]);
    if (!converted.valid) {
      conflicts.push({ code: "invalid_timestamp_omitted", field });
      continue;
    }
    document[field] = converted.value === null
      ? null
      : converted.value.toISOString();
    transformations.push({
      sourceField: field,
      targetField: field,
      transformation: "preserve_valid_timestamp",
    });
  }

  if (unsupportedFields.length) {
    conflicts.push({
      code: "unsupported_source_fields_not_copied",
      fields: unsupportedFields,
    });
  }
  if (unsupportedNestedFields.length) {
    conflicts.push({
      code: "unsupported_nested_fields_not_copied",
      fields: unsupportedNestedFields,
    });
  }

  return {
    document,
    transformations,
    conflicts,
    unsupportedFields,
    unsupportedNestedFields,
  };
}

export function transformCategoryDocument(source, options) {
  return transformDocument(source, "category", options);
}

export function transformExamDocument(source, options) {
  return transformDocument(source, "exam", options);
}

function sameID(left, right) {
  return Boolean(left && right && objectIDText(left) === objectIDText(right));
}

function targetIdentityMatches(record, { id, name, slug, parentID }) {
  return sameID(record?._id, id) &&
    normalizeName(record?.name) === normalizeName(name) &&
    normalizeSlug(record?.slug) === normalizeSlug(slug) &&
    (parentID === undefined || sameID(record?.categoryID, parentID));
}

export function detectIdentityConflicts(records, candidate) {
  const scopeMatch = (record) =>
    candidate.parentID === undefined ||
    sameID(record?.categoryID, candidate.parentID);
  const idMatches = records.filter((record) => sameID(record?._id, candidate.id));
  const nameMatches = records.filter(
    (record) =>
      scopeMatch(record) &&
      normalizeName(record?.name) === normalizeName(candidate.name),
  );
  const slugMatches = records.filter(
    (record) =>
      scopeMatch(record) &&
      normalizeSlug(record?.slug) === normalizeSlug(candidate.slug),
  );
  const idempotentRecord = idMatches.find((record) =>
    targetIdentityMatches(record, candidate),
  );
  return {
    idMatches: idMatches.map((record) => objectIDText(record._id)),
    nameMatches: nameMatches.map((record) => objectIDText(record._id)),
    slugMatches: slugMatches.map((record) => objectIDText(record._id)),
    idempotentRecordID: idempotentRecord
      ? objectIDText(idempotentRecord._id)
      : null,
    conflicts: [
      ...idMatches
        .filter((record) => !targetIdentityMatches(record, candidate))
        .map((record) => ({
          code: "object_id_collision",
          targetID: objectIDText(record._id),
        })),
      ...nameMatches
        .filter((record) => !sameID(record._id, candidate.id))
        .map((record) => ({
          code: "normalized_name_collision",
          targetID: objectIDText(record._id),
        })),
      ...slugMatches
        .filter((record) => !sameID(record._id, candidate.id))
        .map((record) => ({
          code: "normalized_slug_collision",
          targetID: objectIDText(record._id),
        })),
    ],
  };
}

function getMappingBySourceID(report, sourceID) {
  return (report?.mappings || []).find(
    (row) => String(row.sourceID) === String(sourceID),
  ) || null;
}

function sourceRecordMap(records) {
  return new Map(records.map((record) => [objectIDText(record._id), record]));
}

function validateWith(validator, document, kind) {
  if (typeof validator !== "function") {
    return {
      valid: false,
      errors: [{ path: "schema", code: "schema_validator_unavailable", kind }],
    };
  }
  try {
    const result = validator(document);
    return result && typeof result.valid === "boolean"
      ? result
      : { valid: false, errors: [{ path: "schema", code: "invalid_validator_result" }] };
  } catch (error) {
    return {
      valid: false,
      errors: [{
        path: "schema",
        code: "schema_validator_threw",
        errorName: String(error?.name || "Error").slice(0, 60),
      }],
    };
  }
}

function validateSourceMappingIdentity(mapping, source, kind) {
  const conflicts = [];
  if (!mapping || String(mapping.sourceID) !== objectIDText(source?._id)) {
    conflicts.push({ code: `m2_${kind}_source_id_mismatch` });
    return conflicts;
  }
  if (normalizeName(mapping.sourceName) !== normalizeName(source?.name)) {
    conflicts.push({ code: `m2_${kind}_source_name_changed` });
  }
  if (normalizeSlug(mapping.sourceSlug) !== normalizeSlug(source?.slug)) {
    conflicts.push({ code: `m2_${kind}_source_slug_changed` });
  }
  return conflicts;
}

function schemaConflict(validation, conflicts) {
  if (!validation.valid) {
    conflicts.push({
      code: "mongoose_schema_validation_failed",
      errors: validation.errors,
    });
  }
}

function categorySourceReference(exam, sourceCategories, categoryPlans, categoryMappingReport) {
  const sourceCategoryID = objectIDText(exam?.categoryID);
  const sourceCategory = sourceCategories.get(sourceCategoryID) || null;
  const m2Mapping = getMappingBySourceID(categoryMappingReport, sourceCategoryID);
  const categoryPlan = categoryPlans.get(sourceCategoryID) || null;
  return {
    sourceCategoryID,
    sourceCategoryName: sourceCategory?.name ?? null,
    sourceCategoryFound: Boolean(sourceCategory),
    categoryMappingKey: m2Mapping?.mappingKey ?? null,
    categoryAction: categoryPlan?.action ?? "defer",
    targetCategoryID: categoryPlan?.targetID ?? null,
    resolutionStatus: !sourceCategory
      ? "broken_source_category_reference"
      : !m2Mapping
        ? "missing_m2_category_mapping"
        : categoryPlan?.targetID
          ? categoryPlan.planStatus
          : "category_deferred_or_blocked",
  };
}

function buildCategoryOperations({
  sourceCategories,
  targetCategories,
  categoryMappingReport,
  schemaValidators,
}) {
  const sourceByID = sourceRecordMap(sourceCategories);
  const targetByID = sourceRecordMap(targetCategories);
  const plans = new Map();
  const operations = [];
  const selectedSourceIDs = new Set();
  const selectionConflicts = [];

  for (const rule of CATEGORY_RULES) {
    const mappingRows = (categoryMappingReport?.mappings || []).filter(
      (row) => normalizeName(row.sourceName) === normalizeName(rule.sourceName),
    );
    if (mappingRows.length !== 1) {
      selectionConflicts.push({
        code: mappingRows.length === 0
          ? "category_mapping_missing"
          : "duplicate_category_mapping_name",
        rule: rule.key,
        mappingCount: mappingRows.length,
      });
      continue;
    }

    const m2 = mappingRows[0];
    const source = sourceByID.get(String(m2.sourceID));
    if (!source) {
      selectionConflicts.push({
        code: "source_category_missing",
        rule: rule.key,
        sourceID: String(m2.sourceID),
      });
      continue;
    }
    selectedSourceIDs.add(objectIDText(source._id));
    const operationConflicts = [];
    const sourceID = objectIDText(source._id);
    operationConflicts.push(
      ...validateSourceMappingIdentity(m2, source, "category"),
    );
    if (normalizeName(source.name) !== normalizeName(rule.sourceName)) {
      operationConflicts.push({ code: "source_category_name_does_not_match_plan_rule" });
    }
    const sourceSchemaValidation = validateWith(
      schemaValidators.category,
      serializeSourceDocument(source, "category"),
      "category_source",
    );
    const mappingTargetID = m2.proposedTargetID
      ? String(m2.proposedTargetID)
      : null;

    const shouldReuseTarget = rule.action === "reuse" && m2.action === "reuse";

    if (shouldReuseTarget) {
      const candidate = mappingTargetID
        ? targetByID.get(mappingTargetID)
        : null;
      if (!candidate) {
        operationConflicts.push({
          code: "reuse_target_missing_or_stale",
          mappingTargetID,
        });
      }
      if (
        candidate &&
        (normalizeName(candidate.name) !== normalizeName(rule.targetName) ||
          normalizeSlug(candidate.slug) !== normalizeSlug(rule.targetSlug))
      ) {
        operationConflicts.push({
          code: "reuse_target_identity_mismatch",
          targetID: objectIDText(candidate._id),
        });
      }
      const duplicateSlugTargets = targetCategories.filter(
        (record) =>
          normalizeSlug(record.slug) === normalizeSlug(rule.targetSlug),
      );
      if (duplicateSlugTargets.length > 1) {
        operationConflicts.push({
          code: "duplicate_target_category_slug",
          targetIDs: duplicateSlugTargets.map((record) => objectIDText(record._id)),
        });
      }
      const duplicateNameTargets = targetCategories.filter(
        (record) => normalizeName(record.name) === normalizeName(rule.targetName),
      );
      if (duplicateNameTargets.length > 1) {
        operationConflicts.push({
          code: "duplicate_target_category_name",
          targetIDs: duplicateNameTargets.map((record) => objectIDText(record._id)),
        });
      }
      const sourceIDCollision = targetByID.get(sourceID);
      if (sourceIDCollision && !sameID(sourceIDCollision._id, candidate?._id)) {
        operationConflicts.push({
          code: "legacy_category_id_collides_with_other_target",
          targetID: objectIDText(sourceIDCollision._id),
        });
      }
      const candidateValidation = candidate
        ? validateWith(
            schemaValidators.category,
            serializeSourceDocument(candidate, "category"),
            "category_target",
          )
        : { valid: false, errors: [{ code: "reuse_target_missing" }] };
      schemaConflict(candidateValidation, operationConflicts);
      const operation = {
        operationKey: `category:${rule.key}`,
        kind: "category",
        action: "reuse",
        sourceID,
        sourceName: source.name,
        targetID: candidate ? objectIDText(candidate._id) : mappingTargetID,
        targetName: candidate?.name ?? rule.targetName,
        targetSlug: candidate?.slug ?? rule.targetSlug,
        sourceDocument: serializeSourceDocument(source, "category"),
        targetDocument: candidate
          ? serializeSourceDocument(candidate, "category")
          : null,
        sourceSchemaValidation,
        targetSchemaValidation: candidateValidation,
        identityValidation: {
          sourceNormalizedName: normalizeName(source.name),
          targetNormalizedName: candidate ? normalizeName(candidate.name) : null,
          sourceNormalizedSlug: normalizeSlug(source.slug),
          targetNormalizedSlug: candidate ? normalizeSlug(candidate.slug) : null,
          candidateIDFromM2: mappingTargetID,
          candidateFoundInTarget: Boolean(candidate),
          manualIdentityConfirmationRequired: Boolean(rule.conditional),
        },
        fieldTransformations: [],
        conflicts: operationConflicts,
        planStatus: operationConflicts.length
          ? "blocked_conflict"
          : rule.conditional
            ? "conditional_pending_identity_confirmation"
            : "pending_manual_approval",
        reviewRequired: true,
        approved: false,
      };
      operations.push(operation);
      plans.set(sourceID, {
        action: "reuse",
        targetID: candidate ? objectIDText(candidate._id) : null,
        planStatus: operation.planStatus,
        operationKey: operation.operationKey,
      });
      continue;
    }

    const transformed = transformCategoryDocument(source, {
      targetID: sourceID,
      name: rule.targetName,
      slug: rule.targetSlug,
    });
    const identity = detectIdentityConflicts(targetCategories, {
      id: sourceID,
      name: rule.targetName,
      slug: rule.targetSlug,
    });
    operationConflicts.push(...identity.conflicts);
    const idempotentTarget = identity.idempotentRecordID
      ? targetByID.get(identity.idempotentRecordID)
      : null;
    if (!idempotentTarget) operationConflicts.push(...transformed.conflicts);
    const schemaValidation = idempotentTarget
      ? validateWith(
          schemaValidators.category,
          serializeSourceDocument(idempotentTarget, "category"),
          "category_target",
        )
      : validateWith(
          schemaValidators.category,
          transformed.document,
          "category_create",
        );
    schemaConflict(schemaValidation, operationConflicts);
    const action = idempotentTarget ? "reuse" : "create";
    const operation = {
      operationKey: `category:${rule.key}`,
      kind: "category",
      action,
      sourceID,
      sourceName: source.name,
      proposedTargetID: operationConflicts.length ? null : sourceID,
      targetID: idempotentTarget
        ? objectIDText(idempotentTarget._id)
        : operationConflicts.length
          ? null
          : sourceID,
      sourceDocument: serializeSourceDocument(source, "category"),
      targetDocument: idempotentTarget
        ? serializeSourceDocument(idempotentTarget, "category")
        : transformed.document,
      fieldTransformations: transformed.transformations,
      unsupportedFields: [
        ...transformed.unsupportedFields,
        ...transformed.unsupportedNestedFields,
      ],
      schemaValidation,
      identityValidation: identity,
      conflicts: operationConflicts,
      idempotentReuse: Boolean(idempotentTarget),
      planStatus: operationConflicts.length
        ? "blocked_conflict"
        : idempotentTarget
          ? "already_present_same_identity"
          : "pending_manual_approval",
      reviewRequired: true,
      approved: false,
    };
    if (!operation.schemaValidation.valid && !operationConflicts.length) {
      operation.conflicts.push({
        code: "mongoose_schema_validation_failed",
        errors: operation.schemaValidation.errors,
      });
      operation.planStatus = "blocked_conflict";
      operation.targetID = null;
      operation.proposedTargetID = null;
    }
    operations.push(operation);
    plans.set(sourceID, {
      action,
      targetID: operation.targetID,
      planStatus: operation.planStatus,
      operationKey: operation.operationKey,
    });
  }

  const deferred = sourceCategories
    .filter((source) => !selectedSourceIDs.has(objectIDText(source._id)))
    .map((source) => ({
      sourceID: objectIDText(source._id),
      sourceName: source.name ?? null,
      sourceDocument: serializeSourceDocument(source, "category"),
      status: "deferred_pending",
      reason: "Not included in the Phase M3A category plan; preserve source identity for later review.",
      reviewRequired: true,
      approved: false,
    }));

  return { operations, deferred, plans, selectionConflicts };
}

export function detectPlannedSlugCollisions(categoryOperations, examOperations) {
  const grouped = new Map();
  for (const operation of categoryOperations) {
    if (operation.action !== "create") continue;
    const slug = normalizeSlug(operation.targetDocument?.slug);
    if (!slug) continue;
    const key = `category:${slug}`;
    const group = grouped.get(key) || [];
    group.push(operation);
    grouped.set(key, group);
  }
  for (const operation of examOperations) {
    if (operation.action !== "create") continue;
    const slug = normalizeSlug(operation.targetDocument?.slug);
    const parentID = operation.sourceCategoryResolution?.targetCategoryID;
    if (!slug || !parentID) continue;
    const key = `exam:${parentID}:${slug}`;
    const group = grouped.get(key) || [];
    group.push(operation);
    grouped.set(key, group);
  }
  const collisions = [];
  for (const [scopeKey, operations] of grouped) {
    const uniqueIDs = new Set(operations.map((operation) => operation.sourceID));
    if (uniqueIDs.size < 2) continue;
    collisions.push({
      scopeKey,
      operations: operations.map((operation) => operation.operationKey),
      sourceIDs: [...uniqueIDs],
    });
    for (const operation of operations) {
      operation.conflicts.push({
        code: "planned_normalized_slug_collision",
        scopeKey,
        operationKeys: operations.map((item) => item.operationKey),
      });
      operation.targetID = null;
      operation.proposedTargetID = null;
      operation.planStatus = "blocked_conflict";
    }
  }
  return collisions;
}

function resolveExamParent(exam, sourceCategories, categoryBuild, categoryMappingReport) {
  return categorySourceReference(
    exam,
    sourceCategories,
    categoryBuild.plans,
    categoryMappingReport,
  );
}

function buildExamOperations({
  sourceExams,
  targetExams,
  sourceCategories,
  targetCategories,
  categoryBuild,
  categoryMappingReport,
  examMappingReport,
  schemaValidators,
}) {
  const sourceByID = sourceRecordMap(sourceExams);
  const targetByID = sourceRecordMap(targetExams);
  const targetCategoryByID = sourceRecordMap(targetCategories);
  const selectedSourceIDs = new Set();
  const operations = [];
  const deferred = [];
  const selectionConflicts = [];
  const examRows = examMappingReport?.mappings || [];

  for (const rule of EXAM_RULES) {
    const matchingRows = examRows.filter(
      (row) =>
        row.recordRole === "government_exam" &&
        row.sourceTestCount > 0 &&
        rule.matches(normalizeName(row.sourceName)),
    );
    if (matchingRows.length !== 1) {
      selectionConflicts.push({
        code: matchingRows.length === 0
          ? "exam_mapping_missing"
          : "duplicate_exam_mapping_name",
        rule: rule.key,
        mappingCount: matchingRows.length,
      });
      continue;
    }
    const m2 = matchingRows[0];
    const source = sourceByID.get(String(m2.sourceID));
    if (!source) {
      selectionConflicts.push({
        code: "source_exam_missing",
        rule: rule.key,
        sourceID: String(m2.sourceID),
      });
      continue;
    }
    selectedSourceIDs.add(objectIDText(source._id));
    const sourceID = objectIDText(source._id);
    const operationConflicts = [];
    operationConflicts.push(
      ...validateSourceMappingIdentity(m2, source, "exam"),
    );
    if (!sameID(source.categoryID, m2.sourceCategoryID)) {
      operationConflicts.push({
        code: "m2_exam_source_category_changed",
        m2SourceCategoryID: m2.sourceCategoryID ?? null,
        actualSourceCategoryID: objectIDText(source.categoryID),
      });
    }
    const parent = resolveExamParent(
      source,
      sourceRecordMap(sourceCategories),
      categoryBuild,
      categoryMappingReport,
    );
    const parentOperation = categoryBuild.plans.get(parent.sourceCategoryID);
    const targetCategoryID = parent.targetCategoryID;
    const sourceSchemaValidation = validateWith(
      schemaValidators.exam,
      serializeSourceDocument(source, "exam"),
      "exam_source",
    );

    if (!parent.sourceCategoryFound || !parent.categoryMappingKey) {
      operationConflicts.push({
        code: "source_category_mapping_unresolved",
        sourceCategoryID: parent.sourceCategoryID,
      });
    }
    if (!targetCategoryID || !targetCategoryByID.has(targetCategoryID)) {
      const plannedCategoryCreate = parentOperation?.action === "create" &&
        parentOperation?.targetID === targetCategoryID;
      if (!plannedCategoryCreate) {
        operationConflicts.push({
          code: "target_category_mapping_unresolved",
          sourceCategoryID: parent.sourceCategoryID,
          targetCategoryID,
        });
      }
    }

    const targetName = rule.targetName || m2.proposedCanonicalName || source.name?.trim();
    const targetSlug = rule.targetSlug || m2.proposedCanonicalSlug;
    const transformations = transformExamDocument(source, {
      targetID: sourceID,
      name: targetName,
      slug: targetSlug,
      targetCategoryID,
      categoryMappingKey: parent.categoryMappingKey,
    });

    const shouldReuseTarget = rule.action === "reuse" && m2.action === "reuse";
    let action = shouldReuseTarget ? "reuse" : "create";
    let targetDocument = null;
    let targetID = null;
    let schemaValidation;
    let identityValidation = null;
    let idempotentReuse = false;
    let planStatus = "pending_manual_approval";

    if (shouldReuseTarget) {
      const candidateID = m2.proposedTargetID
        ? String(m2.proposedTargetID)
        : null;
      const candidate = candidateID ? targetByID.get(candidateID) : null;
      if (!candidate) {
        operationConflicts.push({
          code: "reuse_target_missing_or_stale",
          mappingTargetID: candidateID,
        });
      }
      if (
        candidate &&
        (normalizeName(candidate.name) !== normalizeName(targetName) ||
          normalizeSlug(candidate.slug) !== normalizeSlug(targetSlug) ||
          !sameID(candidate.categoryID, targetCategoryID))
      ) {
        operationConflicts.push({
          code: "reuse_target_identity_or_category_mismatch",
          targetID: objectIDText(candidate._id),
          targetCategoryID: objectIDText(candidate.categoryID),
          resolvedCategoryID: targetCategoryID,
        });
      }
      const otherSlugMatches = targetExams.filter(
        (record) =>
          sameID(record.categoryID, targetCategoryID) &&
          normalizeSlug(record.slug) === normalizeSlug(targetSlug),
      );
      if (otherSlugMatches.length > 1) {
        operationConflicts.push({
          code: "duplicate_target_exam_slug_in_category",
          targetIDs: otherSlugMatches.map((record) => objectIDText(record._id)),
        });
      }
      const otherNameMatches = targetExams.filter(
        (record) =>
          sameID(record.categoryID, targetCategoryID) &&
          normalizeName(record.name) === normalizeName(targetName),
      );
      if (otherNameMatches.length > 1) {
        operationConflicts.push({
          code: "duplicate_target_exam_name_in_category",
          targetIDs: otherNameMatches.map((record) => objectIDText(record._id)),
        });
      }
      const sourceIDCollision = targetByID.get(sourceID);
      if (sourceIDCollision && !sameID(sourceIDCollision._id, candidate?._id)) {
        operationConflicts.push({
          code: "legacy_exam_id_collides_with_other_target",
          targetID: objectIDText(sourceIDCollision._id),
        });
      }
      targetDocument = candidate
        ? serializeSourceDocument(candidate, "exam")
        : null;
      targetID = candidate ? objectIDText(candidate._id) : candidateID;
      schemaValidation = candidate
        ? validateWith(
            schemaValidators.exam,
            serializeSourceDocument(candidate, "exam"),
            "exam_target",
          )
        : { valid: false, errors: [{ code: "reuse_target_missing" }] };
      schemaConflict(schemaValidation, operationConflicts);
      planStatus = operationConflicts.length
        ? "blocked_conflict"
        : "pending_manual_approval";
      identityValidation = {
        candidateIDFromM2: candidateID,
        candidateFoundInTarget: Boolean(candidate),
        sourceSlug: normalizeSlug(source.slug),
        proposedSlug: normalizeSlug(targetSlug),
        targetParentIDMatchesResolvedCategory: Boolean(
          candidate && sameID(candidate.categoryID, targetCategoryID),
        ),
      };
    } else {
      identityValidation = detectIdentityConflicts(targetExams, {
        id: sourceID,
        name: targetName,
        slug: targetSlug,
        parentID: targetCategoryID,
      });
      operationConflicts.push(...identityValidation.conflicts);
      const idempotentTarget = identityValidation.idempotentRecordID
        ? targetByID.get(identityValidation.idempotentRecordID)
        : null;
      if (!idempotentTarget) {
        operationConflicts.push(...transformations.conflicts);
      }
      schemaValidation = idempotentTarget
        ? validateWith(
            schemaValidators.exam,
            serializeSourceDocument(idempotentTarget, "exam"),
            "exam_target",
          )
        : validateWith(
            schemaValidators.exam,
            transformations.document,
            "exam_create",
          );
      schemaConflict(schemaValidation, operationConflicts);
      if (idempotentTarget) {
        action = "reuse";
        targetID = objectIDText(idempotentTarget._id);
        targetDocument = serializeSourceDocument(idempotentTarget, "exam");
        idempotentReuse = true;
      } else {
        targetID = operationConflicts.length ? null : sourceID;
        targetDocument = transformations.document;
      }
      if (
        parentOperation?.planStatus === "conditional_pending_identity_confirmation"
      ) {
        planStatus = "conditional_pending_category_identity_confirmation";
      } else if (parentOperation?.planStatus === "pending_manual_approval" &&
        parentOperation?.action === "create") {
        planStatus = "pending_parent_creation_and_manual_approval";
      } else if (parentOperation?.planStatus === "blocked_conflict") {
        operationConflicts.push({
          code: "parent_category_plan_blocked",
          categoryOperationKey: parentOperation.operationKey,
        });
        planStatus = "blocked_conflict";
      } else {
        planStatus = operationConflicts.length
          ? "blocked_conflict"
          : idempotentReuse
            ? "already_present_same_identity"
            : "pending_manual_approval";
      }
      if (operationConflicts.length) {
        targetID = idempotentTarget ? objectIDText(idempotentTarget._id) : null;
        planStatus = "blocked_conflict";
      }
    }

    if (
      rule.conditional &&
      parentOperation?.action === "reuse" &&
      planStatus !== "blocked_conflict"
    ) {
      planStatus = "conditional_pending_category_identity_confirmation";
    }
    const operation = {
      operationKey: `exam:${rule.key}`,
      kind: "exam",
      action,
      sourceID,
      sourceName: source.name,
      targetID,
      targetName,
      targetSlug,
      sourceDocument: serializeSourceDocument(source, "exam"),
      targetDocument,
      sourceSchemaValidation,
      schemaValidation,
      sourceCategoryResolution: parent,
      fieldTransformations: transformations.transformations,
      unsupportedFields: [
        ...transformations.unsupportedFields,
        ...transformations.unsupportedNestedFields,
      ],
      identityValidation,
      conflicts: operationConflicts,
      idempotentReuse,
      reviewRequired: true,
      approved: false,
      planStatus,
    };
    operations.push(operation);
  }

  for (const source of sourceExams) {
    const sourceID = objectIDText(source._id);
    if (selectedSourceIDs.has(sourceID)) continue;
    const parent = resolveExamParent(
      source,
      sourceRecordMap(sourceCategories),
      categoryBuild,
      categoryMappingReport,
    );
    const m2 = getMappingBySourceID(examMappingReport, sourceID);
    const practiceContainer =
      m2?.recordRole === "practice_subject_container" ||
      m2?.recordRole === "practice_container_unresolved";
    deferred.push({
      sourceID,
      sourceName: source.name ?? null,
      sourceDocument: serializeSourceDocument(source, "exam"),
      sourceCategoryResolution: parent,
      status: "deferred_pending",
      reason: practiceContainer
        ? "Legacy practice-subject container; do not migrate as a government Exam in Phase M3A."
        : (m2?.sourceTestCount || 0) === 0
          ? "Exam has no tests in the reviewed mapping and is deferred from Phase M3A."
          : "Not included in the Phase M3A exam plan; preserve source identity for later review.",
      reviewRequired: true,
      approved: false,
    });
  }

  const missingMappedExams = examRows
    .filter((row) => !sourceByID.has(String(row.sourceID)))
    .map((row) => ({
      sourceID: String(row.sourceID),
      sourceName: row.sourceName,
      code: "m2_exam_mapping_has_no_current_source_document",
    }));
  selectionConflicts.push(...missingMappedExams);

  return {
    operations,
    deferred,
    selectionConflicts,
  };
}

function buildIDMappings(categoryBuild, examBuild) {
  const categories = [
    ...categoryBuild.operations.map((operation) => ({
      sourceID: operation.sourceID,
      targetID: operation.targetID ?? null,
      action: operation.action,
      operationKey: operation.operationKey,
      status: operation.planStatus,
      reviewRequired: true,
      approved: false,
    })),
    ...categoryBuild.deferred.map((record) => ({
      sourceID: record.sourceID,
      targetID: null,
      action: "defer",
      status: record.status,
      reviewRequired: true,
      approved: false,
    })),
  ];
  const exams = [
    ...examBuild.operations.map((operation) => ({
      sourceID: operation.sourceID,
      targetID: operation.targetID ?? null,
      action: operation.action,
      operationKey: operation.operationKey,
      sourceCategoryID: operation.sourceCategoryResolution.sourceCategoryID,
      targetCategoryID: operation.sourceCategoryResolution.targetCategoryID,
      categoryMappingKey: operation.sourceCategoryResolution.categoryMappingKey,
      status: operation.planStatus,
      reviewRequired: true,
      approved: false,
    })),
    ...examBuild.deferred.map((record) => ({
      sourceID: record.sourceID,
      targetID: null,
      action: "defer",
      sourceCategoryID: record.sourceCategoryResolution.sourceCategoryID,
      targetCategoryID: record.sourceCategoryResolution.targetCategoryID,
      categoryMappingKey: record.sourceCategoryResolution.categoryMappingKey,
      status: record.status,
      reviewRequired: true,
      approved: false,
    })),
  ];
  return { categories, exams };
}

function countStatuses(records) {
  return records.reduce((counts, record) => {
    counts[record.planStatus || record.status] =
      (counts[record.planStatus || record.status] || 0) + 1;
    return counts;
  }, {});
}

export function buildCategoryExamPlan(inputs) {
  const {
    sourceCategories,
    sourceExams,
    targetCategories,
    targetExams,
    categoryMappingReport,
    examMappingReport,
    blockers,
    sourceFingerprint,
    targetFingerprint,
    inputFingerprints = {},
    schemaValidators,
    generatedAt = new Date().toISOString(),
  } = inputs;

  const categoryBuild = buildCategoryOperations({
    sourceCategories,
    targetCategories,
    categoryMappingReport,
    schemaValidators,
  });
  const examBuild = buildExamOperations({
    sourceExams,
    targetExams,
    sourceCategories,
    targetCategories,
    categoryBuild,
    categoryMappingReport,
    examMappingReport,
    schemaValidators,
  });
  const plannedSlugCollisions = detectPlannedSlugCollisions(
    categoryBuild.operations,
    examBuild.operations,
  );
  const idMappings = buildIDMappings(categoryBuild, examBuild);
  const selectedBlockerTypes = new Set([
    "broken_exam_reference",
    "invalid_answer_indexes",
    "paid_test_with_zero_price",
    "missing_pyq_year_and_metadata",
    "ambiguous_question_language",
    "mixed_or_unverified_practice_topic",
  ]);
  const carriedBlockers = (blockers?.blockers || [])
    .filter((blocker) => selectedBlockerTypes.has(blocker.type))
    .map((blocker) => ({
      blockerKey: blocker.blockerKey,
      type: blocker.type,
      severity: blocker.severity,
      count: blocker.count ?? blocker.affectedQuestionCount ?? null,
      requiredResolution: blocker.requiredResolution,
      sourceFile: "migration/mapping/migration-blockers.json",
      gatesCategoryExamPlanning: false,
    }));
  const selectedOperationCount =
    categoryBuild.operations.length + examBuild.operations.length;
  const blockedOperationCount = [
    ...categoryBuild.operations,
    ...examBuild.operations,
  ].filter((operation) => operation.planStatus === "blocked_conflict").length;
  const categoryCreates = categoryBuild.operations.filter(
    (operation) => operation.action === "create",
  ).length;
  const categoryReuses = categoryBuild.operations.filter(
    (operation) => operation.action === "reuse",
  ).length;
  const examCreates = examBuild.operations.filter(
    (operation) => operation.action === "create",
  ).length;
  const examReuses = examBuild.operations.filter(
    (operation) => operation.action === "reuse",
  ).length;
  const conflictFreeCategoryCreates = categoryBuild.operations.filter(
    (operation) =>
      operation.action === "create" &&
      operation.targetID &&
      operation.planStatus !== "blocked_conflict",
  ).length;
  const conflictFreeExamCreates = examBuild.operations.filter(
    (operation) =>
      operation.action === "create" &&
      operation.targetID &&
      operation.planStatus !== "blocked_conflict",
  ).length;

  return {
    planVersion: 1,
    phase: "M3A",
    generatedAt,
    sourceDatabase: "TestProUpdate",
    targetDatabase: "testpro_v2_dev",
    databaseConnected: true,
    databaseWritesPerformed: false,
    applyCommandCreated: false,
    approved: false,
    sourceFingerprint,
    targetFingerprint,
    inputFingerprints,
    actualCounts: {
      sourceCategories: sourceCategories.length,
      sourceExams: sourceExams.length,
      targetCategories: targetCategories.length,
      targetExams: targetExams.length,
    },
    expectedRecordCounts: {
      proposedCategoryCreates: categoryCreates,
      proposedCategoryReuses: categoryReuses,
      proposedExamCreates: examCreates,
      proposedExamReuses: examReuses,
      conflictFreeProposedCategoryCreates: conflictFreeCategoryCreates,
      conflictFreeProposedExamCreates: conflictFreeExamCreates,
      deferredCategories: categoryBuild.deferred.length,
      deferredExams: examBuild.deferred.length,
      blockedOperations: blockedOperationCount,
      selectionConflictCount:
        categoryBuild.selectionConflicts.length + examBuild.selectionConflicts.length,
      selectedOperations: selectedOperationCount,
      targetCategoriesAfterAllProposedCreates:
        targetCategories.length + conflictFreeCategoryCreates,
      targetExamsAfterAllProposedCreates:
        targetExams.length + conflictFreeExamCreates,
      countsAreProjectionsOnly: true,
    },
    categoryOperations: categoryBuild.operations,
    examOperations: examBuild.operations,
    deferredCategories: categoryBuild.deferred,
    deferredExams: examBuild.deferred,
    idMappings,
    selectionConflicts: [
      ...categoryBuild.selectionConflicts,
      ...examBuild.selectionConflicts,
    ],
    plannedSlugCollisions,
    carriedForwardBlockers: {
      sourceFile: "migration/mapping/migration-blockers.json",
      notGatingCategoryExamPlan: true,
      blockers: carriedBlockers,
    },
    statusCounts: {
      categories: countStatuses(categoryBuild.operations),
      exams: countStatuses(examBuild.operations),
    },
  };
}

export function buildCategoryExamSummary(plan) {
  const count = plan.expectedRecordCounts;
  const conflictCount = [
    ...plan.categoryOperations,
    ...plan.examOperations,
  ].reduce((total, operation) => total + operation.conflicts.length, 0) +
    plan.selectionConflicts.length +
    plan.plannedSlugCollisions.length;
  const lines = [
    "# Phase M3A Category and Exam Migration Dry-Run",
    "",
    `- Source: \`${plan.sourceDatabase}\``,
    `- Target: \`${plan.targetDatabase}\``,
    `- Generated: \`${plan.generatedAt}\``,
    "- Source and target were read through separate connections using `AUDIT_MONGO_URI`.",
    "- Database writes: none; application `connectDB()` and `MONGO_URI` fallback were not used.",
    "- Approval: every operation remains unapproved.",
    "",
    "## Proposed operations",
    "",
    "| Entity | Create | Reuse | Deferred |",
    "| --- | ---: | ---: | ---: |",
    `| Categories | ${count.proposedCategoryCreates} | ${count.proposedCategoryReuses} | ${count.deferredCategories} |`,
    `| Exams | ${count.proposedExamCreates} | ${count.proposedExamReuses} | ${count.deferredExams} |`,
    "",
    `- Actual source counts: ${plan.actualCounts.sourceCategories} categories, ${plan.actualCounts.sourceExams} exams.`,
    `- Actual target counts: ${plan.actualCounts.targetCategories} categories, ${plan.actualCounts.targetExams} exam records.`,
    `- Projected target counts after all proposed creates: ${count.targetCategoriesAfterAllProposedCreates} categories, ${count.targetExamsAfterAllProposedCreates} exams.`,
    `- Operations with identity/schema conflicts: ${count.blockedOperations}. Conflicts and selection issues reported: ${conflictCount}.`,
    "",
    "## Category decisions",
    "",
    "- SSC: candidate reuse of the current V2 SSC category after actual ID/name/slug verification.",
    "- INDIAN RAILWAY: candidate reuse of current V2 Railway, conditional on explicit identity confirmation.",
    "- State Exams: candidate create with slug `state-exams`; proposed `_id` preserves the legacy category ID only if collision-free.",
    "- All other source categories are deferred with their source IDs and supported fields retained.",
    "",
    "## Exam decisions",
    "",
    "- CGL: candidate reuse of existing SSC CGL after verifying its actual parent category is the resolved SSC target.",
    "- CHSL and MTS: candidate creates under the resolved SSC target category.",
    "- Railway Group-D: candidate create under the resolved Railway category, conditional on category identity approval.",
    "- BPSC TRE 4.0 and Bihar STET: candidate creates under the planned State Exams category.",
    "- Every exam category reference is resolved from the source exam's `categoryID` through the category mapping. Source and target category IDs are not assumed equal.",
    "- Exams without tests and practice-subject containers are deferred, not migrated as government exams.",
    "",
    "## Field transformations and validation",
    "",
    "- Supported source fields are retained in each operation's `sourceDocument`; proposed create documents retain schema-supported category/exam details, localized values, media references, status/display values, and valid timestamps.",
    "- New slugs are canonicalized and checked against actual target records in the applicable uniqueness scope.",
    "- New `_id` values propose the exact legacy ObjectId only when no target ID collision exists. Existing target documents are never overwritten.",
    "- Exam `categoryID` is transformed using the selected source-category-to-target-category mapping; the plan records that mapping key on each exam operation.",
    "- Mongoose schema validation is local and does not issue database operations. Unsupported source fields and invalid timestamps are reported rather than silently copied or fabricated.",
    "",
    "## State fingerprints",
    "",
    `- Source: \`${plan.sourceFingerprint.sha256}\` (${plan.sourceFingerprint.categoryCount} categories, ${plan.sourceFingerprint.examCount} exams).`,
    `- Target: \`${plan.targetFingerprint.sha256}\` (${plan.targetFingerprint.categoryCount} categories, ${plan.targetFingerprint.examCount} exam records).`,
    "- Recompute both fingerprints before any future apply phase; a mismatch means the plan is stale.",
    "",
    "## Later-phase blockers",
    "",
    `- ${plan.carriedForwardBlockers.blockers.length} blocker entries remain referenced from \`migration/mapping/migration-blockers.json\`.`,
    "- Question, language, pricing, PYQ, and broken-test-reference blockers are carried forward and do not gate unrelated category/exam planning.",
    "",
    "## Approval and execution",
    "",
    "This file is a dry-run plan only. No apply command is provided. Review all identity, parent-reference, slug, and schema conflicts; explicitly approve operations before designing a later execution phase.",
    "",
  ];
  return lines.join("\n");
}

export { CATEGORY_RULES, EXAM_RULES };
