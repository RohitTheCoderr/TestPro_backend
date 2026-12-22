import mongoose from "mongoose";
import mediaSchema from "../common/mediaSchema.js";
import { generateQuestionFingerprints } from "../../library/questionFingerprint/index.js";

const { Schema } = mongoose;

const contentItemSchema = new Schema(
  {
    text: {
      type: String,
      trim: true,
    },
    image: {
      type: mediaSchema,
      default: null,
    },
  },
  { _id: false },
);

const optionSchema = new Schema(
  {
    key: {
      type: String,
      required: true,
      trim: true,
      match: /^[A-Za-z0-9_-]+$/,
    },
    content: {
      type: contentItemSchema,
      required: true,
    },
  },
  { _id: false },
);

const languageContentSchema = new Schema(
  {
    question: {
      type: contentItemSchema,
      required: true,
    },
    options: {
      type: [optionSchema],
      required: true,
      default: undefined,
      validate: [
        {
          validator: (options) => Array.isArray(options),
          message: "Each language must provide an options array",
        },
        {
          validator: (options) => Array.isArray(options) && options.length >= 2,
          message: "Each language must have at least two answer options",
        },
      ],
    },
    explanation: {
      type: contentItemSchema,
      default: undefined,
    },
  },
  { _id: false },
);

const previousYearReferenceSchema = new Schema(
  {
    examID: {
      type: Schema.Types.ObjectId,
      ref: "Exam",
      required: true,
    },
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
    },
    stage: {
      type: String,
      trim: true,
    },
    paper: {
      type: String,
      trim: true,
    },
    sourceReference: {
      type: String,
      trim: true,
    },
  },
  { _id: false },
);

const sourceMetadataSchema = new Schema(
  {
    sourceName: {
      type: String,
      trim: true,
    },
    reference: {
      type: String,
      trim: true,
    },
    url: {
      type: String,
      trim: true,
    },
    notes: {
      type: String,
      trim: true,
    },
  },
  { _id: false },
);

const legacyReferenceSchema = new Schema(
  {
    testID: {
      type: Schema.Types.ObjectId,
      ref: "Test",
      required: true,
    },
    subjectID: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    questionID: {
      type: Schema.Types.ObjectId,
      required: true,
    },
  },
  { _id: false },
);

const QuestionSchema = new Schema(
  {
    subjectID: {
      type: Schema.Types.ObjectId,
      ref: "Subject",
      required: true,
    },
    // The controller validates that this topic belongs to subjectID.
    topicID: {
      type: Schema.Types.ObjectId,
      ref: "Topic",
      default: null,
    },
    tags: {
      type: [
        {
          type: String,
          trim: true,
          lowercase: true,
        },
      ],
      default: [],
      validate: {
        validator: (tags) =>
          Array.isArray(tags) &&
          tags.every((tag) => tag.length > 0) &&
          new Set(tags).size === tags.length,
        message: "Tags must be non-empty and unique after normalization",
      },
    },
    availableLanguages: {
      type: [
        {
          type: String,
          trim: true,
          lowercase: true,
          enum: ["en", "hi"],
        },
      ],
      required: true,
      validate: [
        {
          validator: (languages) =>
            Array.isArray(languages) && languages.length > 0,
          message: "At least one available language is required",
        },
        {
          validator: (languages) =>
            Array.isArray(languages) &&
            new Set(languages).size === languages.length,
          message: "availableLanguages must not contain duplicates",
        },
      ],
    },
    questionImage: {
      type: mediaSchema,
      default: null,
    },
    content: {
      en: {
        type: languageContentSchema,
        default: undefined,
      },
      hi: {
        type: languageContentSchema,
        default: undefined,
      },
    },
    questionType: {
      type: String,
      enum: ["single_choice"],
      default: "single_choice",
      required: true,
    },
    correctOptionKey: {
      type: String,
      trim: true,
      select: false,
      required: function () {
        return this.status === "published";
      },
    },
    difficulty: {
      type: String,
      enum: ["unspecified", "easy", "medium", "hard"],
      default: "unspecified",
    },
    examIDs: {
      type: [
        {
          type: Schema.Types.ObjectId,
          ref: "Exam",
        },
      ],
      default: [],
      validate: {
        validator: (examIDs) =>
          Array.isArray(examIDs) &&
          examIDs.every(
            (examID) => examID instanceof mongoose.Types.ObjectId,
          ) &&
          new Set(examIDs.map((examID) => examID.toHexString())).size ===
            examIDs.length,
        message: "examIDs must contain non-null, unique ObjectIds",
      },
    },
    sourceMetadata: {
      type: sourceMetadataSchema,
      default: undefined,
    },
    previousYearReferences: {
      type: [previousYearReferenceSchema],
      default: [],
    },
    legacyReference: {
      type: legacyReferenceSchema,
      default: undefined,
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
    revision: {
      type: Number,
      min: 1,
      validate: Number.isInteger,
      default: 1,
    },
    schemaVersion: {
      type: Number,
      min: 1,
      validate: Number.isInteger,
      default: 2,
    },

    fingerprints: {
      en: {
        type: String,
        default: undefined,
        match: /^[a-f0-9]{64}$/,
      },

      hi: {
        type: String,
        default: undefined,
        match: /^[a-f0-9]{64}$/,
      },
    },

    duplicateOf: {
      type: Schema.Types.ObjectId,
      ref: "Question",
      default: null,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
    collection: "questions_v2",
    toJSON: {
      virtuals: true,
      transform: function (doc, ret) {
        ret.questionID = ret._id;
        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

const hasText = (value) =>
  typeof value?.text === "string" && value.text.trim().length > 0;

const hasImage = (value) =>
  typeof value?.image?.url === "string" && value.image.url.trim().length > 0;

const normalizedOccurrenceText = (value) =>
  typeof value === "string"
    ? value.trim().toLowerCase().replace(/\s+/g, " ")
    : "";

const getPreviousYearOccurrenceKey = (occurrence) => {
  if (!occurrence || typeof occurrence !== "object") return null;

  const examID = occurrence.examID;
  if (!(examID instanceof mongoose.Types.ObjectId) || occurrence.year == null) {
    return null;
  }

  const examDate =
    occurrence.examDate instanceof Date &&
    !Number.isNaN(occurrence.examDate.valueOf())
      ? occurrence.examDate.toISOString().slice(0, 10)
      : "";

  return JSON.stringify([
    examID.toHexString(),
    String(occurrence.year),
    examDate,
    normalizedOccurrenceText(occurrence.shift),
    normalizedOccurrenceText(occurrence.stage),
    normalizedOccurrenceText(occurrence.paper),
  ]);
};

// Answer-dependent admin, validation, migration, and scoring paths must explicitly
// select correctOptionKey. Public APIs must shape responses to omit it and explanations.
// Cross-field edits must load a document, apply changes, and save; runValidators on
// findByIdAndUpdate does not run this document-level validation.
QuestionSchema.pre("validate", function () {
  const declaredLanguages = Array.isArray(this.availableLanguages)
    ? this.availableLanguages
    : [];
  const languageSet = new Set(declaredLanguages);
  const questionContent =
    this.content &&
    typeof this.content === "object" &&
    !Array.isArray(this.content)
      ? this.content
      : {};
  const hasCorrectOptionKey =
    typeof this.correctOptionKey === "string" &&
    this.correctOptionKey.trim().length > 0;

  if (
    this.correctOptionKey !== undefined &&
    this.correctOptionKey !== null &&
    !hasCorrectOptionKey
  ) {
    this.invalidate("correctOptionKey", "correctOptionKey cannot be empty");
  }

  for (const language of ["en", "hi"]) {
    const languageContent = questionContent[language];
    if (!languageSet.has(language)) {
      if (languageContent) {
        this.invalidate(
          `content.${language}`,
          `${language} content is not listed in availableLanguages`,
        );
      }
      continue;
    }

    if (
      !languageContent ||
      typeof languageContent !== "object" ||
      Array.isArray(languageContent)
    ) {
      this.invalidate(
        `content.${language}`,
        `Content is required for available language ${language}`,
      );
      continue;
    }

    const questionItem = languageContent.question;
    const hasCommonQuestionImage =
      typeof this.questionImage?.url === "string" &&
      this.questionImage.url.trim().length > 0;
    if (
      !hasText(questionItem) &&
      !hasImage(questionItem) &&
      !hasCommonQuestionImage
    ) {
      this.invalidate(
        `content.${language}.question`,
        "Question content must include text or an image",
      );
    }

    const options = languageContent.options;
    if (!Array.isArray(options)) {
      this.invalidate(
        `content.${language}.options`,
        "Each language must provide an options array",
      );
      continue;
    }
    if (options.length < 2) {
      this.invalidate(
        `content.${language}.options`,
        "Each language must have at least two answer options",
      );
    }

    const optionKeys = [];
    for (const [index, option] of options.entries()) {
      if (!option || typeof option !== "object" || Array.isArray(option)) {
        this.invalidate(
          `content.${language}.options.${index}`,
          "Option cannot be null and must be an object",
        );
        continue;
      }

      if (typeof option.key === "string" && option.key.length > 0) {
        optionKeys.push(option.key);
      }

      if (
        !option.content ||
        typeof option.content !== "object" ||
        Array.isArray(option.content)
      ) {
        this.invalidate(
          `content.${language}.options.${index}.content`,
          "Option content must be an object",
        );
        continue;
      }

      if (!hasText(option.content) && !hasImage(option.content)) {
        this.invalidate(
          `content.${language}.options.${index}.content`,
          "Each option must include text or an image",
        );
      }
    }

    if (new Set(optionKeys).size !== optionKeys.length) {
      this.invalidate(
        `content.${language}.options`,
        "Option keys must be unique within each language",
      );
    }

    if (
      languageContent.explanation !== undefined &&
      languageContent.explanation !== null
    ) {
      if (
        typeof languageContent.explanation !== "object" ||
        Array.isArray(languageContent.explanation) ||
        (!hasText(languageContent.explanation) &&
          !hasImage(languageContent.explanation))
      ) {
        this.invalidate(
          `content.${language}.explanation`,
          "Explanation content must include text or an image",
        );
      }
    }

    if (hasCorrectOptionKey && !optionKeys.includes(this.correctOptionKey)) {
      this.invalidate(
        "correctOptionKey",
        `Correct option key is missing from ${language} options`,
      );
    }
  }

  if (languageSet.has("en") && languageSet.has("hi")) {
    const getOptionKeys = (language) => {
      const options = questionContent[language]?.options;
      if (!Array.isArray(options)) return [];
      return options
        .filter(
          (option) =>
            option &&
            typeof option === "object" &&
            typeof option.key === "string" &&
            option.key.length > 0,
        )
        .map((option) => option.key);
    };
    const englishKeys = getOptionKeys("en");
    const hindiKeys = getOptionKeys("hi");
    if (
      englishKeys.length !== hindiKeys.length ||
      englishKeys.some((key) => !hindiKeys.includes(key))
    ) {
      this.invalidate(
        "content.hi.options",
        "English and Hindi versions must use matching option keys",
      );
    }
  }

  if (this.status === "published" && !this.correctOptionKey) {
    this.invalidate(
      "correctOptionKey",
      "Published questions require a correct option key",
    );
  }

  if (this.legacyReference === null) {
    this.invalidate(
      "legacyReference",
      "legacyReference must be omitted or contain all three legacy IDs",
    );
  }

  const previousYearReferences = Array.isArray(this.previousYearReferences)
    ? this.previousYearReferences
    : [];
  const seenOccurrences = new Set();
  for (const [index, occurrence] of previousYearReferences.entries()) {
    if (!occurrence || typeof occurrence !== "object") {
      this.invalidate(
        `previousYearReferences.${index}`,
        "Previous-year occurrence cannot be null",
      );
      continue;
    }

    const occurrenceKey = getPreviousYearOccurrenceKey(occurrence);
    if (occurrenceKey && seenOccurrences.has(occurrenceKey)) {
      this.invalidate(
        `previousYearReferences.${index}`,
        "Duplicate previous-year occurrence",
      );
    } else if (occurrenceKey) {
      seenOccurrences.add(occurrenceKey);
    }
  }
});

QuestionSchema.index({
  subjectID: 1,
  status: 1,
  difficulty: 1,
  createdAt: -1,
  _id: -1,
});
QuestionSchema.index({
  topicID: 1,
  status: 1,
  createdAt: -1,
  _id: -1,
});
QuestionSchema.index({
  status: 1,
  createdAt: -1,
  _id: -1,
});
QuestionSchema.index({
  examIDs: 1,
  status: 1,
  createdAt: -1,
  _id: -1,
});
QuestionSchema.index({
  "previousYearReferences.examID": 1,
  "previousYearReferences.year": -1,
  status: 1,
});
QuestionSchema.index({
  availableLanguages: 1,
  status: 1,
  createdAt: -1,
  _id: -1,
});
QuestionSchema.index(
  {
    "legacyReference.testID": 1,
    "legacyReference.subjectID": 1,
    "legacyReference.questionID": 1,
  },
  {
    unique: true,
    partialFilterExpression: {
      "legacyReference.testID": { $exists: true },
      "legacyReference.subjectID": { $exists: true },
      "legacyReference.questionID": { $exists: true },
    },
  },
);

// ========================================
// GENERATE QUESTION FINGERPRINTS
// ========================================

QuestionSchema.pre("validate", function () {
  // Historical duplicate records
  if (this.duplicateOf) {
    if (this.status !== "archived") {
      this.invalidate("duplicateOf", "Duplicate records must remain archived");
    }

    if (this.duplicateOf.equals(this._id)) {
      this.invalidate(
        "duplicateOf",
        "A question cannot be a duplicate of itself",
      );
    }

    this.set("fingerprints.en", undefined);
    this.set("fingerprints.hi", undefined);

    return;
  }

  // Generate fingerprints from the final document
  const fingerprints = generateQuestionFingerprints(this);

  // Replace previous fingerprint values
  this.set("fingerprints.en", fingerprints.en);

  this.set("fingerprints.hi", fingerprints.hi);

  // Every declared language needs a fingerprint
  for (const language of this.availableLanguages || []) {
    if (!fingerprints[language]) {
      this.invalidate(
        `fingerprints.${language}`,
        `Unable to generate fingerprint for ${language}`,
      );
    }
  }
});

// Tests and attempts must pin this revision or store a content snapshot.
export default mongoose.model("Question", QuestionSchema, "questions_v2");
