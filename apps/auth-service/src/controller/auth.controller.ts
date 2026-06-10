// Register a new user
import { NextFunction, Request, Response } from "express";
import { validationRegistrationData, checkOtpRestrictions,trackOtpRequests, sendOtp, verifyOtp, handleForgotPassword, verifyForgetPasswordOtp} from "../utils/auth.helper";
import prisma from "@packages/libs/prisma";
import { AuthError, ValidationError } from "@packages/error-hanlder";
import bcrypy from "bcryptjs";
import jwt from "jsonwebtoken";
import { setCookie } from "../utils/cookies/setCookie";

export const userRegistration = async (req: Request, res: Response, next: NextFunction) => {
try {        validationRegistrationData(req.body, "user");
        const {name, email} = req.body;
        const existingUser = await prisma.users.findUnique({
            where: { email }
        });
        if (existingUser) {
            return next(new ValidationError("User already exists with this email"));
        }

        await checkOtpRestrictions(email, next);
        await trackOtpRequests(email,next);
        await sendOtp(name, email, "user-activation-mail");

        res.status(200).json({
            message: "OTP sent to email for verification. Please verify your account."
        })
    } catch (error) {
        return next(error);
    }
};

// Verify user with otp

export const verifyUser = async(req: Request, res: Response, next: NextFunction) => {
    try {
        const {email, otp, password, name} = req.body;
        if(!email || !otp || !password || !name) {
            return next(new ValidationError("All fields are required"));
        }
        const existingUser = await prisma.users.findUnique({ where: { email } });
        if (existingUser) {
            return next(new ValidationError("User already exists with this email")) ;
        }

        await verifyOtp(email, otp, next);
        const hashedPassword = await bcrypy.hash(password, 10);

        const user = await prisma.users.create({
            data: { name, email, password: hashedPassword }
        });
        res.status(201).json({
            success: true,
            message: "User registered successfully",
            user: { id: user.id, name: user.name, email: user.email }
        });
    } catch (error) {
        return next(error);
    }
};

// Login user
export const loginUser = async(req: Request, res: Response, next: NextFunction) => {
    try {
        const {email, password} = req.body;
        if(!email || !password) {
            return next(new AuthError("Email and password are required"));
        }
        const existingUser = await prisma.users.findUnique({ where: { email } });
        if (!existingUser) {
            return next(new AuthError("User does not exist with this email"));
        }
        const isPasswordValid = await bcrypy.compare(password, existingUser.password!);
        if(!isPasswordValid) {
            return next(new AuthError("Invalid email or password"));
        }
        // Generate access and refresh token
        const accessToken = jwt.sign({ userId: existingUser.id, role: "user"}, process.env.ACCESS_TOKEN_SECRET as string, { expiresIn: "15m" });
        const refreshToken = jwt.sign({ userId: existingUser.id, role: "user"}, process.env.REFRESH_TOKEN_SECRET as string, { expiresIn: "7d" });

        // store the refresh and access token in an http only secure cookie
        setCookie(res, "accessToken", accessToken);
        setCookie(res, "refreshToken", refreshToken);
        res.status(200).json({
            success: true,
            message: "Login successful",
            user: {id: existingUser.id, name: existingUser.name, email: existingUser.email}
        });

    } catch (error) {
        return next(error);
    }
};

// user forget password
export const userForgotPassword = async(req: Request, res: Response, next: NextFunction) => {
    await handleForgotPassword(req, res, next, "user");
};

// Verify forget password otp
export const verifyForgotPassword = async(req: Request, res: Response, next: NextFunction) => {
    await verifyForgetPasswordOtp(req, res, next);
};

// Reset user password
export const resetUserPassword = async(req: Request, res: Response, next: NextFunction) => {
    try {
        const { email, newPassword } = req.body;
        if (!email || !newPassword) {
            return next(new ValidationError("Email and new password are required"));
        }

        const user = await prisma.users.findUnique({ where: { email } }); 
        if(!user) {
            return next(new ValidationError(`No account found with user and ${email}!`));
        }

        // compare new password with old password
        const isSamePassword = await bcrypy.compare(newPassword, user.password!);
        if (isSamePassword) return new ValidationError("New password cannot be the same as the old password");

        // hash the new password and update in database
        const hashedPassword = await bcrypy.hash(newPassword, 10);
        await prisma.users.update({
            where: { email },
            data: { password: hashedPassword }
        });
        res.status(200).json({
            success: true,
            message: "Password reset successfully"
        });
    } catch (error) {
        return next(error);
    }
};

