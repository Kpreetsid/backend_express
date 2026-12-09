import { Response, NextFunction } from "express";

export const checkPasswordExpire = async (_req: any, _res: Response, next: NextFunction) => {
    // Password handlers enforce expiry after verifying credentials, before issuing
    // a session or two-step challenge.
    next();
};
