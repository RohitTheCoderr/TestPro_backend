import mongoose from "mongoose";

import ExamPattern from "../../models/v2/ExamPattern.js";
import Subject from "../../models/v2/Subject.js";
import Exam from "../../models/examModel/Exammodel.js";

// ========================================
// COMMON ERROR CLASS
// ========================================

class RequestError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

// ========================================
// COMMON VALIDATION HELPERS
// ========================================

const isObjectId = (value) =>
  typeof value === "string" && mongoose.isObjectIdOrHexString(value);

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// ========================================
// ERROR HANDLING
// ========================================

const handleError = (res, error) => {
  if (error instanceof RequestError) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
    });
  }

  if (error.name === "ValidationError" || error.name === "CastError") {
    return res.status(400).json({
      success: false,
      message: error.message,
    });
  }

  if (error.code === 11000) {
    return res.status(409).json({
      success: false,
      message: "Exam pattern with this slug and version already exists",
    });
  }

  if (error.name === "VersionError") {
    return res.status(409).json({
      success: false,
      message: "Exam pattern was modified by another request",
    });
  }

  console.error("Exam pattern controller error:", error);

  return res.status(500).json({
    success: false,
    message: "Internal server error",
  });
};

// ========================================
// VALIDATE ALLOWED FIELDS
// ========================================

const validateFields = (body, allowedFields) => {
  if (!isObject(body)) {
    throw new RequestError("Invalid request object");
  }

  const unsupportedFields = Object.keys(body).filter(
    (field) => !allowedFields.includes(field),
  );

  if (unsupportedFields.length > 0) {
    throw new RequestError(
      `Unsupported fields: ${unsupportedFields.join(", ")}`,
    );
  }
};

// ========================================
// VALIDATE EXAM REFERENCES
// ========================================

const validateExamReference = async (examID) => {
  if (!isObjectId(examID)) {
    throw new RequestError("Invalid exam ID");
  }

  const exam = await Exam.findById(examID);

  if (!exam) {
    throw new RequestError("Exam not found", 404);
  }

  return exam;
};

// ========================================
// VALIDATE SECTION SUBJECT REFERENCES
// ========================================

const validateSectionSubjects = async (sections) => {
  if (!Array.isArray(sections) || sections.length === 0) {
    throw new RequestError("At least one section is required");
  }

  const subjectIDs = new Set();

  for (const section of sections) {
    if (!isObject(section)) {
      throw new RequestError("Invalid section data");
    }

    if (!isObjectId(section.subjectID)) {
      throw new RequestError("Invalid section subject ID");
    }

    subjectIDs.add(section.subjectID.toLowerCase());
  }

  const existingSubjectsCount = await Subject.countDocuments({
    _id: {
      $in: [...subjectIDs],
    },
  });

  if (existingSubjectsCount !== subjectIDs.size) {
    throw new RequestError("One or more section subjects do not exist", 404);
  }
};
// ========================================
// VALIDATE PATTERN CONFIGURATION
// ========================================

const validatePatternConfiguration = (body) => {
  // Localized pattern name
  if (body.localizedName !== undefined) {
    validateFields(body.localizedName, ["en", "hi"]);
  }

  // Validate sections
  if (!Array.isArray(body.sections) || body.sections.length === 0) {
    throw new RequestError("At least one section is required");
  }

  for (const section of body.sections) {
    validateFields(section, [
      "key",
      "subjectID",
      "name",
      "localizedName",
      "totalQuestions",
      "marking",
      "availableLanguages",
    ]);

    validateFields(section.marking, [
      "correctMarks",
      "negativeMarks",
      "unattemptedMarks",
    ]);

    if (section.localizedName !== undefined) {
      validateFields(section.localizedName, ["en", "hi"]);
    }
  }

  // Validate timing configuration
  validateFields(body.timing, [
    "mode",
    "durationSeconds",
    "groups",
    "allowEarlyGroupSubmit",
  ]);

  if (body.timing.groups !== undefined) {
    if (!Array.isArray(body.timing.groups)) {
      throw new RequestError("Timing groups must be an array");
    }

    for (const group of body.timing.groups) {
      validateFields(group, ["key", "name", "sectionKeys", "durationSeconds"]);
    }
  }

  // Validate interface rules
  if (body.rules !== undefined) {
    validateFields(body.rules, [
      "showInstructions",
      "allowMarkForReview",
      "allowClearResponse",
      "allowLanguageSwitch",
      "navigationWithinGroup",
      "showQuestionPalette",
      "autoSubmitOnTimeout",
    ]);

    if (
      body.rules.autoSubmitOnTimeout !== undefined &&
      typeof body.rules.autoSubmitOnTimeout !== "boolean"
    ) {
      throw new RequestError(
        "Auto submission on timeout must be a boolean",
      );
    }
  }

  // Validate instructions
  if (body.instructions !== undefined) {
    if (!Array.isArray(body.instructions)) {
      throw new RequestError("Instructions must be an array");
    }

    for (const instruction of body.instructions) {
      validateFields(instruction, ["en", "hi"]);
    }
  }
};

// ========================================
// CREATE EXAM PATTERN - ADMIN
// ========================================

export const createExamPattern = async (req, res) => {
  try {
    const allowedFields = [
      "examID",
      "name",
      "slug",
      "localizedName",
      "stage",
      "availableLanguages",
      "defaultLanguage",
      "sections",
      "timing",
      "rules",
      "instructions",
    ];

    validateFields(req.body, allowedFields);

    const {
      examID,
      name,
      slug,
      localizedName,
      stage,
      availableLanguages,
      defaultLanguage,
      sections,
      timing,
      rules,
      instructions = [],
    } = req.body;

    // Validate authenticated admin
    const adminID = req.userId;

    if (!adminID || !mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authenticated user ID is missing", 401);
    }

    // Validate nested request configuration
    validatePatternConfiguration(req.body);

    // Verify exam exists
    await validateExamReference(examID);

    // Verify section subjects exist
    await validateSectionSubjects(sections);

    // Create draft pattern
    const pattern = await ExamPattern.create({
      examID,
      name,
      slug,
      localizedName,
      stage,
      availableLanguages,
      defaultLanguage,
      sections,
      timing,
      rules,
      instructions,

      version: 1,
      schemaVersion: 2,
      status: "draft",

      createdBy: adminID,
      updatedBy: adminID,
    });

    return res.status(201).json({
      success: true,

      message: "Exam pattern created successfully",

      data: {
        pattern,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// GET SINGLE EXAM PATTERN - ADMIN
// ========================================

export const getAdminExamPatternByID = async (req, res) => {
  try {
    const { patternID } = req.params;

    // Validate pattern ID
    if (!isObjectId(patternID)) {
      throw new RequestError("Invalid exam pattern ID");
    }

    // Fetch pattern with exam and subject details
    const pattern = await ExamPattern.findById(patternID)
      .populate("examID", "name slug localizedName fullName status")
      .populate("sections.subjectID", "name slug localizedName status");

    // Check pattern exists
    if (!pattern) {
      throw new RequestError("Exam pattern not found", 404);
    }

    return res.status(200).json({
      success: true,

      message: "Exam pattern fetched successfully",

      data: {
        pattern,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// GET ALL EXAM PATTERNS - ADMIN
// ========================================

export const getAdminExamPatterns = async (req, res) => {
  try {
    const query = req.query;

    validateFields(query, [
      "examID",
      "status",
      "timingMode",
      "version",
      "slug",
      "page",
      "limit",
    ]);

    // Validate query parameter types
    for (const [key, value] of Object.entries(query)) {
      if (typeof value !== "string") {
        throw new RequestError(`Invalid query parameter: ${key}`);
      }
    }

    const filter = {};

    // ========================================
    // EXAM FILTER
    // ========================================

    if (query.examID !== undefined) {
      if (!isObjectId(query.examID)) {
        throw new RequestError("Invalid exam ID");
      }

      filter.examID = query.examID;
    }

    // ========================================
    // STATUS FILTER
    // ========================================

    if (query.status !== undefined) {
      const allowedStatus = ["draft", "published", "archived"];

      if (!allowedStatus.includes(query.status)) {
        throw new RequestError("Invalid pattern status");
      }

      filter.status = query.status;
    }

    // ========================================
    // TIMING MODE FILTER
    // ========================================

    if (query.timingMode !== undefined) {
      if (!["overall", "grouped"].includes(query.timingMode)) {
        throw new RequestError("Invalid timing mode");
      }

      filter["timing.mode"] = query.timingMode;
    }

    // ========================================
    // VERSION FILTER
    // ========================================

    if (query.version !== undefined) {
      const version = Number(query.version);

      if (!Number.isInteger(version) || version < 1) {
        throw new RequestError("Invalid pattern version");
      }

      filter.version = version;
    }

    // ========================================
    // SLUG FILTER
    // ========================================

    if (query.slug !== undefined) {
      const slug = query.slug.trim().toLowerCase();

      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
        throw new RequestError("Invalid pattern slug");
      }

      filter.slug = slug;
    }

    // ========================================
    // PAGINATION
    // ========================================

    const page = Number(query.page ?? 1);
    const limit = Number(query.limit ?? 20);

    if (!Number.isInteger(page) || page < 1 || page > 10000) {
      throw new RequestError("Page must be between 1 and 10000");
    }

    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new RequestError("Limit must be between 1 and 100");
    }

    const skip = (page - 1) * limit;

    // ========================================
    // FETCH PATTERNS
    // ========================================

    const [patterns, totalPatterns] = await Promise.all([
      ExamPattern.find(filter)
        .select("-instructions")
        .populate("examID", "name slug localizedName status")
        .populate("sections.subjectID", "name slug localizedName status")
        .sort({
          createdAt: -1,
          _id: -1,
        })
        .skip(skip)
        .limit(limit),

      ExamPattern.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(totalPatterns / limit);

    return res.status(200).json({
      success: true,

      message: "Exam patterns fetched successfully",

      data: {
        patterns,

        pagination: {
          currentPage: page,
          limit,
          totalPatterns,
          totalPages,

          hasNextPage: page < totalPages,

          hasPreviousPage: page > 1 && totalPages > 0,
        },
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// UPDATE EXAM PATTERN - ADMIN
// ========================================

export const updateExamPattern = async (req, res) => {
  try {
    const { patternID } = req.params;

    if (!isObjectId(patternID)) {
      throw new RequestError("Invalid exam pattern ID");
    }

    const allowedFields = [
      "name",
      "localizedName",
      "stage",
      "availableLanguages",
      "defaultLanguage",
      "sections",
      "timing",
      "rules",
      "instructions",
    ];

    validateFields(req.body, allowedFields);

    if (Object.keys(req.body).length === 0) {
      throw new RequestError("No update fields provided");
    }

    const pattern = await ExamPattern.findById(patternID);

    if (!pattern) {
      throw new RequestError("Exam pattern not found", 404);
    }

    // Only draft patterns are editable
    if (pattern.status !== "draft") {
      throw new RequestError("Only draft exam patterns can be edited", 409);
    }

    const body = req.body;

    // Prepare existing sections for validation
    const existingSections = pattern.sections.map((section) => {
      const { _id, ...data } = section.toObject();

      return {
        ...data,
        subjectID: data.subjectID.toString(),
      };
    });

    // Validate final configuration
    const finalSections =
      body.sections !== undefined ? body.sections : existingSections;

    const finalTiming =
      body.timing !== undefined ? body.timing : pattern.timing.toObject();

    validatePatternConfiguration({
      ...body,
      sections: finalSections,
      timing: finalTiming,
    });

    await validateExamReference(pattern.examID.toString());

    await validateSectionSubjects(finalSections);

    // Update simple fields
    const simpleFields = [
      "name",
      "stage",
      "availableLanguages",
      "defaultLanguage",
      "instructions",
    ];

    for (const field of simpleFields) {
      if (body[field] !== undefined) {
        pattern.set(field, body[field]);
      }
    }

    // Preserve multilingual name
    if (body.localizedName !== undefined) {
      for (const language of ["en", "hi"]) {
        if (body.localizedName[language] !== undefined) {
          pattern.set(
            `localizedName.${language}`,
            body.localizedName[language],
          );
        }
      }
    }

    // Replace sections but preserve existing section IDs
    if (body.sections !== undefined) {
      const existingSectionIDs = new Map(
        pattern.sections.map((section) => [section.key, section._id]),
      );

      const updatedSections = body.sections.map((section) => {
        const key =
          typeof section.key === "string"
            ? section.key.trim().toLowerCase()
            : "";

        const existingID = existingSectionIDs.get(key);

        return {
          ...section,

          ...(existingID && {
            _id: existingID,
          }),
        };
      });

      pattern.sections = updatedSections;
    }

    // Replace complete timing configuration
    if (body.timing !== undefined) {
      pattern.timing = body.timing;
    }

    // Preserve unchanged interface rules
    if (body.rules !== undefined) {
      for (const [key, value] of Object.entries(body.rules)) {
        pattern.set(`rules.${key}`, value);
      }
    }

    // Validate admin
    const adminID = req.userId;

    if (!adminID || !mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authenticated user ID is missing", 401);
    }

    pattern.updatedBy = adminID;

    // Full document validation
    await pattern.save();

    return res.status(200).json({
      success: true,

      message: "Exam pattern updated successfully",

      data: {
        pattern,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// VALIDATE ACTIVE PATTERN REFERENCES
// ========================================

const validateActivePatternReferences = async (pattern) => {
  const exam = await Exam.findOne({
    _id: pattern.examID,
    status: true,
  });

  if (!exam) {
    throw new RequestError("Exam does not exist or is inactive", 400);
  }

  const subjectIDs = [
    ...new Set(pattern.sections.map((section) => section.subjectID.toString())),
  ];

  const activeSubjectsCount = await Subject.countDocuments({
    _id: {
      $in: subjectIDs,
    },
    status: true,
  });

  if (activeSubjectsCount !== subjectIDs.length) {
    throw new RequestError(
      "One or more section subjects are inactive or missing",
      400,
    );
  }
};

// ========================================
// PUBLISH EXAM PATTERN - ADMIN
// ========================================

export const publishExamPattern = async (req, res) => {
  try {
    const { patternID } = req.params;

    if (!isObjectId(patternID)) {
      throw new RequestError("Invalid exam pattern ID");
    }

    validateFields(req.body ?? {}, []);

    const adminID = req.userId;

    if (!adminID || !mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authenticated user ID is missing", 401);
    }

    const pattern = await ExamPattern.findById(patternID);

    if (!pattern) {
      throw new RequestError("Exam pattern not found", 404);
    }

    // Already published
    if (pattern.status === "published") {
      return res.status(200).json({
        success: true,

        message: "Exam pattern is already published",

        data: {
          pattern,
        },
      });
    }

    // Only draft patterns can be published
    if (pattern.status !== "draft") {
      throw new RequestError("Only draft exam patterns can be published", 409);
    }

    // Check active exam and subjects
    await validateActivePatternReferences(pattern);

    pattern.status = "published";
    pattern.updatedBy = adminID;

    // Full validation and save
    await pattern.save();

    return res.status(200).json({
      success: true,

      message: "Exam pattern published successfully",

      data: {
        pattern,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};
// ========================================
// ARCHIVE EXAM PATTERN - ADMIN
// ========================================

export const archiveExamPattern = async (req, res) => {
  try {
    const { patternID } = req.params;

    if (!isObjectId(patternID)) {
      throw new RequestError("Invalid exam pattern ID");
    }

    validateFields(req.body ?? {}, []);

    const adminID = req.userId;

    if (!adminID || !mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authenticated user ID is missing", 401);
    }

    const pattern = await ExamPattern.findById(patternID);

    if (!pattern) {
      throw new RequestError("Exam pattern not found", 404);
    }

    // Already archived
    if (pattern.status === "archived") {
      return res.status(200).json({
        success: true,

        message: "Exam pattern is already archived",

        data: {
          pattern,
        },
      });
    }

    if (!["draft", "published"].includes(pattern.status)) {
      throw new RequestError("Exam pattern cannot be archived", 409);
    }

    // Preserve historical pattern
    pattern.status = "archived";
    pattern.updatedBy = adminID;

    await pattern.save();

    return res.status(200).json({
      success: true,

      message: "Exam pattern archived successfully",

      data: {
        pattern,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// CREATE NEW EXAM PATTERN VERSION
// ========================================

export const createExamPatternVersion = async (req, res) => {
  try {
    const { patternID } = req.params;

    if (!isObjectId(patternID)) {
      throw new RequestError("Invalid exam pattern ID");
    }

    validateFields(req.body ?? {}, ["name"]);

    const adminID = req.userId;

    if (!adminID || !mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authenticated user ID is missing", 401);
    }

    // Fetch source pattern
    const sourcePattern = await ExamPattern.findById(patternID);

    if (!sourcePattern) {
      throw new RequestError("Exam pattern not found", 404);
    }

    // Only published or archived patterns can
    // be used to create another version
    if (!["published", "archived"].includes(sourcePattern.status)) {
      throw new RequestError(
        "Only published or archived patterns can be versioned",
        409,
      );
    }

    // Prevent unnecessary draft versions
    const existingDraft = await ExamPattern.findOne({
      examID: sourcePattern.examID,
      slug: sourcePattern.slug,
      status: "draft",
    });

    if (existingDraft) {
      return res.status(409).json({
        success: false,

        message: "A draft version already exists",

        data: {
          patternID: existingDraft._id.toString(),

          version: existingDraft.version,
        },
      });
    }

    // Find latest version of this pattern family
    const latestPattern = await ExamPattern.findOne({
      examID: sourcePattern.examID,
      slug: sourcePattern.slug,
    }).sort({
      version: -1,
    });

    const nextVersion = latestPattern.version + 1;

    // Convert source into plain data
    const source = sourcePattern.toObject({
      virtuals: false,
      transform: false,
    });

    // Clone sections with new embedded IDs
    const sections = source.sections.map(({ _id, ...section }) => section);

    // Create new draft version
    const newPattern = await ExamPattern.create({
      examID: source.examID,

      name: req.body?.name ?? source.name,

      slug: source.slug,

      localizedName: source.localizedName,

      stage: source.stage,

      availableLanguages: source.availableLanguages,

      defaultLanguage: source.defaultLanguage,

      sections,

      timing: source.timing,

      rules: source.rules,

      instructions: source.instructions,

      version: nextVersion,

      basedOnPatternID: sourcePattern._id,

      status: "draft",

      schemaVersion: 2,

      createdBy: adminID,

      updatedBy: adminID,
    });

    return res.status(201).json({
      success: true,

      message: "New exam pattern version created successfully",

      data: {
        pattern: newPattern,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};
