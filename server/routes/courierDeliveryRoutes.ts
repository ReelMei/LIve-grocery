import { Router } from "express";
import { courier, sessionAuth } from "../middleware/auth.js";
import {
  acceptCourierOrder,
  getCourierOrders,
  updateCourierOrderStatus,
  verifyCourierOrderOtp,
} from "../controllers/courierDeliveryController.js";

const courierDeliveryRouter = Router();
courierDeliveryRouter.use(sessionAuth, courier);

courierDeliveryRouter.get("/orders", getCourierOrders);
courierDeliveryRouter.post("/orders/:id/accept", acceptCourierOrder);
courierDeliveryRouter.patch("/orders/:id/status", updateCourierOrderStatus);
courierDeliveryRouter.post("/orders/:id/verify-otp", verifyCourierOrderOtp);

export default courierDeliveryRouter;
