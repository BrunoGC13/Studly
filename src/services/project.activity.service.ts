import { Db, access, read, userRef } from "./project.common";
import { ActivityEntry, ActivityInput, ActivityPage, ActivityQuery, ActivityTargetType } from "../types/project-work.types";

/**
 * Project history: one row per change (who, what, when). Every service that
 * changes a project writes here inside the same transaction, so the history
 * can't miss a change or show one that was rolled back.
 */

const DEFAULT_LIMIT = 50;

/** Writes one history entry. The actor's name is stored too, for search and deleted accounts. */
async function log(db: Db, entry: ActivityInput): Promise<void> {
    await db.query(
        `INSERT INTO project_activity (project_id, actor, actor_name, action, target_type, target_id, target_label, summary)
         VALUES ($1, $2, (SELECT name FROM users WHERE id = $2), $3, $4, $5, $6, $7)`,
        [
            entry.projectId,
            entry.actorId,
            entry.action,
            entry.targetType ?? null,
            entry.targetId ?? null,
            entry.targetLabel?.slice(0, 200) ?? null,
            entry.summary?.slice(0, 500) ?? null
        ]
    );
}

/** Escapes LIKE wildcards so the search text is matched literally. */
const likeText = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

type ActivityRow = {
    id: string,
    actor: number | null,
    actor_name: string | null,
    current_name: string | null,
    action: string,
    target_type: ActivityTargetType | null,
    target_id: number | null,
    target_label: string | null,
    summary: string | null,
    createdat: Date
};

/**
 * Newest first, filtered by free text (person, action, item, summary),
 * person, item type, a single item and a date range. Paged with `before`
 * (the last id of the previous page).
 */
async function list(query: ActivityQuery): Promise<ActivityPage> {
    return read(async (db) => {
        await access(db, query.projectId, query.userId);

        const where = ["a.project_id = $1"];
        const params: unknown[] = [query.projectId];
        const add = (sql: string, value: unknown) => {
            params.push(value);
            where.push(sql.replace("?", `$${params.length}`));
        };

        if (query.q?.trim()) {
            params.push(likeText(query.q.trim()));
            const p = `$${params.length}`;
            where.push(`(a.actor_name ILIKE ${p} OR u.name ILIKE ${p} OR a.action ILIKE ${p} OR a.target_label ILIKE ${p} OR a.summary ILIKE ${p})`);
        }
        if (query.actorId) add("a.actor = ?", query.actorId);
        if (query.targetType) add("a.target_type = ?", query.targetType);
        if (query.targetType && query.targetId) add("a.target_id = ?", query.targetId);
        if (query.from) add("a.createdat >= ?::date", query.from);
        if (query.to) add("a.createdat < (?::date + 1)", query.to);
        if (query.before) add("a.id < ?", query.before);

        const limit = Math.min(query.limit ?? DEFAULT_LIMIT, 100);
        params.push(limit + 1);

        const result = await db.query<ActivityRow>(
            `SELECT a.id, a.actor, a.actor_name, u.name AS current_name, a.action, a.target_type,
                    a.target_id, a.target_label, a.summary, a.createdat
             FROM project_activity a
             LEFT JOIN users u ON u.id = a.actor
             WHERE ${where.join(" AND ")}
             ORDER BY a.id DESC
             LIMIT $${params.length}`,
            params
        );

        const rows = result.rows.slice(0, limit);
        const entries = rows.map((row): ActivityEntry => ({
            id: Number(row.id),
            actor: userRef(row.actor, row.current_name ?? row.actor_name) ?? (row.actor_name ? { id: 0, name: row.actor_name } : null),
            action: row.action,
            targetType: row.target_type,
            targetId: row.target_id,
            targetLabel: row.target_label,
            summary: row.summary,
            createdAt: row.createdat
        }));

        return {
            entries,
            nextCursor: result.rows.length > limit ? entries[entries.length - 1].id : null
        };
    });
}

/** Everyone who appears in the project's history, for the "person" filter. */
async function actors(projectId: number, userId: number) {
    return read(async (db) => {
        await access(db, projectId, userId);
        const result = await db.query<{ id: number, name: string }>(
            `SELECT DISTINCT a.actor AS id, COALESCE(u.name, a.actor_name) AS name
             FROM project_activity a
             LEFT JOIN users u ON u.id = a.actor
             WHERE a.project_id = $1 AND a.actor IS NOT NULL
             ORDER BY name`,
            [projectId]
        );
        return result.rows;
    });
}

export = {
    log,
    list,
    actors
};
