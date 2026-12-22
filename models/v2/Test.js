import mongoose from "mongoose";
import mediaSchema from "../common/mediaSchema.js";

const { Schema } = mongoose;

// ========================================
// LOCALIZED TEXT
// ========================================

const localizedTextSchema = new Schema(
  {
    en: {
      type: String,
      trim: true,
      default: "",
    },

    hi: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { _id: false },
);

// ========================================
// QUESTION REFERENCE
// ========================================

const testQuestionSchema = new Schema(
  {
    questionID: {
      type: Schema.Types.ObjectId,
      ref: "Question",
      required: true,
    },

    // Question revision used by this test
    questionRevision: {
      type: Number,
      default: null,
      min: 1,

      validate: {
        validator: (value) => value === null || Number.isInteger(value),
      },
    },

    order: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isInteger,
    },
  },
  { _id: false },
);

// ========================================
// TEST SECTION
// ========================================

const testSectionSchema = new Schema({
  // Embedded section ID from ExamPattern
  patternSectionID: {
    type: Schema.Types.ObjectId,
    default: null,
  },

  subjectID: {
    type: Schema.Types.ObjectId,
    ref: "Subject",
    required: true,
  },

  name: {
    type: String,
    required: true,
    trim: true,
  },

  order: {
    type: Number,
    required: true,
    min: 1,
    validate: Number.isInteger,
  },

  questions: {
    type: [testQuestionSchema],
    default: [],
  },
});

// ========================================
// PRACTICE TEST SETTINGS
// ========================================

const practiceSettingsSchema = new Schema(
  {
    // Null means no time limit
    durationSeconds: {
      type: Number,
      default: null,
      min: 1,

      validate: {
        validator: (value) => value === null || Number.isInteger(value),
      },
    },

    correctMarks: {
      type: Number,
      default: 1,
      min: 0.001,
      validate: Number.isFinite,
    },

    negativeMarks: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isFinite,
    },

    showExplanationAfterAnswer: {
      type: Boolean,
      default: true,
    },
  },
  { _id: false },
);

const submissionSettingsSchema = new Schema(
  {
    autoSubmitOnTimeout: {
      type: Boolean,
      default: null,
    },
  },
  { _id: false },
);

// ========================================
// PREVIOUS YEAR PAPER METADATA
// ========================================

const pyqDetailsSchema = new Schema(
  {
    year: {
      type: Number,
      required: true,
      min: 1900,
      max: 2100,
      validate: Number.isInteger,
    },

    examDate: {
      type: Date,
      default: null,
    },

    shift: {
      type: String,
      trim: true,
      default: "",
    },

    stage: {
      type: String,
      trim: true,
      default: "",
    },

    paper: {
      type: String,
      trim: true,
      default: "",
    },

    sourceReference: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { _id: false },
);

// ========================================
// MAIN TEST SCHEMA
// ========================================

const TestSchema = new Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },

    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,

      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    },

    localizedTitle: {
      type: localizedTextSchema,
      default: () => ({}),
    },

    description: {
      type: localizedTextSchema,
      default: () => ({}),
    },

    testType: {
      type: String,

      enum: ["mock", "pyq", "sectional", "practice"],

      required: true,
    },

    examID: {
      type: Schema.Types.ObjectId,
      ref: "Exam",
      default: null,
    },

    patternID: {
      type: Schema.Types.ObjectId,
      ref: "ExamPattern",
      default: null,
    },

    patternVersion: {
      type: Number,
      default: null,
      min: 1,

      validate: {
        validator: (value) => value === null || Number.isInteger(value),
      },
    },

    // For independent subject practice tests
    subjectID: {
      type: Schema.Types.ObjectId,
      ref: "Subject",
      default: null,
    },

    topicID: {
      type: Schema.Types.ObjectId,
      ref: "Topic",
      default: null,
    },

    availableLanguages: {
      type: [
        {
          type: String,
          enum: ["en", "hi"],
        },
      ],

      required: true,

      validate: {
        validator: (languages) =>
          Array.isArray(languages) &&
          languages.length > 0 &&
          new Set(languages).size === languages.length,

        message: "Invalid test languages",
      },
    },

    defaultLanguage: {
      type: String,
      enum: ["en", "hi"],
      required: true,
    },

    sections: {
      type: [testSectionSchema],
      default: [],
    },

    practiceSettings: {
      type: practiceSettingsSchema,
      default: null,
    },

    submissionSettings: {
      type: submissionSettingsSchema,
      default: () => ({}),
    },

    pyqDetails: {
      type: pyqDetailsSchema,
      default: null,
    },

    media: {
      logo: {
        type: mediaSchema,
        default: null,
      },

      coverImage: {
        type: mediaSchema,
        default: null,
      },
    },

    // Future paid test compatibility
    accessType: {
      type: String,
      enum: ["free", "paid"],
      default: "free",
    },

    pricePaise: {
      type: Number,
      min: 0,
      default: 0,
      validate: Number.isInteger,
    },

    displayOrder: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isInteger,
    },

    isFeatured: {
      type: Boolean,
      default: false,
    },

    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      default: "draft",
      required: true,
    },

    // Existing test migration compatibility
    legacyTestID: {
      type: Schema.Types.ObjectId,
      ref: "Test",
      default: null,
    },

    publishedAt: {
      type: Date,
      default: null,
    },

    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "userModel",
      default: null,
    },

    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: "userModel",
      default: null,
    },

    schemaVersion: {
      type: Number,
      default: 2,
    },
  },

  {
    timestamps: true,

    optimisticConcurrency: true,

    collection: "tests_v2",

    toJSON: {
      virtuals: true,

      transform: function (doc, ret) {
        ret.testID = ret._id;

        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

// ========================================
// TEST VALIDATION
// ========================================

TestSchema.pre("validate", function () {
  const isPractice = this.testType === "practice";

  const sections = this.sections || [];

  // Validate default language
  if (!this.availableLanguages?.includes(this.defaultLanguage)) {
    this.invalidate(
      "defaultLanguage",
      "Default language must be available in the test",
    );
  }

  // ========================================
  // PRACTICE TEST VALIDATION
  // ========================================

  if (isPractice) {
    if (!this.subjectID) {
      this.invalidate("subjectID", "Subject is required for practice tests");
    }

    if (this.examID || this.patternID || this.patternVersion != null) {
      this.invalidate("patternID", "Practice tests cannot use an exam pattern");
    }

    if (!this.practiceSettings) {
      this.invalidate("practiceSettings", "Practice settings are required");
    }
  }

  // ========================================
  // GOVERNMENT EXAM TEST VALIDATION
  // ========================================

  if (!isPractice) {
    if (!this.examID) {
      this.invalidate("examID", "Exam ID is required");
    }

    if (!this.patternID) {
      this.invalidate("patternID", "Exam pattern is required");
    }

    if (!this.patternVersion) {
      this.invalidate("patternVersion", "Pattern version is required");
    }

    if (this.practiceSettings) {
      this.invalidate(
        "practiceSettings",
        "Government exam tests use pattern settings",
      );
    }

    if (this.subjectID || this.topicID) {
      this.invalidate(
        "subjectID",
        "Government exam subjects are defined through sections",
      );
    }
  }

  // ========================================
  // PYQ VALIDATION
  // ========================================

  if (this.testType === "pyq" && !this.pyqDetails) {
    this.invalidate("pyqDetails", "Previous year paper details are required");
  }

  if (this.testType !== "pyq" && this.pyqDetails) {
    this.invalidate(
      "pyqDetails",
      "PYQ details are only allowed for previous year papers",
    );
  }

  // ========================================
  // PRICE VALIDATION
  // ========================================

  if (this.accessType === "free" && this.pricePaise !== 0) {
    this.invalidate("pricePaise", "Free tests must have zero price");
  }

  if (this.accessType === "paid" && this.pricePaise <= 0) {
    this.invalidate("pricePaise", "Paid tests must have a positive price");
  }

  // ========================================
  // SECTION AND QUESTION VALIDATION
  // ========================================

  const usedQuestionIDs = new Set();
  const usedSectionOrders = new Set();
  const usedPatternSections = new Set();

  if (sections.some((section) => !section)) {
    this.invalidate("sections", "Invalid test section");

    return;
  }

  for (const section of sections) {
    if (usedSectionOrders.has(section.order)) {
      this.invalidate("sections", "Section orders must be unique");
    }

    usedSectionOrders.add(section.order);

    // Government exam section
    if (!isPractice) {
      if (!section.patternSectionID) {
        this.invalidate("sections", "Pattern section ID is required");
      } else {
        const sectionID = section.patternSectionID.toString();

        if (usedPatternSections.has(sectionID)) {
          this.invalidate("sections", "Pattern sections must be unique");
        }

        usedPatternSections.add(sectionID);
      }
    }

    // Practice test section
    if (isPractice) {
      if (section.patternSectionID) {
        this.invalidate(
          "sections",
          "Practice sections cannot reference an exam pattern",
        );
      }

      if (this.subjectID && !section.subjectID?.equals(this.subjectID)) {
        this.invalidate(
          "sections",
          "Practice sections must belong to the selected subject",
        );
      }
    }

    const questionOrders = new Set();

    // Check every selected question
    for (const question of section.questions || []) {
      if (!question?.questionID) {
        this.invalidate("sections", "Invalid question reference");

        continue;
      }

      const questionID = question.questionID.toString();

      // Same question cannot occur twice in one test
      if (usedQuestionIDs.has(questionID)) {
        this.invalidate(
          "sections",
          "Duplicate questions are not allowed in a test",
        );
      }

      usedQuestionIDs.add(questionID);

      if (questionOrders.has(question.order)) {
        this.invalidate(
          "sections",
          "Question orders must be unique within a section",
        );
      }

      questionOrders.add(question.order);

      if (this.status === "published" && !question.questionRevision) {
        this.invalidate(
          "sections",
          "Published tests must pin question revisions",
        );
      }
    }

    if (this.status === "published" && !section.questions?.length) {
      this.invalidate("sections", "Published test sections cannot be empty");
    }
  }

  if (this.status === "published" && sections.length === 0) {
    this.invalidate("sections", "Published tests require at least one section");
  }
});
// ========================================
// TOTAL QUESTIONS - CALCULATED
// ========================================

TestSchema.virtual("totalQuestions").get(function () {
  return (this.sections || []).reduce(
    (total, section) => total + (section?.questions?.length || 0),
    0,
  );
});

// ========================================
// TEST INDEXES
// ========================================

TestSchema.index(
  {
    examID: 1,
    subjectID: 1,
    topicID: 1,
    slug: 1,
  },
  {
    unique: true,
  },
);

TestSchema.index({
  examID: 1,
  status: 1,
  testType: 1,
  displayOrder: 1,
});

TestSchema.index({
  subjectID: 1,
  topicID: 1,
  status: 1,
  displayOrder: 1,
});

TestSchema.index({
  testType: 1,
  status: 1,
  displayOrder: 1,
});

TestSchema.index({
  examID: 1,
  "pyqDetails.year": -1,
  status: 1,
});

TestSchema.index(
  {
    legacyTestID: 1,
  },
  {
    unique: true,

    partialFilterExpression: {
      legacyTestID: {
        $type: "objectId",
      },
    },
  },
);

// ========================================
// EXPORT MODEL
// ========================================

export default mongoose.model("TestV2", TestSchema, "tests_v2");
