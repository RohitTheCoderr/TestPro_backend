import mongoose from "mongoose";
import mediaSchema from "../common/mediaSchema.js";

const { Schema } = mongoose;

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

const SubjectSchema = new Schema(
  {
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
      unique: true,
    },
    localizedName: {
      type: localizedTextSchema,
      default: () => ({ en: "", hi: "" }),
    },
    description: {
      type: localizedTextSchema,
      default: () => ({ en: "", hi: "" }),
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
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: function (doc, ret) {
        ret.subjectID = ret._id;
        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

SubjectSchema.index({ status: 1, isFeatured: 1, displayOrder: 1 });
SubjectSchema.index({ name: 1, displayOrder: 1 });

export default mongoose.model("Subject", SubjectSchema);
