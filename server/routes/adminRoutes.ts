import express from "express";
import { getAdminDashboard, getAdminOrders } from "../controllers/adminController.js";
import admin from "../middleware/admin.js";
import auth from "../middleware/auth.js";

const adminRouter = express.Router();
adminRouter.use(auth, admin);

adminRouter.get("/dashboard", getAdminDashboard);
adminRouter.get("/orders", getAdminOrders);

export default adminRouter;
