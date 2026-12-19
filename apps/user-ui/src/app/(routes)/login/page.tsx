"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import GoogleButton from "apps/user-ui/src/shared/components/google-button";
import axios, { AxiosError } from "axios";
import { Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { useState } from "react";
import { useForm } from "react-hook-form";
import { getApiErrorMessage } from "apps/user-ui/src/utils/api-error";

type FormData = {
  email: string;
  password: string;
};

const Login = () => {
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [rememberMe, setRememberMe] = useState(false);
  const router = useRouter();
  const queryClient = useQueryClient();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormData>();

  const loginMutation = useMutation({
    mutationFn: async (data: FormData) => {
      const response = await axios.post(
        `${process.env.NEXT_PUBLIC_SERVER_URI}/api/v1/auth/users/login`,
        data,
        { withCredentials: true },
      );
      return response.data.data;
    },
    onSuccess: (data) => {
      setServerError(null);
      queryClient.setQueryData(["user"], data.user);
      router.replace("/");
    },
    onError: (error: AxiosError) => {
      const errorMessage =
        getApiErrorMessage(error) ||
        "Invalid credentials!";
      setServerError(errorMessage);
    },
  });

  const googleLoginMutation = useMutation({
    mutationFn: async (credential: string) => {
      const response = await axios.post(
        `${process.env.NEXT_PUBLIC_SERVER_URI}/api/v1/auth/google`,
        { credential },
        { withCredentials: true },
      );
      return response.data.data;
    },
    onSuccess: (data) => {
      setServerError(null);
      queryClient.setQueryData(["user"], data.user);
      router.replace("/");
    },
    onError: (error: AxiosError) => {
      const errorMessage =
        getApiErrorMessage(error) ||
        "Unable to sign in with Google.";
      setServerError(errorMessage);
    },
  });

  const onSubmit = (data: FormData) => {
    loginMutation.mutate(data);
  };
  return (
    <div className="w-full py-10 min-h-[85vh] bg-[#f1f1f1]">
      <h1 className="text-4xl font-Poppins font-semibold text-black text-center">
        {" "}
        Login
      </h1>
      <p className="text-center text-lg font-medium py-3 text-[#00000099]">
        Home, Login
      </p>
      <div className="w-full flex justify-center">
        <div className="md:w-[480px] p-8 bg-white shadow rounded-lg">
          <h3 className="text-3xl font-semibold text-center mb-2">
            Login to Eshop
          </h3>
          <p className="text-center text-gray-500 mb-4">
            Don't have an account?{" "}
            <Link href={"/signup"} className="text-blue-500">
              Sign up
            </Link>
          </p>
          <GoogleButton
            text="signin_with"
            disabled={googleLoginMutation.isPending || loginMutation.isPending}
            onCredential={(credential) => googleLoginMutation.mutate(credential)}
          />
          <div className="flex items-center my-5 text-gray-400 text-sm">
            <div className="flex-1 border-t border-gray-300" />
            <span className="px-3"> or Sign in with Email</span>
            <div className="flex-1 border-t border-gray-300" />
          </div>

          <form onSubmit={handleSubmit(onSubmit)}>
            <label className="block text-gray-700 mb-1">Email</label>
            <input
              type="email"
              placeholder="soberyxliu@gmail.com"
              className="w-full p-2 border border-gray-300 focus:ring-2 focus:ring-blue-200 focus:outline-none !rounded mb-1"
              {...register("email", {
                required: "Email is required",
                pattern: {
                  value: /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,4}$/,
                  message: "Invalid Email Address",
                },
              })}
            />
            {errors.email && (
              <p className="text-red-500 text-sm">
                {String(errors.email.message)}
              </p>
            )}
            <label className="block text-gray-700 mb-1">Password</label>
            <div className="relative mb-1">
              <input
                type={passwordVisible ? "text" : "password"}
                placeholder="Min. 6 characters"
                className="w-full p-2 pr-10 border border-gray-300 focus:ring-2 focus:ring-blue-200 focus:outline-none !rounded mb-1"
                {...register("password", {
                  required: "Password is required",
                  minLength: {
                    value: 6,
                    message: "Password must be at least 6 characters",
                  },
                })}
              />

              <button
                type="button"
                onClick={() => setPasswordVisible(!passwordVisible)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                aria-label={passwordVisible ? "Hide password" : "Show password"}
              >
                {passwordVisible ? <Eye /> : <EyeOff />}
              </button>
            </div>
            {errors.password && (
              <p className="text-red-500 text-sm">
                {String(errors.password.message)}
              </p>
            )}
            <div className="flex justify-between items-center my-4">
              <label className="flex items-center text-gray-600">
                <input
                  type="checkbox"
                  className="mr-2"
                  checked={rememberMe}
                  onChange={() => setRememberMe(!rememberMe)}
                />
                Remember me
              </label>
              <Link href={"/forgot-password"} className="text-blue-500 text-sm">
                Forgot Password?
              </Link>
            </div>
            <p className="mb-4 text-right text-sm">
              <Link href="/set-password" className="text-blue-600 underline">
                Set a password for a Google account
              </Link>
            </p>
            <button
              type="submit"
              disabled={loginMutation.isPending || googleLoginMutation.isPending}
              className="w-full text-lg cursor-pointer bg-black text-white py-2 rounded-lg"
            >
              {loginMutation.isPending || googleLoginMutation.isPending
                ? "Logging in..."
                : "Login"}
            </button>
            {serverError && (
              <p className="text-red-500 text-sm mt-2">{serverError}</p>
            )}
          </form>
        </div>
      </div>
    </div>
  );
};

export default Login;
