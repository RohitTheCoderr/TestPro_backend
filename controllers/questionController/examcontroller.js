import mongoose from "mongoose";
import categorymodel from "../../models/examModel/categorymodel.js";
import Exammodel from "../../models/examModel/Exammodel.js";
import { cloudinary } from "../../config/cloudinaryConfig.js";

const buildExamFilters = (query, isAdmin = false) => {
  const { status, featured, search } = query;

  const filter = {};

  // Public users can only see active exams

  if (!isAdmin) {
    filter.status = { $ne: false };
  }

  // Admin status filter

  if (isAdmin && status !== undefined) {
    if (!["true", "false"].includes(status)) {
      throw new Error("status must be true or false");
    }

    filter.status = status === "true" ? { $ne: false } : false;
  }

  // Featured filter

  if (featured !== undefined) {
    if (!["true", "false"].includes(featured)) {
      throw new Error("featured must be true or false");
    }

    filter.isFeatured = featured === "true" ? true : { $ne: true };
  }

  // Search filter

  if (search !== undefined) {
    if (typeof search !== "string" || search.length > 100) {
      throw new Error("Invalid search value");
    }

    const searchText = search.trim();

    if (searchText) {
      const escapedSearch = searchText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

      const searchRegex = {
        $regex: escapedSearch,
        $options: "i",
      };

      filter.$or = [
        { name: searchRegex },
        { slug: searchRegex },
        { "localizedName.en": searchRegex },
        { "localizedName.hi": searchRegex },
        { "fullName.en": searchRegex },
        { "fullName.hi": searchRegex },
      ];
    }
  }

  return filter;
};

export const getExamsByCategoryController = async (req, res) => {
  try {
    const { categoryID } = req.params;

    let filter;

    try {
      filter = buildExamFilters(req.query);
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    let category = null;

    // Get exams from all active categories

    if (categoryID === "all") {
      const activeCategoryIDs = await categorymodel.distinct("_id", {
        status: true,
      });

      filter.categoryID = {
        $in: activeCategoryIDs,
      };
    } else {
      // Validate specific category

      if (!mongoose.isObjectIdOrHexString(categoryID)) {
        return res.status(400).json({
          success: false,
          message: "Invalid category ID",
        });
      }

      category = await categorymodel.findOne({
        _id: categoryID,
        status: true,
      });

      if (!category) {
        return res.status(404).json({
          success: false,
          message: "Category not found",
        });
      }

      filter.categoryID = categoryID;
    }

    // Fetch exams

    const exams = await Exammodel.find(filter).sort({
      displayOrder: 1,
      name: 1,
      _id: 1,
    });

    return res.status(200).json({
      success: true,
      message: "Exams fetched successfully",
      data: {
        category,
        exams,
      },
    });
  } catch (error) {
    console.error("Get public exams error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch exams",
    });
  }
};

export const getAllExamsController = async (req, res) => {
  try {
    const { categoryID } = req.params;

    let filter;

    try {
      filter = buildExamFilters(req.query, true);
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    let category = null;

    // Allow all exams or category-specific exams

    if (categoryID !== "all") {
      if (!mongoose.isObjectIdOrHexString(categoryID)) {
        return res.status(400).json({
          success: false,
          message: "Invalid category ID",
        });
      }

      category = await categorymodel.findById(categoryID);

      if (!category) {
        return res.status(404).json({
          success: false,
          message: "Category not found",
        });
      }

      filter.categoryID = categoryID;
    }

    const exams = await Exammodel.find(filter).sort({
      displayOrder: 1,
      name: 1,
      _id: 1,
    });

    return res.status(200).json({
      success: true,
      message: "Exams fetched successfully",
      data: {
        category,
        exams,
      },
    });
  } catch (error) {
    console.error("Admin exam listing error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch exams",
    });
  }
};

export const getSingleExamController = async (req, res) => {
  try {
    const { examID } = req.params;

    if (!mongoose.isObjectIdOrHexString(examID)) {
      return res.status(400).json({
        success: false,
        message: "Invalid exam ID",
      });
    }

    const exam = await Exammodel.findById(examID);

    if (!exam) {
      return res.status(404).json({
        success: false,
        message: "Exam not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Exam fetched successfully",
      data: {
        exam,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch exam",
    });
  }
};

export const createExamBycategory = async (req, res) => {
  try {
    const {
      categoryID,
      name,
      slug,
      localizedName,
      fullName,
      description,
      officialWebsite = null,
      examDetails,
      displayOrder = 0,
      isFeatured = false,
      status = true,
    } = req.body;

    // 1. Validate category ID

    if (!mongoose.isObjectIdOrHexString(categoryID)) {
      return res.status(400).json({
        success: false,
        message: "Invalid category ID",
      });
    }

    // 2. Validate required fields

    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof slug !== "string" ||
      !slug.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Exam name and slug are required",
      });
    }

    // 3. Normalize name and slug

    const normalizedName = name.trim();
    const normalizedSlug = slug.trim().toLowerCase();

    // 4. Check category exists

    const category = await categorymodel.findById(categoryID);

    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }

    // 5. Check duplicate exam within category

    const existingExam = await Exammodel.findOne({
      categoryID,
      $or: [{ name: normalizedName }, { slug: normalizedSlug }],
    });

    if (existingExam) {
      return res.status(409).json({
        success: false,
        message: "Exam already exists in this category",
      });
    }

    // 6. Validate multilingual information

    const multilingualFields = {
      localizedName,
      fullName,
      description,
    };

    for (const [field, value] of Object.entries(multilingualFields)) {
      if (value === undefined) continue;

      if (
        !value ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        Object.keys(value).some(
          (key) =>
            !["en", "hi"].includes(key) || typeof value[key] !== "string",
        )
      ) {
        return res.status(400).json({
          success: false,
          message: `Invalid ${field}`,
        });
      }
    }

    // 7. Validate display order

    if (!Number.isInteger(displayOrder) || displayOrder < 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid displayOrder",
      });
    }

    // 8. Validate boolean values

    if (typeof isFeatured !== "boolean" || typeof status !== "boolean") {
      return res.status(400).json({
        success: false,
        message: "isFeatured and status must be boolean",
      });
    }

    // 9. Validate official website

    if (officialWebsite !== null) {
      try {
        if (typeof officialWebsite !== "string") {
          throw new Error("Invalid URL");
        }

        const website = new URL(officialWebsite);

        if (!["http:", "https:"].includes(website.protocol)) {
          throw new Error("Invalid website protocol");
        }
      } catch {
        return res.status(400).json({
          success: false,
          message: "Invalid official website URL",
        });
      }
    }

    // 10. Validate optional legacy exam details

    if (
      examDetails !== undefined &&
      (!examDetails ||
        typeof examDetails !== "object" ||
        Array.isArray(examDetails))
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid examDetails",
      });
    }

    // 11. Create exam

    const exam = await Exammodel.create({
      categoryID,
      name: normalizedName,
      slug: normalizedSlug,
      localizedName,
      fullName,
      description,
      officialWebsite,
      examDetails,
      displayOrder,
      isFeatured,
      status,
    });

    // 12. Return successful response

    return res.status(201).json({
      success: true,
      message: "Exam created successfully",
      data: {
        exam,
      },
    });
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    console.error("Create exam error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to create exam",
    });
  }
};

export const updateExamByID = async (req, res) => {
  try {
    const {
      ExamID,
      categoryID,
      name,
      slug,
      localizedName,
      fullName,
      description,
      officialWebsite,
      displayOrder,
      isFeatured,
      examDetails,
      status,
    } = req.body;

    // 1. Validate exam ID

    if (!mongoose.isObjectIdOrHexString(ExamID)) {
      return res.status(400).json({
        success: false,
        message: "Invalid exam ID",
      });
    }

    // 2. Find existing exam

    const existingExam = await Exammodel.findById(ExamID);

    if (!existingExam) {
      return res.status(404).json({
        success: false,
        message: "Exam not found",
      });
    }

    // Keep existing category relationship

    if (
      categoryID !== undefined &&
      String(categoryID) !== String(existingExam.categoryID)
    ) {
      return res.status(400).json({
        success: false,
        message: "Changing exam category is not supported",
      });
    }

    const updateFields = {};

    // 3. Update name

    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          success: false,
          message: "Invalid exam name",
        });
      }

      updateFields.name = name.trim();
    }

    // 4. Update slug

    if (slug !== undefined) {
      if (typeof slug !== "string" || !slug.trim()) {
        return res.status(400).json({
          success: false,
          message: "Invalid exam slug",
        });
      }

      updateFields.slug = slug.trim().toLowerCase();
    }

    // 5. Check duplicate exam

    const duplicateConditions = [];

    if (updateFields.name !== undefined) {
      duplicateConditions.push({
        name: updateFields.name,
      });
    }

    if (updateFields.slug !== undefined) {
      duplicateConditions.push({
        slug: updateFields.slug,
      });
    }

    if (duplicateConditions.length > 0) {
      const duplicateExam = await Exammodel.findOne({
        _id: { $ne: ExamID },
        categoryID: existingExam.categoryID,
        $or: duplicateConditions,
      });

      if (duplicateExam) {
        return res.status(409).json({
          success: false,
          message: "Exam name or slug already exists",
        });
      }
    }

    // 6. Update multilingual fields

    const multilingualFields = {
      localizedName,
      fullName,
      description,
    };

    for (const [field, value] of Object.entries(multilingualFields)) {
      if (value === undefined) continue;

      if (
        !value ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        Object.keys(value).some((key) => !["en", "hi"].includes(key))
      ) {
        return res.status(400).json({
          success: false,
          message: `Invalid ${field}`,
        });
      }

      for (const lang of ["en", "hi"]) {
        if (value[lang] !== undefined) {
          if (typeof value[lang] !== "string") {
            return res.status(400).json({
              success: false,
              message: `Invalid ${field}.${lang}`,
            });
          }

          updateFields[`${field}.${lang}`] = value[lang].trim();
        }
      }
    }

    // 7. Update official website

    if (officialWebsite !== undefined) {
      if (officialWebsite === null) {
        updateFields.officialWebsite = null;
      } else {
        try {
          if (typeof officialWebsite !== "string") {
            throw new Error("Invalid website");
          }

          const website = new URL(officialWebsite);

          if (!["http:", "https:"].includes(website.protocol)) {
            throw new Error("Invalid protocol");
          }

          updateFields.officialWebsite = officialWebsite.trim();
        } catch {
          return res.status(400).json({
            success: false,
            message: "Invalid official website URL",
          });
        }
      }
    }

    // 8. Update display order

    if (displayOrder !== undefined) {
      if (!Number.isInteger(displayOrder) || displayOrder < 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid displayOrder",
        });
      }

      updateFields.displayOrder = displayOrder;
    }

    // 9. Update featured status

    if (isFeatured !== undefined) {
      if (typeof isFeatured !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "isFeatured must be boolean",
        });
      }

      updateFields.isFeatured = isFeatured;
    }

    // 10. Update active status

    if (status !== undefined) {
      if (typeof status !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "status must be boolean",
        });
      }

      updateFields.status = status;
    }

    // 11. Support legacy exam details

    if (examDetails !== undefined) {
      if (
        !examDetails ||
        typeof examDetails !== "object" ||
        Array.isArray(examDetails)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid examDetails",
        });
      }

      const allowedLegacyFields = [
        "details",
        "negativeMark",
        "permark",
        "totalQuestion",
        "totalmarks",
        "otherdetails",
      ];

      for (const field of allowedLegacyFields) {
        if (examDetails[field] !== undefined) {
          updateFields[`examDetails.${field}`] = examDetails[field];
        }
      }
    }

    // 12. Check update fields

    if (Object.keys(updateFields).length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid update fields provided",
      });
    }

    // 13. Update exam

    const exam = await Exammodel.findByIdAndUpdate(
      ExamID,
      {
        $set: updateFields,
      },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!exam) {
      return res.status(404).json({
        success: false,
        message: "Exam not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Exam updated successfully",
      data: {
        exam,
      },
    });
  } catch (error) {
    if (error.name === "ValidationError" || error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    console.error("Update exam error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to update exam",
    });
  }
};

export const getPublicExamByID = async (req, res) => {
  try {
    const { examID } = req.params;

    if (!mongoose.isObjectIdOrHexString(examID)) {
      return res.status(400).json({
        success: false,
        message: "Invalid exam ID",
      });
    }

    const exam = await Exammodel.findOne({
      _id: examID,
      status: { $ne: false },
    });

    if (!exam) {
      return res.status(404).json({
        success: false,
        message: "Exam not found",
      });
    }

    // Verify parent category is also active

    const category = await categorymodel.findOne({
      _id: exam.categoryID,
      status: true,
    });

    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Exam not available",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Exam fetched successfully",
      data: {
        exam,
        category,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch exam",
    });
  }
};

export const updateExamMedia = async (req, res) => {
  try {
    const { examID, mediaType } = req.params;

    // 1. Validate exam ID

    if (!mongoose.isObjectIdOrHexString(examID)) {
      return res.status(400).json({
        success: false,
        message: "Invalid exam ID",
      });
    }

    // 2. Validate media type

    if (!["logo", "coverImage"].includes(mediaType)) {
      return res.status(400).json({
        success: false,
        message: "Invalid media type",
      });
    }

    // 3. Find exam

    const exam = await Exammodel.findById(examID);

    if (!exam) {
      return res.status(404).json({
        success: false,
        message: "Exam not found",
      });
    }

    // 4. Validate uploaded image

    if (!req.file?.buffer?.length) {
      return res.status(400).json({
        success: false,
        message: "Image is required",
      });
    }

    const { altText = "" } = req.body;

    if (typeof altText !== "string") {
      return res.status(400).json({
        success: false,
        message: "altText must be a string",
      });
    }

    // 5. Get Cloudinary folder

    const baseFolder = process.env.CLOUDINARY_EXAM_FOLDER;

    if (!baseFolder) {
      throw new Error("Exam upload folder not configured");
    }

    // 6. Upload image

    const uploadResult = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: `${baseFolder}/${examID}/${mediaType}`,
          resource_type: "image",
          allowed_formats: ["jpg", "jpeg", "png", "webp"],
        },
        (error, result) => {
          if (error) {
            return reject(error);
          }

          resolve(result);
        },
      );

      stream.on("error", reject);
      stream.end(req.file.buffer);
    });

    // 7. Prepare image object

    const mediaData = {
      url: uploadResult.secure_url,
      publicID: uploadResult.public_id,
      altText: altText.trim(),
    };

    // 8. Update exam media

    const updatedExam = await Exammodel.findByIdAndUpdate(
      examID,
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

    if (!updatedExam) {
      return res.status(404).json({
        success: false,
        message: "Exam not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: `${mediaType} updated successfully`,
      data: {
        exam: updatedExam,
      },
    });
  } catch (error) {
    console.error("Exam media error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to upload exam image",
    });
  }
};
