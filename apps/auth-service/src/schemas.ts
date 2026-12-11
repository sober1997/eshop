import { z } from 'zod';

// Request bodies for the auth API. validate() strips unknown fields, so a
// client cannot, for example, register with { role: 'admin' }.

const email = z.string().trim().pipe(z.email().max(254));
const name = z.string().trim().min(1).max(100);
const otp = z.string().regex(/^\d{4}$/, 'Code must be 4 digits');
// bcrypt reads only the first 72 bytes, so longer input would be truncated.
export const newPassword = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, {
    message: 'Password must be at most 72 bytes',
  });
const resetToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid token');

export const registerUserBody = z.object({
  name,
  email,
  password: newPassword,
});
export const verifyUserBody = registerUserBody.extend({ otp });

export const registerSellerBody = registerUserBody.extend({
  phone_number: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{6,20}$/, 'Invalid phone number'),
  country: z.string().trim().min(2).max(60),
});
export const verifySellerBody = registerSellerBody.extend({ otp });

export const loginBody = z.object({
  email,
  // Only presence is checked: rules for new passwords may differ from the
  // rules that applied when an existing password was set.
  password: z.string().min(1).max(200),
});

export const googleLoginBody = z.object({ credential: z.string().min(1) });

export const emailBody = z.object({ email });
export const verifyOtpBody = z.object({ email, otp });
export const resetPasswordBody = z.object({ resetToken, newPassword });

export const createShopBody = z.object({
  name: z.string().trim().min(1).max(100),
  bio: z.string().trim().min(1).max(1000),
  address: z.string().trim().min(1).max(300),
  opening_hours: z.string().trim().min(1).max(200),
  website: z
    .url()
    .optional()
    .or(z.literal('').transform(() => undefined)),
  category: z.string().trim().min(1).max(100),
});
