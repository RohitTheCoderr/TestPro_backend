import mongoose from "mongoose";
import { cloudinary } from "../../config/cloudinaryConfig.js";
import categorymodel from "../../models/examModel/categorymodel.js";

export const getcategoryController = async (req, res) => {
  try {
    const { featured } = req.query;

    const filter = {
      status: true,
    };

    // Optional featured filter
    if (featured !== undefined) {
      if (!["true", "false"].includes(featured)) {
        return res.status(400).json({
          success: false,
          message: "featured must be true or false",
        });
      }

      filter.isFeatured = featured === "true";
    }

    const categories = await categorymodel.find(filter).sort({
      displayOrder: 1,
      name: 1,
      _id: 1,
    });

    return res.status(200).json({
      success: true,
      message: "Categories fetched successfully",
      data: {
        categories,
      },
    });
  } catch (error) {
    console.error("Get categories error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch categories",
      data: {},
    });
  }
};

//  for admin
export const getcategoriesController = async (req, res) => {
  try {
    const { status, featured, search } = req.query;

    const filter = {};

    // Filter by active/inactive status
    if (status !== undefined) {
      if (!["true", "false"].includes(status)) {
        return res.status(400).json({
          success: false,
          message: "status must be true or false",
        });
      }

      filter.status = status === "true";
    }

    // Filter by featured status
    if (featured !== undefined) {
      if (!["true", "false"].includes(featured)) {
        return res.status(400).json({
          success: false,
          message: "featured must be true or false",
        });
      }

      filter.isFeatured = featured === "true";
    }

    // Search by name or slug
    if (search !== undefined) {
      if (typeof search !== "string" || search.length > 100) {
        return res.status(400).json({
          success: false,
          message: "Invalid search value",
        });
      }

      const searchText = search.trim();

      if (searchText) {
        // Escape regular expression special characters
        const escapedSearch = searchText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

        filter.$or = [
          {
            name: {
              $regex: escapedSearch,
              $options: "i",
            },
          },
          {
            slug: {
              $regex: escapedSearch,
              $options: "i",
            },
          },
          {
            "localizedName.en": {
              $regex: escapedSearch,
              $options: "i",
            },
          },
          {
            "localizedName.hi": {
              $regex: escapedSearch,
              $options: "i",
            },
          },
        ];
      }
    }

    // Fetch sorted categories
    const categories = await categorymodel.find(filter).sort({
      displayOrder: 1,
      name: 1,
      _id: 1,
    });

    return res.status(200).json({
      success: true,
      message: "Categories fetched successfully",
      data: {
        categories,
      },
    });
  } catch (error) {
    console.error("Admin categories error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch categories",
      data: {},
    });
  }
};

export const getSingleCategoryController = async (req, res) => {
  try {
    const { categoryID } = req.params;
    const category = await categorymodel.findById(categoryID);

    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Category fetched successfully",
      data: { category },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message, data: {} });
  }
};

export const createCategory = async (req, res) => {
  try {
    const {
      name,
      slug,
      localizedName,
      categoryDetails,
      displayOrder = 0,
      isFeatured = false,
      status = true,
    } = req.body;

    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof slug !== "string" ||
      !slug.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Category name and slug are required",
      });
    }

    const normalizedSlug = slug.trim().toLowerCase();

    // Check existing category
    const existingCategory = await categorymodel.findOne({
      slug: normalizedSlug,
    });

    if (existingCategory) {
      return res.status(409).json({
        success: false,
        message: "Category already exists",
      });
    }

    // Create new category
    const category = await categorymodel.create({
      name: name.trim(),
      slug: normalizedSlug,
      localizedName,
      categoryDetails,
      displayOrder,
      isFeatured,
      status,
    });

    return res.status(201).json({
      success: true,
      message: "Category created successfully",
      data: { category },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

export const updateCategory = async (req, res) => {
  try {
    const {
      categoryID,
      name,
      slug,
      localizedName,
      categoryDetails,
      displayOrder,
      isFeatured,
      status,
    } = req.body;

    // 1. Validate Category ID
    if (!mongoose.isObjectIdOrHexString(categoryID)) {
      return res.status(400).json({
        success: false,
        message: "Invalid category ID",
      });
    }

    // 2. Check category exists
    const existingCategory = await categorymodel.findById(categoryID);

    if (!existingCategory) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }

    // 3. Prepare update fields
    const updateFields = {};

    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          success: false,
          message: "Category name cannot be empty",
        });
      }

      updateFields.name = name.trim();
    }

    if (slug !== undefined) {
      if (typeof slug !== "string" || !slug.trim()) {
        return res.status(400).json({
          success: false,
          message: "Category slug cannot be empty",
        });
      }

      updateFields.slug = slug.trim().toLowerCase();
    }

    // 4. Check duplicate name or slug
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
      const duplicateCategory = await categorymodel.findOne({
        _id: { $ne: categoryID },
        $or: duplicateConditions,
      });

      if (duplicateCategory) {
        return res.status(409).json({
          success: false,
          message: "Category name or slug already exists",
        });
      }
    }

    // 5. Update multilingual name
    if (localizedName !== undefined) {
      if (
        !localizedName ||
        typeof localizedName !== "object" ||
        Array.isArray(localizedName)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid localizedName",
        });
      }

      for (const lang of ["en", "hi"]) {
        if (localizedName[lang] !== undefined) {
          if (typeof localizedName[lang] !== "string") {
            return res.status(400).json({
              success: false,
              message: "Localized name must be a string",
            });
          }

          updateFields[`localizedName.${lang}`] = localizedName[lang].trim();
        }
      }
    }

    // 6. Update category details
    if (categoryDetails !== undefined) {
      if (
        !categoryDetails ||
        typeof categoryDetails !== "object" ||
        Array.isArray(categoryDetails)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid categoryDetails",
        });
      }

      for (const field of ["details", "otherdetails"]) {
        if (categoryDetails[field] !== undefined) {
          if (typeof categoryDetails[field] !== "string") {
            return res.status(400).json({
              success: false,
              message: `${field} must be a string`,
            });
          }

          updateFields[`categoryDetails.${field}`] = categoryDetails[field];
        }
      }
    }

    // 7. Update display order
    if (displayOrder !== undefined) {
      if (!Number.isInteger(displayOrder) || displayOrder < 0) {
        return res.status(400).json({
          success: false,
          message: "displayOrder must be a non-negative integer",
        });
      }

      updateFields.displayOrder = displayOrder;
    }

    // 8. Update featured status
    if (isFeatured !== undefined) {
      if (typeof isFeatured !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "isFeatured must be a boolean",
        });
      }

      updateFields.isFeatured = isFeatured;
    }

    // 9. Update active status
    if (status !== undefined) {
      if (typeof status !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "status must be a boolean",
        });
      }

      updateFields.status = status;
    }

    // 10. Check fields available for update
    if (Object.keys(updateFields).length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid fields provided for update",
      });
    }

    // 11. Update category
    const category = await categorymodel.findByIdAndUpdate(
      categoryID,
      {
        $set: updateFields,
      },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Category updated successfully",
      data: category,
    });
  } catch (error) {
    console.error("Category update error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to update category",
    });
  }
};

export const updateCategoryMedia = async (req, res) => {
  try {
    const { categoryID, mediaType } = req.params;

    // 1. Validate category ID
    if (!mongoose.isObjectIdOrHexString(categoryID)) {
      return res.status(400).json({
        success: false,
        message: "Invalid category ID",
      });
    }

    // 2. Validate media type
    const allowedMediaTypes = ["logo", "coverImage"];

    if (!allowedMediaTypes.includes(mediaType)) {
      return res.status(400).json({
        success: false,
        message: "Media type must be logo or coverImage",
      });
    }

    // 3. Check category exists
    const category = await categorymodel.findById(categoryID);

    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }

    // 4. Check uploaded image
    if (!req.file?.buffer?.length) {
      return res.status(400).json({
        success: false,
        message: "Image is required",
      });
    }

    // 5. Get optional alt text
    const { altText = "" } = req.body;

    if (typeof altText !== "string") {
      return res.status(400).json({
        success: false,
        message: "altText must be a string",
      });
    }

    // 6. Get Cloudinary folder
    const baseFolder = process.env.CLOUDINARY_CATEGORY_FOLDER;

    if (!baseFolder) {
      throw new Error("CLOUDINARY_CATEGORY_FOLDER is not configured");
    }

    // 7. Upload image to Cloudinary
    const uploadResult = await new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder: `${baseFolder}/${categoryID}/${mediaType}`,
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

      uploadStream.on("error", reject);
      uploadStream.end(req.file.buffer);
    });

    // 8. Prepare media data
    const mediaData = {
      url: uploadResult.secure_url,
      publicID: uploadResult.public_id,
      altText: altText.trim(),
    };

    // 9. Update category document
    const updatedCategory = await categorymodel.findByIdAndUpdate(
      categoryID,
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

    if (!updatedCategory) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }

    // 10. Return success response
    return res.status(200).json({
      success: true,
      message: `${mediaType} updated successfully`,
      data: {
        category: updatedCategory,
      },
    });
  } catch (error) {
    console.error("Category media upload error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to upload category image",
    });
  }
};
