import express from "express";
import {
  getPublicSubjects,
  getPublicTopics,
} from "../../controllers/v2/subjectTopicController.js";

const router = express.Router();

router.get("/", getPublicSubjects);
router.get("/:subjectID/topics", getPublicTopics);

export { router as subjectRoute };
