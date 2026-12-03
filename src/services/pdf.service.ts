import pool from "../db/pool.db";
import { AppError } from "../util/app.error";
import logger from "../util/logger";
import {
    Worksheet,
    WorksheetRecord,
    WorksheetRetrievalInput,
    WorksheetUploadInput
} from "../types/pdf.types";
import { QueryResult } from "pg";
import { isPdf } from "../middleware/upload.middleware";

async function upload(data: WorksheetUploadInput): Promise<Worksheet> {
    const { file, userId } = data;

    if (!file || !file.buffer?.length) {
        throw new AppError("No file uploaded!", 400);
    }

    if (!isPdf(file.buffer)) {
        throw new AppError("Only PDF files are supported!", 415);
    }

    const query = `
        INSERT INTO worksheets (name, data, owner)
        VALUES ($1, $2, $3)
        RETURNING id, name
    `;

    try {
        const result: QueryResult<Pick<WorksheetRecord, "id" | "name">> = await pool.query(query, [
            file.originalname,
            file.buffer,
            userId
        ]);

        if (result.rowCount !== 1) {
            throw new AppError("Could not upload worksheet!", 500);
        }

        return {
            id: result.rows[0].id,
            name: result.rows[0].name
        };
    } catch (err: any) {
        if (err instanceof AppError) {
            throw err;
        }

        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function retrieve(data: WorksheetRetrievalInput): Promise<Worksheet> {
    const { id, userId } = data;

    if (!id) {
        throw new AppError("No worksheet ID provided!", 400);
    }

    const query = `
        SELECT id, name, data
        FROM worksheets
        WHERE id = $1 AND owner = $2
    `;

    try {
        const result: QueryResult<Pick<WorksheetRecord, "id" | "name" | "data">> = await pool.query(query, [
            id,
            userId
        ]);

        if (result.rowCount !== 1) {
            throw new AppError("No matching worksheet found!", 404);
        }

        const record = result.rows[0];

        // A Buffer would be serialised as a huge {type, data: [...]} array.
        return {
            id: record.id,
            name: record.name,
            data: Buffer.from(record.data).toString("base64")
        };
    } catch (err) {
        if (err instanceof AppError) {
            throw err;
        }

        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

export = {
    upload,
    retrieve
};