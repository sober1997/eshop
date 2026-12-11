import crypto from 'crypto';
import type { Request, Response } from 'express';
import { RateLimitError, ValidationError } from '@packages/error-handler';
import redis from '@packages/libs/redis';
import { sendEmail } from './sendMail';

// --- One-time passcodes (email verification, password reset) -------------
//
// Limits per email address: one code per minute, at most 2 codes per hour,
// and 3 wrong guesses lock the address for 30 minutes. A 4-digit code with
// 3 guesses gives an attacker a 0.03% chance per lock period.

export const checkOtpRestrictions = async (email: string) => {
  const [locked, spamLocked, coolingDown] = await redis.mget(
    `otp_lock:${email}`,
    `otp_spam_lock:${email}`,
    `otp_cooldown:${email}`
  );
  if (locked) {
    throw new RateLimitError(
      'Too many failed attempts. Try again after 30 minutes'
    );
  }
  if (spamLocked) {
    throw new RateLimitError(
      'Too many code requests. Please wait 1 hour before requesting again'
    );
  }
  if (coolingDown) {
    throw new RateLimitError(
      'Please wait 1 minute before requesting a new code'
    );
  }
};

export const trackOtpRequests = async (email: string) => {
  const otpRequestKey = `otp_request_count:${email}`;
  const otpRequests = parseInt((await redis.get(otpRequestKey)) || '0');

  if (otpRequests >= 2) {
    await redis.set(`otp_spam_lock:${email}`, 'locked', 'EX', 3600);
    throw new RateLimitError(
      'Too many code requests. Please wait 1 hour before requesting again'
    );
  }

  await redis.set(otpRequestKey, (otpRequests + 1).toString(), 'EX', 3600);
};

export const sendOtp = async (
  name: string,
  email: string,
  template: string
) => {
  const otp = crypto.randomInt(1000, 10000).toString();
  await sendEmail(email, template, 'Verify Your Email', { name, otp });
  await redis.set(`otp:${email}`, otp, 'EX', 300);
  await redis.set(`otp_cooldown:${email}`, 'true', 'EX', 60);
};

export const verifyOtp = async (email: string, otp: string) => {
  const storedOtp = await redis.get(`otp:${email}`);
  if (!storedOtp) {
    throw new ValidationError('Invalid or expired code');
  }
  const failedAttemptsKey = `otp_failed_attempts:${email}`;
  const failedAttempts = parseInt((await redis.get(failedAttemptsKey)) || '0');

  if (storedOtp !== otp) {
    if (failedAttempts >= 2) {
      await redis.set(`otp_lock:${email}`, 'locked', 'EX', 1800);
      await redis.del(`otp:${email}`);
      throw new RateLimitError(
        'Too many failed attempts. Try again after 30 minutes'
      );
    }
    await redis.set(
      failedAttemptsKey,
      (failedAttempts + 1).toString(),
      'EX',
      300
    );
    throw new ValidationError(
      `Incorrect code, ${2 - failedAttempts} attempts left before lock`
    );
  }
  await redis.del(`otp:${email}`, failedAttemptsKey);
  return true;
};

// --- Password reset tokens ------------------------------------------------

const PASSWORD_RESET_TTL_SECONDS = 10 * 60;

const passwordResetKey = (token: string) =>
  `password-reset:${crypto.createHash('sha256').update(token).digest('hex')}`;

// After the OTP is verified, issue a single-use reset token. Only a hash of
// the token is stored, so a Redis dump cannot be replayed to reset passwords.
export const verifyForgetPasswordOtp = async (
  req: Request,
  res: Response,
  userType: 'user' | 'seller'
) => {
  const { email, otp } = req.body;
  if (!email || !otp) {
    throw new ValidationError('Email and code are required');
  }
  await verifyOtp(email, otp);

  const resetToken = crypto.randomBytes(32).toString('base64url');
  await redis.set(
    passwordResetKey(resetToken),
    JSON.stringify({ email, userType }),
    'EX',
    PASSWORD_RESET_TTL_SECONDS
  );

  res.status(200).json({ data: { resetToken } });
};

// Atomically consume a reset token. Returns the email it was issued for,
// or null if the token is unknown, expired, already used, or for another
// account type.
export const consumePasswordResetToken = async (
  token: unknown,
  userType: 'user' | 'seller'
): Promise<string | null> => {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return null;
  }
  const grant = await redis.getdel(passwordResetKey(token));
  if (!grant) return null;
  const parsed = JSON.parse(grant) as { email?: unknown; userType?: unknown };
  if (parsed.userType !== userType || typeof parsed.email !== 'string') {
    return null;
  }
  return parsed.email;
};

// bcrypt only uses the first 72 bytes of its input, so longer passwords
// would be silently truncated.
export const validateNewPassword = (password: unknown): string => {
  if (
    typeof password !== 'string' ||
    password.length < 8 ||
    Buffer.byteLength(password, 'utf8') > 72
  ) {
    throw new ValidationError(
      'Password must be at least 8 characters and no more than 72 bytes'
    );
  }
  return password;
};
