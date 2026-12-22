import express from "express";

import {
  clearResponseV2,
  getAttemptResultsV2,
  getAttemptV2,
  getResultDetailV2,
  markForReviewV2,
  saveAnswerV2,
  submitTestV2,
  switchLanguageV2,
  transitionTimingGroupV2,
  visitQuestionV2,
} from "../../controllers/v2/attemptController.js";

import { verifyJwtToken } from "../../middleware/jwtmiddleware/index.js";

const router = express.Router();

// Protect all attempt routes
router.use(verifyJwtToken);

// List submitted results before the attemptID route.
router.get("/results", getAttemptResultsV2);

// Detailed result for a submitted attempt
router.get("/:attemptID/result", getResultDetailV2);

// Get or resume attempt
router.get("/:attemptID", getAttemptV2);

// Transition an expired timing group
router.post("/:attemptID/transition-group", transitionTimingGroupV2);

// Submit and finalize an attempt
router.post("/:attemptID/submit", submitTestV2);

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
