import express from "express";
import { userRoute } from "./userRoute/index.js";
import { categoryRoute } from "./examRoute/categoryRoutes/index.js";
import { adminRouter } from "./adminRoute/index.js";
import { verifyAdmin } from "../middleware/jwtmiddleware/index.js";
import { subjectRoute } from "./v2/subjectRoutes.js";
import { testRouteV2 } from "./v2/testRoutes.js";
import { attemptRouteV2 } from "./v2/attemptRoutes.js";

const router = express.Router();

router.use("/user", userRoute);
router.use("/category", categoryRoute);
router.use("/subjects", subjectRoute);
router.use("/admin", verifyAdmin, adminRouter);
router.use("/v2/tests", testRouteV2);
router.use("/v2/attempts", attemptRouteV2);
export default router;
