import { Router } from "express";
import { validate } from "../middleware/validate.middleware.js";
import { idParamSchema } from "../validators/timer.validator.js";
import {
  activityQuerySchema,
  activityDeleteQuerySchema,
} from "../validators/activity.validator.js";

export function createActivityRoutes({
  activityController,
  authMiddleware,
  csrfMiddleware,
}) {
  const router = Router();

  router.use(authMiddleware.requireAuth);
  router.get(
    "/",
    validate(activityQuerySchema, "query"),
    activityController.list,
  );
  router.delete(
    "/",
    csrfMiddleware,
    validate(activityDeleteQuerySchema, "query"),
    activityController.clear,
  );
  router.delete(
    "/:id",
    csrfMiddleware,
    validate(idParamSchema, "params"),
    activityController.remove,
  );

  return router;
}
