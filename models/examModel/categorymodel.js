import mongoose from "mongoose";
import mediaSchema from "../common/mediaSchema.js";

const categoryDetails = new mongoose.Schema({
  details: String,
  otherdetails: String,
});

const CategorySchema = new mongoose.Schema(
  {
    // Existing fields

    name: {
      type: String,
      trim: true,
    },

    slug: {
      type: String,
      trim: true,
      lowercase: true,
    },

    categoryDetails: categoryDetails,

    status: {
      type: Boolean,
      default: true,
    },

    // New V2 fields

    localizedName: {
      en: String,
      hi: String,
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
    },

    isFeatured: {
      type: Boolean,
      default: false,
    },
  },

  {
    timestamps: true,

    toJSON: {
      virtuals: true,

      transform: function (doc, ret) {
        ret.categoryID = ret._id;
        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

export default mongoose.model("Category", CategorySchema);
