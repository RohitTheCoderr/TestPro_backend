import mongoose from "mongoose";

const mediaSchema = new mongoose.Schema(
  {
    url: {
      type: String,
      required: true,
      trim: true,
    },

    publicID: {
      type: String,
      default: null,
    },

    altText: {
      type: String,
      default: "",
    },
  },
  {
    _id: false,
  },
);

export default mediaSchema;
