import mongoose from "mongoose";

import TestV2 from "../../models/v2/Test.js";
import ExamPattern from "../../models/v2/ExamPattern.js";
import Subject from "../../models/v2/Subject.js";
import Topic from "../../models/v2/Topic.js";
import Exam from "../../models/examModel/Exammodel.js";
import Question from "../../models/v2/Question.js";
import {
  resolveAutoSubmitPolicyV2,
  validateSubmissionSettingsV2,
} from "../../services/v2/autoSubmitPolicyV2.js";
// ========================================
// COMMON HELPERS
// ========================================

class RequestError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

const isObjectId = (value) =>
  typeof value === "string" && mongoose.isObjectIdOrHexString(value);

const validateFields = (body, allowedFields) => {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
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
// ERROR HANDLING
// ========================================

const handleError = (res, error) => {
  if (
    error instanceof RequestError ||
    (Number.isInteger(error.statusCode) &&
      error.statusCode >= 400 &&
      error.statusCode < 500)
  ) {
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
      message: "Test with this slug already exists",
    });
  }

  if (error.name === "VersionError") {
    return res.status(409).json({
      success: false,
      message: "Test was modified by another request",
    });
  }

  console.error("Test controller error:", error);

  return res.status(500).json({
    success: false,
    message: "Internal server error",
  });
};

// ========================================
// VALIDATE PRACTICE SUBJECT AND TOPIC
// ========================================

const validatePracticeReferences = async (subjectID, topicID) => {
  if (!isObjectId(subjectID)) {
    throw new RequestError("Invalid subject ID");
  }

  const subject = await Subject.findOne({
    _id: subjectID,
    status: true,
  });

  if (!subject) {
    throw new RequestError("Active subject not found", 404);
  }

  let topic = null;

  if (topicID != null) {
    if (!isObjectId(topicID)) {
      throw new RequestError("Invalid topic ID");
    }

    topic = await Topic.findOne({
      _id: topicID,
      subjectID,
      status: true,
    });

    if (!topic) {
      throw new RequestError("Active topic not found in this subject", 404);
    }

    const ancestorIDs = topic.ancestorIDs || [];

    if (ancestorIDs.length > 0) {
      const activeAncestors = await Topic.countDocuments({
        _id: { $in: ancestorIDs },
        subjectID,
        status: true,
      });

      if (activeAncestors !== ancestorIDs.length) {
        throw new RequestError("One or more parent topics are inactive");
      }
    }
  }

  return { subject, topic };
};

// ========================================
// CREATE TEST V2 - ADMIN
// ========================================

export const createTestV2 = async (req, res) => {
  try {
    const allowedFields = [
      "title",
      "slug",
      "localizedTitle",
      "description",
      "testType",
      "examID",
      "patternID",
      "subjectID",
      "topicID",
      "availableLanguages",
      "defaultLanguage",
      "practiceSettings",
      "submissionSettings",
      "pyqDetails",
      "accessType",
      "pricePaise",
      "displayOrder",
      "isFeatured",
    ];

    validateFields(req.body, allowedFields);

    const body = req.body;

    const adminID = req.userId;

    if (!adminID || !mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authenticated user ID is missing", 401);
    }

    const allowedTestTypes = ["mock", "pyq", "sectional", "practice"];

    if (!allowedTestTypes.includes(body.testType)) {
      throw new RequestError("Invalid test type");
    }

    if (body.localizedTitle !== undefined) {
      validateFields(body.localizedTitle, ["en", "hi"]);
    }

    if (body.description !== undefined) {
      validateFields(body.description, ["en", "hi"]);
    }

    if (body.pyqDetails !== undefined) {
      validateFields(body.pyqDetails, [
        "year",
        "examDate",
        "shift",
        "stage",
        "paper",
        "sourceReference",
      ]);
    }

    if (body.submissionSettings !== undefined) {
      validateSubmissionSettingsV2(body.submissionSettings);
    }

    // Common test data
    const testData = {
      title: body.title,
      slug: body.slug,

      localizedTitle: body.localizedTitle,
      description: body.description,

      testType: body.testType,

      accessType: body.accessType,
      pricePaise: body.pricePaise,
      displayOrder: body.displayOrder,
      isFeatured: body.isFeatured,

      submissionSettings: body.submissionSettings,
      pyqDetails: body.pyqDetails,

      status: "draft",
      schemaVersion: 2,

      createdBy: adminID,
      updatedBy: adminID,
    };

    let configuredPattern = null;
    let configuredTiming;

    // ========================================
    // SUBJECT / TOPIC PRACTICE TEST
    // ========================================

    if (body.testType === "practice") {
      if (body.examID != null || body.patternID != null) {
        throw new RequestError("Practice tests do not require an exam pattern");
      }

      const { subject, topic } = await validatePracticeReferences(
        body.subjectID,
        body.topicID,
      );

      const practiceSettings =
        body.practiceSettings === undefined ? {} : body.practiceSettings;

      validateFields(practiceSettings, [
        "durationSeconds",
        "correctMarks",
        "negativeMarks",
        "showExplanationAfterAnswer",
      ]);

      testData.subjectID = subject._id;
      testData.topicID = topic?._id || null;

      testData.availableLanguages = body.availableLanguages ?? ["en"];

      testData.defaultLanguage =
        body.defaultLanguage ?? testData.availableLanguages?.[0];

      testData.practiceSettings = practiceSettings;
      configuredTiming = {
        mode: practiceSettings.durationSeconds ? "overall" : "untimed",
        durationSeconds: practiceSettings.durationSeconds,
      };

      // Automatically initialize practice section
      testData.sections = [
        {
          subjectID: subject._id,
          name: topic?.name || subject.name,
          order: 1,
          questions: [],
        },
      ];
    }

    // ========================================
    // GOVERNMENT EXAM TEST
    // ========================================
    else {
      if (!isObjectId(body.patternID)) {
        throw new RequestError("Valid exam pattern ID is required");
      }

      if (
        body.subjectID != null ||
        body.topicID != null ||
        body.practiceSettings != null
      ) {
        throw new RequestError("Government tests use exam pattern settings");
      }

      const pattern = await ExamPattern.findById(body.patternID);

      if (!pattern) {
        throw new RequestError("Exam pattern not found", 404);
      }

      configuredPattern = pattern;
      configuredTiming = pattern.timing;

      if (pattern.status !== "published") {
        throw new RequestError(
          "Only published patterns can be used to create tests",
          409,
        );
      }

      // Optional exam ID consistency check
      if (
        body.examID !== undefined &&
        (!isObjectId(body.examID) || !pattern.examID.equals(body.examID))
      ) {
        throw new RequestError("Exam and pattern do not match");
      }

      // Check active exam
      const exam = await Exam.findOne({
        _id: pattern.examID,
        status: true,
      });

      if (!exam) {
        throw new RequestError("Active exam not found", 404);
      }

      // Check active subjects
      const subjectIDs = [
        ...new Set(
          pattern.sections.map((section) => section.subjectID.toString()),
        ),
      ];

      const activeSubjects = await Subject.countDocuments({
        _id: { $in: subjectIDs },
        status: true,
      });

      if (activeSubjects !== subjectIDs.length) {
        throw new RequestError("One or more pattern subjects are inactive");
      }

      // Government test languages come from pattern
      if (
        body.availableLanguages !== undefined ||
        body.defaultLanguage !== undefined
      ) {
        throw new RequestError(
          "Government test languages are inherited from the pattern",
        );
      }

      testData.examID = pattern.examID;
      testData.patternID = pattern._id;
      testData.patternVersion = pattern.version;

      testData.availableLanguages = pattern.availableLanguages;

      testData.defaultLanguage = pattern.defaultLanguage;

      // Automatically initialize all pattern sections
      testData.sections = pattern.sections.map((section, index) => ({
        patternSectionID: section._id,
        subjectID: section.subjectID,
        name: section.name,
        order: index + 1,
        questions: [],
      }));
    }

    resolveAutoSubmitPolicyV2({
      test: {
        testType: body.testType,
        submissionSettings: body.submissionSettings,
      },
      timing: configuredTiming,
      pattern: configuredPattern,
    });

    // Save draft test
    const test = await TestV2.create(testData);

    return res.status(201).json({
      success: true,

      message: "Draft test created successfully",

      data: {
        test,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// BUILD ELIGIBLE QUESTION FILTER
// ========================================

export const getEligibleQuestionFilter = async (test, section) => {
  const subject = await Subject.findOne({
    _id: section.subjectID,
    status: true,
  });

  if (!subject) {
    throw new RequestError("Section subject is inactive or missing", 400);
  }

  let requiredLanguages = test.availableLanguages;

  let maxQuestions = 200;

  // ========================================
  // GOVERNMENT EXAM PATTERN VALIDATION
  // ========================================

  if (test.testType !== "practice") {
    const pattern = await ExamPattern.findById(test.patternID);

    if (!pattern || pattern.status !== "published") {
      throw new RequestError("Published exam pattern is unavailable", 409);
    }

    if (
      pattern.version !== test.patternVersion ||
      !pattern.examID.equals(test.examID)
    ) {
      throw new RequestError("Test pattern reference does not match", 409);
    }

    const exam = await Exam.findOne({
      _id: test.examID,
      status: true,
    });

    if (!exam) {
      throw new RequestError("Exam is inactive or missing");
    }

    const patternSection = pattern.sections.id(section.patternSectionID);

    if (
      !patternSection ||
      !patternSection.subjectID.equals(section.subjectID)
    ) {
      throw new RequestError("Invalid pattern section");
    }

    requiredLanguages =
      patternSection.availableLanguages ?? pattern.availableLanguages;

    maxQuestions = patternSection.totalQuestions;
  }

  // ========================================
  // ACTIVE TOPIC HIERARCHY
  // ========================================

  const topics = await Topic.find({
    subjectID: section.subjectID,
  })
    .select("_id status ancestorIDs")
    .lean();

  const activeTopicIDs = new Set(
    topics
      .filter((topic) => topic.status === true)
      .map((topic) => topic._id.toString()),
  );

  const eligibleTopics = topics.filter(
    (topic) =>
      activeTopicIDs.has(topic._id.toString()) &&
      (topic.ancestorIDs || []).every((id) =>
        activeTopicIDs.has(id.toString()),
      ),
  );

  let allowedTopicIDs = eligibleTopics.map((topic) => topic._id);

  // Restrict topic practice to its topic and descendants
  if (test.testType === "practice" && test.topicID) {
    const rootID = test.topicID.toString();

    if (!eligibleTopics.some((topic) => topic._id.toString() === rootID)) {
      throw new RequestError("Practice topic is inactive or missing");
    }

    allowedTopicIDs = eligibleTopics
      .filter(
        (topic) =>
          topic._id.toString() === rootID ||
          (topic.ancestorIDs || []).some((id) => id.toString() === rootID),
      )
      .map((topic) => topic._id);
  } else {
    // Also allow questions without topic mapping
    allowedTopicIDs.push(null);
  }

  // ========================================
  // QUESTION ELIGIBILITY FILTER
  // ========================================

  const filter = {
    subjectID: section.subjectID,

    status: "published",

    duplicateOf: null,

    topicID: {
      $in: allowedTopicIDs,
    },

    availableLanguages: {
      $all: requiredLanguages,
    },
  };

  // Restrict PYQ tests to matching paper occurrence
  if (test.testType === "pyq") {
    const details = test.pyqDetails;

    if (!details) {
      throw new RequestError("PYQ details are missing");
    }

    const occurrence = {
      examID: test.examID,
      year: details.year,
    };

    for (const field of ["examDate", "shift", "stage", "paper"]) {
      if (details[field]) {
        occurrence[field] = details[field];
      }
    }

    filter.previousYearReferences = {
      $elemMatch: occurrence,
    };
  }

  return {
    filter,
    maxQuestions,
  };
};

// ========================================
// UPDATE TEST SECTION QUESTIONS
// ========================================

export const updateTestSectionQuestions = async (req, res) => {
  try {
    const { testID, sectionID } = req.params;

    if (!isObjectId(testID)) {
      throw new RequestError("Invalid test ID");
    }

    if (!isObjectId(sectionID)) {
      throw new RequestError("Invalid section ID");
    }

    validateFields(req.body, ["questionIDs"]);

    const { questionIDs } = req.body;

    if (!Array.isArray(questionIDs)) {
      throw new RequestError("questionIDs must be an array");
    }

    // Validate every selected question ID
    if (questionIDs.some((id) => !isObjectId(id))) {
      throw new RequestError("One or more question IDs are invalid");
    }

    const normalizedIDs = questionIDs.map((id) => id.toLowerCase());

    // Reject duplicate IDs in request
    if (new Set(normalizedIDs).size !== normalizedIDs.length) {
      throw new RequestError("Duplicate questions are not allowed");
    }

    const adminID = req.userId;

    if (!adminID || !mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authenticated user ID is missing", 401);
    }

    // Fetch test
    const test = await TestV2.findById(testID);

    if (!test) {
      throw new RequestError("Test not found", 404);
    }

    if (test.status !== "draft") {
      throw new RequestError("Only draft tests can be edited", 409);
    }

    // Fetch selected section
    const section = test.sections.id(sectionID);

    if (!section) {
      throw new RequestError("Test section not found", 404);
    }

    // Validate eligible question criteria
    const { filter, maxQuestions } = await getEligibleQuestionFilter(
      test,
      section,
    );

    if (normalizedIDs.length > maxQuestions) {
      throw new RequestError(
        `This section allows a maximum of ${maxQuestions} questions`,
      );
    }

    // Questions already used in other sections
    const otherQuestionIDs = new Set();

    for (const otherSection of test.sections) {
      if (otherSection._id.equals(section._id)) {
        continue;
      }

      for (const question of otherSection.questions) {
        otherQuestionIDs.add(question.questionID.toString());
      }
    }

    if (normalizedIDs.some((id) => otherQuestionIDs.has(id))) {
      throw new RequestError(
        "One or more questions are already assigned to another section",
      );
    }

    // Fetch only eligible questions
    const questions = await Question.find({
      ...filter,

      _id: {
        $in: normalizedIDs,
      },
    })
      .select("_id revision")
      .lean();

    const questionMap = new Map(
      questions.map((question) => [question._id.toString(), question]),
    );

    const invalidQuestionIDs = normalizedIDs.filter(
      (id) => !questionMap.has(id),
    );

    if (invalidQuestionIDs.length > 0) {
      return res.status(400).json({
        success: false,

        message: "One or more questions are not eligible for this section",

        data: {
          invalidQuestionIDs,
        },
      });
    }

    // Preserve request order and pin revisions
    section.questions = normalizedIDs.map((id, index) => {
      const question = questionMap.get(id);

      return {
        questionID: question._id,
        questionRevision: question.revision,
        order: index + 1,
      };
    });

    test.updatedBy = adminID;

    await test.save();

    return res.status(200).json({
      success: true,

      message: "Section questions updated successfully",

      data: {
        test,

        sectionSummary: {
          sectionID: section._id,
          selectedQuestions: section.questions.length,
          maximumQuestions: maxQuestions,
          remainingQuestions: maxQuestions - section.questions.length,
        },
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// GET TESTS
// ========================================

export const getAdminTestsV2 = async (req, res) => {
  try {
    const { testType, status, examID, subjectID } = req.query;

    const filter = {};

    if (testType) filter.testType = testType;
    if (status) filter.status = status;

    if (examID) {
      if (!mongoose.isObjectIdOrHexString(examID)) {
        throw new RequestError("Invalid exam ID");
      }

      filter.examID = examID;
    }

    if (subjectID) {
      if (!mongoose.isObjectIdOrHexString(subjectID)) {
        throw new RequestError("Invalid subject ID");
      }

      filter.subjectID = subjectID;
    }

    const tests = await TestV2.find(filter)
      .populate("examID", "name slug")
      .populate("subjectID", "name slug")
      .populate("topicID", "name slug")
      .populate("patternID", "name version status")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      message: "Tests fetched successfully",
      data: {
        totalTests: tests.length,
        tests,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// GET TEST BY ID
// ========================================

export const getAdminTestByIDV2 = async (req, res) => {
  try {
    const { testID } = req.params;

    if (!mongoose.isObjectIdOrHexString(testID)) {
      throw new RequestError("Invalid test ID");
    }

    const test = await TestV2.findById(testID)
      .populate("examID", "name slug")
      .populate("subjectID", "name slug")
      .populate("topicID", "name slug")
      .populate("patternID", "name version status");

    if (!test) {
      throw new RequestError("Test not found", 404);
    }

    return res.status(200).json({
      success: true,
      message: "Test fetched successfully",
      data: {
        test,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// AUTO SELECT TEST QUESTIONS
// ========================================

export const autoSelectTestQuestions = async (req, res) => {
  try {
    const { testID, sectionID } = req.params;

    validateFields(req.body, ["count", "difficulty", "topicID"]);

    const { count, difficulty, topicID } = req.body;

    // 1. Validate IDs
    if (
      !mongoose.isObjectIdOrHexString(testID) ||
      !mongoose.isObjectIdOrHexString(sectionID)
    ) {
      throw new RequestError("Invalid test or section ID");
    }

    // 2. Validate question count
    if (!Number.isInteger(count) || count < 1) {
      throw new RequestError("Count must be a positive integer");
    }

    // 3. Validate difficulty
    if (
      difficulty !== undefined &&
      !["unspecified", "easy", "medium", "hard"].includes(difficulty)
    ) {
      throw new RequestError("Invalid difficulty");
    }

    const adminID = req.userId;

    if (!mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authentication required", 401);
    }

    // 4. Find test
    const test = await TestV2.findById(testID);

    if (!test) {
      throw new RequestError("Test not found", 404);
    }

    if (test.status !== "draft") {
      throw new RequestError("Only draft tests can be modified", 409);
    }

    // 5. Find section
    const section = test.sections.id(sectionID);

    if (!section) {
      throw new RequestError("Section not found", 404);
    }

    // 6. Reuse existing eligibility rules
    const { filter, maxQuestions } = await getEligibleQuestionFilter(
      test,
      section,
    );

    if (count > maxQuestions) {
      throw new RequestError(
        `Maximum ${maxQuestions} questions allowed in this section`,
      );
    }

    // 7. Apply difficulty filter
    if (difficulty !== undefined) {
      filter.difficulty = difficulty;
    }

    // 8. Apply optional topic filter
    if (topicID !== undefined) {
      if (!mongoose.isObjectIdOrHexString(topicID)) {
        throw new RequestError("Invalid topic ID");
      }

      const topic = await Topic.findOne({
        _id: topicID,
        subjectID: section.subjectID,
        status: true,
      });

      if (!topic) {
        throw new RequestError("Invalid or inactive topic");
      }

      const matchingTopicIDs = await Topic.distinct("_id", {
        subjectID: section.subjectID,
        status: true,
        $or: [{ _id: topic._id }, { ancestorIDs: topic._id }],
      });

      const matchingIDs = new Set(matchingTopicIDs.map(String));

      // Preserve existing topic eligibility restrictions
      filter.topicID.$in = filter.topicID.$in.filter(
        (id) => id !== null && matchingIDs.has(String(id)),
      );
    }

    // 9. Exclude questions used in other sections
    const usedQuestionIDs = test.sections
      .filter((item) => String(item._id) !== sectionID)
      .flatMap((item) => item.questions.map((question) => question.questionID));

    filter._id = { $nin: usedQuestionIDs };

    // 10. Randomly select eligible questions
    const selectedQuestions = [];
    let availableCount = 0;

    const cursor = Question.find(filter).select("_id revision").lean().cursor();

    for await (const question of cursor) {
      availableCount++;

      if (selectedQuestions.length < count) {
        selectedQuestions.push(question);
      } else {
        const index = Math.floor(Math.random() * availableCount);

        if (index < count) {
          selectedQuestions[index] = question;
        }
      }
    }

    // 11. Check question availability
    if (availableCount < count) {
      return res.status(409).json({
        success: false,
        message: "Not enough eligible questions available",
        data: {
          requestedQuestions: count,
          availableQuestions: availableCount,
        },
      });
    }

    // Randomize display order
    for (let i = selectedQuestions.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));

      [selectedQuestions[i], selectedQuestions[j]] = [
        selectedQuestions[j],
        selectedQuestions[i],
      ];
    }

    // 12. Save question references
    section.questions = selectedQuestions.map((question, index) => ({
      questionID: question._id,
      questionRevision: question.revision,
      order: index + 1,
    }));

    test.updatedBy = adminID;

    await test.save();

    return res.status(200).json({
      success: true,
      message: "Questions automatically selected successfully",
      data: {
        summary: {
          requestedQuestions: count,
          availableQuestions: availableCount,
          selectedQuestions: section.questions.length,
        },
        test,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// ========================================
// PUBLISH TEST
// ========================================

export const publishTestV2 = async (req, res) => {
  try {
    const { testID } = req.params;
    const adminID = req.userId;

    // Validate IDs
    if (!mongoose.isObjectIdOrHexString(testID)) {
      throw new RequestError("Invalid test ID");
    }

    if (!mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authentication required", 401);
    }

    // Find test
    const test = await TestV2.findById(testID);

    if (!test) {
      throw new RequestError("Test not found", 404);
    }

    if (test.status === "published") {
      return res.status(200).json({
        success: true,
        message: "Test is already published",
        data: { test },
      });
    }

    if (test.status !== "draft") {
      throw new RequestError("Only draft tests can be published", 409);
    }

    // Validate sections
    if (!test.sections.length) {
      throw new RequestError("Test must contain at least one section");
    }

    // Validate exam pattern
    if (test.testType !== "practice") {
      const pattern = await ExamPattern.findOne({
        _id: test.patternID,
        examID: test.examID,
        version: test.patternVersion,
        status: "published",
      });

      if (!pattern) {
        throw new RequestError("Valid published exam pattern is required", 409);
      }

      const expectedSectionIDs = pattern.sections.map((section) =>
        String(section._id),
      );

      const actualSectionIDs = test.sections.map((section) =>
        String(section.patternSectionID),
      );

      if (
        expectedSectionIDs.length !== actualSectionIDs.length ||
        new Set(actualSectionIDs).size !== actualSectionIDs.length ||
        expectedSectionIDs.some((id) => !actualSectionIDs.includes(id))
      ) {
        throw new RequestError("Test sections do not match the exam pattern");
      }
    }

    const allQuestionIDs = new Set();

    // Validate every section
    for (const section of test.sections) {
      const { filter, maxQuestions } = await getEligibleQuestionFilter(
        test,
        section,
      );

      const questionCount = section.questions.length;

      if (questionCount === 0) {
        throw new RequestError(`Section '${section.name}' has no questions`);
      }

      if (questionCount > maxQuestions) {
        throw new RequestError(
          `Section '${section.name}' exceeds question limit`,
        );
      }

      // Government tests require exact question count
      if (test.testType !== "practice" && questionCount !== maxQuestions) {
        throw new RequestError(
          `Section '${section.name}' requires exactly ${maxQuestions} questions. Currently ${questionCount} selected.`,
        );
      }

      // Check duplicate questions
      for (const question of section.questions) {
        const id = String(question.questionID);

        if (allQuestionIDs.has(id)) {
          throw new RequestError("Duplicate questions found in test");
        }

        allQuestionIDs.add(id);
      }

      // Fetch eligible question references
      const questionIDs = section.questions.map(
        (question) => question.questionID,
      );

      const questions = await Question.find({
        ...filter,
        _id: { $in: questionIDs },
      })
        .select("_id revision")
        .lean();

      if (questions.length !== questionIDs.length) {
        throw new RequestError(
          `Section '${section.name}' contains invalid or unpublished questions`,
          409,
        );
      }

      // Verify question revisions
      const questionMap = new Map(
        questions.map((question) => [String(question._id), question]),
      );

      for (const selectedQuestion of section.questions) {
        const question = questionMap.get(String(selectedQuestion.questionID));

        if (
          !question ||
          question.revision !== selectedQuestion.questionRevision
        ) {
          throw new RequestError(
            "Question revision changed. Please reselect the question.",
            409,
          );
        }
      }
    }

    // Publish test
    test.status = "published";
    test.publishedAt = new Date();
    test.updatedBy = adminID;

    await test.save();

    return res.status(200).json({
      success: true,
      message: "Test published successfully",
      data: {
        test,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

export const archiveTestV2 = async (req, res) => {
  try {
    const { testID } = req.params;
    const adminID = req.userId;

    if (!mongoose.isObjectIdOrHexString(testID)) {
      throw new RequestError("Invalid test ID");
    }

    if (!mongoose.isObjectIdOrHexString(adminID)) {
      throw new RequestError("Authentication required", 401);
    }

    const test = await TestV2.findById(testID);

    if (!test) {
      throw new RequestError("Test not found", 404);
    }

    if (test.status === "archived") {
      return res.status(200).json({
        success: true,
        message: "Test is already archived",
        data: { test },
      });
    }

    test.status = "archived";
    test.updatedBy = adminID;

    await test.save();

    return res.status(200).json({
      success: true,
      message: "Test archived successfully",
      data: { test },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

export const getPublicTestsV2 = async (req, res) => {
  try {
    const { testType, examID, subjectID, topicID } = req.query;

    const filter = {
      status: "published",
    };

    // Validate test type
    if (testType !== undefined) {
      const allowedTypes = ["mock", "pyq", "sectional", "practice"];

      if (!allowedTypes.includes(testType)) {
        throw new RequestError("Invalid test type");
      }

      filter.testType = testType;
    }

    // Validate reference filters
    const references = {
      examID,
      subjectID,
      topicID,
    };

    for (const [field, value] of Object.entries(references)) {
      if (value !== undefined) {
        if (!mongoose.isObjectIdOrHexString(value)) {
          throw new RequestError(`Invalid ${field}`);
        }

        filter[field] = value;
      }
    }

    // Pagination
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 20);

    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      throw new RequestError("Invalid pagination");
    }

    const skip = (page - 1) * limit;

    if (!Number.isSafeInteger(skip)) {
      throw new RequestError("Invalid page");
    }

    const [tests, totalTests] = await Promise.all([
      TestV2.find(filter)
        .sort({
          isFeatured: -1,
          displayOrder: 1,
          createdAt: -1,
          _id: -1,
        })
        .skip(skip)
        .limit(limit),

      TestV2.countDocuments(filter),
    ]);

    // Return only public metadata
    const publicTests = tests.map((test) => ({
      testID: test._id,
      title: test.title,
      slug: test.slug,
      localizedTitle: test.localizedTitle,
      description: test.description,
      testType: test.testType,

      examID: test.examID,
      patternID: test.patternID,
      patternVersion: test.patternVersion,
      subjectID: test.subjectID,
      topicID: test.topicID,

      availableLanguages: test.availableLanguages,
      defaultLanguage: test.defaultLanguage,

      totalQuestions: test.totalQuestions,

      practiceSettings: test.practiceSettings,
      pyqDetails: test.pyqDetails,

      media: test.media,
      accessType: test.accessType,
      pricePaise: test.pricePaise,
      isFeatured: test.isFeatured,
    }));

    return res.status(200).json({
      success: true,
      message: "Tests fetched successfully",
      data: {
        tests: publicTests,

        pagination: {
          currentPage: page,
          limit,
          totalTests,
          totalPages: Math.ceil(totalTests / limit),
          hasNextPage: page * limit < totalTests,
          hasPreviousPage: page > 1,
        },
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

export const getTestInstructionsV2 = async (req, res) => {
  try {
    const { testID } = req.params;

    if (!mongoose.isObjectIdOrHexString(testID)) {
      throw new RequestError("Invalid test ID");
    }

    const test = await TestV2.findOne({
      _id: testID,
      status: "published",
    });

    if (!test) {
      throw new RequestError("Published test not found", 404);
    }

    const commonData = {
      testID: test._id,
      title: test.title,
      testType: test.testType,
      localizedTitle: test.localizedTitle,
      description: test.description,

      availableLanguages: test.availableLanguages,
      defaultLanguage: test.defaultLanguage,

      totalQuestions: test.totalQuestions,
      accessType: test.accessType,
      pricePaise: test.pricePaise,
    };

    // ====================================
    // PRACTICE TEST
    // ====================================

    if (test.testType === "practice") {
      const settings = test.practiceSettings;

      if (!settings) {
        throw new RequestError("Practice test configuration is missing", 409);
      }

      const timing = {
        mode: settings.durationSeconds ? "overall" : "untimed",
        durationSeconds: settings.durationSeconds,
      };
      const rules = {
        showInstructions: false,
        allowMarkForReview: false,
        allowClearResponse: true,
        allowLanguageSwitch: test.availableLanguages.length > 1,
        showQuestionPalette: false,
        navigationWithinGroup: "free",
        autoSubmitOnTimeout: resolveAutoSubmitPolicyV2({
          test,
          timing,
          pattern: null,
        }),
        showExplanationAfterAnswer: settings.showExplanationAfterAnswer,
      };

      return res.status(200).json({
        success: true,
        message: "Practice test configuration fetched successfully",

        data: {
          ...commonData,

          showInstructions: false,
          directStart: true,

          totalMarks: test.totalQuestions * settings.correctMarks,

          timing,

          marking: {
            correctMarks: settings.correctMarks,
            negativeMarks: settings.negativeMarks,
            unattemptedMarks: 0,
          },

          rules,

          instructions: [],

          sections: test.sections.map((section) => ({
            sectionID: section._id,
            subjectID: section.subjectID,
            name: section.name,
            totalQuestions: section.questions.length,
          })),
        },
      });
    }

    // ====================================
    // GOVERNMENT / MOCK / PYQ TEST
    // ====================================

    const pattern = await ExamPattern.findOne({
      _id: test.patternID,
      examID: test.examID,
      version: test.patternVersion,
      status: "published",
    });

    if (!pattern) {
      throw new RequestError("Published exam pattern not available", 409);
    }

    const timing = pattern.timing.toObject
      ? pattern.timing.toObject()
      : pattern.timing;
    const rules = pattern.rules.toObject
      ? pattern.rules.toObject()
      : { ...pattern.rules };
    rules.autoSubmitOnTimeout = resolveAutoSubmitPolicyV2({
      test,
      timing,
      pattern,
    });

    const sections = test.sections.map((section) => {
      const patternSection = pattern.sections.id(section.patternSectionID);

      if (!patternSection) {
        throw new RequestError("Invalid test section configuration", 409);
      }

      return {
        sectionID: section._id,
        patternSectionID: patternSection._id,

        key: patternSection.key,
        subjectID: section.subjectID,

        name: patternSection.name,
        localizedName: patternSection.localizedName,

        totalQuestions: section.questions.length,

        marking: patternSection.marking,

        totalMarks:
          section.questions.length * patternSection.marking.correctMarks,
      };
    });

    return res.status(200).json({
      success: true,
      message: "Test instructions fetched successfully",

      data: {
        ...commonData,

        examID: test.examID,
        patternID: pattern._id,
        patternVersion: pattern.version,

        showInstructions: pattern.rules.showInstructions,

        directStart: !pattern.rules.showInstructions,

        totalMarks: sections.reduce(
          (total, section) => total + section.totalMarks,
          0,
        ),

        totalDurationSeconds: pattern.totalDurationSeconds,

        timing,

        rules,

        instructions: pattern.instructions,

        sections,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};
