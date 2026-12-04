import { NextFunction, Request, Response } from 'express';
import { usersService } from '@modules/users/services/user.service';
import { verificationService } from '@modules/auth/services/verification.service';
import { assertVerificationCode } from '@modules/auth/services/verification-challenge.service';

class VerificationController {

    async sendVerificationCode (req: Request, res: Response, next: NextFunction): Promise<any> {
        try {
            const { email } = req.body;
            if (!email) {
                throw Object.assign(new Error('Email is required'), { status: 400 });
            }
            const identifier = String(email).trim();
            const emailCheck: any = await usersService.getAllUsers({
                $or: [{ username: identifier }, { email: identifier.toLowerCase() }],
                user_status: 'active'
            });
            if(emailCheck.length === 0) {
                throw Object.assign(new Error('Email not found'), { status: 404 });
            }
            const match = { email: emailCheck[0].email, firstName: emailCheck[0].firstName, lastName: emailCheck[0].lastName };
            const data = await verificationService.sendVerificationEmailCode(match);
            if (!data) {
                throw Object.assign(new Error('Failed to send verification email'), { status: 500 });
            }
            res.status(200).json({ status: true, message: "Verification email sent successfully" });
        } catch (error) {
            next(error);
        }
    };
    
    async userOTPVerification (req: Request, res: Response, next: NextFunction): Promise<any> {
        try {
            const { email, verificationCode } = req.body ?? {};
            assertVerificationCode(verificationCode);
            if (typeof email !== 'string' || !email.trim()) {
                throw Object.assign(new Error('Email or username is required.'), { status: 400 });
            }
            const identifier = String(email).trim();
            const emailCheck: any = await usersService.getAllUsers({
                $or: [{ username: identifier }, { email: identifier.toLowerCase() }],
                user_status: 'active'
            });
            if (emailCheck.length === 0) {
                throw Object.assign(new Error('Email not found'), { status: 404 });
            }
            const match: any = { email: emailCheck[0].email };
            match.code = verificationCode;
            const data = await verificationService.verifyUserOTP(match);
            if (!data) {
                throw Object.assign(new Error('Invalid or expired verification code'), { status: 400 });
            }
            const user = await usersService.userVerified(String(emailCheck[0]._id));
            if (!user) {
                throw Object.assign(new Error('Failed to verify user'), { status: 500 });
            }
            res.status(200).json({ status: true, message: "User verified successfully" });
        } catch (error) {
            next(error);
        }
    };
}

export const verificationController = new VerificationController();
