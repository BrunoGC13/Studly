import { Request, Response, NextFunction } from "express";
import multer from "multer";
import { AppError } from "../util/app.error";

interface PdfUploadOptions {
    /** Multipart field the file(s) are sent in. */
    field: string;
    /** 1 = single file on req.file, more = array on req.files. */
    maxFiles: number;
    /** Max size per file in bytes. */
    maxFileSize: number;
}

/**
 * Parses multipart/form-data, keeps the PDFs in memory and turns multer's
 * own errors into proper 4xx responses.
 */
export function pdfUpload({ field, maxFiles, maxFileSize }: PdfUploadOptions) {
    const upload = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: maxFileSize, files: maxFiles },
        fileFilter: (_req, file, cb) => {
            const isPdf = file.mimetype === "application/pdf" || /\.pdf$/i.test(file.originalname);
            if (isPdf) return cb(null, true);
            cb(new AppError("Only PDF files are supported!", 415));
        }
    });

    const handler = maxFiles === 1 ? upload.single(field) : upload.array(field, maxFiles);

    return (req: Request, res: Response, next: NextFunction) => {
        handler(req, res, (err: unknown) => {
            if (err instanceof multer.MulterError) {
                const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
                return next(new AppError(err.message, status));
            }
            return next(err);
        });
    };
}

/**
 * Checks the file really is a PDF, not just named like one.
 */
export function isPdf(buffer: Buffer): boolean {
    return buffer.length > 4 && buffer.subarray(0, 5).toString("latin1") === "%PDF-";
}
