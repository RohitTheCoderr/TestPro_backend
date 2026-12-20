import mongoose from "mongoose";
import { cloudinary } from "../../config/cloudinaryConfig.js";
import Subject from "../../models/v2/Subject.js";
import Topic from "../../models/v2/Topic.js";

export class RequestValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "RequestValidationError";
  }
}

class RecordNotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = "RecordNotFoundError";
    this.statusCode = 404;
  }
}

const handleControllerError = (error, res) => {
  if (error instanceof RequestValidationError) {
    return res.status(400).json({ success: false, message: error.message });
  }

  if (error.statusCode === 404) {
    return res.status(404).json({ success: false, message: error.message });
  }

  if (error.code === 11000) {
    return res.status(409).json({
      success: false,
      message: "A record with the requested slug already exists",
    });
  }

  if (error.name === "ValidationError" || error.name === "CastError") {
    return res.status(400).json({ success: false, message: error.message });
  }

  console.error("Subject/topic controller error:", error);
  return res.status(500).json({
    success: false,
    message: "An unexpected error occurred",
  });
};

const withControllerErrorHandling = (handler) => async (req, res) => {
  try {
    return await handler(req, res);
  } catch (error) {
    return handleControllerError(error, res);
  }
};

const isObjectId = (value) =>
  typeof value === "string" && mongoose.isObjectIdOrHexString(value);

const normalizeSlug = (value) => {
  if (typeof value !== "string") {
    throw new RequestValidationError("slug must be a non-empty string");
  }

  const slug = value.trim().toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new RequestValidationError(
      "slug may contain lowercase letters, numbers, and single hyphens between segments",
    );
  }
  return slug;
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const validateRequestBody = (body) => {
  if (
    body === null ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    (Object.getPrototypeOf(body) !== Object.prototype &&
      Object.getPrototypeOf(body) !== null)
  ) {
    throw new RequestValidationError("Request body must be a JSON object");
  }
  return body;
};

const rejectUnsupportedFields = (body, allowedFields) => {
  const unsupportedFields = Object.keys(body).filter(
    (field) => !allowedFields.includes(field),
  );
  if (unsupportedFields.length > 0) {
    throw new RequestValidationError(
      `Unsupported fields: ${unsupportedFields.join(", ")}`,
    );
  }
};

const validateBoolean = (value, fieldName) => {
  if (typeof value !== "boolean") {
    throw new RequestValidationError(`${fieldName} must be true or false`);
  }
};

const validateDisplayOrder = (value) => {
  if (!Number.isInteger(value) || value < 0) {
    throw new RequestValidationError(
      "displayOrder must be a non-negative integer",
    );
  }
};

const validateMultilingualObject = (value, fieldName) => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new RequestValidationError(`${fieldName} must be an object`);
  }

  const unsupportedLanguages = Object.keys(value).filter(
    (language) => !["en", "hi"].includes(language),
  );
  if (unsupportedLanguages.length > 0) {
    throw new RequestValidationError(
      `${fieldName} only supports en and hi`,
    );
  }

  for (const language of ["en", "hi"]) {
    if (
      value[language] !== undefined &&
      typeof value[language] !== "string"
    ) {
      throw new RequestValidationError(
        `${fieldName}.${language} must be a string`,
      );
    }
  }
};

const validateCreateFields = (body, { isTopic = false } = {}) => {
  const allowedFields = [
    ...(isTopic ? ["subjectID", "parentTopicID"] : []),
    "name",
    "slug",
    "localizedName",
    "description",
    "displayOrder",
    "isFeatured",
    "status",
  ];
  rejectUnsupportedFields(body, allowedFields);

  if (typeof body.name !== "string" || !body.name.trim()) {
    throw new RequestValidationError(
      `${isTopic ? "Topic" : "Subject"} name is required`,
    );
  }
  const slug = normalizeSlug(body.slug);

  if (body.localizedName !== undefined) {
    validateMultilingualObject(body.localizedName, "localizedName");
  }
  if (body.description !== undefined) {
    validateMultilingualObject(body.description, "description");
  }
  if (body.displayOrder !== undefined) {
    validateDisplayOrder(body.displayOrder);
  }
  if (body.isFeatured !== undefined) {
    validateBoolean(body.isFeatured, "isFeatured");
  }
  if (body.status !== undefined) {
    validateBoolean(body.status, "status");
  }

  return slug;
};

const buildEditableUpdate = (body, allowedFields) => {
  rejectUnsupportedFields(body, allowedFields);
  const update = {};

  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim()) {
      throw new RequestValidationError("name must be a non-empty string");
    }
    update.name = body.name.trim();
  }
  if (body.slug !== undefined) {
    update.slug = normalizeSlug(body.slug);
  }
  for (const fieldName of ["localizedName", "description"]) {
    if (body[fieldName] === undefined) continue;

    validateMultilingualObject(body[fieldName], fieldName);
    for (const language of ["en", "hi"]) {
      if (body[fieldName][language] !== undefined) {
        update[`${fieldName}.${language}`] = body[fieldName][language].trim();
      }
    }
  }
  if (body.displayOrder !== undefined) {
    validateDisplayOrder(body.displayOrder);
    update.displayOrder = body.displayOrder;
  }
  if (body.isFeatured !== undefined) {
    validateBoolean(body.isFeatured, "isFeatured");
    update.isFeatured = body.isFeatured;
  }
  if (body.status !== undefined) {
    validateBoolean(body.status, "status");
    update.status = body.status;
  }

  if (Object.keys(update).length === 0) {
    throw new RequestValidationError("No update fields provided");
  }
  return update;
};

const getListFilter = (query, isAdmin) => {
  const filter = {};

  if (!isAdmin) {
    filter.status = true;
  } else if (query.status !== undefined) {
    if (query.status !== "true" && query.status !== "false") {
      throw new RequestValidationError("status must be true or false");
    }
    filter.status = query.status === "true";
  }

  if (query.featured !== undefined) {
    if (query.featured !== "true" && query.featured !== "false") {
      throw new RequestValidationError("featured must be true or false");
    }
    filter.isFeatured = query.featured === "true";
  }

  if (query.search !== undefined) {
    if (typeof query.search !== "string" || query.search.length > 100) {
      throw new RequestValidationError("Invalid search value");
    }

    const searchText = query.search.trim();
    if (searchText) {
      const searchRegex = {
        $regex: escapeRegex(searchText),
        $options: "i",
      };
      filter.$or = [
        { name: searchRegex },
        { slug: searchRegex },
        { "localizedName.en": searchRegex },
        { "localizedName.hi": searchRegex },
      ];
    }
  }

  return filter;
};

const getParentTopicFilter = async ({
  subjectID,
  parentTopicID,
  filter,
  requireActiveParent = false,
  inactiveTopicIDs = [],
}) => {
  if (parentTopicID === undefined) return;
  if (parentTopicID === "root") {
    filter.parentTopicID = null;
    return;
  }
  if (!isObjectId(parentTopicID)) {
    throw new RequestValidationError("Invalid parent topic ID");
  }

  const parentFilter = {
    _id: parentTopicID,
    subjectID,
  };
  if (requireActiveParent) parentFilter.status = true;

  const parent = await Topic.findOne(parentFilter);
  if (!parent) {
    throw new RecordNotFoundError(
      requireActiveParent
        ? "Active parent topic not found in this subject"
        : "Parent topic not found in this subject",
    );
  }

  if (
    requireActiveParent &&
    parent.ancestorIDs.some((ancestorID) =>
      inactiveTopicIDs.some((inactiveID) => inactiveID.equals(ancestorID)),
    )
  ) {
    throw new RecordNotFoundError(
      "Active parent topic not found in this subject",
    );
  }

  filter.parentTopicID = parent._id;
};

const uploadImageToCloudinary = (buffer, folder) =>
  new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: "image",
        allowed_formats: ["jpg", "jpeg", "png", "webp"],
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      },
    );

    uploadStream.on("error", reject);
    uploadStream.end(buffer);
  });

const safelyDeleteCloudinaryImage = async (publicID, context) => {
  try {
    const result = await cloudinary.uploader.destroy(publicID, {
      resource_type: "image",
    });
    if (result.result !== "ok" && result.result !== "not found") {
      console.error(`${context}: Cloudinary did not confirm image deletion`);
    }
  } catch (error) {
    console.error(`${context}: failed to delete Cloudinary image`, error);
  }
};

const getMediaFolder = (entity, mediaType) =>
  `testpro/${entity}/${mediaType === "logo" ? "logos" : "covers"}`;

const updateMedia = async ({
  req,
  res,
  idParam,
  Model,
  entityName,
  folder,
}) => {
  const { mediaType } = req.params;
  const recordID = req.params[idParam];

  if (!isObjectId(recordID)) {
    throw new RequestValidationError(`Invalid ${entityName.toLowerCase()} ID`);
  }
  if (!["logo", "coverImage"].includes(mediaType)) {
    throw new RequestValidationError("Media type must be logo or coverImage");
  }

  const body =
    req.body === undefined ? {} : validateRequestBody(req.body);
  rejectUnsupportedFields(body, ["altText"]);
  const altText = body.altText ?? "";
  if (typeof altText !== "string") {
    throw new RequestValidationError("altText must be a string");
  }

  const file = req.file;
  if (
    !file ||
    !Buffer.isBuffer(file.buffer) ||
    file.buffer.length === 0 ||
    !["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)
  ) {
    throw new RequestValidationError("A valid image file is required");
  }
  if ((file.size ?? file.buffer.length) > 5 * 1024 * 1024) {
    throw new RequestValidationError("Image must be 5 MB or smaller");
  }

  const record = await Model.findById(recordID);
  if (!record) {
    throw new RecordNotFoundError(`${entityName} not found`);
  }

  const previousPublicID = record.media?.[mediaType]?.publicID;
  let uploadedImage;
  let databaseUpdateSucceeded = false;

  try {
    uploadedImage = await uploadImageToCloudinary(file.buffer, folder);
    if (!uploadedImage?.secure_url || !uploadedImage?.public_id) {
      throw new Error("Cloudinary returned incomplete image metadata");
    }

    const mediaData = {
      url: uploadedImage.secure_url,
      publicID: uploadedImage.public_id,
      altText: altText.trim(),
    };
    const updatedRecord = await Model.findByIdAndUpdate(
      recordID,
      {
        $set: {
          [`media.${mediaType}`]: mediaData,
        },
      },
      {
        new: true,
        runValidators: true,
      },
    );
    if (!updatedRecord) {
      throw new RecordNotFoundError(`${entityName} not found`);
    }
    databaseUpdateSucceeded = true;

    if (
      previousPublicID &&
      previousPublicID !== uploadedImage.public_id
    ) {
      await safelyDeleteCloudinaryImage(
        previousPublicID,
        `${entityName} media replacement cleanup`,
      );
    }

    return res.status(200).json({
      success: true,
      message: `${mediaType} updated successfully`,
      data: {
        [entityName.toLowerCase()]: updatedRecord,
      },
    });
  } catch (error) {
    if (uploadedImage?.public_id && !databaseUpdateSucceeded) {
      await safelyDeleteCloudinaryImage(
        uploadedImage.public_id,
        `${entityName} media rollback cleanup`,
      );
    }
    throw error;
  }
};

export const createSubject = withControllerErrorHandling(async (req, res) => {
  const body = validateRequestBody(req.body);
  const slug = validateCreateFields(body);
  const subject = await Subject.create({
    name: body.name.trim(),
    slug,
    localizedName: body.localizedName,
    description: body.description,
    displayOrder: body.displayOrder ?? 0,
    isFeatured: body.isFeatured ?? false,
    status: body.status ?? true,
  });

  return res.status(201).json({
    success: true,
    message: "Subject created successfully",
    data: { subject },
  });
});

export const updateSubject = withControllerErrorHandling(async (req, res) => {
  const body = validateRequestBody(req.body);
  const { subjectID } = req.params;
  if (!isObjectId(subjectID)) {
    throw new RequestValidationError("Invalid subject ID");
  }

  const update = buildEditableUpdate(body, [
    "name",
    "slug",
    "localizedName",
    "description",
    "displayOrder",
    "isFeatured",
    "status",
  ]);
  const subject = await Subject.findByIdAndUpdate(
    subjectID,
    { $set: update },
    { new: true, runValidators: true },
  );
  if (!subject) throw new RecordNotFoundError("Subject not found");

  return res.status(200).json({
    success: true,
    message: "Subject updated successfully",
    data: { subject },
  });
});

export const getAdminSubjects = withControllerErrorHandling(
  async (req, res) => {
    const filter = getListFilter(req.query, true);
    const subjects = await Subject.find(filter).sort({
      displayOrder: 1,
      name: 1,
      _id: 1,
    });

    return res.status(200).json({
      success: true,
      message: "Subjects fetched successfully",
      data: { subjects },
    });
  },
);

export const getPublicSubjects = withControllerErrorHandling(
  async (req, res) => {
    const filter = getListFilter(req.query, false);
    const subjects = await Subject.find(filter).sort({
      displayOrder: 1,
      name: 1,
      _id: 1,
    });

    return res.status(200).json({
      success: true,
      message: "Subjects fetched successfully",
      data: { subjects },
    });
  },
);

export const createTopic = withControllerErrorHandling(async (req, res) => {
  const body = validateRequestBody(req.body);
  const slug = validateCreateFields(body, { isTopic: true });

  if (!isObjectId(body.subjectID)) {
    throw new RequestValidationError("Invalid subject ID");
  }
  const parentTopicID = body.parentTopicID ?? null;
  if (parentTopicID !== null && !isObjectId(parentTopicID)) {
    throw new RequestValidationError("Invalid parent topic ID");
  }

  const subject = await Subject.findById(body.subjectID);
  if (!subject) throw new RecordNotFoundError("Subject not found");

  let ancestorIDs = [];
  if (parentTopicID !== null) {
    const parent = await Topic.findById(parentTopicID);
    if (!parent) throw new RecordNotFoundError("Parent topic not found");
    if (!parent.subjectID.equals(subject._id)) {
      throw new RequestValidationError(
        "Parent topic must belong to the same subject",
      );
    }
    ancestorIDs = [...(parent.ancestorIDs || []), parent._id];
  }

  const topic = await Topic.create({
    subjectID: subject._id,
    parentTopicID,
    ancestorIDs,
    name: body.name.trim(),
    slug,
    localizedName: body.localizedName,
    description: body.description,
    displayOrder: body.displayOrder ?? 0,
    isFeatured: body.isFeatured ?? false,
    status: body.status ?? true,
  });

  return res.status(201).json({
    success: true,
    message: "Topic created successfully",
    data: { topic },
  });
});

export const updateTopic = withControllerErrorHandling(async (req, res) => {
  const body = validateRequestBody(req.body);
  const { topicID } = req.params;
  if (!isObjectId(topicID)) {
    throw new RequestValidationError("Invalid topic ID");
  }

  const hierarchyFields = ["subjectID", "parentTopicID", "ancestorIDs"];
  const suppliedHierarchyFields = hierarchyFields.filter((field) =>
    Object.hasOwn(body, field),
  );
  if (suppliedHierarchyFields.length > 0) {
    throw new RequestValidationError(
      `${suppliedHierarchyFields.join(", ")} cannot be changed through this endpoint`,
    );
  }

  const update = buildEditableUpdate(body, [
    "name",
    "slug",
    "localizedName",
    "description",
    "displayOrder",
    "isFeatured",
    "status",
  ]);
  const topic = await Topic.findByIdAndUpdate(
    topicID,
    { $set: update },
    { new: true, runValidators: true },
  );
  if (!topic) throw new RecordNotFoundError("Topic not found");

  return res.status(200).json({
    success: true,
    message: "Topic updated successfully",
    data: { topic },
  });
});

export const getAdminTopics = withControllerErrorHandling(
  async (req, res) => {
    const { subjectID } = req.params;
    if (!isObjectId(subjectID)) {
      throw new RequestValidationError("Invalid subject ID");
    }

    const subject = await Subject.findById(subjectID);
    if (!subject) throw new RecordNotFoundError("Subject not found");

    const filter = getListFilter(req.query, true);
    filter.subjectID = subject._id;
    await getParentTopicFilter({
      subjectID: subject._id,
      parentTopicID: req.query.parentTopicID,
      filter,
    });

    const topics = await Topic.find(filter).sort({
      displayOrder: 1,
      name: 1,
      _id: 1,
    });

    return res.status(200).json({
      success: true,
      message: "Topics fetched successfully",
      data: { subject, topics },
    });
  },
);

export const getPublicTopics = withControllerErrorHandling(
  async (req, res) => {
    const { subjectID } = req.params;
    if (!isObjectId(subjectID)) {
      throw new RequestValidationError("Invalid subject ID");
    }

    const subject = await Subject.findOne({
      _id: subjectID,
      status: true,
    });
    if (!subject) throw new RecordNotFoundError("Subject not found");

    const filter = getListFilter(req.query, false);
    filter.subjectID = subject._id;

    const inactiveTopicIDs = await Topic.distinct("_id", {
      subjectID: subject._id,
      status: false,
    });
    if (inactiveTopicIDs.length > 0) {
      filter.ancestorIDs = { $nin: inactiveTopicIDs };
    }

    await getParentTopicFilter({
      subjectID: subject._id,
      parentTopicID: req.query.parentTopicID,
      filter,
      requireActiveParent: true,
      inactiveTopicIDs,
    });

    const topics = await Topic.find(filter).sort({
      displayOrder: 1,
      name: 1,
      _id: 1,
    });

    return res.status(200).json({
      success: true,
      message: "Topics fetched successfully",
      data: { subject, topics },
    });
  },
);

export const updateSubjectMedia = withControllerErrorHandling(
  async (req, res) =>
    updateMedia({
      req,
      res,
      idParam: "subjectID",
      Model: Subject,
      entityName: "Subject",
      folder: getMediaFolder("subjects", req.params.mediaType),
    }),
);

export const updateTopicMedia = withControllerErrorHandling(
  async (req, res) =>
    updateMedia({
      req,
      res,
      idParam: "topicID",
      Model: Topic,
      entityName: "Topic",
      folder: getMediaFolder("topics", req.params.mediaType),
    }),
);
