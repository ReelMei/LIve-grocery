import express from "express";
import auth, { customer } from "../middleware/auth.js";
import { createOrder, getAllOrders, getOrder, getOrderLocation, getUserOrders, updateOrderStatus } from "../controllers/orderController.js";
import admin from "../middleware/admin.js";

const orderRouter = express.Router();
orderRouter.post('/', auth, customer, createOrder);
orderRouter.get('/', auth, customer, getUserOrders);
orderRouter.get('/all', auth, admin, getAllOrders);
orderRouter.get('/:id', auth, customer, getOrder)
orderRouter.put('/:id/status', auth, admin, updateOrderStatus)
orderRouter.get('/:id/location',auth, customer, getOrderLocation)


export default orderRouter;
