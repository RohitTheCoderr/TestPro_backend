import mongoose from "mongoose";

const { Schema } = mongoose;

// ========================================
// Reusable Multilingual Text Schema
// ========================================

const localizedTextSchema = new Schema(
  {
    en: {
      type: String,
      trim: true,
    },

    hi: {
      type: String,
      trim: true,
    },
  },
  {
    _id: false,
  },
);

// ========================================
// Important Dates Schema
// ========================================

const importantDateSchema = new Schema(
  {
    title: localizedTextSchema,

    date: {
      type: Date,
      default: null,
    },

    description: localizedTextSchema,
  },
  {
    _id: false,
  },
);

// ========================================
// Syllabus Information Schema
// ========================================

const syllabusSchema = new Schema(
  {
    name: localizedTextSchema,

    description: localizedTextSchema,
  },
  {
    _id: false,
  },
);

// ========================================
// Exam Details Schema
// ========================================

const ExamDetailsSchema = new Schema(
  {
    // Relationship with exam

    examID: {
      type: Schema.Types.ObjectId,
      ref: "Exam",
      required: true,
      immutable: true,
    },

    // Exam year

    year: {
      type: Number,
      required: true,
      min: 2000,
      max: 2100,
      validate: Number.isInteger,
      immutable: true,
    },

    // Version management

    version: {
      type: Number,
      default: 1,
      min: 1,
      validate: Number.isInteger,
      immutable: true,
    },

    // General information

    overview: localizedTextSchema,

    eligibility: localizedTextSchema,

    ageLimit: localizedTextSchema,

    ageRelaxation: localizedTextSchema,

    educationalQualification: localizedTextSchema,

    // Selection process

    selectionProcess: [localizedTextSchema],

    // Syllabus information

    syllabus: [syllabusSchema],

    // Important dates

    importantDates: [importantDateSchema],

    // Additional information

    applicationDetails: localizedTextSchema,

    otherInformation: localizedTextSchema,

    // Official source

    officialNotificationURL: {
      type: String,
      trim: true,
      default: null,

      validate: {
        validator: function (value) {
          if (value === null) return true;

          try {
            const url = new URL(value);

            return ["http:", "https:"].includes(url.protocol);
          } catch {
            return false;
          }
        },

        message: "Invalid official notification URL",
      },
    },

    publishedAt: {
      type: Date,
      default: null,
    },

    // Record status

    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      default: "draft",
    },
  },

  {
    timestamps: true,

    toJSON: {
      virtuals: true,

      transform: function (doc, ret) {
        ret.examDetailsID = ret._id;

        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

// ========================================
// Database Indexes
// ========================================

// Prevent duplicate versions

ExamDetailsSchema.index(
  {
    examID: 1,
    year: 1,
    version: 1,
  },
  {
    unique: true,
  },
);

// Fetch latest published details efficiently

ExamDetailsSchema.index({
  examID: 1,
  status: 1,
  year: -1,
  version: -1,
});

export default mongoose.model("ExamDetails", ExamDetailsSchema);
