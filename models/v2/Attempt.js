import mongoose from "mongoose";

const { Schema } = mongoose;

// ========================================
// QUESTION SNAPSHOT SCHEMA
// ========================================

const questionSnapshotSchema = new Schema(
  {
    questionID: {
      type: Schema.Types.ObjectId,
      ref: "Question",
      required: true,
    },

    questionRevision: {
      type: Number,
      required: true,
      min: 1,
    },

    order: {
      type: Number,
      required: true,
      min: 1,
    },

    availableLanguages: {
      type: [String],
      required: true,
    },

    questionType: {
      type: String,
      enum: ["single_choice"],
      default: "single_choice",
    },

    content: {
      type: Schema.Types.Mixed,
      required: true,
    },

    questionImage: {
      type: Schema.Types.Mixed,
      default: null,
    },

    correctOptionKey: {
      type: String,
      required: true,
    },
  },
  { _id: false },
);

// ========================================
// SECTION SNAPSHOT SCHEMA
// ========================================

const sectionSnapshotSchema = new Schema(
  {
    sectionID: {
      type: Schema.Types.ObjectId,
      required: true,
    },

    patternSectionID: {
      type: Schema.Types.ObjectId,
      default: null,
    },

    subjectID: {
      type: Schema.Types.ObjectId,
      ref: "Subject",
      required: true,
    },

    key: {
      type: String,
      default: null,
    },

    name: {
      type: String,
      required: true,
    },

    localizedName: {
      type: Schema.Types.Mixed,
      default: null,
    },

    order: {
      type: Number,
      required: true,
      min: 1,
    },

    marking: {
      correctMarks: {
        type: Number,
        required: true,
        min: 0,
      },

      negativeMarks: {
        type: Number,
        default: 0,
        min: 0,
      },

      unattemptedMarks: {
        type: Number,
        default: 0,
      },
    },

    questions: {
      type: [questionSnapshotSchema],
      required: true,
    },
  },
  { _id: false },
);

// ========================================
// TEST SNAPSHOT SCHEMA
// ========================================

const testSnapshotSchema = new Schema(
  {
    title: {
      type: String,
      required: true,
    },

    localizedTitle: {
      type: Schema.Types.Mixed,
      default: null,
    },

    examName: {
      type: String,
      default: null,
    },

    availableLanguages: {
      type: [String],
      required: true,
    },

    defaultLanguage: {
      type: String,
      enum: ["en", "hi"],
      required: true,
    },

    totalQuestions: {
      type: Number,
      required: true,
      min: 1,
    },

    totalMarks: {
      type: Number,
      required: true,
      min: 0,
    },

    rules: {
      type: Schema.Types.Mixed,
      required: true,
    },

    timing: {
      type: Schema.Types.Mixed,
      required: true,
    },

    sections: {
      type: [sectionSnapshotSchema],
      required: true,
    },
  },
  { _id: false },
);

// ========================================
// STUDENT RESPONSE SCHEMA
// ========================================

const responseSchema = new Schema(
  {
    sectionID: {
      type: Schema.Types.ObjectId,
      required: true,
    },

    questionID: {
      type: Schema.Types.ObjectId,
      ref: "Question",
      required: true,
    },

    selectedOptionKey: {
      type: String,
      default: null,
    },

    isVisited: {
      type: Boolean,
      default: false,
    },

    isMarkedForReview: {
      type: Boolean,
      default: false,
    },

    isAnswerLocked: {
      type: Boolean,
      default: false,
    },

    answeredAt: {
      type: Date,
      default: null,
    },

    lastSavedAt: {
      type: Date,
      default: null,
    },
  },
  { _id: false },
);

// ========================================
// TIMING GROUP SCHEMA
// ========================================

const timingGroupSchema = new Schema(
  {
    key: {
      type: String,
      required: true,
    },

    name: {
      type: String,
      required: true,
    },

    sectionIDs: [
      {
        type: Schema.Types.ObjectId,
        required: true,
      },
    ],

    order: {
      type: Number,
      required: true,
      min: 1,
    },

    durationSeconds: {
      type: Number,
      required: true,
      min: 1,
    },

    status: {
      type: String,
      enum: ["locked", "active", "completed"],
      default: "locked",
    },

    startedAt: {
      type: Date,
      default: null,
    },

    deadlineAt: {
      type: Date,
      default: null,
    },

    completedAt: {
      type: Date,
      default: null,
    },
  },
  { _id: false },
);

// ========================================
// SECTION RESULT SCHEMA
// ========================================

const sectionResultSchema = new Schema(
  {
    sectionID: {
      type: Schema.Types.ObjectId,
      required: true,
    },

    sectionName: {
      type: String,
      required: true,
    },

    totalQuestions: {
      type: Number,
      required: true,
    },

    attempted: {
      type: Number,
      default: 0,
    },

    correct: {
      type: Number,
      default: 0,
    },

    wrong: {
      type: Number,
      default: 0,
    },

    unattempted: {
      type: Number,
      default: 0,
    },

    marksObtained: {
      type: Number,
      default: 0,
    },

    maximumMarks: {
      type: Number,
      default: 0,
    },

    accuracy: {
      type: Number,
      default: 0,
    },

    percentage: {
      type: Number,
      default: 0,
    },
  },
  { _id: false },
);

// ========================================
// FINAL RESULT SCHEMA
// ========================================

const resultSchema = new Schema(
  {
    totalQuestions: Number,

    attempted: Number,

    correct: Number,

    wrong: Number,

    unattempted: Number,

    marksObtained: Number,

    maximumMarks: Number,

    accuracy: Number,

    percentage: Number,

    timeTakenSeconds: Number,

    sectionWiseResults: {
      type: [sectionResultSchema],
      default: [],
    },

    calculatedAt: Date,
  },
  { _id: false },
);

// ========================================
// MAIN ATTEMPT SCHEMA
// ========================================

const AttemptSchema = new Schema(
  {
    // STUDENT REFERENCE

    userId: {
      type: Schema.Types.ObjectId,
      ref: "userModel",
      required: true,
      immutable: true,
    },

    // TEST REFERENCES

    testID: {
      type: Schema.Types.ObjectId,
      ref: "TestV2",
      required: true,
      immutable: true,
    },

    examID: {
      type: Schema.Types.ObjectId,
      ref: "Exam",
      default: null,
      immutable: true,
    },

    patternID: {
      type: Schema.Types.ObjectId,
      ref: "ExamPattern",
      default: null,
      immutable: true,
    },

    patternVersion: {
      type: Number,
      default: null,
      immutable: true,
    },

    testType: {
      type: String,
      enum: ["mock", "pyq", "sectional", "practice"],
      required: true,
      immutable: true,
    },

    // PRIVATE TEST SNAPSHOT

    testSnapshot: {
      type: testSnapshotSchema,
      required: true,
      immutable: true,
      select: false,
    },

    // LANGUAGE

    selectedLanguage: {
      type: String,
      enum: ["en", "hi"],
      required: true,
    },

    // ATTEMPT STATUS

    status: {
      type: String,
      enum: ["in_progress", "submitted", "abandoned"],
      default: "in_progress",
    },

    // ====================================
    // TIMING STATE
    // ====================================

    timingState: {
      mode: {
        type: String,
        enum: ["overall", "grouped", "untimed"],
        required: true,
      },

      deadlineAt: {
        type: Date,
        default: null,
      },

      currentGroupKey: {
        type: String,
        default: null,
      },

      groups: {
        type: [timingGroupSchema],
        default: [],
      },
    },

    // ====================================
    // ANSWERS AND NAVIGATION
    // ====================================

    responses: {
      type: [responseSchema],
      default: [],
    },

    currentSectionID: {
      type: Schema.Types.ObjectId,
      default: null,
    },

    currentQuestionID: {
      type: Schema.Types.ObjectId,
      default: null,
    },

    // ====================================
    // ATTEMPT TIMESTAMPS
    // ====================================

    startedAt: {
      type: Date,
      required: true,
      immutable: true,
    },

    lastActivityAt: {
      type: Date,
      default: Date.now,
    },

    submittedAt: {
      type: Date,
      default: null,
    },

    abandonedAt: {
      type: Date,
      default: null,
    },

    submissionReason: {
      type: String,
      enum: ["manual", "timeout", null],
      default: null,
    },

    // ====================================
    // RESULT
    // ====================================

    result: {
      type: resultSchema,
      default: null,
    },

    schemaVersion: {
      type: Number,
      default: 2,
      immutable: true,
    },
  },

  {
    timestamps: true,

    collection: "attempts_v2",

    optimisticConcurrency: true,

    toJSON: {
      virtuals: true,

      transform: function (doc, ret) {
        ret.attemptID = ret._id;

        delete ret._id;
        delete ret.__v;

        // Protect correct answers and explanations
        delete ret.testSnapshot;
      },
    },
  },
);

// ========================================
// INDEXES
// ========================================

// Student attempt history

AttemptSchema.index({
  userId: 1,
  status: 1,
  createdAt: -1,
});

// Test-wise attempts

AttemptSchema.index({
  testID: 1,
  status: 1,
});

// Prevent duplicate active attempts

AttemptSchema.index(
  {
    userId: 1,
    testID: 1,
  },
  {
    unique: true,
    name: "unique_active_attempt",

    partialFilterExpression: {
      status: "in_progress",
    },
  },
);

// Overall timer lookup

AttemptSchema.index({
  status: 1,
  "timingState.deadlineAt": 1,
});

// Group timer lookup

AttemptSchema.index({
  status: 1,
  "timingState.groups.deadlineAt": 1,
});

// ========================================
// MODEL EXPORT
// ========================================

export default mongoose.model("AttemptV2", AttemptSchema, "attempts_v2");
