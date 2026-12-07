import express from "express";
import { login, me, register } from "../controllers/authController.js";
import { sessionAuth } from "../middleware/auth.js";

const authRouter = express.Router();

authRouter.post('/register', register)
authRouter.post('/login', login)
authRouter.get('/me', sessionAuth, me)

export default authRouter
