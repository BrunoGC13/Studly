import { Router, Request } from "express";
import { validate } from "../middleware/validate.middleware";
import { resConstructor } from "../util/res.constructor";
import { authenticateToken } from "../middleware/auth.middleware";
import { getAuthenticatedUserId } from "../util/auth.util";
import { pdfUpload, MAX_PDF_SIZE, MAX_PDFS_AT_ONCE } from "../middleware/upload.middleware";
import { AppError } from "../util/app.error";
import PDFService from "../services/pdf.service";
import {
    RetrieveWorksheetSchema,
    WorksheetRemovalSchema,
    WorksheetSubjectSchema,
    WorksheetUploadSchema
} from "../schemas/pdf.schem";

const router = Router();

function uploadedFiles(req: Request): Express.Multer.File[] {
    const files = req.files;
    if (Array.isArray(files)) return files;
    return req.file ? [req.file] : [];
}

/** Upload limits, so the frontend can check files before sending them. */
router.get("/limits", authenticateToken, async (req, res) => {
    return res.status(200).json(
        resConstructor(req, false, true, "Upload limits", 200, {
            data: { maxFiles: MAX_PDFS_AT_ONCE, maxFileSize: MAX_PDF_SIZE }
        })
    );
});

/**
 * Upload one or more PDFs (multipart field "file", repeated) with an optional
 * subjectId. Responds with the list of created worksheets.
 */
router.post(
    "/upload",
    authenticateToken,
    pdfUpload({ field: "file", maxFiles: MAX_PDFS_AT_ONCE, maxFileSize: MAX_PDF_SIZE, multiple: true }),
    async (req, res) => {
        const files = uploadedFiles(req);
        if (!files.length) {
            throw new AppError("No file uploaded!", 400);
        }

        // Parsed here (not with validate()) to get the coerced subjectId.
        const { body } = WorksheetUploadSchema.parse({ body: req.body ?? {} });

        const result = await PDFService.upload({
            files: files.map((file) => ({
                originalname: file.originalname,
                buffer: file.buffer
            })),
            subjectId: body.subjectId,
            userId: getAuthenticatedUserId(req)
        });

        return res.status(201).json(
            resConstructor(
                req,
                false,
                true,
                result.length === 1 ? "Successfully uploaded worksheet!" : `Successfully uploaded ${result.length} worksheets!`,
                201,
                { data: result }
            )
        );
    }
);

router.post("/get", authenticateToken, async (req, res) => {
    const result = await PDFService.get(getAuthenticatedUserId(req));

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved worksheets", 200, { data: result })
    );
});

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

router.put(
    "/subject",
    authenticateToken,
    validate(WorksheetSubjectSchema),
    async (req, res) => {
        const result = await PDFService.setSubject({
            id: req.body.id,
            subjectId: req.body.subjectId,
            userId: getAuthenticatedUserId(req)
        });

        return res.status(200).json(
            resConstructor(req, false, true, "Successfully updated worksheet!", 200, { data: result })
        );
    }
);

router.delete(
    "/remove",
    authenticateToken,
    validate(WorksheetRemovalSchema),
    async (req, res) => {
        await PDFService.remove({
            id: req.body.id,
            userId: getAuthenticatedUserId(req)
        });

        return res.status(200).json(
            resConstructor(req, false, true, "Successfully deleted worksheet!", 200)
        );
    }
);

export default router;
