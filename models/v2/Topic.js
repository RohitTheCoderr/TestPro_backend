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

const TopicSchema = new Schema(
  {
    subjectID: {
      type: Schema.Types.ObjectId,
      ref: "Subject",
      required: true,
      immutable: true,
    },
    parentTopicID: {
      type: Schema.Types.ObjectId,
      ref: "Topic",
      default: null,
      immutable: true,
    },
    ancestorIDs: {
      type: [
        {
          type: Schema.Types.ObjectId,
          ref: "Topic",
        },
      ],
      default: [],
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
        ret.topicID = ret._id;
        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

TopicSchema.index({ subjectID: 1, slug: 1 }, { unique: true });
TopicSchema.index({ subjectID: 1, status: 1, displayOrder: 1, name: 1 });
TopicSchema.index({ subjectID: 1, parentTopicID: 1, status: 1, displayOrder: 1 });
TopicSchema.index({ subjectID: 1, ancestorIDs: 1 });
TopicSchema.index({ status: 1, isFeatured: 1, displayOrder: 1 });

export default mongoose.model("Topic", TopicSchema);
