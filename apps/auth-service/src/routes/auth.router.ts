import express, { Router } from "express";
import { loginUser, resetUserPassword, userForgotPassword, userRegistration, verifyForgotPassword, verifyUser } from "../controller/auth.controller";

const router: Router = express.Router();

router.post("/user-registration", userRegistration);
router.post("/verify-user", verifyUser);
router.post("/login-user", loginUser);
router.post("/user-forgot-password", userForgotPassword);
router.post("/verify-forgot-password-otp", verifyForgotPassword);
router.post("/reset-password", resetUserPassword);

export default router;