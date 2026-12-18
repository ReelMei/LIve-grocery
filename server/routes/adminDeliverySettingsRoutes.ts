import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import admin from "../middleware/admin.js";
import auth from "../middleware/auth.js";
import { invalidFields } from "../middleware/validation.js";
import {
  getDeliverySettings,
  updateDeliverySettings,
} from "../services/checkoutService.js";

const MAX_KOBO = 2_147_483_647;

const nonNegativeKobo = z
  .number({ message: "Must be a non-negative integer kobo amount." })
  .int("Must be a whole-number kobo amount.")
  .min(0, "Must be 0 or greater.")
  .max(MAX_KOBO, "Amount exceeds supported maximum.");

const updateDeliverySettingsSchema = z.strictObject({
  flatFeeKobo: nonNegativeKobo,
  freeDeliveryThresholdKobo: nonNegativeKobo.nullable(),
});

const adminDeliverySettingsRouter = Router();
adminDeliverySettingsRouter.use(auth, admin);

adminDeliverySettingsRouter.get(
  "/",
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const settings = await getDeliverySettings();
      return res.json({ settings });
    } catch (error) {
      return next(error);
    }
  },
);

adminDeliverySettingsRouter.put(
  "/",
  async (req: Request, res: Response, next: NextFunction) => {
    const parsed = updateDeliverySettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return invalidFields(res, parsed.error);
    }

    try {
      const settings = await updateDeliverySettings({
        flatFeeKobo: parsed.data.flatFeeKobo,
        freeDeliveryThresholdKobo: parsed.data.freeDeliveryThresholdKobo,
        updatedByUserId: req.user?.id ?? null,
      });
      return res.json({ settings });
    } catch (error) {
      return next(error);
    }
  },
);

export default adminDeliverySettingsRouter;
