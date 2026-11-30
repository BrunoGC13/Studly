import { Router } from "express";
import { validate } from "../middleware/validate.middleware";
import { resConstructor } from "../util/res.constructor";
import { authenticateToken } from "../middleware/auth.middleware";
import { getAuthenticatedUserId } from "../util/auth.util";
import PDFService from "../services/pdf.service";
import {
    RetrieveWorksheetSchema,
    WorksheetUploadSchema
} from "../schemas/pdf.schem";

const router = Router();

router.post(
    "/upload",
    authenticateToken,
    validate(WorksheetUploadSchema),
    async (req, res) => {
        const result = await PDFService.upload({
            file: req.file as {
                originalname: string;
                buffer: Buffer;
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