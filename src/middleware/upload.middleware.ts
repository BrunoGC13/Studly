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

interface FileUploadOptions extends PdfUploadOptions {
    /** Return false to reject a file with 415. Accepts everything when left out. */
    accept?: (file: Express.Multer.File) => boolean;
    /** Used in error messages, e.g. "PDF" or "file". */
    label?: string;
    /** Message for rejected files. */
    rejectMessage?: string;
}

/**
 * Parses multipart/form-data, keeps the files in memory and turns multer's
 * own errors into proper 4xx responses. Non-multipart requests pass through.
 */
export function fileUpload({
    field,
    maxFiles,
    maxFileSize,
    multiple = maxFiles > 1,
    accept,
    label = "file",
    rejectMessage = "This file type is not supported!"
}: FileUploadOptions) {
    const upload = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: maxFileSize, files: maxFiles },
        fileFilter: (_req, file, cb) => {
            if (!accept || accept(file)) return cb(null, true);
            cb(new AppError(rejectMessage, 415));
        }
    });

    const handler = multiple ? upload.array(field, maxFiles) : upload.single(field);

    return (req: Request, res: Response, next: NextFunction) => {
        handler(req, res, (err: unknown) => {
            if (err instanceof multer.MulterError) {
                if (err.code === "LIMIT_FILE_SIZE") {
                    return next(new AppError(`Each ${label} can be at most ${mb(maxFileSize)}!`, 413));
                }
                if (err.code === "LIMIT_FILE_COUNT" || (err.code === "LIMIT_UNEXPECTED_FILE" && err.field === field)) {
                    return next(new AppError(`You can upload at most ${maxFiles} ${label}(s) at once!`, 400));
                }
                return next(new AppError(err.message, 400));
            }
            return next(err);
        });
    };
}

/** fileUpload that only accepts PDFs. */
export function pdfUpload(options: PdfUploadOptions) {
    return fileUpload({
        ...options,
        accept: (file) => file.mimetype === "application/pdf" || /\.pdf$/i.test(file.originalname),
        label: "PDF",
        rejectMessage: "Only PDF files are supported!"
    });
}

/** Files from fileUpload/pdfUpload as an array, whether one or many were sent. */
export function uploadedFiles(req: Request): Express.Multer.File[] {
    if (Array.isArray(req.files)) return req.files;
    return req.file ? [req.file] : [];
}

/**
 * Checks the file really is a PDF, not just named like one.
 */
export function isPdf(buffer: Buffer): boolean {
    return buffer.length > 4 && buffer.subarray(0, 5).toString("latin1") === "%PDF-";
}
