import pool from "../db/pool.db";
import { AppError } from "../util/app.error";
import logger from "../util/logger";
import { Pool, PoolClient } from "pg";
import { PublicUser } from "../types/user.types";

/**
 * Helpers shared by the project services (projects, prototypes, ideas,
 * history).
 */

export type Db = Pool | PoolClient;

export function rethrow(err: unknown): never {
    if (err instanceof AppError) throw err;

    logger.error(err);
    throw new AppError("Internal Server Error", 500);
}

/** Runs `fn` in a transaction and rolls back if it throws. */
export async function transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await fn(client);
        await client.query("COMMIT");
        return result;
    } catch (err) {
        await client.query("ROLLBACK").catch((rollbackErr) => logger.error(rollbackErr));
        rethrow(err);
    } finally {
        client.release();
    }
}

/** Runs a read on the pool and turns unexpected errors into a 500. */
export async function read<T>(fn: (db: Pool) => Promise<T>): Promise<T> {
    try {
        return await fn(pool);
    } catch (err) {
        rethrow(err);
    }
}

/**
 * Checks the user is the owner or a member of the project. Answers 404 in
 * both "doesn't exist" and "not yours" cases, so ids can't be probed.
 */
export async function access(db: Db, projectId: number, userId: number, { lock = false } = {}): Promise<{ isOwner: boolean }> {
    const result = await db.query<{ owner: number; member: boolean }>(
        `SELECT p.owner,
                EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = $2) AS member
         FROM projects p
         WHERE p.id = $1
         ${lock ? "FOR UPDATE" : ""}`,
        [projectId, userId]
    );

    const row = result.rows[0];
    if (!row || (row.owner !== userId && !row.member)) {
        throw new AppError("Project not found!", 404);
    }
    return { isOwner: row.owner === userId };
}

/** `{ id, name }` from a nullable user id + name pair of columns. */
export function userRef(id: number | null | undefined, name: string | null | undefined): PublicUser | null {
    return id == null ? null : { id, name: name ?? "" };
}
