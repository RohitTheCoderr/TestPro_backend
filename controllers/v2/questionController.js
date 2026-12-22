import mongoose from "mongoose";

import Question from "../../models/v2/Question.js";
import Subject from "../../models/v2/Subject.js";
import Topic from "../../models/v2/Topic.js";
import Exam from "../../models/examModel/Exammodel.js";
import { cloudinary } from "../../config/cloudinaryConfig.js";
// ========================================
// COMMON VALIDATION HELPERS
// ========================================

class RequestError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

const isObjectId = (value) =>
  typeof value === "string" && mongoose.isObjectIdOrHexString(value);

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// ========================================
// ERROR HANDLING
// ========================================

const handleError = async (res, error) => {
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

  // ========================================
  // DUPLICATE QUESTION ERROR
  // ========================================

  if (error.code === 11000) {
    const duplicate = await getDuplicateQuestionDetails(error);

    return res.status(409).json({
      success: false,

      message: duplicate
        ? "Question already exists in the Question Bank"
        : "Duplicate question data",

      ...(duplicate && {
        data: duplicate,
      }),
    });
  }

  if (error.name === "VersionError") {
    return res.status(409).json({
      success: false,
      message:
        "Question was modified by another request. Please refresh and try again.",
    });
  }

  console.error("Question controller error:", error);

  return res.status(500).json({
    success: false,
    message: "Internal server error",
  });
};

// ========================================
// FIND EXISTING DUPLICATE QUESTION
// ========================================

const getDuplicateQuestionDetails = async (error) => {
  if (error.code !== 11000) return null;

  const allowedFields = ["fingerprints.en", "fingerprints.hi"];

  const matchedField = allowedFields.find(
    (field) => typeof error.keyValue?.[field] === "string",
  );

  if (!matchedField) return null;

  try {
    const existingQuestion = await Question.findOne({
      [matchedField]: error.keyValue[matchedField],
      duplicateOf: null,
    })
      .select("_id status")
      .lean();

    if (!existingQuestion) return null;

    return {
      existingQuestionID: existingQuestion._id.toString(),

      matchedLanguage: matchedField.split(".")[1],

      status: existingQuestion.status,
    };
  } catch (lookupError) {
    console.error("Duplicate question lookup failed:", lookupError);

    return null;
  }
};

// ========================================
// PREPARE QUESTION CREATION DATA
// ========================================

const prepareQuestionData = async (body, adminID) => {
  const allowedFields = [
    "subjectID",
    "topicID",
    "tags",
    "availableLanguages",
    "content",
    "questionType",
    "correctOptionKey",
    "difficulty",
    "examIDs",
    "sourceMetadata",
    "previousYearReferences",
  ];

  validateFields(body, allowedFields);

  const {
    subjectID,
    topicID = null,
    tags = [],
    availableLanguages,
    content,
    questionType = "single_choice",
    correctOptionKey,
    difficulty = "unspecified",
    examIDs = [],
    sourceMetadata,
    previousYearReferences = [],
  } = body;

  // Validate languages
  if (!Array.isArray(availableLanguages)) {
    throw new RequestError("availableLanguages must be an array");
  }

  // Validate question content
  if (!isObject(content)) {
    throw new RequestError("Question content must be an object");
  }

  // Only supported language keys
  validateFields(content, ["en", "hi"]);

  // Prevent direct media modification
  validateNoMedia(content);

  // Validate subject and topic relationship
  await validateSubjectAndTopic(subjectID, topicID);

  // Validate exam references
  await validateExamReferences(examIDs, previousYearReferences);

  // Return normalized question data
  return {
    subjectID,
    topicID,
    tags,
    availableLanguages,
    content,
    questionType,
    correctOptionKey,
    difficulty,
    examIDs,
    sourceMetadata,
    previousYearReferences,

    status: "draft",
    revision: 1,
    schemaVersion: 2,

    createdBy: adminID,
    updatedBy: adminID,
  };
};

// ========================================
// GET QUESTION MEDIA TARGET
// ========================================

const getQuestionMediaTarget = (question, mediaType, body) => {
  const { language, optionKey } = body;

  const allowedTypes = ["common", "question", "option", "explanation"];

  if (!allowedTypes.includes(mediaType)) {
    throw new RequestError("Invalid media type");
  }

  // Common question image
  if (mediaType === "common") {
    if (language !== undefined || optionKey !== undefined) {
      throw new RequestError(
        "Language and optionKey are not required for common images",
      );
    }

    return {
      path: "questionImage",
      folder: "testpro/questions/common",
    };
  }

  // Validate language
  if (!["en", "hi"].includes(language)) {
    throw new RequestError("Language must be en or hi");
  }

  if (!question.availableLanguages.includes(language)) {
    throw new RequestError(
      "Selected language is not available for this question",
    );
  }

  const languageContent = question.content?.[language];

  if (!languageContent) {
    throw new RequestError("Language content not found", 404);
  }

  if (mediaType !== "option" && optionKey !== undefined) {
    throw new RequestError("optionKey is only supported for option images");
  }

  // Language-specific question image
  if (mediaType === "question") {
    return {
      path: `content.${language}.question.image`,

      folder: `testpro/questions/${language}/question`,
    };
  }

  // Explanation image
  if (mediaType === "explanation") {
    return {
      path: `content.${language}.explanation.image`,

      folder: `testpro/questions/${language}/explanations`,
    };
  }

  // Option image
  if (typeof optionKey !== "string" || !optionKey.trim()) {
    throw new RequestError("Option key is required");
  }

  const optionIndex = languageContent.options.findIndex(
    (option) => option.key === optionKey,
  );

  if (optionIndex === -1) {
    throw new RequestError("Option not found", 404);
  }

  return {
    path: `content.${language}.options.` + `${optionIndex}.content.image`,

    folder: `testpro/questions/${language}/options`,
  };
};
// ========================================
// ESCAPE SEARCH REGEX
// ========================================

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ========================================
// VALIDATE PAGINATION
// ========================================

const getPagination = (query) => {
  const page = Number(query.page ?? 1);
  const limit = Number(query.limit ?? 20);

  if (!Number.isInteger(page) || page < 1 || page > 10000) {
    throw new RequestError("Page must be an integer between 1 and 10000");
  }

  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new RequestError("Limit must be an integer between 1 and 100");
  }

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
};

// ========================================
// BOOLEAN QUERY VALIDATION
// ========================================

const parseBooleanQuery = (value, fieldName) => {
  if (value === undefined) return undefined;

  if (value !== "true" && value !== "false") {
    throw new RequestError(`${fieldName} must be true or false`);
  }

  return value === "true";
};

// ========================================
// BUILD QUESTION LIST FILTERS
// ========================================

const buildQuestionFilters = async (query) => {
  const filter = {};
  const conditions = [];

  const allowedQueryFields = [
    "page",
    "limit",
    "subjectID",
    "topicID",
    "includeSubtopics",
    "difficulty",
    "status",
    "language",
    "search",
    "examID",
    "isPYQ",
    "pyqExamID",
    "year",
    "tag",
  ];

  validateFields(query, allowedQueryFields);

  // Prevent repeated query parameters and objects
  for (const [key, value] of Object.entries(query)) {
    if (typeof value !== "string") {
      throw new RequestError(`Invalid query parameter: ${key}`);
    }
  }

  // ========================================
  // SUBJECT FILTER
  // ========================================

  if (query.subjectID !== undefined) {
    if (!isObjectId(query.subjectID)) {
      throw new RequestError("Invalid subject ID");
    }

    filter.subjectID = query.subjectID;
  }

  // ========================================
  // TOPIC AND SUBTOPIC FILTER
  // ========================================

  const includeSubtopics = parseBooleanQuery(
    query.includeSubtopics,
    "includeSubtopics",
  );

  if (includeSubtopics !== undefined && query.topicID === undefined) {
    throw new RequestError("topicID is required with includeSubtopics");
  }

  if (query.topicID !== undefined) {
    if (!isObjectId(query.topicID)) {
      throw new RequestError("Invalid topic ID");
    }

    const topic = await Topic.findById(query.topicID)
      .select("subjectID")
      .lean();

    if (!topic) {
      throw new RequestError("Topic not found", 404);
    }

    if (
      query.subjectID !== undefined &&
      !topic.subjectID.equals(query.subjectID)
    ) {
      throw new RequestError("Topic does not belong to the selected subject");
    }

    if (includeSubtopics === true) {
      const descendantIDs = await Topic.distinct("_id", {
        subjectID: topic.subjectID,
        ancestorIDs: topic._id,
      });

      filter.topicID = {
        $in: [topic._id, ...descendantIDs],
      };
    } else {
      filter.topicID = topic._id;
    }
  }

  // ========================================
  // DIFFICULTY FILTER
  // ========================================

  if (query.difficulty !== undefined) {
    const allowedDifficulty = ["unspecified", "easy", "medium", "hard"];

    if (!allowedDifficulty.includes(query.difficulty)) {
      throw new RequestError("Invalid difficulty value");
    }

    filter.difficulty = query.difficulty;
  }

  // ========================================
  // STATUS FILTER
  // ========================================

  if (query.status !== undefined) {
    const allowedStatus = ["draft", "published", "archived"];

    if (!allowedStatus.includes(query.status)) {
      throw new RequestError("Invalid question status");
    }

    filter.status = query.status;
  }

  // ========================================
  // LANGUAGE FILTER
  // ========================================

  if (query.language !== undefined) {
    if (!["en", "hi", "bilingual"].includes(query.language)) {
      throw new RequestError("Invalid language filter");
    }

    if (query.language === "bilingual") {
      filter.availableLanguages = {
        $all: ["en", "hi"],
      };
    } else {
      filter.availableLanguages = query.language;
    }
  }

  // ========================================
  // TAG FILTER
  // ========================================

  if (query.tag !== undefined) {
    const tag = query.tag.trim().toLowerCase();

    if (!tag || tag.length > 100) {
      throw new RequestError("Invalid tag");
    }

    filter.tags = tag;
  }

  // ========================================
  // SEARCH FILTER
  // ========================================

  if (query.search !== undefined) {
    const search = query.search.trim();

    if (!search || search.length > 100) {
      throw new RequestError(
        "Search must contain between 1 and 100 characters",
      );
    }

    const searchRegex = {
      $regex: escapeRegex(search),
      $options: "i",
    };

    conditions.push({
      $or: [
        {
          "content.en.question.text": searchRegex,
        },
        {
          "content.hi.question.text": searchRegex,
        },
        {
          tags: searchRegex,
        },
      ],
    });
  }

  // ========================================
  // EXAM FILTER
  // ========================================

  if (query.examID !== undefined) {
    if (!isObjectId(query.examID)) {
      throw new RequestError("Invalid exam ID");
    }

    conditions.push({
      $or: [
        {
          examIDs: query.examID,
        },
        {
          "previousYearReferences.examID": query.examID,
        },
      ],
    });
  }

  // ========================================
  // PREVIOUS YEAR QUESTION FILTER
  // ========================================

  const isPYQ = parseBooleanQuery(query.isPYQ, "isPYQ");

  const pyqFilter = {};

  if (query.pyqExamID !== undefined) {
    if (!isObjectId(query.pyqExamID)) {
      throw new RequestError("Invalid PYQ exam ID");
    }

    pyqFilter.examID = query.pyqExamID;
  }

  if (query.year !== undefined) {
    const year = Number(query.year);

    if (!Number.isInteger(year) || year < 1900 || year > 2100) {
      throw new RequestError("Invalid PYQ year");
    }

    pyqFilter.year = year;
  }

  // Specific PYQ occurrence filters
  if (Object.keys(pyqFilter).length > 0) {
    if (isPYQ === false) {
      throw new RequestError("PYQ filters cannot be combined with isPYQ=false");
    }

    filter.previousYearReferences = {
      $elemMatch: pyqFilter,
    };
  } else if (isPYQ === true) {
    filter["previousYearReferences.0"] = {
      $exists: true,
    };
  } else if (isPYQ === false) {
    filter["previousYearReferences.0"] = {
      $exists: false,
    };
  }

  // Combine independent OR conditions safely
  if (conditions.length > 0) {
    filter.$and = conditions;
  }

  return filter;
};

// ========================================
// MERGE QUESTION LANGUAGE CONTENT
// ========================================

const mergeLanguageContent = (question, incomingContent) => {
  validateFields(incomingContent, ["en", "hi"]);

  for (const language of Object.keys(incomingContent)) {
    const incoming = incomingContent[language];

    validateFields(incoming, ["question", "options", "explanation"]);

    const existing = question.content?.[language]?.toObject() || {};

    const merged = { ...existing };

    // Update question text without replacing image
    if (incoming.question !== undefined) {
      validateFields(incoming.question, ["text"]);

      merged.question = {
        ...existing.question,
        ...incoming.question,
      };
    }

    // Update options
    if (incoming.options !== undefined) {
      if (!Array.isArray(incoming.options)) {
        throw new RequestError("Options must be an array");
      }

      const existingOptions = existing.options || [];

      const incomingKeys = incoming.options.map((option) => option?.key);

      // Do not remove an option containing uploaded media
      for (const option of existingOptions) {
        if (option.content?.image && !incomingKeys.includes(option.key)) {
          throw new RequestError(
            "Remove option media before deleting the option",
            409,
          );
        }
      }

      merged.options = incoming.options.map((option) => {
        validateFields(option, ["key", "content"]);

        validateFields(option.content, ["text"]);

        const oldOption = existingOptions.find(
          (item) => item.key === option.key,
        );

        return {
          key: option.key,
          content: {
            ...oldOption?.content,
            ...option.content,
          },
        };
      });
    }

    // Update explanation without replacing image
    if (incoming.explanation !== undefined) {
      validateFields(incoming.explanation, ["text"]);

      merged.explanation = {
        ...existing.explanation,
        ...incoming.explanation,
      };
    }

    question.set(`content.${language}`, merged);
  }
};

// ========================================
// VALIDATE ACTIVE SUBJECT AND TOPIC
// ========================================

const validateActiveSubjectAndTopic = async (subjectID, topicID = null) => {
  const subject = await Subject.findOne({
    _id: subjectID,
    status: true,
  });

  if (!subject) {
    throw new RequestError("Subject does not exist or is inactive", 400);
  }

  // Topic is optional
  if (!topicID) return;

  const topic = await Topic.findOne({
    _id: topicID,
    subjectID: subject._id,
    status: true,
  });

  if (!topic) {
    throw new RequestError(
      "Topic is inactive or does not belong to the subject",
      400,
    );
  }

  // Check all parent topics
  const ancestorIDs = topic.ancestorIDs || [];

  if (ancestorIDs.length > 0) {
    const activeAncestorCount = await Topic.countDocuments({
      _id: { $in: ancestorIDs },
      subjectID: subject._id,
      status: true,
    });

    if (activeAncestorCount !== ancestorIDs.length) {
      throw new RequestError(
        "One or more parent topics are missing or inactive",
        400,
      );
    }
  }
};
// ========================================
// VALIDATE REQUEST FIELDS
// ========================================

const validateFields = (body, allowedFields) => {
  if (!isObject(body)) {
    throw new RequestError("Invalid request body");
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
// SUBJECT AND TOPIC VALIDATION
// ========================================

const validateSubjectAndTopic = async (subjectID, topicID = null) => {
  if (!isObjectId(subjectID)) {
    throw new RequestError("Invalid subject ID");
  }

  const subject = await Subject.findById(subjectID);

  if (!subject) {
    throw new RequestError("Subject not found", 404);
  }

  if (topicID !== null) {
    if (!isObjectId(topicID)) {
      throw new RequestError("Invalid topic ID");
    }

    const topic = await Topic.findById(topicID);

    if (!topic) {
      throw new RequestError("Topic not found", 404);
    }

    if (!topic.subjectID.equals(subject._id)) {
      throw new RequestError("Selected topic does not belong to this subject");
    }
  }
};

// ========================================
// EXAM REFERENCES VALIDATION
// ========================================

const validateExamReferences = async (
  examIDs = [],
  previousYearReferences = [],
) => {
  if (!Array.isArray(examIDs)) {
    throw new RequestError("examIDs must be an array");
  }

  if (!Array.isArray(previousYearReferences)) {
    throw new RequestError("previousYearReferences must be an array");
  }

  const allExamIDs = [...examIDs];

  for (const reference of previousYearReferences) {
    if (!isObject(reference)) {
      throw new RequestError("Invalid previous-year reference");
    }

    allExamIDs.push(reference.examID);
  }

  for (const examID of allExamIDs) {
    if (!isObjectId(examID)) {
      throw new RequestError("Invalid exam ID");
    }
  }

  const uniqueExamIDs = [...new Set(allExamIDs.map((id) => id.toLowerCase()))];

  if (uniqueExamIDs.length === 0) return;

  const existingExamCount = await Exam.countDocuments({
    _id: { $in: uniqueExamIDs },
  });

  if (existingExamCount !== uniqueExamIDs.length) {
    throw new RequestError("One or more referenced exams do not exist", 404);
  }
};

// ========================================
// DIRECT MEDIA VALIDATION
// ========================================

const validateNoMedia = (value) => {
  if (Array.isArray(value)) {
    value.forEach(validateNoMedia);
    return;
  }

  if (!isObject(value)) return;

  for (const [key, item] of Object.entries(value)) {
    if (["image", "questionImage"].includes(key) && item !== null) {
      throw new RequestError("Use the dedicated media upload API for images");
    }

    validateNoMedia(item);
  }
};

// ========================================
// CREATE SINGLE QUESTION - ADMIN
// ========================================

export const createQuestion = async (req, res) => {
  try {
    const adminID = req.userId;

    if (!adminID || !mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authenticated user ID is missing", 401);
    }

    // Prepare validated data
    const questionData = await prepareQuestionData(req.body, adminID);

    // Full schema validation and creation
    const question = await Question.create(questionData);

    return res.status(201).json({
      success: true,
      message: "Question created successfully",

      data: {
        question,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// BULK CREATE QUESTIONS - ADMIN
// ========================================

export const bulkCreateQuestions = async (req, res) => {
  try {
    // Validate request body
    validateFields(req.body, ["questions"]);

    const { questions } = req.body;

    if (!Array.isArray(questions) || questions.length === 0) {
      throw new RequestError("Questions must be a non-empty array");
    }

    // Maximum bulk import limit
    if (questions.length > 100) {
      throw new RequestError("Maximum 100 questions are allowed per request");
    }

    // Validate authenticated admin
    const adminID = req.userId;

    if (!adminID || !mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authenticated user ID is missing", 401);
    }

    const imported = [];
    const failed = [];
    let interrupted = false;

    // Process each question
    for (let i = 0; i < questions.length; i++) {
      try {
        const questionData = await prepareQuestionData(questions[i], adminID);

        const question = await Question.create(questionData);

        imported.push({
          row: i + 1,
          questionID: question._id.toString(),
          status: question.status,
        });
      } catch (error) {
        // Expected input validation failure
        if (
          error instanceof RequestError ||
          error.name === "ValidationError" ||
          error.name === "CastError" ||
          error.code === 11000
        ) {
          const duplicate =
            error.code === 11000
              ? await getDuplicateQuestionDetails(error)
              : null;

          failed.push({
            row: i + 1,

            message: duplicate
              ? "Question already exists in the Question Bank"
              : error.code === 11000
                ? "Duplicate question data"
                : error.message,

            ...(duplicate && {
              existingQuestionID: duplicate.existingQuestionID,

              matchedLanguage: duplicate.matchedLanguage,

              status: duplicate.status,
            }),
          });

          continue;
        }

        // Unexpected database/server error
        console.error(`Bulk import interrupted at row ${i + 1}:`, error);

        failed.push({
          row: i + 1,
          message: "Server error. The save outcome may require verification.",
        });

        interrupted = true;
        break;
      }
    }

    const totalImported = imported.length;
    const totalFailed = failed.length;

    const totalUnprocessed = questions.length - totalImported - totalFailed;

    let statusCode = 201;
    let message = "All questions imported successfully";

    if (interrupted) {
      statusCode = 500;
      message = "Bulk import interrupted";
    } else if (totalImported === 0) {
      statusCode = 400;
      message = "No questions could be imported";
    } else if (totalFailed > 0) {
      statusCode = 200;
      message = "Questions imported with some validation errors";
    }

    return res.status(statusCode).json({
      success: !interrupted && totalImported > 0,
      message,

      data: {
        summary: {
          totalReceived: questions.length,
          totalImported,
          totalFailed,
          totalUnprocessed,
        },

        imported,
        failed,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// GET SINGLE QUESTION - ADMIN
// ========================================

export const getAdminQuestionByID = async (req, res) => {
  try {
    const { questionID } = req.params;

    if (!isObjectId(questionID)) {
      throw new RequestError("Invalid question ID");
    }

    const question = await Question.findById(questionID)
      .select("+correctOptionKey")
      .populate("subjectID", "name slug localizedName")
      .populate("topicID", "name slug localizedName");

    if (!question) {
      throw new RequestError("Question not found", 404);
    }

    return res.status(200).json({
      success: true,
      message: "Question fetched successfully",
      data: {
        question,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// UPDATE QUESTION - ADMIN
// ========================================

export const updateQuestion = async (req, res) => {
  try {
    const { questionID } = req.params;

    if (!isObjectId(questionID)) {
      throw new RequestError("Invalid question ID");
    }

    const allowedFields = [
      "subjectID",
      "topicID",
      "tags",
      "availableLanguages",
      "content",
      "questionType",
      "correctOptionKey",
      "difficulty",
      "examIDs",
      "sourceMetadata",
      "previousYearReferences",
    ];

    validateFields(req.body, allowedFields);

    if (Object.keys(req.body).length === 0) {
      throw new RequestError("No update fields provided");
    }

    // Fetch complete question including answer
    const question =
      await Question.findById(questionID).select("+correctOptionKey");

    if (!question) {
      throw new RequestError("Question not found", 404);
    }

    // Only draft questions can be edited
    if (question.status !== "draft") {
      throw new RequestError("Only draft questions can be edited", 409);
    }

    const body = req.body;

    // Validate final subject and topic combination
    const finalSubjectID =
      body.subjectID !== undefined
        ? body.subjectID
        : question.subjectID.toString();

    const finalTopicID =
      body.topicID !== undefined
        ? body.topicID
        : question.topicID?.toString() || null;

    await validateSubjectAndTopic(finalSubjectID, finalTopicID);

    // Validate final exam references
    const finalExamIDs =
      body.examIDs !== undefined ? body.examIDs : question.examIDs.map(String);

    const finalPYQReferences =
      body.previousYearReferences !== undefined
        ? body.previousYearReferences
        : question.previousYearReferences.map((reference) => ({
            examID: reference.examID.toString(),
          }));

    await validateExamReferences(finalExamIDs, finalPYQReferences);

    // Prevent accidental removal of existing languages
    if (body.availableLanguages !== undefined) {
      if (!Array.isArray(body.availableLanguages)) {
        throw new RequestError("availableLanguages must be an array");
      }

      const incomingLanguages = body.availableLanguages;

      const removedLanguages = question.availableLanguages.filter(
        (language) => !incomingLanguages.includes(language),
      );

      if (removedLanguages.length > 0) {
        throw new RequestError(
          "Removing existing languages is not supported yet",
        );
      }
    }

    // Update normal fields
    for (const field of allowedFields) {
      if (field !== "content" && body[field] !== undefined) {
        question.set(field, body[field]);
      }
    }

    // Merge multilingual content
    if (body.content !== undefined) {
      mergeLanguageContent(question, body.content);
    }

    // Authenticated admin ID
    const adminID = req.userId;

    if (!adminID || !mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authenticated user ID is missing", 401);
    }

    // Avoid unnecessary revision increments
    if (!question.isModified()) {
      return res.status(200).json({
        success: true,
        message: "No changes required",
        data: {
          question,
        },
      });
    }

    question.updatedBy = adminID;
    question.revision += 1;

    // Run full document validation
    await question.save();

    return res.status(200).json({
      success: true,
      message: "Question updated successfully",
      data: {
        question,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// PUBLISH QUESTION - ADMIN
// ========================================

export const publishQuestion = async (req, res) => {
  try {
    const { questionID } = req.params;

    // Validate question ID
    if (!isObjectId(questionID)) {
      throw new RequestError("Invalid question ID");
    }

    // Status is controlled by this endpoint
    validateFields(req.body ?? {}, []);

    // Fetch question including correct answer
    const question =
      await Question.findById(questionID).select("+correctOptionKey");

    if (!question) {
      throw new RequestError("Question not found", 404);
    }

    // Return success if already published
    if (question.status === "published") {
      return res.status(200).json({
        success: true,
        message: "Question is already published",
        data: {
          question,
        },
      });
    }

    // Only draft questions can be published
    if (question.status !== "draft") {
      throw new RequestError("Only draft questions can be published", 409);
    }

    // Validate active subject, topic and ancestors
    await validateActiveSubjectAndTopic(question.subjectID, question.topicID);

    // Validate exam references
    await validateExamReferences(
      question.examIDs.map(String),

      question.previousYearReferences.map((reference) => ({
        examID: reference.examID.toString(),
      })),
    );

    // Validate authenticated admin
    const adminID = req.userId;

    if (!adminID || !mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authenticated user ID is missing", 401);
    }

    // Change question status
    question.status = "published";
    question.updatedBy = adminID;

    // Full schema validation and save
    await question.save();

    return res.status(200).json({
      success: true,
      message: "Question published successfully",
      data: {
        question,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// ARCHIVE QUESTION - ADMIN
// ========================================

export const archiveQuestion = async (req, res) => {
  try {
    const { questionID } = req.params;

    // Validate question ID
    if (!isObjectId(questionID)) {
      throw new RequestError("Invalid question ID");
    }

    // Do not allow unrelated body fields
    validateFields(req.body ?? {}, []);

    // Fetch complete question
    const question =
      await Question.findById(questionID).select("+correctOptionKey");

    if (!question) {
      throw new RequestError("Question not found", 404);
    }

    // Handle already archived question
    if (question.status === "archived") {
      return res.status(200).json({
        success: true,
        message: "Question is already archived",
        data: {
          question,
        },
      });
    }

    // Allow draft and published questions
    if (!["draft", "published"].includes(question.status)) {
      throw new RequestError("Question cannot be archived", 409);
    }

    // Validate authenticated admin
    const adminID = req.userId;

    if (!adminID || !mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authenticated user ID is missing", 401);
    }

    // Archive without deleting any data
    question.status = "archived";
    question.updatedBy = adminID;

    // Save with full document validation
    await question.save();

    return res.status(200).json({
      success: true,
      message: "Question archived successfully",
      data: {
        question,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// GET ALL QUESTIONS - ADMIN
// ========================================

export const getAdminQuestions = async (req, res) => {
  try {
    const filter = await buildQuestionFilters(req.query);

    const { page, limit, skip } = getPagination(req.query);

    const [questions, totalQuestions] = await Promise.all([
      Question.find(filter)
        .select(
          "subjectID topicID tags availableLanguages " +
            "questionType difficulty status revision " +
            "examIDs previousYearReferences questionImage " +
            "content.en.question content.hi.question " +
            "createdAt updatedAt",
        )
        .populate("subjectID", "name slug localizedName")
        .populate("topicID", "name slug localizedName")
        .sort({
          createdAt: -1,
          _id: -1,
        })
        .skip(skip)
        .limit(limit),

      Question.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(totalQuestions / limit);

    return res.status(200).json({
      success: true,
      message: "Questions fetched successfully",

      data: {
        questions,

        pagination: {
          currentPage: page,
          limit,
          totalQuestions,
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
// UPLOAD QUESTION MEDIA TO CLOUDINARY
// ========================================

const uploadQuestionMediaToCloudinary = (buffer, folder) => {
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: "image",

        allowed_formats: ["jpg", "jpeg", "png", "webp"],

        unique_filename: true,
        overwrite: false,
      },

      (error, result) => {
        if (error) {
          return reject(error);
        }

        if (!result?.secure_url || !result?.public_id) {
          return reject(new Error("Cloudinary upload failed"));
        }

        resolve(result);
      },
    );

    uploadStream.on("error", reject);
    uploadStream.end(buffer);
  });
};

// ========================================
// UPDATE QUESTION MEDIA - ADMIN
// ========================================

export const updateQuestionMedia = async (req, res) => {
  let uploadedImage = null;
  let databaseSaved = false;

  try {
    const { questionID, mediaType } = req.params;

    // Validate question ID
    if (!isObjectId(questionID)) {
      throw new RequestError("Invalid question ID");
    }

    // Validate multipart fields
    const body = req.body ?? {};

    validateFields(body, ["language", "optionKey", "altText"]);

    const { altText = "" } = body;

    if (typeof altText !== "string" || altText.length > 300) {
      throw new RequestError("Invalid altText");
    }

    // Validate uploaded file
    if (!req.file?.buffer?.length) {
      throw new RequestError("Image file is required");
    }

    // Fetch complete question
    const question =
      await Question.findById(questionID).select("+correctOptionKey");

    if (!question) {
      throw new RequestError("Question not found", 404);
    }

    // Only draft questions are editable
    if (question.status !== "draft") {
      throw new RequestError(
        "Media can only be updated for draft questions",
        409,
      );
    }

    // Validate admin
    const adminID = req.userId;

    if (!adminID || !mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authenticated user ID is missing", 401);
    }

    // Determine exact media field
    const target = getQuestionMediaTarget(question, mediaType, body);

    const oldImage = question.get(target.path);

    // Upload image
    uploadedImage = await uploadQuestionMediaToCloudinary(
      req.file.buffer,
      target.folder,
    );

    // Prepare media object
    const media = {
      url: uploadedImage.secure_url,
      publicID: uploadedImage.public_id,
      altText: altText.trim(),
    };

    // Update only the targeted field
    if (
      mediaType === "explanation" &&
      !question.content[body.language].explanation
    ) {
      question.set(`content.${body.language}.explanation`, {
        image: media,
      });
    } else {
      question.set(target.path, media);
    }

    question.updatedBy = adminID;
    question.revision += 1;

    // Validate and save database record
    await question.save();

    databaseSaved = true;

    // Retain previous image for safe cleanup later
    if (oldImage?.publicID && oldImage.publicID !== media.publicID) {
      console.info("Previous media retained for cleanup:", oldImage.publicID);
    }

    return res.status(200).json({
      success: true,
      message: "Question media updated successfully",

      data: {
        question,
      },
    });
  } catch (error) {
    // Clean up if database write definitively failed
    const definiteWriteFailure = [
      "ValidationError",
      "VersionError",
      "DocumentNotFoundError",
    ].includes(error.name);

    if (uploadedImage?.public_id && !databaseSaved && definiteWriteFailure) {
      try {
        await cloudinary.uploader.destroy(uploadedImage.public_id, {
          resource_type: "image",
        });
      } catch (cleanupError) {
        console.error("New image cleanup failed:", cleanupError);
      }
    } else if (uploadedImage?.public_id && !databaseSaved) {
      console.warn(
        "Media upload requires reconciliation:",
        uploadedImage.public_id,
      );
    }

    return handleError(res, error);
  }
};
