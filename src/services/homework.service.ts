import pool from "../db/pool.db";
import { AppError } from "../util/app.error";
import logger from "../util/logger";
import {
    Homework,
    HomeworkCreationInput,
    HomeworkDoneInput,
    HomeworkGetInput,
    HomeworkRecord,
    HomeworkRemovalInput,
    HomeworkUpdateInput
} from "../types/homework.types";
import { QueryResult } from "pg";
import SubjectService from "./subject.service";
import { Subject } from "../types/subject.types";

const COLUMNS = "id, subject, owner, dueto, done, info";

function buildHomework(record: HomeworkRecord, subject: Subject): Homework {
    return {
        id: record.id,
        subject: subject,
        dueto: record.dueto,
        done: record.done ?? false,
        info: record.info ?? []
    };
}

async function toHomework(record: HomeworkRecord): Promise<Homework> {
    const subject = await SubjectService.getSpecific(record.owner, record.subject);

    if (!subject) {
        throw new AppError("Subject not found!", 404);
    }

    return buildHomework(record, subject);
}

async function create(data: HomeworkCreationInput): Promise<Homework> {
    const { subjectId, date, userId, info = [] } = data;

    if (!subjectId || !date || !userId) {
        throw new AppError("Please provide a subject and date!", 400);
    }

    const query = `
        INSERT INTO homework (owner, subject, dueto, done, info)
        VALUES ($1, $2, $3, false, $4)
        RETURNING ${COLUMNS}
    `;

    try {
        const result: QueryResult<HomeworkRecord> = await pool.query(query, [
            userId,
            subjectId,
            date,
            info
        ]);

        if (result.rowCount !== 1) {
            throw new AppError("Could not create homework!", 500);
        }

        return await toHomework(result.rows[0]);
    } catch (err: any) {
        if (err instanceof AppError) {
            throw err;
        }

        if (err.code === "23503") {
            throw new AppError("Subject or user not found!", 404);
        }

        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function remove(data: HomeworkRemovalInput): Promise<Homework | undefined> {
    const { homeworkId, userId } = data;

    if (!homeworkId) {
        throw new AppError("No homework ID provided!", 400);
    }

    const query = `
        DELETE FROM homework
        WHERE id = $1 AND owner = $2
        RETURNING ${COLUMNS}
    `;

    try {
        const result: QueryResult<HomeworkRecord> = await pool.query(query, [
            homeworkId,
            userId
        ]);

        if (result.rowCount !== 1) {
            return undefined;
        }

        return await toHomework(result.rows[0]);
    } catch (err) {
        if (err instanceof AppError) {
            throw err;
        }

        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function edit(data: HomeworkUpdateInput): Promise<Homework | undefined> {
    const { homeworkId, subjectId, date, userId, info, done } = data;

    if (!homeworkId || !subjectId || !date) {
        throw new AppError("Please provide a homework ID, subject, and date!", 400);
    }

    const query = `
        UPDATE homework
        SET subject = $1,
            dueto = $2,
            info = COALESCE($5, info),
            done = COALESCE($6, done)
        WHERE id = $3 AND owner = $4
        RETURNING ${COLUMNS}
    `;

    try {
        const result: QueryResult<HomeworkRecord> = await pool.query(query, [
            subjectId,
            date,
            homeworkId,
            userId,
            info ?? null,
            done ?? null
        ]);

        if (result.rowCount === 0) {
            return undefined;
        }

        return await toHomework(result.rows[0]);
    } catch (err: any) {
        if (err instanceof AppError) {
            throw err;
        }

        if (err.code === "23503") {
            throw new AppError("Subject not found!", 404);
        }

        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function get(data: HomeworkGetInput): Promise<Homework[]> {
    const query = `
        SELECT ${COLUMNS}
        FROM homework
        WHERE owner = $1
        ORDER BY done ASC NULLS FIRST, dueto ASC
    `;

    try {
        const result: QueryResult<HomeworkRecord> = await pool.query(query, [
            data.userId
        ]);

        if (result.rowCount === 0) {
            return [];
        }

        const subjects = new Map<number, Subject>(
            (await SubjectService.get(data.userId)).map((subject) => [subject.id, subject])
        );

        return result.rows.map((record): Homework => {
            const subject = subjects.get(record.subject);

            if (!subject) {
                throw new AppError("Subject not found!", 404);
            }

            return buildHomework(record, subject);
        });
    } catch (err) {
        if (err instanceof AppError) {
            throw err;
        }

        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function setDone(data: HomeworkDoneInput): Promise<Homework | undefined> {
    const { homeworkId, userId, done } = data;

    if (!homeworkId || typeof done !== "boolean") {
        throw new AppError("Please provide a homework ID and whether it is done!", 400);
    }

    const query = `
        UPDATE homework
        SET done = $1
        WHERE id = $2 AND owner = $3
        RETURNING ${COLUMNS}
    `;

    try {
        const result: QueryResult<HomeworkRecord> = await pool.query(query, [
            done,
            homeworkId,
            userId
        ]);

        if (result.rowCount === 0) {
            return undefined;
        }

        return await toHomework(result.rows[0]);
    } catch (err) {
        if (err instanceof AppError) {
            throw err;
        }

        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

export = {
    create,
    remove,
    edit,
    setDone,
    get
};