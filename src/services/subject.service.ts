import pool from "../db/pool.db";
import {AppError} from "../util/app.error";
import logger from "../util/logger";
import {
    Subject,
    SubjectCreationInput,
    SubjectRecord,
    SubjectRemovalInput,
    SubjectUpdateInput
} from "../types/subject.types";
import {QueryResult} from "pg";

async function create(data: SubjectCreationInput): Promise<Subject> {
    const { name, color } = data;
    const userId = data.userId;

    if (!name || !color) {
        throw new AppError("Please provide a name and color!", 400);
    }

    const query = 'INSERT INTO subjects (name, color, owner) VALUES ($1, $2, $3) RETURNING id, name, color, owner';
    try {
        const result: QueryResult<SubjectRecord> = await pool.query(query, [name, color, userId]);
        if (result == null) {
            logger.error(result);
            throw new AppError("Internal Server Error", 500);
        }
        if (result.rows.length == 0 || result.rows.length > 1) {
            logger.error(result);
            throw new AppError("Subject already exists!", 409);
        }

        return {
            name: result.rows[0].name,
            color: result.rows[0].color,
            id: result.rows[0].id
        };
    } catch (err: any) {
        if (err.code === '23505') {
            throw new AppError("Subject already exists!", 409);
        }

        if (err.code === '23503') {
            throw new AppError("User not found!", 404);
        }

        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function remove(data: SubjectRemovalInput): Promise<Subject> {
    const { id } = data;
    const userId = data.userId;

    if (!id) {
        throw new AppError("No ID provided!", 400);
    }

    const query = `DELETE FROM subjects WHERE id = $1 AND owner = $2 RETURNING id, name, color`;
    try {
        const result: QueryResult<SubjectRecord> = await pool.query(query, [id, userId]);
        if (result.rowCount == 0 || result.rowCount == null) {
            throw new AppError("No matching subject found!", 404)
        }

        return {
            id: result.rows[0].id,
            name: result.rows[0].name,
            color: result.rows[0].color
        }
    } catch (err) {
        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function edit(data: SubjectUpdateInput): Promise<Subject> {
    const { id, name, color } = data;
    const userId = data.userId;

    if (!id || !name || !color) {
        throw new AppError("No ID, name and color provided!", 400);
    }

    const query = `UPDATE subjects SET name = $1, color = $2 WHERE id = $3 AND owner = $4 RETURNING id, name, color`;
    try {
        const result: QueryResult<SubjectRecord> = await pool.query(query, [name, color, id, userId]);
        if (result.rowCount == 0 || result.rowCount == null) {
            throw new AppError("No matching subject found!", 404)
        }

        return {
            id: result.rows[0].id,
            name: result.rows[0].name,
            color: result.rows[0].color
        }
    } catch (err) {
        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function get(userId: number): Promise<Subject[]> {

    const query = 'SELECT id, name, color FROM subjects WHERE owner = $1';
    try {
        const result: QueryResult<Subject> = await pool.query(query, [userId]);
        if (result.rowCount == 0 || result.rowCount == null) throw new AppError("No subjects found!", 404);

        return result.rows;
    } catch (err) {
        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function getSpecific(userId: number, subjectId: number): Promise<Subject> {

    const query = 'SELECT id, name, color FROM subjects WHERE owner = $1 AND id = $2';
    try {
        const result: QueryResult<Subject> = await pool.query(query, [userId, subjectId]);
        if (result.rowCount == 0 || result.rowCount == null) throw new AppError("No subjects found!", 404);

        return result.rows[0];
    } catch (err) {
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
}