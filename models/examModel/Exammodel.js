import mongoose from "mongoose";
import mediaSchema from "../common/mediaSchema.js";

const { Schema } = mongoose;

// ========================================
// Legacy Exam Details
// Only for V1 backward compatibility
// ========================================

const legacyExamDetailsSchema = new Schema({
  details: [],
  negativeMark: Number,
  permark: Number,
  totalQuestion: Number,
  totalmarks: Number,
  otherdetails: String,
});

// ========================================
// Exam Schema V2
// ========================================

const ExamSchema = new Schema(
  {
    // 1. Category relationship

    categoryID: {
      type: Schema.Types.ObjectId,
      ref: "Category",
      required: true,
    },

    // 2. Basic information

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
    },

    // 3. Multilingual short name

    localizedName: {
      en: {
        type: String,
        trim: true,
      },
      hi: {
        type: String,
        trim: true,
      },
    },

    // 4. Full exam name

    fullName: {
      en: {
        type: String,
        trim: true,
      },
      hi: {
        type: String,
        trim: true,
      },
    },

    // 5. Short exam description

    description: {
      en: String,
      hi: String,
    },

    // 6. Exam branding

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

    // 7. Official website

    officialWebsite: {
      type: String,
      trim: true,
      default: null,
    },

    // 8. Frontend display configuration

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

    // 9. Legacy data
    // Do not remove until V1 migration is complete

    examDetails: {
      type: legacyExamDetailsSchema,
      default: undefined,
    },

    // 10. Active / inactive status

    status: {
      type: Boolean,
      default: true,
    },
  },

  {
    timestamps: true,

    toJSON: {
      virtuals: true,

      transform: function (doc, ret) {
        ret.ExamID = ret._id;

        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

// ========================================
// Database Indexes
// ========================================

// Category-wise listing and sorting

ExamSchema.index({
  categoryID: 1,
  status: 1,
  displayOrder: 1,
});

// Category-wise slug lookup

ExamSchema.index({
  categoryID: 1,
  slug: 1,
});

// Featured exam listing

ExamSchema.index({
  status: 1,
  isFeatured: 1,
  displayOrder: 1,
});

// ========================================
// Export Model
// ========================================

export default mongoose.model("Exam", ExamSchema);
