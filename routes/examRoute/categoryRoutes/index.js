import express from "express";

import { getcategoryController } from "../../../controllers/questionController/categorycontroller.js";

import {
  getExamsByCategoryController,
  getPublicExamByID,
} from "../../../controllers/questionController/examcontroller.js";
import { getPublicExamDetails } from "../../../controllers/questionController/examDetailsController.js";
const router = express.Router();

// Public categories

router.get("/", getcategoryController);

// Single public exam

router.get("/exam/:examID", getPublicExamByID);

// Category-wise or all exams

router.get("/:categoryID/exams", getExamsByCategoryController);

router.get("/exam/:examID/details", getPublicExamDetails);
export { router as categoryRoute };
