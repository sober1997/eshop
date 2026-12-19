import { createHash, randomBytes } from 'crypto';
import bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';
import { OAuth2Client } from 'google-auth-library';
import {
  AuthError,
  ConflictError,
  UnauthorizedError,
} from '@packages/error-handler';
import prisma from '@packages/libs/prisma';
import redis from '@packages/libs/redis';
import { asyncHandler } from '@packages/utils/async-handler';
import {
  checkOtpRestrictions,
  consumePasswordResetToken,
  sendOtp,
  trackOtpRequests,
  verifyForgetPasswordOtp,
  verifyOtp,
} from '../utils/auth.helper';
import {
  assertLoginAllowed,
  recordLoginFailure,
  recordLoginSuccess,
} from '../services/login-guard';
import {
  endSession,
  rotateSession,
  sessions,
  startSession,
} from '../services/session.service';

const BCRYPT_ROUNDS = 10;
const googleClient = new OAuth2Client();
const GOOGLE_PASSWORD_SETUP_TTL_SECONDS = 10 * 60;

// Compared against when the email is unknown, so a login for a missing
// account takes as long as one with a wrong password and response timing
// does not reveal which emails are registered.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('timing-equalizer', BCRYPT_ROUNDS);

type UserRecord = {
  id: string;
  name: string;
  email: string;
  role: 'customer' | 'admin';
  createdAt: Date | string;
};

export const toPublicUser = (user: UserRecord) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  role: user.role,
  createdAt: user.createdAt,
});

// --- Registration -----------------------------------------------------------

// POST /auth/users/register: emails a verification code.
export const registerUser = asyncHandler(async (req, res) => {
  const { name, email } = req.body;
  if (
    await prisma.users.findUnique({ where: { email }, select: { id: true } })
  ) {
    throw new ConflictError('An account with this email already exists');
  }

  await checkOtpRestrictions(email);
  await trackOtpRequests(email);
  await sendOtp(name, email, 'user-activation-mail');

  res.status(202).json({
    data: { message: 'Verification code sent. Please check your email.' },
  });
});

// POST /auth/users/register/verify: creates the account and signs it in.
export const verifyUser = asyncHandler(async (req, res) => {
  const { name, email, password, otp } = req.body;
  if (
    await prisma.users.findUnique({ where: { email }, select: { id: true } })
  ) {
    throw new ConflictError('An account with this email already exists');
  }

  await verifyOtp(email, otp);
  const user = await prisma.users.create({
    data: { name, email, password: await bcrypt.hash(password, BCRYPT_ROUNDS) },
  });

  await startSession(res, { id: user.id, role: user.role });
  res.status(201).json({ data: { user: toPublicUser(user) } });
});

// --- Login and sessions -----------------------------------------------------

// POST /auth/users/login (customers and admins).
export const loginUser = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  await assertLoginAllowed(req.ip ?? 'unknown', email);

  const user = await prisma.users.findUnique({ where: { email } });
  const passwordOk = await bcrypt.compare(
    password,
    user?.password ?? DUMMY_PASSWORD_HASH
  );

  // One message for every failure, so it cannot be used to discover which
  // emails are registered. Google-only accounts have no password, so they
  // fail here too.
  if (!user || !user.password || !passwordOk) {
    await recordLoginFailure(email);
    throw new UnauthorizedError('Invalid email or password');
  }

  await recordLoginSuccess(email);
  await startSession(res, { id: user.id, role: user.role });
  res.json({ data: { user: toPublicUser(user) } });
});

// POST /auth/google: sign in (or sign up) with a Google ID token.
export const loginWithGoogle = asyncHandler(async (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) throw new AuthError('Google sign-in is not configured');

  let payload;
  try {
    const ticket = await googleClient.verifyIdToken({
      idToken: req.body.credential,
      audience: clientId,
    });
    payload = ticket.getPayload();
  } catch (error) {
    // A network failure reaching Google is not the user's fault.
    if (error instanceof Error && error.name === 'GaxiosError') throw error;
    throw new UnauthorizedError('Invalid Google credential');
  }

  if (!payload?.sub || !payload.email || payload.email_verified !== true) {
    throw new UnauthorizedError('Google account email must be verified');
  }

  let user = await prisma.users.findUnique({
    where: { googleId: payload.sub },
  });

  if (!user) {
    const existingEmailUser = await prisma.users.findUnique({
      where: { email: payload.email },
    });

    if (existingEmailUser?.googleId) {
      throw new ConflictError('This email is linked to another Google account');
    }

    if (existingEmailUser) {
      // Link automatically only when Google is authoritative for the
      // address (gmail.com or the account's own Workspace domain). For any
      // other domain, Google verifying the address once does not prove the
      // person still controls it.
      const emailDomain = payload.email.split('@')[1]?.toLowerCase();
      const isGoogleAuthoritativeEmail =
        emailDomain === 'gmail.com' ||
        (typeof payload.hd === 'string' &&
          payload.hd.toLowerCase() === emailDomain);

      if (!isGoogleAuthoritativeEmail) {
        throw new ConflictError(
          'Sign in with your existing password before linking this Google account'
        );
      }

      user = await prisma.users.update({
        where: { id: existingEmailUser.id },
        data: { googleId: payload.sub },
      });
      await sessions.invalidateAccount(user.role, user.id);
    } else {
      user = await prisma.users.create({
        data: {
          name: payload.name?.trim() || payload.email.split('@')[0],
          email: payload.email,
          googleId: payload.sub,
        },
      });
    }
  }

  await startSession(res, { id: user.id, role: user.role });
  res.json({ data: { user: toPublicUser(user) } });
});

// POST /auth/refresh: rotates the refresh token, issues a new access token.
export const refresh = asyncHandler(async (req, res) => {
  await rotateSession(req, res);
  res.status(204).end();
});

// POST /auth/logout
export const logout = asyncHandler(async (req, res) => {
  await endSession(req, res);
  res.status(204).end();
});

// GET /users/me
export const getCurrentUser = (req: Request, res: Response) => {
  res.json({ data: toPublicUser((req as any).user) });
};

// --- Forgotten password -----------------------------------------------------

const RESET_REQUESTED_MESSAGE =
  'If an account exists for this email, a verification code has been sent.';

// POST /auth/password/forgot. Answers the same way whether or not the
// account exists, so it cannot be used to discover registered emails.
export const forgotPassword = asyncHandler(async (req, res) => {
  const { email } = req.body;
  const user = await prisma.users.findUnique({
    where: { email },
    select: { name: true, password: true },
  });

  if (user?.password) {
    await checkOtpRestrictions(email);
    await trackOtpRequests(email);
    await sendOtp(user.name, email, 'forgot-password-user-mail');
  }

  res.status(202).json({ data: { message: RESET_REQUESTED_MESSAGE } });
});

// POST /auth/password/verify-otp: returns a single-use reset token.
export const verifyForgotPasswordOtp = asyncHandler(async (req, res) => {
  await verifyForgetPasswordOtp(req, res, 'user');
});

// POST /auth/password/reset. Requires the token from verify-otp, and signs
// the account out everywhere: whoever knew the old password loses access.
export const resetPassword = asyncHandler(async (req, res) => {
  const { resetToken, newPassword } = req.body;

  const email = await consumePasswordResetToken(resetToken, 'user');
  if (!email) {
    throw new UnauthorizedError(
      'Password reset verification expired. Please start again'
    );
  }

  const user = await prisma.users.findUnique({ where: { email } });
  if (!user)
    throw new UnauthorizedError('Password reset verification is invalid');

  if (user.password && (await bcrypt.compare(newPassword, user.password))) {
    throw new ConflictError(
      'New password cannot be the same as the old password'
    );
  }

  await prisma.users.update({
    where: { id: user.id },
    data: { password: await bcrypt.hash(newPassword, BCRYPT_ROUNDS) },
  });
  await sessions.revokeAllSessions(user.id);
  res.status(204).end();
});

// --- Password setup for Google-only accounts ------------------------------

const googlePasswordSetupKey = (token: string) =>
  `google-password-setup:${createHash('sha256').update(token).digest('hex')}`;

// POST /auth/password-setup/request
export const requestPasswordSetup = asyncHandler(async (req, res) => {
  const { email } = req.body;
  const user = await prisma.users.findUnique({ where: { email } });
  if (user && !user.password) {
    await checkOtpRestrictions(email);
    await trackOtpRequests(email);
    await sendOtp(user.name, email, 'forgot-password-user-mail');
  }

  res.status(202).json({
    data: {
      message:
        'If this email belongs to a Google account without a password, a verification code has been sent.',
    },
  });
});

// POST /auth/password-setup/verify-otp
export const verifyPasswordSetupOtp = asyncHandler(async (req, res) => {
  const { email, otp } = req.body;
  const user = await prisma.users.findUnique({ where: { email } });
  if (!user || user.password) {
    throw new UnauthorizedError('Invalid or expired verification code');
  }

  await verifyOtp(email, otp);
  const resetToken = randomBytes(32).toString('base64url');
  await redis.set(
    googlePasswordSetupKey(resetToken),
    JSON.stringify({ userId: user.id }),
    'EX',
    GOOGLE_PASSWORD_SETUP_TTL_SECONDS
  );

  res.json({ data: { resetToken } });
});

// POST /auth/password-setup
export const setPassword = asyncHandler(async (req, res) => {
  const { resetToken, newPassword } = req.body;

  const setupGrant = await redis.getdel(googlePasswordSetupKey(resetToken));
  if (!setupGrant) {
    throw new UnauthorizedError(
      'Password setup verification expired. Please start again'
    );
  }
  const grant = JSON.parse(setupGrant) as { userId?: unknown };
  if (typeof grant.userId !== 'string') {
    throw new UnauthorizedError('Invalid password setup verification');
  }

  // Conditional update: only sets a password if none exists, so this
  // endpoint can never overwrite an existing password.
  const result = await prisma.users.updateMany({
    where: {
      id: grant.userId,
      OR: [{ password: null }, { password: { isSet: false } }],
    },
    data: { password: await bcrypt.hash(newPassword, BCRYPT_ROUNDS) },
  });
  if (result.count !== 1) {
    throw new ConflictError(
      'This account already has a password or no longer exists'
    );
  }

  res.status(204).end();
});
