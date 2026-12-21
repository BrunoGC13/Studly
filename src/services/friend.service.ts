import pool from "../db/pool.db";
import { AppError } from "../util/app.error";
import logger from "../util/logger";
import { PoolClient } from "pg";
import { EmailService } from "./email.service";
import {
    BrowsedUser,
    FriendOverview,
    FriendRequestResult,
    FriendshipRecord,
    Relation,
    UserPage
} from "../types/friend.types";
import { IUser, PublicUser } from "../types/user.types";

const PAGE_SIZE = 30;
/** Friend requests one user can send per 24 hours (each one sends an email). */
const DAILY_REQUEST_LIMIT = 30;
/** After a decline, the same person can only ask again after this many days. */
const DECLINE_COOLDOWN_DAYS = 7;

/** Matches the row of the pair ($1, $2) in either direction (uses the pair index). */
const PAIR = `LEAST(requester, addressee) = LEAST($1::int, $2::int) AND GREATEST(requester, addressee) = GREATEST($1::int, $2::int)`;

function rethrow(err: unknown): never {
    if (err instanceof AppError) throw err;

    logger.error(err);
    throw new AppError("Internal Server Error", 500);
}

async function transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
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

function relationOf(row: Pick<FriendshipRecord, "status" | "requester"> | null, userId: number): Relation {
    if (!row || row.status === "declined") return "none";
    if (row.status === "accepted") return "friends";
    return row.requester === userId ? "outgoing" : "incoming";
}

/** Sends the email without failing the request; the request is already saved. */
function notify(send: () => Promise<void>, context: object) {
    send().catch((err) => logger.warn({ err, ...context }, "Notification email not sent"));
}

/**
 * Every verified user except yourself, by name, with how they relate to you.
 * Only id and name are shared — never email addresses.
 */
async function browse(userId: number, search: string, page: number): Promise<UserPage> {
    // Escape LIKE wildcards so "%" or "_" in the search match literally.
    const pattern = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

    try {
        const result = await pool.query<PublicUser & { request_id: number | null } & Pick<FriendshipRecord, "status" | "requester">>(
            `SELECT u.id, u.name, f.id AS request_id, f.status, f.requester
             FROM users u
             LEFT JOIN friendships f
                ON LEAST(f.requester, f.addressee) = LEAST(u.id, $1::int)
               AND GREATEST(f.requester, f.addressee) = GREATEST(u.id, $1::int)
             WHERE u.isverified = TRUE
               AND u.id <> $1
               AND u.name ILIKE $2
             ORDER BY lower(u.name), u.id
             LIMIT $3 OFFSET $4`,
            [userId, pattern, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]
        );

        const users: BrowsedUser[] = result.rows.slice(0, PAGE_SIZE).map((row) => {
            const relation = relationOf(row.status ? row : null, userId);
            return {
                id: row.id,
                name: row.name,
                relation,
                requestId: relation === "none" ? null : row.request_id
            };
        });

        return { users, page, has_next: result.rows.length > PAGE_SIZE };
    } catch (err) {
        rethrow(err);
    }
}

/** Friends plus the pending requests in both directions. */
async function overview(userId: number): Promise<FriendOverview> {
    try {
        const result = await pool.query<FriendshipRecord & { other_id: number, other_name: string }>(
            `SELECT f.id, f.requester, f.addressee, f.status, f.createdat, f.respondedat,
                    u.id AS other_id, u.name AS other_name
             FROM friendships f
             JOIN users u ON u.id = CASE WHEN f.requester = $1 THEN f.addressee ELSE f.requester END
             WHERE (f.requester = $1 OR f.addressee = $1) AND f.status IN ('pending', 'accepted')
             ORDER BY lower(u.name)`,
            [userId]
        );

        const data: FriendOverview = { friends: [], incoming: [], outgoing: [] };
        for (const row of result.rows) {
            const user = { id: row.other_id, name: row.other_name };
            if (row.status === "accepted") {
                data.friends.push({ ...user, friendshipId: row.id, since: row.respondedat });
            } else if (row.requester === userId) {
                data.outgoing.push({ id: row.id, user, createdAt: row.createdat });
            } else {
                data.incoming.push({ id: row.id, user, createdAt: row.createdat });
            }
        }

        const newest = (a: { createdAt: Date }, b: { createdAt: Date }) => +new Date(b.createdAt) - +new Date(a.createdAt);
        data.incoming.sort(newest);
        data.outgoing.sort(newest);
        return data;
    } catch (err) {
        rethrow(err);
    }
}

/**
 * Sends a friend request (and one email to the target). If the target had
 * already asked you, this accepts their request instead.
 */
async function request(userId: number, targetId: number): Promise<FriendRequestResult> {
    if (userId === targetId) throw new AppError("You can't send a friend request to yourself!", 400);

    const result = await transaction(async (client) => {
        const users = await client.query<Pick<IUser, "id" | "name" | "email" | "isverified">>(
            `SELECT id, name, email, isverified FROM users WHERE id = ANY($1::int[])`,
            [[userId, targetId]]
        );
        const me = users.rows.find((u) => u.id === userId);
        const target = users.rows.find((u) => u.id === targetId);
        if (!me) throw new AppError("No user found!", 404);
        if (!target || !target.isverified) throw new AppError("User not found!", 404);

        const existing = await client.query<FriendshipRecord>(`SELECT * FROM friendships WHERE ${PAIR} FOR UPDATE`, [userId, targetId]);
        const row = existing.rows[0];
        const targetPublic = { id: target.id, name: target.name };

        if (row?.status === "accepted") throw new AppError(`You're already friends with ${target.name}!`, 409);
        if (row?.status === "pending" && row.requester === userId) throw new AppError(`You already sent ${target.name} a request!`, 409);

        if (row?.status === "pending") {
            // They asked first: asking back means yes.
            await client.query(`UPDATE friendships SET status = 'accepted', respondedat = now() WHERE id = $1`, [row.id]);
            return { data: { id: row.id, relation: "friends" as Relation, user: targetPublic }, email: null };
        }

        if (row?.status === "declined" && row.requester === userId && row.respondedat
            && Date.now() - new Date(row.respondedat).getTime() < DECLINE_COOLDOWN_DAYS * 86_400_000) {
            throw new AppError(`You can't send ${target.name} another request yet. Try again in a few days.`, 429);
        }

        const recent = await client.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM friendships WHERE requester = $1 AND createdat > now() - interval '1 day'`,
            [userId]
        );
        if (recent.rows[0].n >= DAILY_REQUEST_LIMIT) {
            throw new AppError("You've sent a lot of friend requests today. Try again tomorrow.", 429);
        }

        let requestId: number;
        if (row) {
            // A declined request (either way round) starts over as a new request from you.
            await client.query(
                `UPDATE friendships
                 SET requester = $2, addressee = $3, status = 'pending', createdat = now(), respondedat = NULL
                 WHERE id = $1`,
                [row.id, userId, targetId]
            );
            requestId = row.id;
        } else {
            const inserted = await client.query<{ id: number }>(
                `INSERT INTO friendships (requester, addressee) VALUES ($1, $2) RETURNING id`,
                [userId, targetId]
            ).catch((err) => {
                // The other user sent a request at the same moment.
                if (err.code === "23505") throw new AppError("There's already a request between you two. Reload and try again.", 409);
                throw err;
            });
            requestId = inserted.rows[0].id;
        }

        return {
            data: { id: requestId, relation: "outgoing" as Relation, user: targetPublic },
            email: { target, me, requestId }
        };
    });

    if (result.email) {
        const { target, me, requestId } = result.email;
        notify(() => EmailService.sendFriendRequestMail(target, me, requestId), { requestId });
    }
    return result.data;
}

/** Accept or decline a request sent to you. */
async function respond(userId: number, requestId: number, accept: boolean): Promise<FriendRequestResult> {
    try {
        const result = await pool.query<FriendshipRecord>(
            `UPDATE friendships
             SET status = $3, respondedat = now()
             WHERE id = $1 AND addressee = $2 AND status = 'pending'
             RETURNING *`,
            [requestId, userId, accept ? "accepted" : "declined"]
        );
        const row = result.rows[0];
        if (!row) throw new AppError("This friend request doesn't exist anymore.", 404);

        const other = await pool.query<PublicUser>(`SELECT id, name FROM users WHERE id = $1`, [row.requester]);
        return {
            id: row.id,
            relation: accept ? "friends" : "none",
            user: other.rows[0] ?? { id: row.requester, name: "" }
        };
    } catch (err) {
        rethrow(err);
    }
}

/** Withdraw a request you sent that wasn't answered yet. */
async function cancel(userId: number, requestId: number): Promise<void> {
    try {
        const result = await pool.query(
            `DELETE FROM friendships WHERE id = $1 AND requester = $2 AND status = 'pending'`,
            [requestId, userId]
        );
        if (result.rowCount !== 1) throw new AppError("This friend request doesn't exist anymore.", 404);
    } catch (err) {
        rethrow(err);
    }
}

/** Ends a friendship. Shared projects are not touched. */
async function remove(userId: number, friendId: number): Promise<void> {
    try {
        const result = await pool.query(`DELETE FROM friendships WHERE ${PAIR} AND status = 'accepted'`, [userId, friendId]);
        if (result.rowCount !== 1) throw new AppError("You aren't friends with this user.", 404);
    } catch (err) {
        rethrow(err);
    }
}

/** The ids in `others` that are friends of `userId`. */
async function friendIds(db: Pick<PoolClient, "query">, userId: number, others: number[]): Promise<Set<number>> {
    if (!others.length) return new Set();
    const result = await db.query<{ id: number }>(
        `SELECT CASE WHEN requester = $1 THEN addressee ELSE requester END AS id
         FROM friendships
         WHERE status = 'accepted'
           AND (requester = $1 OR addressee = $1)
           AND (CASE WHEN requester = $1 THEN addressee ELSE requester END) = ANY($2::int[])`,
        [userId, others]
    );
    return new Set(result.rows.map((r) => r.id));
}

export = {
    browse,
    overview,
    request,
    respond,
    cancel,
    remove,
    friendIds
};
