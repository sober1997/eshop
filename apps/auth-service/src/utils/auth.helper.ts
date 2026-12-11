import crypto from "crypto";
import { ValidationError } from "@packages/error-handler";
import redis from "@packages/libs/redis";
import { sendEmail } from "./sendMail";
import { Request, Response } from "express";
import prisma from "@packages/libs/prisma";

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const validateRegistrationData = (
  data: any,
  userType: "user" | "seller",
) => {
  const { name, email, password, phone_number, country } = data;
  if (
    !name ||
    !email ||
    !password ||
    (userType == "seller" && (!phone_number || !country))
  ) {
    throw new ValidationError("Missing required fields");
  }
  if (!emailRegex.test(email)) {
    throw new ValidationError("Invalid email format");
  }
};

export const checkOtpRestrictions = async (email: string) => {
  if (await redis.get(`otp_lock:${email}`)) {
    throw new ValidationError(
      "Account locked due to multiple failed attempts! Try again after 30 minutes",
    );
  }
  if (await redis.get(`otp_spam_lock:${email}`)) {
    throw new ValidationError(
      "Too many OTP requests! Please wait 1 hour before requesting again.",
    );
  }
  if (await redis.get(`otp_cooldown:${email}`)) {
    throw new ValidationError(
      "Please wait 1 minute before requesting a new OTP.",
    );
  }
};

export const trackOtpRequests = async (email: string) => {
  const otpRequestKey = `otp_request_count:${email}`;
  let otpRequests = parseInt((await redis.get(otpRequestKey)) || "0");

  if (otpRequests >= 2) {
    await redis.set(`otp_spam_lock:${email}`, "locked", "EX", 3600); // lock for 1 hour

    throw new ValidationError(
      "Too many OTP requests! Please wait 1 hour before requesting again.",
    );
  }

  await redis.set(otpRequestKey, (otpRequests + 1).toString(), "EX", 3600); // reset count after 1 hour
};

export const sendOtp = async (
  name: string,
  email: string,
  template: string,
) => {
  const otp = crypto.randomInt(1000, 9999).toString();
  await sendEmail(email, template, "Verify Your Email", { name, otp });
  await redis.set(`otp:${email}`, otp, "EX", 300);
  await redis.set(`otp_cooldown:${email}`, "true", "EX", 60);
};

export const verifyOtp = async (email: string, otp: string) => {
  const storedOtp = await redis.get(`otp:${email}`);
  if (!storedOtp) {
    throw new ValidationError("Invalid or expired OTP");
  }
  const failedAttemptsKey = `otp_failed_attempts:${email}`;
  const failedAttempts = parseInt((await redis.get(failedAttemptsKey)) || "0");

  if (storedOtp !== otp) {
    if (failedAttempts >= 2) {
      await redis.set(`otp_lock:${email}`, "locked", "EX", 1800); // lock for 30 minutes
      await redis.del(`otp:${email}`);
      throw new ValidationError(
        "Too many failed attempts! Account locked for 30 minutes.",
      );
    }
    await redis.set(
      failedAttemptsKey,
      (failedAttempts + 1).toString(),
      "EX",
      300,
    );
    throw new ValidationError(
      `Incorrect OTP, ${2 - failedAttempts} attempts left before account lock.`,
    );
  }
  await redis.del(`otp:${email}`, `otp_failed_attempts:${email}`);
  return true;
};

export const handleForgotPassword = async (
  req: Request,
  res: Response,
  userType: "user" | "seller",
) => {
  const { email } = req.body;
  if (!email) throw new ValidationError("Email is required");

  const user =
    userType === "user"
      ? await prisma.users.findUnique({ where: { email } })
      : await prisma.sellers.findUnique({ where: { email } });
  if (!user)
    throw new ValidationError(
      `No account found with ${userType} and ${email}!`,
    );

  // check otp restrictions
  await checkOtpRestrictions(email);
  await trackOtpRequests(email);

  // Generate OTP and send email
  await sendOtp(
    user.name,
    email,
    userType == "user"
      ? "forgot-password-user-mail"
      : "forgot-password-seller-mail",
  );
  res.status(200).json({
    message: "OTP sent to email for password reset. Please check your email.",
  });
};

const PASSWORD_RESET_TTL_SECONDS = 10 * 60;

const passwordResetKey = (token: string) =>
  `password-reset:${crypto.createHash("sha256").update(token).digest("hex")}`;

// After the OTP is verified, issue a single-use reset token. Only a hash of
// the token is stored, so a Redis dump cannot be replayed to reset passwords.
export const verifyForgetPasswordOtp = async (
  req: Request,
  res: Response,
  userType: "user" | "seller",
) => {
  const { email, otp } = req.body;
  if (!email || !otp) {
    throw new ValidationError("Email and OTP are required");
  }
  await verifyOtp(email, otp);

  const resetToken = crypto.randomBytes(32).toString("base64url");
  await redis.set(
    passwordResetKey(resetToken),
    JSON.stringify({ email, userType }),
    "EX",
    PASSWORD_RESET_TTL_SECONDS,
  );

  res.status(200).json({
    message: "OTP verified successfully. You can now reset your password.",
    resetToken,
  });
};

// Atomically consume a reset token. Returns the email it was issued for,
// or null if the token is unknown, expired, already used, or for another
// account type.
export const consumePasswordResetToken = async (
  token: unknown,
  userType: "user" | "seller",
): Promise<string | null> => {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return null;
  }
  const grant = await redis.getdel(passwordResetKey(token));
  if (!grant) return null;
  const parsed = JSON.parse(grant) as { email?: unknown; userType?: unknown };
  if (parsed.userType !== userType || typeof parsed.email !== "string") {
    return null;
  }
  return parsed.email;
};

// bcrypt only uses the first 72 bytes of its input, so longer passwords
// would be silently truncated.
export const validateNewPassword = (password: unknown): string => {
  if (
    typeof password !== "string" ||
    password.length < 8 ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    throw new ValidationError(
      "Password must be at least 8 characters and no more than 72 bytes",
    );
  }
  return password;
};
