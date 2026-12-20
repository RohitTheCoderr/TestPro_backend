import express from "express";
import {
  createCategory,
  getcategoriesController,
  getSingleCategoryController,
  updateCategory,
  updateCategoryMedia,
} from "../../controllers/questionController/categorycontroller.js";
import {
  createExamBycategory,
  getAllExamsController,
  getSingleExamController,
  updateExamByID,
  updateExamMedia,
} from "../../controllers/questionController/examcontroller.js";
import {
  createTest,
  getAdminTestById,
  getAllTestsByExamID,
  updateQuestionImage,
  updateTestById,
} from "../../controllers/questionController/testController.js";
import {
  upload,
  categoryMediaUpload,
  examMediaUpload,
  subjectTopicMediaUpload,
} from "../../config/cloudinaryConfig.js";

import {
  createExamDetails,
  updateExamDetails,
  publishExamDetails,
  getAdminExamDetails,
} from "../../controllers/questionController/examDetailsController.js";
import {
  createSubject,
  updateSubject,
  getAdminSubjects,
  createTopic,
  updateTopic,
  getAdminTopics,
  updateSubjectMedia,
  updateTopicMedia,
} from "../../controllers/v2/subjectTopicController.js";

const router = express.Router();
const subjectTopicImageUpload = subjectTopicMediaUpload.single("image");
const handleSubjectTopicImageUpload = (req, res, next) => {
  subjectTopicImageUpload(req, res, (error) => {
    if (!error) return next();

    let message = "Invalid image upload";
    if (error.code === "LIMIT_FILE_SIZE") {
      message = "Image must be 5 MB or smaller";
    } else if (error.code === "LIMIT_UNEXPECTED_FILE") {
      message = "Upload one image using the image field";
    } else if (
      error.message === "Only JPG, PNG and WEBP images are allowed"
    ) {
      message = error.message;
    }

    return res.status(400).json({
      success: false,
      message,
    });
  });
};

// category
router.post("/category/create", createCategory);
router.patch("/category/update", updateCategory);

router.get("/category/list", getcategoriesController);
router.get("/category/:categoryID", getSingleCategoryController);

// New category media upload route

router.patch(
  "/category/:categoryID/media/:mediaType",

  (req, res, next) => {
    categoryMediaUpload.single("image")(req, res, (error) => {
      if (error) {
        return res.status(400).json({
          success: false,
          message: error.message,
        });
      }

      next();
    });
  },

  updateCategoryMedia,
);

router.get("/:categoryID/exams/list", getAllExamsController);
router.get("/exam/:examID", getSingleExamController);
router.post("/exam/create", createExamBycategory);
router.patch("/exam/update", updateExamByID);

// Exam image upload

router.patch(
  "/exam/:examID/media/:mediaType",

  (req, res, next) => {
    examMediaUpload.single("image")(req, res, (error) => {
      if (error) {
        return res.status(400).json({
          success: false,
          message: error.message,
        });
      }

      next();
    });
  },

  updateExamMedia,
);

router.get("/test/list/:examID", getAllTestsByExamID);
router.post("/test/create", createTest);
router.get("/test/:testID", getAdminTestById);
router.patch("/test/:testID", updateTestById);

router.patch(
  "/test/:testID/subjects/:subjectID/questions/:questionID/image",
  upload.single("image"),
  updateQuestionImage,
);

// ========================================
// EXAM DETAILS ROUTES
// ========================================

router.post("/exam-details/create", createExamDetails);

router.patch("/exam-details/:examDetailsID", updateExamDetails);

router.post("/exam-details/:examDetailsID/publish", publishExamDetails);

router.get("/exam/:examID/details", getAdminExamDetails);

// ========================================
// SUBJECT AND TOPIC ROUTES
// ========================================

router.post("/subjects", createSubject);
router.get("/subjects", getAdminSubjects);
router.patch("/subjects/:subjectID", updateSubject);

router.post("/topics", createTopic);
router.patch("/topics/:topicID", updateTopic);
router.get("/subjects/:subjectID/topics", getAdminTopics);

router.patch(
  "/subjects/:subjectID/media/:mediaType",
  handleSubjectTopicImageUpload,
  updateSubjectMedia,
);
router.patch(
  "/topics/:topicID/media/:mediaType",
  handleSubjectTopicImageUpload,
  updateTopicMedia,
);

export { router as adminRouter };
