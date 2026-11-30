import { Request } from "express";
import {AppError} from "./app.error";

export function getAuthenticatedUserId(req: Request): number {
    if (req.userId === undefined) {
        throw new AppError("Unauthorized", 401);
    }

    return req.userId;
}