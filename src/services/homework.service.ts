import pool from "../db/pool.db";
import { AppError } from "../util/app.error";
import logger from "../util/logger";
import {
    Homework,
    HomeworkCreationInput,
    HomeworkGetInput,
    HomeworkRecord,
    HomeworkRemovalInput,
    HomeworkUpdateInput
} from "../types/homework.types";
import { QueryResult } from "pg";
import SubjectService from "./subject.service";
import { Subject } from "../types/subject.types";

async function toHomework(record: HomeworkRecord): Promise<Homework> {
    const subject = await SubjectService.getSpecific(record.owner, record.subject);

    if (!subject) {
        throw new AppError("Subject not found!", 404);
    }

    return {
        id: record.id,
        subject: subject,
        dueto: record.dueto
    };
}

async function create(data: HomeworkCreationInput): Promise<Homework> {
    const { subjectId, date, userId } = data;

    if (!subjectId || !date || !userId) {
        throw new AppError("Please provide a subject and date!", 400);
    }

    const query = `
        INSERT INTO homework (owner, subject, dueto)
        VALUES ($1, $2, $3)
        RETURNING id, subject, owner, dueto
    `;

    try {
        const result: QueryResult<HomeworkRecord> = await pool.query(query, [
            userId,
            subjectId,
            date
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
        RETURNING id, subject, owner, dueto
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
    const { homeworkId, subjectId, date, userId } = data;

    if (!homeworkId || !subjectId || !date) {
        throw new AppError("Please provide a homework ID, subject, and date!", 400);
    }

    const query = `
        UPDATE homework
        SET subject = $1, dueto = $2
        WHERE id = $3 AND owner = $4
        RETURNING id, subject, owner, dueto
    `;

    try {
        const result: QueryResult<HomeworkRecord> = await pool.query(query, [
            subjectId,
            date,
            homeworkId,
            userId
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
        SELECT id, subject, owner, dueto
        FROM homework
        WHERE owner = $1
        ORDER BY dueto ASC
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

            return {
                id: record.id,
                subject: subject,
                dueto: record.dueto
            };
        });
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
    get
};