import { Router, type Request, type Response, type NextFunction } from "express";
import { getDeliverySettings } from "../services/checkoutService.js";

const deliverySettingsRouter = Router();

deliverySettingsRouter.get("/", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const settings = await getDeliverySettings();
    return res.json({ settings });
  } catch (error) {
    return next(error);
  }
});

export default deliverySettingsRouter;
