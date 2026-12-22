import express from "express";

import {
  getPublicTestsV2,
  getTestInstructionsV2,
} from "../../controllers/v2/testController.js";
import { startTestV2 } from "../../controllers/v2/attemptController.js";
import { verifyJwtToken } from "../../middleware/jwtmiddleware/index.js";

const router = express.Router();

router.get("/", getPublicTestsV2);

router.get("/:testID/instructions", getTestInstructionsV2);

// Protected student routes
router.post("/:testID/start", verifyJwtToken, startTestV2);
export { router as testRouteV2 };
