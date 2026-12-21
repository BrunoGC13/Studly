import pool from "../db/pool.db";
import { AppError } from "../util/app.error";
import logger from "../util/logger";
import { Db, access, rethrow, transaction } from "./project.common";
import ActivityService from "./project.activity.service";
import {
    Project,
    ProjectFile,
    ProjectFileInput,
    ProjectFileRecord,
    ProjectFileRetrievalInput,
    ProjectInputCreation,
    ProjectInvite,
    ProjectInviteInput,
    ProjectLink,
    ProjectLinkInput,
    ProjectLinkRecord,
    ReceivedProjectInvite,
    ProjectRecord,
    ProjectRemovalInput,
    ProjectRetrievalInput,
    ProjectUpdateInput
} from "../types/project.types";
import { IUser, PublicUser } from "../types/user.types";
import { EmailService } from "./email.service";
import FriendService from "./friend.service";

/** Project row plus the owner's name. */
type ProjectRow = ProjectRecord & { owner_name: string };
/** Pending invite row with the invited user and who invited them. */
type InviteRow = {
    project_id: number,
    id: number,
    createdat: Date,
    user_id: number,
    user_name: string,
    inviter_id: number | null,
    inviter_name: string | null
};
/** Readable names of the project columns, for the history. */
const FIELD_LABEL: Record<string, string> = { name: "name", description: "description", github_link: "GitHub link", due_to: "due date" };

/** File row without the contents. */
type FileRow = Omit<ProjectFileRecord, "data"> & { size: number; uploaded_by_name: string | null };

const FILE_COLUMNS = `
    f.id, f.project_id, f.name, f.mimetype, octet_length(f.data)::int AS size,
    f.uploaded_by, u.name AS uploaded_by_name, f.createdat
`;

function toFile(row: FileRow): ProjectFile {
    return {
        id: row.id,
        name: row.name,
        mimetype: row.mimetype,
        size: row.size,
        uploadedBy: row.uploaded_by == null ? null : { id: row.uploaded_by, name: row.uploaded_by_name ?? "" },
        createdAt: row.createdat
    };
}

/**
 * Builds full Project objects (owner, team mates, file list) for the given
 * ids, in the same order.
 */
async function loadProjects(db: Db, ids: number[]): Promise<Project[]> {
    if (!ids.length) return [];

    // One after another: a transaction client can only run one query at a time.
    const projects = await db.query<ProjectRow>(
        `SELECT p.id, p.name, p.owner, p.description, p.github_link, p.due_to, u.name AS owner_name
         FROM projects p
         JOIN users u ON u.id = p.owner
         WHERE p.id = ANY($1::int[])`,
        [ids]
    );
    const members = await db.query<{ project_id: number } & PublicUser>(
        `SELECT m.project_id, u.id, u.name
         FROM project_members m
         JOIN users u ON u.id = m.user_id
         WHERE m.project_id = ANY($1::int[])
         ORDER BY u.name`,
        [ids]
    );
    const files = await db.query<FileRow>(
        `SELECT ${FILE_COLUMNS}
         FROM project_files f
         LEFT JOIN users u ON u.id = f.uploaded_by
         WHERE f.project_id = ANY($1::int[])
         ORDER BY f.createdat, f.id`,
        [ids]
    );

    const invites = await db.query<InviteRow>(
        `SELECT i.project_id, i.id, i.createdat, u.id AS user_id, u.name AS user_name, iu.id AS inviter_id, iu.name AS inviter_name
         FROM project_invites i
         JOIN users u ON u.id = i.invitee
         LEFT JOIN users iu ON iu.id = i.inviter
         WHERE i.project_id = ANY($1::int[])
         ORDER BY i.createdat`,
        [ids]
    );

    const links = await db.query<ProjectLinkRecord & { added_by_name: string | null }>(
        `SELECT l.id, l.project_id, l.label, l.url, l.added_by, l.createdat, u.name AS added_by_name
         FROM project_links l
         LEFT JOIN users u ON u.id = l.added_by
         WHERE l.project_id = ANY($1::int[])
         ORDER BY l.createdat, l.id`,
        [ids]
    );

    const byId = new Map(projects.rows.map((row) => [row.id, row]));

    return ids
        .filter((id) => byId.has(id))
        .map((id) => {
            const row = byId.get(id)!;
            return {
                id: row.id,
                name: row.name,
                owner: { id: row.owner, name: row.owner_name },
                team_mates: members.rows
                    .filter((m) => m.project_id === id && m.id !== row.owner)
                    .map((m) => ({ id: m.id, name: m.name })),
                description: row.description,
                github_link: row.github_link,
                due_to: row.due_to,
                files: files.rows.filter((f) => f.project_id === id).map(toFile),
                links: links.rows
                    .filter((l) => l.project_id === id)
                    .map((l): ProjectLink => ({
                        id: l.id,
                        label: l.label,
                        url: l.url,
                        addedBy: l.added_by == null ? null : { id: l.added_by, name: l.added_by_name ?? "" },
                        createdAt: l.createdat
                    })),
                invites: invites.rows
                    .filter((i) => i.project_id === id)
                    .map((i): ProjectInvite => ({
                        id: i.id,
                        user: { id: i.user_id, name: i.user_name },
                        invitedBy: i.inviter_id == null ? null : { id: i.inviter_id, name: i.inviter_name ?? "" },
                        createdAt: i.createdat
                    }))
            };
        });
}

/** Dedupes the team mates, drops the owner and checks every user exists. */
async function checkTeamMates(db: Db, teamMates: number[], ownerId: number): Promise<number[]> {
    const ids = [...new Set(teamMates)].filter((id) => id !== ownerId);
    if (!ids.length) return [];

    const result = await db.query<{ id: number }>(`SELECT id FROM users WHERE id = ANY($1::int[])`, [ids]);
    if (result.rows.length !== ids.length) {
        throw new AppError("Team mate not found!", 404);
    }
    return ids;
}

async function setMembers(db: Db, projectId: number, ownerId: number, teamMates: number[]): Promise<void> {
    await db.query(`DELETE FROM project_members WHERE project_id = $1`, [projectId]);
    await db.query(
        `INSERT INTO project_members (project_id, user_id)
         SELECT $1, unnest($2::int[])`,
        [projectId, [ownerId, ...teamMates]]
    );
}

async function insertFiles(db: Db, projectId: number, files: ProjectFileInput[], userId: number): Promise<void> {
    for (const file of files) {
        if (!file.buffer?.length) {
            throw new AppError(`${file.originalname} is empty!`, 400);
        }

        await db.query(
            `INSERT INTO project_files (project_id, name, mimetype, data, uploaded_by)
             VALUES ($1, $2, $3, $4, $5)`,
            [projectId, file.originalname, file.mimetype || "application/octet-stream", file.buffer, userId]
        );
    }
}

async function create(data: ProjectInputCreation): Promise<Project> {
    if (!data) throw new AppError("Please provide the needed data!", 400);
    const { name, userId, description, github_link, due_to } = data;

    if (!name?.trim()) throw new AppError("Please provide a project name!", 400);

    const { project, emails } = await transaction(async (client) => {
        const result = await client.query<Pick<ProjectRecord, "id">>(
            `INSERT INTO projects (name, owner, description, github_link, due_to)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id`,
            [name.trim(), userId, description ?? null, github_link ?? null, due_to ?? null]
        );

        if (result.rowCount !== 1) {
            throw new AppError("Could not create project!", 500);
        }

        const projectId = result.rows[0].id;
        await setMembers(client, projectId, userId, []);
        await insertFiles(client, projectId, data.files ?? [], userId);
        await ActivityService.log(client, {
            projectId, actorId: userId, action: "project.created", targetType: "project", targetId: projectId, targetLabel: name.trim(),
            summary: data.files?.length ? `with ${data.files.length} file${data.files.length === 1 ? "" : "s"}` : undefined
        });
        // Team mates have to agree to join: they get an invite.
        const emails = await insertInvites(client, projectId, userId, data.team_mates ?? []);

        const [project] = await loadProjects(client, [projectId]);
        return { project, emails };
    });

    sendInviteMails(emails);
    return project;
}

/** Every project the user owns or is a member of, by due date. */
async function get(userId: number): Promise<Project[]> {
    try {
        const result = await pool.query<{ id: number }>(
            `SELECT p.id
             FROM projects p
             WHERE p.owner = $1
                OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = $1)
             ORDER BY p.due_to ASC NULLS LAST, p.id`,
            [userId]
        );

        return await loadProjects(pool, result.rows.map((row) => row.id));
    } catch (err) {
        rethrow(err);
    }
}

async function getSpecific(data: ProjectRetrievalInput): Promise<Project> {
    try {
        await access(pool, data.projectId, data.userId);

        const [project] = await loadProjects(pool, [data.projectId]);
        if (!project) throw new AppError("Project not found!", 404);
        return project;
    } catch (err) {
        rethrow(err);
    }
}

/**
 * Members can change the details and files; only the owner can change the
 * team. Fields left out keep their value, null clears them.
 */
async function edit(data: ProjectUpdateInput): Promise<Project> {
    const { projectId, userId } = data;

    return transaction(async (client) => {
        const { isOwner } = await access(client, projectId, userId, { lock: true });

        const updates: [string, unknown][] = [];
        if (data.name !== undefined) {
            if (!data.name?.trim()) throw new AppError("Please provide a project name!", 400);
            updates.push(["name", data.name.trim()]);
        }
        if (data.description !== undefined) updates.push(["description", data.description]);
        if (data.github_link !== undefined) updates.push(["github_link", data.github_link]);
        if (data.due_to !== undefined) updates.push(["due_to", data.due_to]);

        if (updates.length) {
            const before = await client.query<ProjectRecord>(`SELECT * FROM projects WHERE id = $1`, [projectId]);
            // Column names come from the fixed list above, never from the request.
            const set = updates.map(([column], i) => `${column} = $${i + 2}`).join(", ");
            await client.query(`UPDATE projects SET ${set} WHERE id = $1`, [projectId, ...updates.map(([, value]) => value)]);

            const old = before.rows[0] as unknown as Record<string, unknown>;
            const same = (column: string, value: unknown) => {
                const prev = old[column];
                if (prev instanceof Date) return value != null && prev.toISOString().slice(0, 10) === String(value);
                return (prev ?? null) === (value ?? null);
            };
            const changed = updates.filter(([column, value]) => !same(column, value)).map(([column]) => FIELD_LABEL[column] ?? column);
            if (changed.length) {
                await ActivityService.log(client, {
                    projectId, actorId: userId, action: "project.updated", targetType: "project", targetId: projectId,
                    targetLabel: (updates.find(([c]) => c === "name")?.[1] as string) ?? String(old.name),
                    summary: `changed ${changed.join(", ")}`
                });
            }
        }

        if (data.team_mates !== undefined) {
            if (!isOwner) throw new AppError("Only the project owner can change the team!", 403);

            const owner = await client.query<Pick<ProjectRecord, "owner">>(`SELECT owner FROM projects WHERE id = $1`, [projectId]);
            const ownerId = owner.rows[0].owner;
            const current = await client.query<{ user_id: number }>(`SELECT user_id FROM project_members WHERE project_id = $1`, [projectId]);
            const currentIds = new Set(current.rows.map((r) => r.user_id));
            if (data.team_mates.some((id) => id !== ownerId && !currentIds.has(id))) {
                throw new AppError("New team mates have to be invited — they join once they accept.", 400);
            }
            const kept = await checkTeamMates(client, data.team_mates, ownerId);
            await setMembers(client, projectId, ownerId, kept);

            const removedIds = [...currentIds].filter((id) => id !== ownerId && !kept.includes(id));
            if (removedIds.length) {
                const names = await client.query<{ id: number, name: string }>(`SELECT id, name FROM users WHERE id = ANY($1::int[])`, [removedIds]);
                for (const person of names.rows) {
                    await ActivityService.log(client, {
                        projectId, actorId: userId, action: "member.removed", targetType: "member", targetId: person.id, targetLabel: person.name
                    });
                }
            }
        }

        const removeIds = [...new Set(data.removeFileIds ?? [])];
        if (removeIds.length) {
            const removed = await client.query<{ id: number, name: string }>(
                `DELETE FROM project_files WHERE project_id = $1 AND id = ANY($2::int[]) RETURNING id, name`,
                [projectId, removeIds]
            );
            if (removed.rowCount !== removeIds.length) {
                throw new AppError("File not found!", 404);
            }
            for (const file of removed.rows) {
                await ActivityService.log(client, {
                    projectId, actorId: userId, action: "file.removed", targetType: "file", targetId: file.id, targetLabel: file.name
                });
            }
        }

        await insertFiles(client, projectId, data.files ?? [], userId);
        for (const file of data.files ?? []) {
            await ActivityService.log(client, {
                projectId, actorId: userId, action: "file.uploaded", targetType: "file", targetLabel: file.originalname
            });
        }

        const [project] = await loadProjects(client, [projectId]);
        return project;
    });
}

/** Deletes the project with its members and files. Owner only. */
async function remove(data: ProjectRemovalInput): Promise<void> {
    const { projectId, userId } = data;

    try {
        const { isOwner } = await access(pool, projectId, userId);
        if (!isOwner) throw new AppError("Only the project owner can delete the project!", 403);

        // project_members and project_files are removed by ON DELETE CASCADE.
        const result = await pool.query(`DELETE FROM projects WHERE id = $1 AND owner = $2`, [projectId, userId]);
        if (result.rowCount !== 1) {
            throw new AppError("Project not found!", 404);
        }
    } catch (err) {
        rethrow(err);
    }
}

/** One file of the project, with its contents (base64). */
async function retrieveFile(data: ProjectFileRetrievalInput): Promise<ProjectFile> {
    const { projectId, fileId, userId } = data;

    try {
        await access(pool, projectId, userId);

        const result = await pool.query<FileRow & { data: Buffer }>(
            `SELECT ${FILE_COLUMNS}, f.data
             FROM project_files f
             LEFT JOIN users u ON u.id = f.uploaded_by
             WHERE f.id = $1 AND f.project_id = $2`,
            [fileId, projectId]
        );

        const row = result.rows[0];
        if (!row) throw new AppError("File not found!", 404);

        return {
            ...toFile(row),
            data: Buffer.from(row.data).toString("base64")
        };
    } catch (err) {
        rethrow(err);
    }
}

/* ---------- Invites ---------- */

type InviteMail = {
    inviteId: number,
    target: Pick<IUser, "id" | "email">,
    inviter: Pick<IUser, "id" | "name">,
    project: { id: number, name: string }
};

/**
 * Invites friends of `inviterId` who aren't members or invited yet. Returns
 * the emails to send once the transaction is committed.
 */
async function insertInvites(db: Db, projectId: number, inviterId: number, inviteeIds: number[]): Promise<InviteMail[]> {
    const ids = [...new Set(inviteeIds)].filter((id) => id !== inviterId);
    if (!ids.length) return [];

    const friends = await FriendService.friendIds(db, inviterId, ids);
    const notFriends = ids.filter((id) => !friends.has(id));
    if (notFriends.length) {
        throw new AppError("You can only invite your friends to a project!", 403);
    }

    const inserted = await db.query<{ id: number, invitee: number }>(
        `INSERT INTO project_invites (project_id, inviter, invitee)
         SELECT $1, $2, u
         FROM unnest($3::int[]) AS u
         WHERE NOT EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = $1 AND m.user_id = u)
         ON CONFLICT (project_id, invitee) DO NOTHING
         RETURNING id, invitee`,
        [projectId, inviterId, ids]
    );
    if (!inserted.rows.length) return [];

    const people = await db.query<Pick<IUser, "id" | "name" | "email">>(
        `SELECT id, name, email FROM users WHERE id = ANY($1::int[])`,
        [[inviterId, ...inserted.rows.map((r) => r.invitee)]]
    );
    const project = await db.query<{ id: number, name: string }>(`SELECT id, name FROM projects WHERE id = $1`, [projectId]);
    const inviter = people.rows.find((p) => p.id === inviterId)!;

    for (const row of inserted.rows) {
        const person = people.rows.find((p) => p.id === row.invitee)!;
        await ActivityService.log(db, {
            projectId, actorId: inviterId, action: "invite.sent", targetType: "invite", targetId: person.id, targetLabel: person.name
        });
    }

    return inserted.rows.map((row) => ({
        inviteId: row.id,
        target: people.rows.find((p) => p.id === row.invitee)!,
        inviter,
        project: project.rows[0]
    }));
}

/** One email per new invite; a failed email doesn't undo the invite. */
function sendInviteMails(mails: InviteMail[]): void {
    for (const mail of mails) {
        EmailService.sendProjectInviteMail(mail.target, mail.inviter, mail.project, mail.inviteId)
            .catch((err) => logger.warn({ err, inviteId: mail.inviteId }, "Project invite email not sent"));
    }
}

/** Owner only: invites friends, who get an email and have to accept. */
async function invite(data: ProjectInviteInput): Promise<Project> {
    const { projectId, userId, inviteeIds } = data;

    const { project, emails } = await transaction(async (client) => {
        const { isOwner } = await access(client, projectId, userId, { lock: true });
        if (!isOwner) throw new AppError("Only the project owner can invite people!", 403);

        const emails = await insertInvites(client, projectId, userId, inviteeIds);
        if (!emails.length) throw new AppError("Everyone you picked is already a member or invited.", 409);

        const [project] = await loadProjects(client, [projectId]);
        return { project, emails };
    });

    sendInviteMails(emails);
    return project;
}

/** Invites the user has received and not answered yet. */
async function receivedInvites(userId: number): Promise<ReceivedProjectInvite[]> {
    try {
        const result = await pool.query(
            `SELECT i.id, i.createdat, p.id AS project_id, p.name, p.description,
                    o.id AS owner_id, o.name AS owner_name,
                    iu.id AS inviter_id, iu.name AS inviter_name,
                    (SELECT count(*)::int FROM project_members m WHERE m.project_id = p.id) AS member_count
             FROM project_invites i
             JOIN projects p ON p.id = i.project_id
             JOIN users o ON o.id = p.owner
             LEFT JOIN users iu ON iu.id = i.inviter
             WHERE i.invitee = $1
             ORDER BY i.createdat DESC`,
            [userId]
        );

        return result.rows.map((r: any) => ({
            id: r.id,
            project: {
                id: r.project_id,
                name: r.name,
                description: r.description,
                owner: { id: r.owner_id, name: r.owner_name },
                member_count: r.member_count
            },
            invitedBy: r.inviter_id == null ? null : { id: r.inviter_id, name: r.inviter_name },
            createdAt: r.createdat
        }));
    } catch (err) {
        rethrow(err);
    }
}

/** Accepting adds you to the project and returns it; declining just removes the invite. */
async function respondInvite(userId: number, inviteId: number, accept: boolean): Promise<Project | null> {
    return transaction(async (client) => {
        const removed = await client.query<{ project_id: number }>(
            `DELETE FROM project_invites WHERE id = $1 AND invitee = $2 RETURNING project_id`,
            [inviteId, userId]
        );
        const projectId = removed.rows[0]?.project_id;
        if (!projectId) throw new AppError("This invitation doesn't exist anymore.", 404);

        await ActivityService.log(client, {
            projectId, actorId: userId, action: accept ? "member.joined" : "invite.declined", targetType: "member", targetId: userId,
            targetLabel: (await client.query<{ name: string }>(`SELECT name FROM users WHERE id = $1`, [userId])).rows[0]?.name
        });
        if (!accept) return null;

        await client.query(
            `INSERT INTO project_members (project_id, user_id)
             SELECT $1, $2
             WHERE NOT EXISTS (SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2)`,
            [projectId, userId]
        );

        const [project] = await loadProjects(client, [projectId]);
        return project ?? null;
    });
}

/** Owner only: withdraws an invite that wasn't answered yet. */
async function cancelInvite(userId: number, inviteId: number): Promise<Project> {
    return transaction(async (client) => {
        const result = await client.query<{ project_id: number, invitee: number }>(
            `DELETE FROM project_invites i
             USING projects p
             WHERE i.id = $1 AND p.id = i.project_id AND p.owner = $2
             RETURNING i.project_id, i.invitee`,
            [inviteId, userId]
        );
        const projectId = result.rows[0]?.project_id;
        if (!projectId) throw new AppError("Invitation not found!", 404);

        const invitee = result.rows[0].invitee;
        await ActivityService.log(client, {
            projectId, actorId: userId, action: "invite.cancelled", targetType: "invite", targetId: invitee,
            targetLabel: (await client.query<{ name: string }>(`SELECT name FROM users WHERE id = $1`, [invitee])).rows[0]?.name
        });

        const [project] = await loadProjects(client, [projectId]);
        return project;
    });
}

/** A member leaves the project. The owner can't leave — they delete it instead. */
async function leave(projectId: number, userId: number): Promise<void> {
    await transaction(async (client) => {
        const { isOwner } = await access(client, projectId, userId);
        if (isOwner) throw new AppError("The owner can't leave the project. Delete it instead.", 400);

        await client.query(`DELETE FROM project_members WHERE project_id = $1 AND user_id = $2`, [projectId, userId]);
        await ActivityService.log(client, {
            projectId, actorId: userId, action: "member.left", targetType: "member", targetId: userId,
            targetLabel: (await client.query<{ name: string }>(`SELECT name FROM users WHERE id = $1`, [userId])).rows[0]?.name
        });
    });
}

/* ---------- Links ---------- */

/** Links per project, so the list stays a quick-access list. */
const MAX_LINKS = 25;

/** Any member can add a link to an outside page. */
async function addLink(data: ProjectLinkInput): Promise<Project> {
    const { projectId, userId, label, url } = data;

    return transaction(async (client) => {
        await access(client, projectId, userId, { lock: true });

        const count = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM project_links WHERE project_id = $1`, [projectId]);
        if (count.rows[0].n >= MAX_LINKS) {
            throw new AppError(`A project can have up to ${MAX_LINKS} links.`, 400);
        }

        const inserted = await client.query<{ id: number }>(
            `INSERT INTO project_links (project_id, label, url, added_by) VALUES ($1, $2, $3, $4) RETURNING id`,
            [projectId, label, url, userId]
        );
        await ActivityService.log(client, {
            projectId, actorId: userId, action: "link.added", targetType: "link", targetId: inserted.rows[0].id, targetLabel: label, summary: url
        });

        const [project] = await loadProjects(client, [projectId]);
        return project;
    });
}

/** Any member can remove a link. */
async function removeLink(projectId: number, linkId: number, userId: number): Promise<Project> {
    return transaction(async (client) => {
        await access(client, projectId, userId);

        const result = await client.query<{ label: string, url: string }>(
            `DELETE FROM project_links WHERE id = $1 AND project_id = $2 RETURNING label, url`,
            [linkId, projectId]
        );
        if (result.rowCount !== 1) throw new AppError("Link not found!", 404);
        await ActivityService.log(client, {
            projectId, actorId: userId, action: "link.removed", targetType: "link", targetId: linkId,
            targetLabel: result.rows[0].label, summary: result.rows[0].url
        });

        const [project] = await loadProjects(client, [projectId]);
        return project;
    });
}

export = {
    addLink,
    removeLink,
    invite,
    receivedInvites,
    respondInvite,
    cancelInvite,
    leave,
    create,
    get,
    getSpecific,
    edit,
    remove,
    retrieveFile
};
