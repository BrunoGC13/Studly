import pool from "../db/pool.db";
import {AppError} from "../util/app.error";
import logger from "../util/logger";

async function create(data: any) {
    if (!data) throw new AppError("No data provided!", 400);
    const { name } = data.body;
    const userId = data.userId;

    const query = 'INSERT INTO habits (name, owner, count, lastupdated) VALUES ($1, $2, $3, $4) RETURNING id, name, count, lastupdated';
    try {
        const result = await pool.query(query, [name, userId, 0, data.date]);
        if (result.rowCount == 0 || result.rowCount == null) throw new AppError("Internal Server Error", 500);

        return result.rows[0];
    } catch (err) {
        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function edit(data: any) {
    if (!data) throw new AppError("No data provided!", 400);
    const { name, id } = data.body;
    const userId = data.userId;

    const query = 'UPDATE habits SET name = $3, lastupdated = $4 WHERE id = $1 AND owner = $2 RETURNING id, name, count, lastupdated';
    try {
        const result = await pool.query(query, [id, userId, name, data.date]);
        if (result.rowCount == 0 || result.rowCount == null) throw new AppError("Internal Server Error", 500);

        return result.rows[0];
    } catch (err) {
        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function remove(data: any) {
    if (!data) throw new AppError("No data provided!", 400);
    const { id } = data.body;
    const userId = data.userId;

    const query = 'DELETE FROM habits WHERE id = $1 AND owner = $2 RETURNING id, name, count, lastupdated';
    try {
        const result = await pool.query(query, [id, userId]);
        if (result.rowCount == 0 || result.rowCount == null) throw new AppError("Internal Server Error", 500);

        return result.rows[0];
    } catch (err) {
        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function get(data: any) {
    if (!data) throw new AppError("No data provided!", 400);
    const { id } = data.body;
    const userId = data.userId;

    const query = 'SELECT id, name, count, lastupdated FROM habits WHERE id = $1 AND owner = $2';
    try {
        const result = await pool.query(query, [id, userId]);
        if (result.rowCount == 0 || result.rowCount == null) throw new AppError("Internal Server Error", 500);

        return result.rows[0];
    } catch (err) {
        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

export = {
    create,
    edit,
    remove,
    get
}