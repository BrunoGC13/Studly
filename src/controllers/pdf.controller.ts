import { Router } from "express";
import { validate } from "../middleware/validate.middleware";
import { resConstructor } from "../util/res.constructor";
import { authenticateToken } from "../middleware/auth.middleware";
import { getAuthenticatedUserId } from "../util/auth.util";
import { pdfUpload } from "../middleware/upload.middleware";
import { AppError } from "../util/app.error";
import PDFService from "../services/pdf.service";
import {
    RetrieveWorksheetSchema,
    WorksheetUploadSchema
} from "../schemas/pdf.schem";

const router = Router();

const MAX_FILE_SIZE = 15 * 1024 * 1024; // 15 MB, matches the frontend

router.post(
    "/upload",
    authenticateToken,
    pdfUpload({ field: "file", maxFiles: 1, maxFileSize: MAX_FILE_SIZE }),
    validate(WorksheetUploadSchema),
    async (req, res) => {
        if (!req.file) {
            throw new AppError("No file uploaded!", 400);
        }

        const result = await PDFService.upload({
            file: {
                originalname: req.file.originalname,
                buffer: req.file.buffer
            },
            userId: getAuthenticatedUserId(req)
        });

        return res.status(201).json(
            resConstructor(
                req,
                false,
                true,
                "Successfully uploaded worksheet!",
                201,
                { data: result }
            )
        );
    }
);

router.post(
    "/retrieve",
    authenticateToken,
    validate(RetrieveWorksheetSchema),
    async (req, res) => {
        const result = await PDFService.retrieve({
            id: req.body.id,
            userId: getAuthenticatedUserId(req)
        });

        return res.status(200).json(
            resConstructor(
                req,
                false,
                true,
                "Retrieved file",
                200,
                { data: result }
            )
        );
    }
);

export default router;
