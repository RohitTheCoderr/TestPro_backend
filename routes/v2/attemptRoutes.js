import express from "express";

import {
  clearResponseV2,
  getAttemptV2,
  markForReviewV2,
  saveAnswerV2,
  switchLanguageV2,
  visitQuestionV2,
} from "../../controllers/v2/attemptController.js";

import { verifyJwtToken } from "../../middleware/jwtmiddleware/index.js";

const router = express.Router();

// Protect all attempt routes
router.use(verifyJwtToken);

// Get or resume attempt
router.get("/:attemptID", getAttemptV2);

// Save Answer
router.patch("/:attemptID/answer", saveAnswerV2);

// Clear Response
router.patch("/:attemptID/clear-response", clearResponseV2);

// Mark / Unmark for Review
router.patch("/:attemptID/mark-for-review", markForReviewV2);

// Visit Question — NEW
router.patch("/:attemptID/visit", visitQuestionV2);

// Switch Language — NEW
router.patch("/:attemptID/language", switchLanguageV2);
export { router as attemptRouteV2 };
