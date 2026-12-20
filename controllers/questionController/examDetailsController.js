import mongoose from "mongoose";

import Exammodel from "../../models/examModel/Exammodel.js";

import ExamDetails from "../../models/examModel/ExamDetails.js";

import categorymodel from "../../models/examModel/categorymodel.js";

const textFields = [
  "overview",
  "eligibility",
  "ageLimit",
  "ageRelaxation",
  "educationalQualification",
  "applicationDetails",
  "otherInformation",
];

const extraFields = [
  "selectionProcess",
  "syllabus",
  "importantDates",
  "officialNotificationURL",
];

// Only accept allowed content fields

const getDetailsFields = (body) => {
  const fields = {};

  for (const field of textFields) {
    const value = body[field];

    if (value === undefined) continue;

    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error(`Invalid ${field}`);
    }

    for (const lang of ["en", "hi"]) {
      if (value[lang] !== undefined) {
        if (typeof value[lang] !== "string") {
          throw new Error(`Invalid ${field}.${lang}`);
        }

        fields[`${field}.${lang}`] = value[lang].trim();
      }
    }
  }

  for (const field of extraFields) {
    if (body[field] !== undefined) {
      fields[field] = body[field];
    }
  }

  return fields;
};

// Create ExamDetails Controller
export const createExamDetails = async (req, res) => {
  try {
    const { examID, year } = req.body;

    if (!mongoose.isObjectIdOrHexString(examID)) {
      return res.status(400).json({
        success: false,
        message: "Invalid exam ID",
      });
    }

    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return res.status(400).json({
        success: false,
        message: "Invalid exam year",
      });
    }

    // Check exam exists

    const exam = await Exammodel.findById(examID);

    if (!exam) {
      return res.status(404).json({
        success: false,
        message: "Exam not found",
      });
    }

    // Find previous version for this exam and year

    const previousDetails = await ExamDetails.findOne({
      examID,
      year,
    }).sort({
      version: -1,
    });

    const nextVersion = previousDetails ? previousDetails.version + 1 : 1;

    let fields;

    try {
      fields = getDetailsFields(req.body);
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    // Create new draft

    const details = new ExamDetails({
      examID,
      year,
      version: nextVersion,
      status: "draft",
    });

    details.set(fields);

    await details.save();

    return res.status(201).json({
      success: true,
      message: "Exam details created successfully",
      data: details,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Version already exists. Please retry.",
      });
    }

    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    console.error(error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to create exam details",
    });
  }
};
// Update ExamDetails Controller
export const updateExamDetails = async (req, res) => {
  try {
    const { examDetailsID } = req.params;

    if (!mongoose.isObjectIdOrHexString(examDetailsID)) {
      return res.status(400).json({
        success: false,
        message: "Invalid exam details ID",
      });
    }

    let updateFields;

    try {
      updateFields = getDetailsFields(req.body);
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    if (Object.keys(updateFields).length === 0) {
      return res.status(400).json({
        success: false,
        message: "No update fields provided",
      });
    }

    // Only draft records can be edited

    const details = await ExamDetails.findOneAndUpdate(
      {
        _id: examDetailsID,
        status: "draft",
      },
      {
        $set: updateFields,
      },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!details) {
      return res.status(404).json({
        success: false,
        message: "Editable exam details not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Exam details updated successfully",
      data: details,
    });
  } catch (error) {
    if (error.name === "ValidationError" || error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "Failed to update exam details",
    });
  }
};

// Publish ExamDetails Controller
export const publishExamDetails = async (req, res) => {
  try {
    const { examDetailsID } = req.params;

    if (!mongoose.isObjectIdOrHexString(examDetailsID)) {
      return res.status(400).json({
        success: false,
        message: "Invalid exam details ID",
      });
    }

    const details = await ExamDetails.findOneAndUpdate(
      {
        _id: examDetailsID,
        status: "draft",

        officialNotificationURL: {
          $type: "string",
          $ne: "",
        },
      },
      {
        $set: {
          status: "published",
          publishedAt: new Date(),
        },
      },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!details) {
      return res.status(400).json({
        success: false,
        message: "Draft not found or official notification URL missing",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Exam details published successfully",
      data: details,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to publish exam details",
    });
  }
};

// Admin — Get All Versions
export const getAdminExamDetails = async (req, res) => {
  try {
    const { examID } = req.params;

    if (!mongoose.isObjectIdOrHexString(examID)) {
      return res.status(400).json({
        success: false,
        message: "Invalid exam ID",
      });
    }

    const details = await ExamDetails.find({ examID }).sort({
      year: -1,
      version: -1,
    });

    return res.status(200).json({
      success: true,
      message: "Exam details fetched successfully",
      data: details,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch exam details",
    });
  }
};

// Public — Get Latest Published Details
export const getPublicExamDetails = async (req, res) => {
  try {
    const { examID } = req.params;
    const { year } = req.query;

    if (!mongoose.isObjectIdOrHexString(examID)) {
      return res.status(400).json({
        success: false,
        message: "Invalid exam ID",
      });
    }

    // Check exam is active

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

    // Check category is active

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

    const filter = {
      examID,
      status: "published",
    };

    // Optional year filter

    if (year !== undefined) {
      if (
        typeof year !== "string" ||
        !/^\d{4}$/.test(year) ||
        Number(year) < 2000 ||
        Number(year) > 2100
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid year",
        });
      }

      filter.year = Number(year);
    }

    const details = await ExamDetails.findOne(filter).sort({
      year: -1,
      version: -1,
    });

    if (!details) {
      return res.status(404).json({
        success: false,
        message: "Published exam details not available",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Exam details fetched successfully",
      data: {
        exam,
        category,
        examDetails: details,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch exam details",
    });
  }
};
