import pool from "../db/pool.db";
import { AppError } from "../util/app.error";
import logger from "../util/logger";
import {
    Habit,
    HabitCreationInput,
    HabitGetInput,
    HabitRemovalInput,
    HabitUpdateInput
} from "../types/habit.types";
import { QueryResult } from "pg";

async function create(data: HabitCreationInput): Promise<Habit> {
    const { name, date, userId } = data;

    if (!name || !date) {
        throw new AppError("Please provide a habit name and date!", 400);
    }

    const query = `
        INSERT INTO habits (name, owner, count, lastupdated)
        VALUES ($1, $2, $3, $4)
        RETURNING id, name, count, lastupdated
    `;

    try {
        const result: QueryResult<Habit> = await pool.query(query, [
            name,
            userId,
            0,
            date
        ]);

        if (result.rowCount !== 1) {
            throw new AppError("Could not create habit!", 500);
        }

        return result.rows[0];
    } catch (err) {
        if (err instanceof AppError) {
            throw err;
        }

        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function edit(data: HabitUpdateInput): Promise<Habit> {
    const { id, name, date, userId } = data;

    if (!id || !name || !date) {
        throw new AppError("Please provide a habit ID, name, and date!", 400);
    }

    const query = `
        UPDATE habits
        SET name = $1, lastupdated = $2
        WHERE id = $3 AND owner = $4
        RETURNING id, name, count, lastupdated
    `;

    try {
        const result: QueryResult<Habit> = await pool.query(query, [
            name,
            date,
            id,
            userId
        ]);

        if (result.rowCount !== 1) {
            throw new AppError("No matching habit found!", 404);
        }

        return result.rows[0];
    } catch (err) {
        if (err instanceof AppError) {
            throw err;
        }

        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function remove(data: HabitRemovalInput): Promise<Habit> {
    const { id, userId } = data;

    if (!id) {
        throw new AppError("No habit ID provided!", 400);
    }

    const query = `
        DELETE FROM habits
        WHERE id = $1 AND owner = $2
        RETURNING id, name, count, lastupdated
    `;

    try {
        const result: QueryResult<Habit> = await pool.query(query, [
            id,
            userId
        ]);

        if (result.rowCount !== 1) {
            throw new AppError("No matching habit found!", 404);
        }

        return result.rows[0];
    } catch (err) {
        if (err instanceof AppError) {
            throw err;
        }

        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function get(data: HabitGetInput): Promise<Habit> {
    const { id, userId } = data;

    if (!id) {
        throw new AppError("No habit ID provided!", 400);
    }

    const query = `
        SELECT id, name, count, lastupdated
        FROM habits
        WHERE id = $1 AND owner = $2
    `;

    try {
        const result: QueryResult<Habit> = await pool.query(query, [
            id,
            userId
        ]);

        if (result.rowCount !== 1) {
            throw new AppError("No matching habit found!", 404);
        }

        return result.rows[0];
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
    edit,
    remove,
    get
};