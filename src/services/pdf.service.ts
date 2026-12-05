import pool from "../db/pool.db";
import { AppError } from "../util/app.error";
import logger from "../util/logger";
import {
    Worksheet,
    WorksheetRecord,
    WorksheetRemovalInput,
    WorksheetRetrievalInput,
    WorksheetSubjectInput,
    WorksheetUploadInput
} from "../types/pdf.types";
import { Subject } from "../types/subject.types";
import { AIFileInput } from "../types/summaries/summary.types";
import { QueryResult } from "pg";
import { isPdf } from "../middleware/upload.middleware";
import SubjectService from "./subject.service";

/** Everything but the file contents. */
type WorksheetMeta = Omit<WorksheetRecord, "data" | "owner"> & { size: number };

const META_COLUMNS = "id, name, subject, createdat, octet_length(data)::int AS size";

function toWorksheet(record: WorksheetMeta, subject: Subject | null): Worksheet {
    return {
        id: record.id,
        name: record.name,
        subject: subject,
        createdAt: record.createdat,
        size: record.size
    };
}

function rethrow(err: unknown): never {
    if (err instanceof AppError) throw err;

    logger.error(err);
    throw new AppError("Internal Server Error", 500);
}

/** Resolves a subject id to the user's subject; 404 when it isn't theirs. */
async function resolveSubject(userId: number, subjectId: number | null | undefined): Promise<Subject | null> {
    if (subjectId == null) return null;

    const subject = await SubjectService.getSpecific(userId, subjectId);
    if (!subject) throw new AppError("Subject not found!", 404);
    return subject;
}

/**
 * Stores one or more PDFs. All files are saved in one transaction, so either
 * every file is uploaded or none is.
 */
async function upload(data: WorksheetUploadInput): Promise<Worksheet[]> {
    const { files, userId } = data;

    if (!files?.length || files.some((file) => !file.buffer?.length)) {
        throw new AppError("No file uploaded!", 400);
    }

    const invalid = files.find((file) => !isPdf(file.buffer));
    if (invalid) {
        throw new AppError(`${invalid.originalname} is not a PDF file!`, 415);
    }

    const subject = await resolveSubject(userId, data.subjectId);

    const query = `
        INSERT INTO worksheets (name, data, owner, subject)
        VALUES ($1, $2, $3, $4)
        RETURNING ${META_COLUMNS}
    `;

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const worksheets: Worksheet[] = [];
        for (const file of files) {
            const result: QueryResult<WorksheetMeta> = await client.query(query, [
                file.originalname,
                file.buffer,
                userId,
                subject?.id ?? null
            ]);

            if (result.rowCount !== 1) {
                throw new AppError("Could not upload worksheet!", 500);
            }
            worksheets.push(toWorksheet(result.rows[0], subject));
        }

        await client.query("COMMIT");
        return worksheets;
    } catch (err) {
        await client.query("ROLLBACK").catch((rollbackErr) => logger.error(rollbackErr));
        rethrow(err);
    } finally {
        client.release();
    }
}

/** Lists the user's worksheets without their contents, newest first. */
async function get(userId: number): Promise<Worksheet[]> {
    const query = `
        SELECT ${META_COLUMNS}
        FROM worksheets
        WHERE owner = $1
        ORDER BY createdat DESC, id DESC
    `;

    try {
        const [result, subjects] = await Promise.all([
            pool.query<WorksheetMeta>(query, [userId]),
            SubjectService.get(userId)
        ]);

        const byId = new Map(subjects.map((subject) => [subject.id, subject]));
        return result.rows.map((record) =>
            toWorksheet(record, record.subject == null ? null : byId.get(record.subject) ?? null)
        );
    } catch (err) {
        rethrow(err);
    }
}

async function retrieve(data: WorksheetRetrievalInput): Promise<Worksheet> {
    const { id, userId } = data;

    if (!id) {
        throw new AppError("No worksheet ID provided!", 400);
    }

    const query = `
        SELECT ${META_COLUMNS}, data
        FROM worksheets
        WHERE id = $1 AND owner = $2
    `;

    try {
        const result: QueryResult<WorksheetMeta & { data: Buffer }> = await pool.query(query, [id, userId]);

        if (result.rowCount !== 1) {
            throw new AppError("No matching worksheet found!", 404);
        }

        const record = result.rows[0];
        const subject = record.subject == null ? null : (await SubjectService.getSpecific(userId, record.subject)) ?? null;

        return {
            ...toWorksheet(record, subject),
            // A Buffer would be serialised as a huge {type, data: [...]} array.
            data: Buffer.from(record.data).toString("base64")
        };
    } catch (err) {
        rethrow(err);
    }
}

/** Moves a worksheet into a subject's folder, or out of it with subjectId null. */
async function setSubject(data: WorksheetSubjectInput): Promise<Worksheet> {
    const { id, userId } = data;
    const subject = await resolveSubject(userId, data.subjectId);

    const query = `
        UPDATE worksheets
        SET subject = $1
        WHERE id = $2 AND owner = $3
        RETURNING ${META_COLUMNS}
    `;

    try {
        const result: QueryResult<WorksheetMeta> = await pool.query(query, [subject?.id ?? null, id, userId]);

        if (result.rowCount !== 1) {
            throw new AppError("No matching worksheet found!", 404);
        }

        return toWorksheet(result.rows[0], subject);
    } catch (err) {
        rethrow(err);
    }
}

async function remove(data: WorksheetRemovalInput): Promise<void> {
    const query = `DELETE FROM worksheets WHERE id = $1 AND owner = $2`;

    try {
        const result = await pool.query(query, [data.id, data.userId]);

        if (result.rowCount !== 1) {
            throw new AppError("No matching worksheet found!", 404);
        }
    } catch (err) {
        rethrow(err);
    }
}

/**
 * Loads worksheets as files for the AI. Throws 404 if any id isn't one of
 * the user's worksheets.
 */
async function getFiles(userId: number, ids: number[]): Promise<AIFileInput[]> {
    const unique = [...new Set(ids)];
    if (!unique.length) return [];

    const query = `
        SELECT id, name, data
        FROM worksheets
        WHERE owner = $1 AND id = ANY($2::int[])
    `;

    try {
        const result: QueryResult<Pick<WorksheetRecord, "id" | "name" | "data">> = await pool.query(query, [
            userId,
            unique
        ]);

        if (result.rows.length !== unique.length) {
            throw new AppError("Worksheet not found!", 404);
        }

        // Keep the order the student picked them in.
        const byId = new Map(result.rows.map((row) => [row.id, row]));
        return unique.map((id) => {
            const row = byId.get(id)!;
            return {
                originalname: /\.pdf$/i.test(row.name) ? row.name : `${row.name}.pdf`,
                mimetype: "application/pdf",
                buffer: Buffer.from(row.data)
            };
        });
    } catch (err) {
        rethrow(err);
    }
}

export = {
    upload,
    get,
    retrieve,
    setSubject,
    remove,
    getFiles
};
