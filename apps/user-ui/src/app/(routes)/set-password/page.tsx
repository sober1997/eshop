'use client';

import { useMutation } from '@tanstack/react-query';
import axios from 'axios';
import { Eye, EyeOff } from 'lucide-react';
import Link from 'next/link';
import React, { useEffect, useState } from 'react';
import { getApiErrorMessage } from "apps/user-ui/src/utils/api-error";

type Step = 'email' | 'otp' | 'password' | 'complete';

const apiErrorMessage = (error: unknown) => {
  if (axios.isAxiosError<{ message?: string }>(error)) {
    return (
      getApiErrorMessage(error) || 'Something went wrong. Please try again.'
    );
  }
  return error instanceof Error
    ? error.message
    : 'Something went wrong. Please try again.';
};

const SetPassword = () => {
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resendSeconds, setResendSeconds] = useState(0);

  useEffect(() => {
    if (step !== 'otp' || resendSeconds === 0) return;
    const timeout = window.setTimeout(
      () => setResendSeconds((seconds) => seconds - 1),
      1000
    );
    return () => window.clearTimeout(timeout);
  }, [resendSeconds, step]);

  const requestOtpMutation = useMutation({
    mutationFn: async (accountEmail: string) => {
      const response = await axios.post(
        `${process.env.NEXT_PUBLIC_SERVER_URI}/api/v1/auth/password-setup/request`,
        { email: accountEmail }
      );
      return response.data;
    },
    onSuccess: () => {
      setServerError(null);
      setOtp('');
      setNotice(
        'If this email belongs to a Google account without a password, a code has been sent. Check your inbox and spam folder.'
      );
      setStep('otp');
      setResendSeconds(60);
    },
    onError: (error) => {
      setServerError(apiErrorMessage(error));
    },
  });

  const verifyOtpMutation = useMutation({
    mutationFn: async () => {
      const response = await axios.post(
        `${process.env.NEXT_PUBLIC_SERVER_URI}/api/v1/auth/password-setup/verify-otp`,
        { email, otp }
      );
      return response.data.data as { resetToken: string };
    },
    onSuccess: (data) => {
      setServerError(null);
      setNotice(null);
      setResetToken(data.resetToken);
      setStep('password');
    },
    onError: (error) => {
      setServerError(apiErrorMessage(error));
    },
  });

  const setPasswordMutation = useMutation({
    mutationFn: async () => {
      if (!resetToken) {
        throw new Error('Password setup verification is missing.');
      }
      const response = await axios.post(
        `${process.env.NEXT_PUBLIC_SERVER_URI}/api/v1/auth/password-setup`,
        { resetToken, newPassword: password }
      );
      return response.data;
    },
    onSuccess: () => {
      setServerError(null);
      setStep('complete');
    },
    onError: (error) => {
      setServerError(apiErrorMessage(error));
    },
  });

  const handleEmailSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setServerError(null);
    setNotice(null);
    requestOtpMutation.mutate(email.trim());
  };

  const handleOtpSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!/^\d{4}$/.test(otp)) {
      setServerError('Enter the 4-digit code from your email.');
      return;
    }
    setServerError(null);
    verifyOtpMutation.mutate();
  };

  const handlePasswordSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (password.length < 8) {
      setServerError('Password must be at least 8 characters.');
      return;
    }
    if (new TextEncoder().encode(password).length > 72) {
      setServerError('Password must be no more than 72 bytes.');
      return;
    }
    if (password !== confirmPassword) {
      setServerError('Passwords do not match.');
      return;
    }
    setServerError(null);
    setPasswordMutation.mutate();
  };

  const goBackToEmail = () => {
    setStep('email');
    setOtp('');
    setNotice(null);
    setServerError(null);
    setResendSeconds(0);
  };

  return (
    <main className="min-h-[85vh] w-full bg-[#f1f1f1] px-4 py-10">
      <h1 className="text-center text-4xl font-semibold text-black">
        Set a password
      </h1>
      <p className="py-3 text-center text-lg font-medium text-[#00000099]">
        Verify your email to add password sign-in to your Google account.
      </p>

      <div className="flex w-full justify-center">
        <section className="w-full max-w-[480px] rounded-lg bg-white p-8 shadow">
          {step === 'email' && (
            <>
              <h2 className="mb-2 text-center text-2xl font-semibold">
                Set up email sign-in
              </h2>
              <p className="mb-5 text-center text-sm text-slate-600">
                We’ll send a verification code to the email on your
                Google-linked Eshop account.
              </p>
              <form onSubmit={handleEmailSubmit}>
                <label
                  htmlFor="account-email"
                  className="mb-1 block text-sm font-medium text-slate-700"
                >
                  Email address
                </label>
                <input
                  id="account-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="min-h-11 w-full rounded border border-slate-300 px-3 text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
                />
                <button
                  type="submit"
                  disabled={requestOtpMutation.isPending}
                  className="mt-4 min-h-11 w-full rounded-lg bg-black px-4 text-lg text-white transition hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-wait disabled:opacity-60"
                >
                  {requestOtpMutation.isPending
                    ? 'Sending code...'
                    : 'Send verification code'}
                </button>
              </form>
            </>
          )}

          {step === 'otp' && (
            <>
              <h2 className="mb-2 text-center text-2xl font-semibold">
                Verify your email
              </h2>
              <p className="mb-5 text-center text-sm text-slate-600">
                Enter the 4-digit code sent to <strong>{email}</strong>.
              </p>
              <form onSubmit={handleOtpSubmit}>
                <label
                  htmlFor="email-code"
                  className="mb-1 block text-sm font-medium text-slate-700"
                >
                  Verification code
                </label>
                <input
                  id="email-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{4}"
                  maxLength={4}
                  required
                  value={otp}
                  onChange={(event) =>
                    setOtp(event.target.value.replace(/\D/g, '').slice(0, 4))
                  }
                  className="min-h-11 w-full rounded border border-slate-300 px-3 text-center tracking-[0.4em] text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
                />
                <button
                  type="submit"
                  disabled={verifyOtpMutation.isPending}
                  className="mt-4 min-h-11 w-full rounded-lg bg-black px-4 text-lg text-white transition hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-wait disabled:opacity-60"
                >
                  {verifyOtpMutation.isPending ? 'Verifying...' : 'Verify code'}
                </button>
              </form>
              <button
                type="button"
                onClick={goBackToEmail}
                className="mt-4 min-h-11 w-full text-sm font-medium text-blue-700 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                Use a different email
              </button>
              <p className="mt-3 text-center text-sm text-slate-600">
                {resendSeconds > 0 ? (
                  `Resend code in ${resendSeconds}s`
                ) : (
                  <button
                    type="button"
                    disabled={requestOtpMutation.isPending}
                    onClick={() => {
                      setServerError(null);
                      requestOtpMutation.mutate(email);
                    }}
                    className="min-h-11 px-3 font-medium text-blue-700 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-60"
                  >
                    {requestOtpMutation.isPending
                      ? 'Sending code...'
                      : 'Resend code'}
                  </button>
                )}
              </p>
            </>
          )}

          {step === 'password' && (
            <>
              <h2 className="mb-2 text-center text-2xl font-semibold">
                Create your password
              </h2>
              <p className="mb-5 text-center text-sm text-slate-600">
                Your password will be securely hashed before it is saved.
              </p>
              <form onSubmit={handlePasswordSubmit}>
                <label
                  htmlFor="new-password"
                  className="mb-1 block text-sm font-medium text-slate-700"
                >
                  New password
                </label>
                <div className="relative">
                  <input
                    id="new-password"
                    type={passwordVisible ? 'text' : 'password'}
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={72}
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className="min-h-11 w-full rounded border border-slate-300 px-3 pr-12 text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
                  />
                  <button
                    type="button"
                    onClick={() => setPasswordVisible((visible) => !visible)}
                    aria-label={
                      passwordVisible ? 'Hide password' : 'Show password'
                    }
                    className="absolute inset-y-0 right-2 flex min-h-11 min-w-11 items-center justify-center rounded text-slate-500 hover:text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    {passwordVisible ? (
                      <EyeOff size={18} aria-hidden="true" />
                    ) : (
                      <Eye size={18} aria-hidden="true" />
                    )}
                  </button>
                </div>
                <p className="mb-4 mt-1 text-xs text-slate-500">
                  Use at least 8 characters.
                </p>
                <label
                  htmlFor="confirm-password"
                  className="mb-1 block text-sm font-medium text-slate-700"
                >
                  Confirm password
                </label>
                <input
                  id="confirm-password"
                  type={passwordVisible ? 'text' : 'password'}
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={72}
                  required
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  className="min-h-11 w-full rounded border border-slate-300 px-3 text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
                />
                <button
                  type="submit"
                  disabled={setPasswordMutation.isPending}
                  className="mt-4 min-h-11 w-full rounded-lg bg-black px-4 text-lg text-white transition hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-wait disabled:opacity-60"
                >
                  {setPasswordMutation.isPending
                    ? 'Saving password...'
                    : 'Set password'}
                </button>
              </form>
            </>
          )}

          {step === 'complete' && (
            <div className="text-center">
              <h2 className="mb-2 text-2xl font-semibold">
                Password set successfully
              </h2>
              <p className="mb-5 text-sm text-slate-600">
                You can now sign in with your email and new password, or
                continue using Google.
              </p>
              <Link
                href="/login"
                className="inline-flex min-h-11 items-center justify-center rounded-lg bg-black px-5 text-white transition hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                Go to login
              </Link>
            </div>
          )}

          {notice && (
            <p className="mt-4 text-sm text-slate-600" role="status">
              {notice}
            </p>
          )}
          {serverError && (
            <p className="mt-4 text-sm text-red-600" role="alert">
              {serverError}
            </p>
          )}
          {step !== 'complete' && (
            <p className="mt-5 text-center text-sm text-slate-600">
              Remembered your password?{' '}
              <Link
                href="/login"
                className="font-medium text-blue-700 underline"
              >
                Sign in
              </Link>
            </p>
          )}
        </section>
      </div>
    </main>
  );
};

export default SetPassword;
