import pool from "../db/pool.db";
import { AppError } from "../util/app.error";
import logger from "../util/logger";
import {
    Exam,
    ExamCreationInput,
    ExamGetInput,
    ExamRecord,
    ExamRemovalInput,
    ExamUpdateInput
} from "../types/exam.types";
import { QueryResult } from "pg";
import SubjectService from "./subject.service";
import { Subject } from "../types/subject.types";

async function toExam(record: ExamRecord): Promise<Exam> {
    const subject = await SubjectService.getSpecific(record.owner, record.subject);

    if (!subject) {
        throw new AppError("Subject not found!", 404);
    }

    return {
        id: record.id,
        name: record.name,
        subject: subject,
        date: record.date,
        topics: record.topics
    };
}

async function create(data: ExamCreationInput): Promise<Exam> {
    const { name, subjectId, date, userId, topics } = data;

    if (!name || !subjectId || !date || !topics) {
        throw new AppError("Please provide a name, subject, topics and date!", 400);
    }

    const query = `
        INSERT INTO exams (name, owner, subject, date, topics)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id, name, subject, owner, date, topics
    `;

    try {
        const result: QueryResult<ExamRecord> = await pool.query(query, [
            name,
            userId,
            subjectId,
            date,
            topics
        ]);

        if (result.rowCount !== 1) {
            throw new AppError("Could not create exam!", 500);
        }

        return await toExam(result.rows[0]);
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

async function remove(data: ExamRemovalInput): Promise<Exam | undefined> {
    const { examId, userId } = data;

    if (!examId) {
        throw new AppError("No exam ID provided!", 400);
    }

    const query = `
        DELETE FROM exams
        WHERE id = $1 AND owner = $2
        RETURNING id, name, subject, owner, date, topics
    `;

    try {
        const result: QueryResult<ExamRecord> = await pool.query(query, [
            examId,
            userId
        ]);

        if (result.rowCount === 0) {
            return undefined;
        }

        return await toExam(result.rows[0]);
    } catch (err) {
        if (err instanceof AppError) {
            throw err;
        }

        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function edit(data: ExamUpdateInput): Promise<Exam | undefined> {
    const { examId, name, date, userId, topics } = data;

    if (!examId || !name || !date || !topics) {
        throw new AppError("Please provide an exam ID, name, topics, and date!", 400);
    }

    const query = `
        UPDATE exams
        SET name = $1, date = $2
        WHERE id = $3 AND owner = $4
        RETURNING id, name, subject, owner, date, topics
    `;

    try {
        const result: QueryResult<ExamRecord> = await pool.query(query, [
            name,
            date,
            examId,
            userId
        ]);

        if (result.rowCount !== 1) {
            return undefined;
        }

        return await toExam(result.rows[0]);
    } catch (err) {
        if (err instanceof AppError) {
            throw err;
        }

        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function get(data: ExamGetInput): Promise<Exam[]> {
    const query = `
        SELECT id, name, subject, owner, date, topics
        FROM exams
        WHERE owner = $1
        ORDER BY date ASC
    `;

    try {
        const result: QueryResult<ExamRecord> = await pool.query(query, [
            data.userId
        ]);

        if (result.rowCount === 0) {
            return [];
        }

        const subjects = new Map<number, Subject>(
            (await SubjectService.get(data.userId)).map((subject) => [subject.id, subject])
        );

        return result.rows.map((record): Exam => {
            const subject = subjects.get(record.subject);

            if (!subject) {
                throw new AppError("Subject not found!", 404);
            }

            return {
                id: record.id,
                name: record.name,
                subject: subject,
                date: record.date,
                topics: record.topics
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

async function getSpecific(userId: number, examId: number): Promise<Exam | undefined> {
    const query = `
        SELECT id, name, subject, owner, date, topics
        FROM exams
        WHERE id = $1 AND owner = $2
    `;

    try {
        const result: QueryResult<ExamRecord> = await pool.query(query, [
            examId,
            userId
        ]);

        if (result.rowCount === 0) {
            return undefined;
        }

        return await toExam(result.rows[0]);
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
    get,
    getSpecific
};