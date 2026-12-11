// Register a new user
import { createHash, randomBytes } from "crypto";
import { NextFunction, Request, Response } from "express";
import {
  validateRegistrationData,
  checkOtpRestrictions,
  trackOtpRequests,
  sendOtp,
  verifyOtp,
  handleForgotPassword,
  verifyForgetPasswordOtp,
  consumePasswordResetToken,
  validateNewPassword,
} from "../utils/auth.helper";
import redis from "@packages/libs/redis";
import prisma from "@packages/libs/prisma";
import {
  AuthError,
  UnauthorizedError,
  ValidationError,
} from "@packages/error-handler";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { setCookie } from "../utils/cookies/setCookie";
import Stripe from "stripe";
import { OAuth2Client } from "google-auth-library";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2026-07-29.dahlia",
});
const googleClient = new OAuth2Client();
const sellerUiUrl = process.env.SELLER_UI_URL ?? "http://localhost:3001";
const GOOGLE_PASSWORD_SETUP_TTL_SECONDS = 10 * 60;

const googlePasswordSetupKey = (token: string) =>
  `google-password-setup:${createHash("sha256").update(token).digest("hex")}`;

// Issue an access/refresh token pair as httpOnly cookies. Users and sellers
// use different cookie names, and starting one kind of session clears the
// other so a browser never holds both roles at once.
const setSession = (
  res: Response,
  accountId: string,
  role: "user" | "seller",
) => {
  const prefix = role === "seller" ? "seller_" : "";
  const otherPrefix = role === "seller" ? "" : "seller_";
  res.clearCookie(`${otherPrefix}access_token`);
  res.clearCookie(`${otherPrefix}refresh_token`);

  const accessToken = jwt.sign(
    { id: accountId, role },
    process.env.ACCESS_TOKEN_SECRET as string,
    { expiresIn: "15m" },
  );
  const refreshToken = jwt.sign(
    { id: accountId, role },
    process.env.REFRESH_TOKEN_SECRET as string,
    { expiresIn: "7d" },
  );

  setCookie(res, `${prefix}access_token`, accessToken);
  setCookie(res, `${prefix}refresh_token`, refreshToken);
};

export const userRegistration = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    validateRegistrationData(req.body, "user");
    const { name, email } = req.body;
    const existingUser = await prisma.users.findUnique({
      where: { email },
    });
    if (existingUser) {
      return next(new ValidationError("User already exists with this email"));
    }

    await checkOtpRestrictions(email);
    await trackOtpRequests(email);
    await sendOtp(name, email, "user-activation-mail");

    res.status(200).json({
      message:
        "OTP sent to email for verification. Please verify your account.",
    });
  } catch (error) {
    return next(error);
  }
};

// Verify user with otp

export const verifyUser = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { email, otp, password, name } = req.body;
    if (!email || !otp || !password || !name) {
      return next(new ValidationError("All fields are required"));
    }
    const existingUser = await prisma.users.findUnique({ where: { email } });
    if (existingUser) {
      return next(new ValidationError("User already exists with this email"));
    }

    await verifyOtp(email, otp);
    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await prisma.users.create({
      data: { name, email, password: hashedPassword },
    });
    res.status(201).json({
      success: true,
      message: "User registered successfully",
      user: { id: user.id, name: user.name, email: user.email },
    });
  } catch (error) {
    return next(error);
  }
};

// Login user
export const loginUser = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return next(new AuthError("Email and password are required"));
    }
    const existingUser = await prisma.users.findUnique({ where: { email } });
    if (!existingUser) {
      return next(new AuthError("User does not exist with this email"));
    }
    if (!existingUser.password) {
      return next(new AuthError("Use Google sign-in for this account"));
    }
    const isPasswordValid = await bcrypt.compare(
      password,
      existingUser.password,
    );
    if (!isPasswordValid) {
      return next(new AuthError("Invalid email or password"));
    }

    setSession(res, existingUser.id, "user");
    res.status(200).json({
      success: true,
      message: "Login successful",
      user: {
        id: existingUser.id,
        name: existingUser.name,
        email: existingUser.email,
      },
    });
  } catch (error) {
    return next(error);
  }
};

export const loginWithGoogle = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const credential = (req.body as { credential?: unknown } | undefined)
      ?.credential;

    if (!clientId) {
      return next(new AuthError("Google sign-in is not configured"));
    }
    if (typeof credential !== "string" || !credential) {
      return next(new ValidationError("Google credential is required"));
    }

    let payload;
    try {
      const ticket = await googleClient.verifyIdToken({
        idToken: credential,
        audience: clientId,
      });
      payload = ticket.getPayload();
    } catch (error) {
      if (error instanceof Error && error.name === "GaxiosError") {
        return next(error);
      }
      return next(new AuthError("Invalid Google credential"));
    }

    if (!payload?.sub || !payload.email || payload.email_verified !== true) {
      return next(new AuthError("Google account email must be verified"));
    }

    let user = await prisma.users.findUnique({
      where: { googleId: payload.sub },
    });

    if (!user) {
      const existingEmailUser = await prisma.users.findUnique({
        where: { email: payload.email },
      });

      if (existingEmailUser?.googleId) {
        return next(new AuthError("This email is linked to another Google account"));
      }

      if (existingEmailUser) {
        const emailDomain = payload.email.split("@")[1]?.toLowerCase();
        const isGoogleAuthoritativeEmail =
          emailDomain === "gmail.com" ||
          (typeof payload.hd === "string" &&
            payload.hd.toLowerCase() === emailDomain);

        if (!isGoogleAuthoritativeEmail) {
          return next(
            new AuthError(
              "Sign in with your existing password before linking this Google account",
            ),
          );
        }

        user = await prisma.users.update({
          where: { id: existingEmailUser.id },
          data: { googleId: payload.sub },
        });
      } else {
        user = await prisma.users.create({
          data: {
            name: payload.name?.trim() || payload.email.split("@")[0],
            email: payload.email,
            googleId: payload.sub,
          },
        });
      }
    }

    setSession(res, user.id, "user");
    return res.status(200).json({
      success: true,
      message: "Login successful",
      user: { id: user.id, name: user.name, email: user.email },
    });
  } catch (error) {
    return next(error);
  }
};

export const requestGooglePasswordSetup = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { email } = req.body as { email?: unknown };
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return next(new ValidationError("A valid email address is required"));
    }

    const user = await prisma.users.findUnique({ where: { email } });
    if (user && !user.password) {
      await checkOtpRestrictions(email);
      await trackOtpRequests(email);
      await sendOtp(user.name, email, "forgot-password-user-mail");
    }

    return res.status(200).json({
      success: true,
      message:
        "If this email belongs to a Google account without a password, a verification code has been sent.",
    });
  } catch (error) {
    return next(error);
  }
};

export const verifyGooglePasswordSetupOtp = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { email, otp } = req.body as {
      email?: unknown;
      otp?: unknown;
    };
    if (
      typeof email !== "string" ||
      typeof otp !== "string" ||
      !/^\d{4}$/.test(otp)
    ) {
      return next(new ValidationError("Email and a 4-digit code are required"));
    }

    const user = await prisma.users.findUnique({ where: { email } });
    if (!user || user.password) {
      return next(new AuthError("Invalid or expired verification code"));
    }

    await verifyOtp(email, otp);
    const resetToken = randomBytes(32).toString("base64url");
    await redis.set(
      googlePasswordSetupKey(resetToken),
      JSON.stringify({ userId: user.id }),
      "EX",
      GOOGLE_PASSWORD_SETUP_TTL_SECONDS,
    );

    return res.status(200).json({
      success: true,
      resetToken,
      message: "Email verified. You can now set a password.",
    });
  } catch (error) {
    return next(error);
  }
};

export const setGoogleAccountPassword = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { resetToken, newPassword } = req.body as {
      resetToken?: unknown;
      newPassword?: unknown;
    };
    if (
      typeof resetToken !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(resetToken)
    ) {
      return next(new ValidationError("A valid password setup token is required"));
    }
    if (
      typeof newPassword !== "string" ||
      newPassword.length < 8 ||
      Buffer.byteLength(newPassword, "utf8") > 72
    ) {
      return next(
        new ValidationError(
          "Password must be at least 8 characters and no more than 72 bytes",
        ),
      );
    }

    const setupGrant = await redis.getdel(googlePasswordSetupKey(resetToken));
    if (!setupGrant) {
      return next(
        new AuthError("Password setup verification expired. Please start again"),
      );
    }

    const grant = JSON.parse(setupGrant) as { userId?: unknown };
    if (typeof grant.userId !== "string") {
      return next(new AuthError("Invalid password setup verification"));
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    const result = await prisma.users.updateMany({
      where: {
        id: grant.userId,
        OR: [{ password: null }, { password: { isSet: false } }],
      },
      data: { password: passwordHash },
    });
    if (result.count !== 1) {
      return next(
        new AuthError("This account already has a password or no longer exists"),
      );
    }

    return res.status(200).json({
      success: true,
      message: "Password set successfully. You can now sign in with email.",
    });
  } catch (error) {
    return next(error);
  }
};

export const logoutUser = (_req: Request, res: Response) => {
  const isProduction = process.env.NODE_ENV === "production";
  const cookieOptions = {
    path: "/",
    secure: isProduction,
    sameSite: isProduction ? ("none" as const) : ("lax" as const),
  };

  res.clearCookie("access_token", cookieOptions);
  res.clearCookie("refresh_token", cookieOptions);
  return res.status(200).json({ success: true, message: "Logout successful" });
};

// refresh token
export const refreshToken = async (
  req: any,
  res: Response,
  next: NextFunction,
) => {
  try {
    const refreshToken =
      req.cookies["refresh_token"] ||
      req.cookies["seller_refresh_token"] ||
      req.headers.authorization?.split(" ")[1];
    if (!refreshToken) {
      return next(new UnauthorizedError("No refresh token"));
    }

    let decoded: { id?: string; role?: string };
    try {
      decoded = jwt.verify(
        refreshToken,
        process.env.REFRESH_TOKEN_SECRET as string,
      ) as { id?: string; role?: string };
    } catch {
      return next(new UnauthorizedError("Refresh token expired or invalid"));
    }
    if (!decoded.id || (decoded.role !== "user" && decoded.role !== "seller")) {
      return next(new UnauthorizedError("Refresh token expired or invalid"));
    }

    const account =
      decoded.role === "user"
        ? await prisma.users.findUnique({
            where: { id: decoded.id },
            select: { id: true },
          })
        : await prisma.sellers.findUnique({
            where: { id: decoded.id },
            select: { id: true },
          });
    if (!account) return next(new UnauthorizedError("Account not found"));

    const newAccessToken = jwt.sign(
      { id: decoded.id, role: decoded.role },
      process.env.ACCESS_TOKEN_SECRET as string,
      { expiresIn: "15m" },
    );
    setCookie(
      res,
      decoded.role === "seller" ? "seller_access_token" : "access_token",
      newAccessToken,
    );

    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
};

// get logged in user
export const getUser = async (req: any, res: Response, next: NextFunction) => {
  try {
    const user = req.user;
    res.status(201).json({
      success: true,
      user,
    });
  } catch (error) {
    next(error);
  }
};

// user forget password
export const userForgotPassword = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    await handleForgotPassword(req, res, "user");
  } catch (error) {
    return next(error);
  }
};

// Verify forget password otp
export const verifyUserForgotPassword = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    await verifyForgetPasswordOtp(req, res, "user");
  } catch (error) {
    return next(error);
  }
};

// Reset user password. Requires the single-use token issued by
// verifyUserForgotPassword, so knowing an email address is not enough.
export const resetUserPassword = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { resetToken } = req.body;
    const newPassword = validateNewPassword(req.body.newPassword);

    const email = await consumePasswordResetToken(resetToken, "user");
    if (!email) {
      return next(
        new AuthError("Password reset verification expired. Please start again"),
      );
    }

    const user = await prisma.users.findUnique({ where: { email } });
    if (!user) {
      return next(new AuthError("Password reset verification is invalid"));
    }

    // compare new password with old password
    const isSamePassword =
      !!user.password && (await bcrypt.compare(newPassword, user.password));
    if (isSamePassword)
      return next(
        new ValidationError(
          "New password cannot be the same as the old password",
        ),
      );

    // hash the new password and update in database
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await prisma.users.update({
      where: { email },
      data: { password: hashedPassword },
    });
    res.status(200).json({
      success: true,
      message: "Password reset successfully",
    });
  } catch (error) {
    return next(error);
  }
};

// register a new seller
export const registerSeller = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    validateRegistrationData(req.body, "seller");
    const { name, email } = req.body;
    const existingSeller = await prisma.sellers.findUnique({
      where: { email },
    });
    if (existingSeller) {
      throw new ValidationError("Seller already exists with this email");
    }

    await checkOtpRestrictions(email);
    await trackOtpRequests(email);
    await sendOtp(name, email, "seller-activation");
    res
      .status(200)
      .json({ message: "OTP sent to email. Please verify your account." });
  } catch (error) {
    next(error);
  }
};

// verify seller with OTP
export const verifySeller = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { email, otp, password, name, phone_number, country } = req.body;
    if (!email || !otp || !password || !name || !phone_number || !country)
      return next(new ValidationError("All fields are required!"));
    const existingSeller = await prisma.sellers.findUnique({
      where: { email },
    });
    if (existingSeller)
      return next(
        new ValidationError("Seller already exists with this email!"),
      );
    await verifyOtp(email, otp);
    const hashedPassword = await bcrypt.hash(password, 10);

    const seller = await prisma.sellers.create({
      data: {
        name,
        email,
        password: hashedPassword,
        country,
        phone_number,
      },
    });

    // Sign the new seller in, so the next onboarding steps (shop creation,
    // Stripe onboarding) are authenticated instead of trusting an id sent
    // in the request body.
    setSession(res, seller.id, "seller");
    res.status(201).json({
      seller: { id: seller.id, name: seller.name, email: seller.email },
      message: "Seller registered successfully!",
    });
  } catch (error) {
    next(error);
  }
};

// creat a new shop
export const createShop = async (
  req: any,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { name, bio, address, opening_hours, website, category } = req.body;
    const sellerId: string = req.seller.id;
    if (!name || !bio || !address || !opening_hours || !website || !category) {
      return next(new ValidationError("All fields are required!"));
    }
    if (req.seller.shop) {
      return next(new ValidationError("This seller already has a shop"));
    }

    const shopData: any = {
      name,
      bio,
      address,
      opening_hours,
      category,
      sellerId,
    };

    if (website && website.trim() !== "") {
      shopData.website = website;
    }

    const shop = await prisma.shops.create({
      data: shopData,
    });

    res.status(201).json({
      success: true,
      shop,
    });
  } catch (error) {
    next(error);
  }
};

// create stripe connect account link
export const createStripeConnectLink = async (
  req: any,
  res: Response,
  next: NextFunction,
) => {
  try {
    const seller = req.seller;

    // Reuse the connected account if onboarding was started before, so a
    // retry does not leave orphaned Stripe accounts behind.
    let stripeAccountId: string | null = seller.stripeId ?? null;
    if (!stripeAccountId) {
      const account = await stripe.accounts.create({
        type: "express",
        email: seller.email,
        country: "CA",
        capabilities: {
          card_payments: { requested: true },
          transfers: { requested: true },
        },
      });
      stripeAccountId = account.id;

      await prisma.sellers.update({
        where: { id: seller.id },
        data: { stripeId: stripeAccountId },
      });
    }

    const accountLink = await stripe.accountLinks.create({
      account: stripeAccountId,
      refresh_url: `${sellerUiUrl}/success`,
      return_url: `${sellerUiUrl}/success`,
      type: "account_onboarding",
    });

    res.json({ url: accountLink.url });
  } catch (error) {
    return next(error);
  }
};

// login seller
export const loginSeller = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return next(new ValidationError("Email and password are required"));
    }
    const seller = await prisma.sellers.findUnique({ where: { email } });
    if (!seller) {
      return next(new ValidationError("Invalid email or password!"));
    }
    const isMatch = await bcrypt.compare(password, seller.password!);
    if (!isMatch) {
      return next(new ValidationError("Invalid email or password"));
    }

    setSession(res, seller.id, "seller");
    res.status(200).json({
      success: true,
      message: "Login successful",
      user: {
        id: seller.id,
        name: seller.name,
        email: seller.email,
      },
    });
  } catch (error) {
    return next(error);
  }
};

// get logged in seller
export const getSeller = async (
  req: any,
  res: Response,
  next: NextFunction,
) => {
  try {
    const seller = req.seller;
    res.status(201).json({ success: true, seller });
  } catch (error) {
    next(error);
  }
};
