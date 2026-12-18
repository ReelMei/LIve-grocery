import express from "express";
import auth, { customer } from "../middleware/auth.js";
import {
  assignOrder,
  cancelOrder,
  createOrder,
  createPaymentAttempt,
  getAllOrders,
  getOrder,
  getOrderLocation,
  getUserOrders,
  reassignOrder,
  updateOrderStatus,
} from "../controllers/orderController.js";
import admin from "../middleware/admin.js";

const orderRouter = express.Router();
orderRouter.post("/", auth, customer, createOrder);
orderRouter.get("/", auth, customer, getUserOrders);
orderRouter.get("/all", auth, admin, getAllOrders);
orderRouter.post("/:id/payment-attempts", auth, customer, createPaymentAttempt);
orderRouter.post("/:id/assign", auth, admin, assignOrder);
orderRouter.post("/:id/reassign", auth, admin, reassignOrder);
orderRouter.post("/:id/cancel", auth, customer, cancelOrder);
orderRouter.get("/:id", auth, getOrder);
orderRouter.put("/:id/status", auth, admin, updateOrderStatus);
orderRouter.get("/:id/location", auth, getOrderLocation);

export default orderRouter;
