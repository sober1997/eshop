import { createHash } from 'node:crypto';

// In-memory stand-in for the ioredis commands the helpers use.
const store = new Map<string, string>();
jest.mock('@packages/libs/redis', () => ({
  __esModule: true,
  default: {
    get: jest.fn(async (key: string) => store.get(key) ?? null),
    set: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
      return 'OK';
    }),
    del: jest.fn(async (...keys: string[]) => {
      keys.forEach((key) => store.delete(key));
      return keys.length;
    }),
    getdel: jest.fn(async (key: string) => {
      const value = store.get(key) ?? null;
      store.delete(key);
      return value;
    }),
  },
}));
jest.mock('@packages/libs/prisma', () => ({ __esModule: true, default: {} }));
jest.mock('./sendMail', () => ({ sendEmail: jest.fn() }));

import {
  consumePasswordResetToken,
  validateNewPassword,
  verifyForgetPasswordOtp,
} from './auth.helper';

const email = 'alice@example.com';

// Runs the OTP-verification step and returns the reset token it issues.
const issueResetToken = async (userType: 'user' | 'seller') => {
  store.set(`otp:${email}`, '1234');
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await verifyForgetPasswordOtp(
    { body: { email, otp: '1234' } } as any,
    res as any,
    userType
  );
  return res.json.mock.calls[0][0].data.resetToken as string;
};

describe('password reset tokens', () => {
  beforeEach(() => store.clear());

  it('issues a token only after the OTP is verified', async () => {
    store.set(`otp:${email}`, '1234');
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

    await expect(
      verifyForgetPasswordOtp(
        { body: { email, otp: '9999' } } as any,
        res as any,
        'user'
      )
    ).rejects.toThrow(/Incorrect code/);
    expect(res.json).not.toHaveBeenCalled();
  });

  it('stores only a hash of the token', async () => {
    const token = await issueResetToken('user');

    const hash = createHash('sha256').update(token).digest('hex');
    expect(store.has(`password-reset:${hash}`)).toBe(true);
    expect([...store.keys()].some((key) => key.includes(token))).toBe(false);
  });

  it('can be used exactly once', async () => {
    const token = await issueResetToken('user');

    await expect(consumePasswordResetToken(token, 'user')).resolves.toBe(email);
    await expect(consumePasswordResetToken(token, 'user')).resolves.toBeNull();
  });

  it('cannot reset a different account type', async () => {
    const token = await issueResetToken('seller');

    await expect(consumePasswordResetToken(token, 'user')).resolves.toBeNull();
  });

  it.each([undefined, '', 'short', 'x'.repeat(43) + '!', { token: 'x' }])(
    'rejects a malformed token: %p',
    async (token) => {
      await expect(
        consumePasswordResetToken(token, 'user')
      ).resolves.toBeNull();
    }
  );
});

describe('validateNewPassword', () => {
  it('accepts 8 to 72 bytes', () => {
    expect(validateNewPassword('correct horse')).toBe('correct horse');
  });

  it.each([
    ['too short', 'short'],
    ['over bcrypt 72-byte limit', 'é'.repeat(37)],
    ['not a string', 12345678],
  ])('rejects a password that is %s', (_label, password) => {
    expect(() => validateNewPassword(password)).toThrow(/at least 8/);
  });
});
