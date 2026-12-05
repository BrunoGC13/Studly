import { Request, Response, NextFunction } from "express";
import multer from "multer";
import { AppError } from "../util/app.error";

/** Max size of a single PDF, for every upload in the app. */
export const MAX_PDF_SIZE = 20 * 1024 * 1024; // 20 MB

/** Max number of worksheets in one upload request (MAX_PDF_AT_ONCE, default 30). */
export const MAX_PDFS_AT_ONCE = (() => {
    const value = Number(process.env.MAX_PDF_AT_ONCE);
    return Number.isInteger(value) && value > 0 ? value : 30;
})();

const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

interface PdfUploadOptions {
    /** Multipart field the file(s) are sent in. */
    field: string;
    /** Max number of files in the request. */
    maxFiles: number;
    /** Always put the files on req.files (array), even when maxFiles is 1. */
    multiple?: boolean;
    /** Max size per file in bytes. */
    maxFileSize: number;
}

/**
 * Parses multipart/form-data, keeps the PDFs in memory and turns multer's
 * own errors into proper 4xx responses.
 */
export function pdfUpload({ field, maxFiles, maxFileSize, multiple = maxFiles > 1 }: PdfUploadOptions) {
    const upload = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: maxFileSize, files: maxFiles },
        fileFilter: (_req, file, cb) => {
            const isPdf = file.mimetype === "application/pdf" || /\.pdf$/i.test(file.originalname);
            if (isPdf) return cb(null, true);
            cb(new AppError("Only PDF files are supported!", 415));
        }
    });

    const handler = multiple ? upload.array(field, maxFiles) : upload.single(field);

    return (req: Request, res: Response, next: NextFunction) => {
        handler(req, res, (err: unknown) => {
            if (err instanceof multer.MulterError) {
                if (err.code === "LIMIT_FILE_SIZE") {
                    return next(new AppError(`Each PDF can be at most ${mb(maxFileSize)}!`, 413));
                }
                if (err.code === "LIMIT_FILE_COUNT" || (err.code === "LIMIT_UNEXPECTED_FILE" && err.field === field)) {
                    return next(new AppError(`You can upload at most ${maxFiles} PDF(s) at once!`, 400));
                }
                return next(new AppError(err.message, 400));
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
