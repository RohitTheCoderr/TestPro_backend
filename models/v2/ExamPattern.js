import mongoose from "mongoose";

const { Schema } = mongoose;

// ========================================
// LOCALIZED TEXT SCHEMA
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
// LANGUAGE VALIDATION
// ========================================

const validateLanguages = (languages) => {
  return (
    Array.isArray(languages) &&
    languages.length > 0 &&
    languages.every((lang) => ["en", "hi"].includes(lang)) &&
    new Set(languages).size === languages.length
  );
};

// ========================================
// SECTION MARKING SCHEMA
// ========================================

const markingSchema = new Schema(
  {
    correctMarks: {
      type: Number,
      required: true,
      min: 0.001,
      validate: Number.isFinite,
    },

    negativeMarks: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isFinite,
    },

    unattemptedMarks: {
      type: Number,
      enum: [0],
      default: 0,
    },
  },
  { _id: false },
);

// ========================================
// EXAM SECTION SCHEMA
// ========================================

const sectionSchema = new Schema({
  key: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
    match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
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

  localizedName: {
    type: localizedTextSchema,
    default: () => ({}),
  },

  totalQuestions: {
    type: Number,
    required: true,
    min: 1,
    validate: Number.isInteger,
  },

  marking: {
    type: markingSchema,
    required: true,
  },

  // If omitted, inherit exam languages
  availableLanguages: {
    type: [
      {
        type: String,
        enum: ["en", "hi"],
      },
    ],

    default: undefined,

    validate: {
      validator: validateLanguages,
      message: "Invalid section languages",
    },
  },
});

// ========================================
// TIMING GROUP SCHEMA
// ========================================

const timingGroupSchema = new Schema(
  {
    key: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    },

    name: {
      type: String,
      required: true,
      trim: true,
    },

    sectionKeys: {
      type: [String],
      default: undefined,
      required: true,

      validate: {
        validator: (keys) =>
          Array.isArray(keys) &&
          keys.length > 0 &&
          keys.every((key) => typeof key === "string" && key.length > 0) &&
          new Set(keys).size === keys.length,

        message: "Timing group must contain unique section keys",
      },
    },

    durationSeconds: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isInteger,
    },
  },
  { _id: false },
);

// ========================================
// EXAM TIMING SCHEMA
// ========================================

const timingSchema = new Schema(
  {
    mode: {
      type: String,
      enum: ["overall", "grouped"],
      required: true,
    },

    // Used only for overall timing mode
    durationSeconds: {
      type: Number,
      default: null,
      min: 1,

      validate: {
        validator: (value) => value === null || Number.isInteger(value),

        message: "Duration must be an integer",
      },
    },

    // Used only for grouped timing mode
    groups: {
      type: [timingGroupSchema],
      default: [],
    },

    allowEarlyGroupSubmit: {
      type: Boolean,
      default: false,
    },
  },
  { _id: false },
);

// ========================================
// EXAM INTERFACE AND NAVIGATION RULES
// ========================================

const rulesSchema = new Schema(
  {
    showInstructions: {
      type: Boolean,
      default: true,
    },

    allowMarkForReview: {
      type: Boolean,
      default: true,
    },

    allowClearResponse: {
      type: Boolean,
      default: true,
    },

    allowLanguageSwitch: {
      type: Boolean,
      default: true,
    },

    navigationWithinGroup: {
      type: String,
      enum: ["free", "sequential"],
      default: "free",
    },

    showQuestionPalette: {
      type: Boolean,
      default: true,
    },

    autoSubmitOnTimeout: {
      type: Boolean,
      enum: [true],
      default: true,
    },
  },
  { _id: false },
);

// ========================================
// MAIN EXAM PATTERN SCHEMA
// ========================================

const ExamPatternSchema = new Schema(
  {
    examID: {
      type: Schema.Types.ObjectId,
      ref: "Exam",
      required: true,
      immutable: true,
    },

    name: {
      type: String,
      required: true,
      trim: true,
    },

    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      immutable: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    },

    localizedName: {
      type: localizedTextSchema,
      default: () => ({}),
    },

    stage: {
      type: String,
      trim: true,
      default: "",
    },

    version: {
      type: Number,
      default: 1,
      min: 1,
      immutable: true,
      validate: Number.isInteger,
    },

    basedOnPatternID: {
      type: Schema.Types.ObjectId,
      ref: "ExamPattern",
      default: null,
      immutable: true,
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
        validator: validateLanguages,
        message: "At least one valid language is required",
      },
    },

    defaultLanguage: {
      type: String,
      enum: ["en", "hi"],
      required: true,
    },

    sections: {
      type: [sectionSchema],
      required: true,
      default: undefined,

      validate: {
        validator: (sections) =>
          Array.isArray(sections) &&
          sections.length > 0 &&
          sections.every((section) => section != null),

        message: "At least one valid section is required",
      },
    },

    timing: {
      type: timingSchema,
      required: true,
    },

    rules: {
      type: rulesSchema,
      default: () => ({}),
    },

    instructions: {
      type: [localizedTextSchema],
      default: [],
    },

    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      default: "draft",
      required: true,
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

    collection: "exam_patterns",

    toJSON: {
      virtuals: true,

      transform: function (doc, ret) {
        ret.patternID = ret._id;

        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

// ========================================
// CROSS-FIELD VALIDATION
// ========================================

ExamPatternSchema.pre("validate", function () {
  const sections = this.sections || [];
  const languages = this.availableLanguages || [];

  // Validate default language
  if (!languages.includes(this.defaultLanguage)) {
    this.invalidate(
      "defaultLanguage",
      "Default language must be available in the exam",
    );
  }

  if (!sections.length || sections.some((section) => !section)) {
    return;
  }

  const sectionKeys = sections.map((section) => section.key);

  // Section keys must be unique
  if (new Set(sectionKeys).size !== sectionKeys.length) {
    this.invalidate("sections", "Section keys must be unique");
  }

  // Validate section languages
  for (const section of sections) {
    if (section.availableLanguages !== undefined) {
      if (
        !validateLanguages(section.availableLanguages) ||
        !section.availableLanguages.every((lang) => languages.includes(lang))
      ) {
        this.invalidate(
          "sections",
          "Section languages must belong to the exam languages",
        );
      }
    }
  }

  const timing = this.timing;

  if (!timing) return;

  const groups = timing.groups || [];

  // ========================================
  // OVERALL TIMING VALIDATION
  // ========================================

  if (timing.mode === "overall") {
    if (
      !Number.isInteger(timing.durationSeconds) ||
      timing.durationSeconds <= 0
    ) {
      this.invalidate(
        "timing.durationSeconds",
        "Overall exam duration is required",
      );
    }

    if (groups.length > 0) {
      this.invalidate(
        "timing.groups",
        "Overall timing cannot contain timing groups",
      );
    }

    if (timing.allowEarlyGroupSubmit) {
      this.invalidate(
        "timing.allowEarlyGroupSubmit",
        "Early group submission applies only to grouped timing",
      );
    }
  }

  // ========================================
  // GROUPED TIMING VALIDATION
  // ========================================

  if (timing.mode === "grouped") {
    if (timing.durationSeconds != null) {
      this.invalidate(
        "timing.durationSeconds",
        "Grouped duration must be calculated from groups",
      );
    }

    if (!groups.length || groups.some((group) => !group)) {
      this.invalidate(
        "timing.groups",
        "At least one valid timing group is required",
      );

      return;
    }

    const groupKeys = groups.map((group) => group.key);

    if (new Set(groupKeys).size !== groupKeys.length) {
      this.invalidate("timing.groups", "Timing group keys must be unique");
    }

    const assignedSections = [];

    for (const group of groups) {
      for (const sectionKey of group.sectionKeys || []) {
        if (!sectionKeys.includes(sectionKey)) {
          this.invalidate("timing.groups", `Unknown section: ${sectionKey}`);
        }

        assignedSections.push(sectionKey);
      }
    }

    // A section can belong to only one group
    if (new Set(assignedSections).size !== assignedSections.length) {
      this.invalidate(
        "timing.groups",
        "A section cannot belong to multiple timing groups",
      );
    }

    // Every section must belong to a group
    for (const key of sectionKeys) {
      if (!assignedSections.includes(key)) {
        this.invalidate(
          "timing.groups",
          `Section ${key} has no assigned timing group`,
        );
      }
    }
  }
});

// ========================================
// CALCULATED TOTAL QUESTIONS
// ========================================

ExamPatternSchema.virtual("totalQuestions").get(function () {
  return (this.sections || []).reduce(
    (total, section) => total + (section?.totalQuestions || 0),

    0,
  );
});

// ========================================
// CALCULATED TOTAL MARKS
// ========================================

ExamPatternSchema.virtual("totalMarks").get(function () {
  return (this.sections || []).reduce(
    (total, section) =>
      total +
      (section?.totalQuestions || 0) * (section?.marking?.correctMarks || 0),

    0,
  );
});

// ========================================
// CALCULATED EXAM DURATION
// ========================================

ExamPatternSchema.virtual("totalDurationSeconds").get(function () {
  if (this.timing?.mode === "overall") {
    return this.timing.durationSeconds || 0;
  }

  return (this.timing?.groups || []).reduce(
    (total, group) => total + (group?.durationSeconds || 0),

    0,
  );
});

// ========================================
// EXAM PATTERN INDEXES
// ========================================

ExamPatternSchema.index(
  {
    examID: 1,
    slug: 1,
    version: 1,
  },
  {
    unique: true,
  },
);

ExamPatternSchema.index({
  examID: 1,
  status: 1,
  createdAt: -1,
});

export default mongoose.model("ExamPattern", ExamPatternSchema);
