import express, { Router } from "express";
import {
  loginUser,
  refreshToken,
  resetUserPassword,
  userForgotPassword,
  userRegistration,
  verifyUserForgotPassword,
  verifyUser,
  getUser,
  loginWithGoogle,
  requestGooglePasswordSetup,
  verifyGooglePasswordSetupOtp,
  setGoogleAccountPassword,
  logoutUser,
  registerSeller,
  verifySeller,
  createShop,
  createStripeConnectLink,
  loginSeller,
  getSeller,
} from "../controller/auth.controller";
import isAuthenticated from "@packages/middleware/isAuthenticated";
import { isSeller, isUser } from "@packages/middleware/authorizeRoles";

const router: Router = express.Router();

router.post("/user-registration", userRegistration);
router.post("/verify-user", verifyUser);
router.post("/login-user", loginUser);
router.post("/google-login", loginWithGoogle);
router.post("/google-password/request-otp", requestGooglePasswordSetup);
router.post("/google-password/verify-otp", verifyGooglePasswordSetupOtp);
router.post("/google-password/set", setGoogleAccountPassword);
router.post("/logout-user", logoutUser);
router.post("/refresh-token", refreshToken);
router.get("/logged-in-user", isAuthenticated, isUser, getUser);
router.post("/forgot-password-user", userForgotPassword);
router.post("/verify-forgot-password-user", verifyUserForgotPassword);
router.post("/reset-password-user", resetUserPassword);
router.post("/seller-registration", registerSeller);
router.post("/verify-seller", verifySeller);
router.post("/create-shop", isAuthenticated, isSeller, createShop);
router.post(
  "/create-stripe-link",
  isAuthenticated,
  isSeller,
  createStripeConnectLink,
);
router.post("/login-seller", loginSeller);
router.get("/logged-in-seller", isAuthenticated, isSeller, getSeller);

export default router;
