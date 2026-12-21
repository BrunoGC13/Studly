import { AppError } from "../util/app.error";
import { Db, access, read, transaction, userRef } from "./project.common";
import ActivityService from "./project.activity.service";
import { ProjectFileInput } from "../types/project.types";
import {
    CommentTarget,
    Idea,
    IdeaCreateInput,
    IdeaEditInput,
    IdeaPlanInput,
    IdeaStatus,
    IdeaStatusInput,
    IdeaTask,
    ProjectComment,
    ProjectWork,
    Prototype,
    PrototypeCreateInput,
    PrototypeEditInput,
    PrototypeFile,
    PrototypeImage,
    PrototypeImageEditInput,
    PrototypeImageInput,
    PrototypeStatus,
    ImageType,
    TaskKind
} from "../types/project-work.types";

/**
 * Prototype versions, the ideas board (votes, approval, plan with
 * implementation and test checklist), links between them and comments.
 *
 * Who may do what:
 * - Any member adds and edits prototypes, adds ideas, votes, links ideas to
 *   prototypes, comments, and — once an idea is approved — writes its plan
 *   and ticks its tasks.
 * - Approving, rejecting and reopening an idea is up to the project owner.
 * - Deleting an idea, prototype or comment: whoever created it, or the owner.
 *
 * Every change is written to the project history in the same transaction.
 * Changing calls answer with the whole board, so the client stays in sync.
 */

const MAX_TASKS_PER_IDEA = 100;
const MAX_FILES_PER_PROTOTYPE = 20;
const MAX_IMAGES_PER_PROTOTYPE = 30;

/** Statuses in which the plan can be written and worked off. */
const PLANNED: IdeaStatus[] = ["approved", "in_progress", "done"];

const STATUS_LABEL: Record<IdeaStatus | PrototypeStatus, string> = {
    open: "open",
    approved: "approved",
    in_progress: "in progress",
    done: "done",
    rejected: "rejected",
    draft: "draft",
    testing: "testing",
    discarded: "discarded"
};

const protoLabel = (p: { version: number, title: string }) => `v${p.version} · ${p.title}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/* ---------- Loading ---------- */

async function loadPrototypes(db: Db, projectId: number): Promise<Prototype[]> {
    const rows = await db.query(
        `SELECT p.id, p.version, p.title, p.notes, p.status, p.link, p.createdat, p.updatedat,
                p.created_by, u.name AS created_by_name,
                (SELECT count(*)::int FROM project_comments c
                 WHERE c.project_id = p.project_id AND c.target_type = 'prototype' AND c.target_id = p.id) AS comment_count
         FROM project_prototypes p
         LEFT JOIN users u ON u.id = p.created_by
         WHERE p.project_id = $1
         ORDER BY p.version DESC`,
        [projectId]
    );
    const files = await db.query(
        `SELECT f.id, f.prototype_id, f.name, f.mimetype, octet_length(f.data)::int AS size, f.createdat,
                f.uploaded_by, u.name AS uploaded_by_name
         FROM project_prototype_files f
         JOIN project_prototypes p ON p.id = f.prototype_id
         LEFT JOIN users u ON u.id = f.uploaded_by
         WHERE p.project_id = $1
         ORDER BY f.createdat, f.id`,
        [projectId]
    );
    const images = await db.query(
        `SELECT ${IMAGE_COLUMNS}
         FROM project_prototype_images i
         JOIN project_prototypes p ON p.id = i.prototype_id
         LEFT JOIN users u ON u.id = i.uploaded_by
         WHERE p.project_id = $1
         ORDER BY i.position, i.id`,
        [projectId]
    );
    const links = await db.query<{ idea_id: number, prototype_id: number }>(
        `SELECT l.idea_id, l.prototype_id
         FROM project_idea_prototypes l
         JOIN project_prototypes p ON p.id = l.prototype_id
         WHERE p.project_id = $1`,
        [projectId]
    );

    return rows.rows.map((r: any): Prototype => ({
        id: r.id,
        version: r.version,
        title: r.title,
        notes: r.notes,
        status: r.status,
        link: r.link,
        createdBy: userRef(r.created_by, r.created_by_name),
        createdAt: r.createdat,
        updatedAt: r.updatedat,
        files: files.rows.filter((f: any) => f.prototype_id === r.id).map(toPrototypeFile),
        images: images.rows.filter((i: any) => i.prototype_id === r.id).map(toPrototypeImage),
        ideaIds: links.rows.filter((l) => l.prototype_id === r.id).map((l) => l.idea_id),
        commentCount: r.comment_count
    }));
}

const IMAGE_COLUMNS = `
    i.id, i.prototype_id, i.name, i.mimetype, octet_length(i.data)::int AS size, i.caption, i.createdat,
    i.uploaded_by, u.name AS uploaded_by_name
`;

function toPrototypeImage(i: any): PrototypeImage {
    return {
        id: i.id,
        name: i.name,
        mimetype: i.mimetype,
        size: i.size,
        caption: i.caption,
        uploadedBy: userRef(i.uploaded_by, i.uploaded_by_name),
        createdAt: i.createdat
    };
}

function toPrototypeFile(f: any): PrototypeFile {
    return {
        id: f.id,
        name: f.name,
        mimetype: f.mimetype,
        size: f.size,
        uploadedBy: userRef(f.uploaded_by, f.uploaded_by_name),
        createdAt: f.createdat
    };
}

async function loadIdeas(db: Db, projectId: number, userId: number): Promise<Idea[]> {
    const rows = await db.query(
        `SELECT i.*, cu.name AS created_by_name, du.name AS decided_by_name,
                (SELECT count(*)::int FROM project_idea_votes v WHERE v.idea_id = i.id) AS votes,
                EXISTS (SELECT 1 FROM project_idea_votes v WHERE v.idea_id = i.id AND v.user_id = $2) AS voted,
                (SELECT count(*)::int FROM project_comments c
                 WHERE c.project_id = i.project_id AND c.target_type = 'idea' AND c.target_id = i.id) AS comment_count
         FROM project_ideas i
         LEFT JOIN users cu ON cu.id = i.created_by
         LEFT JOIN users du ON du.id = i.decided_by
         WHERE i.project_id = $1
         ORDER BY i.createdat DESC, i.id DESC`,
        [projectId, userId]
    );
    const tasks = await db.query(
        `SELECT t.id, t.idea_id, t.kind, t.text, t.done, t.done_at,
                t.done_by, du.name AS done_by_name, t.created_by, cu.name AS created_by_name
         FROM project_idea_tasks t
         JOIN project_ideas i ON i.id = t.idea_id
         LEFT JOIN users du ON du.id = t.done_by
         LEFT JOIN users cu ON cu.id = t.created_by
         WHERE i.project_id = $1
         ORDER BY t.createdat, t.id`,
        [projectId]
    );
    const links = await db.query<{ idea_id: number, prototype_id: number }>(
        `SELECT l.idea_id, l.prototype_id
         FROM project_idea_prototypes l
         JOIN project_ideas i ON i.id = l.idea_id
         WHERE i.project_id = $1`,
        [projectId]
    );

    return rows.rows.map((r: any): Idea => ({
        id: r.id,
        title: r.title,
        description: r.description,
        status: r.status,
        implementationPlan: r.implementation_plan,
        testPlan: r.test_plan,
        decidedBy: userRef(r.decided_by, r.decided_by_name),
        decidedAt: r.decided_at,
        decisionNote: r.decision_note,
        createdBy: userRef(r.created_by, r.created_by_name),
        createdAt: r.createdat,
        updatedAt: r.updatedat,
        votes: r.votes,
        voted: r.voted,
        tasks: tasks.rows
            .filter((t: any) => t.idea_id === r.id)
            .map((t: any): IdeaTask => ({
                id: t.id,
                kind: t.kind,
                text: t.text,
                done: t.done,
                doneBy: userRef(t.done_by, t.done_by_name),
                doneAt: t.done_at,
                createdBy: userRef(t.created_by, t.created_by_name)
            })),
        prototypeIds: links.rows.filter((l) => l.idea_id === r.id).map((l) => l.prototype_id),
        commentCount: r.comment_count
    }));
}

async function loadWork(db: Db, projectId: number, userId: number): Promise<ProjectWork> {
    // One after another: a transaction client runs one query at a time.
    const ideas = await loadIdeas(db, projectId, userId);
    const prototypes = await loadPrototypes(db, projectId);
    return { ideas, prototypes };
}

/** Ideas and prototypes of a project. */
async function get(projectId: number, userId: number): Promise<ProjectWork> {
    return read(async (db) => {
        await access(db, projectId, userId);
        return loadWork(db, projectId, userId);
    });
}

/**
 * Runs a change in a transaction after checking membership (the project row
 * is locked so concurrent changes are serialized) and answers with the board.
 */
function change(projectId: number, userId: number, fn: (db: Db, ctx: { isOwner: boolean }) => Promise<void>): Promise<ProjectWork> {
    return transaction(async (client) => {
        const ctx = await access(client, projectId, userId, { lock: true });
        await fn(client, ctx);
        return loadWork(client, projectId, userId);
    });
}

/* ---------- Lookups inside a project ---------- */

type PrototypeRow = { id: number, version: number, title: string, notes: string | null, status: PrototypeStatus, link: string | null, created_by: number | null };
type IdeaRow = { id: number, title: string, description: string | null, status: IdeaStatus, created_by: number | null, implementation_plan: string | null, test_plan: string | null };

async function findPrototype(db: Db, projectId: number, prototypeId: number): Promise<PrototypeRow> {
    const result = await db.query<PrototypeRow>(
        `SELECT id, version, title, notes, status, link, created_by FROM project_prototypes WHERE id = $1 AND project_id = $2`,
        [prototypeId, projectId]
    );
    if (!result.rows[0]) throw new AppError("Prototype not found!", 404);
    return result.rows[0];
}

async function findIdea(db: Db, projectId: number, ideaId: number): Promise<IdeaRow> {
    const result = await db.query<IdeaRow>(
        `SELECT id, title, description, status, created_by, implementation_plan, test_plan FROM project_ideas WHERE id = $1 AND project_id = $2`,
        [ideaId, projectId]
    );
    if (!result.rows[0]) throw new AppError("Idea not found!", 404);
    return result.rows[0];
}

/** Checks every id is an idea of this project; returns their titles. */
async function checkIdeas(db: Db, projectId: number, ideaIds: number[]): Promise<Map<number, string>> {
    const ids = [...new Set(ideaIds)];
    if (!ids.length) return new Map();
    const result = await db.query<{ id: number, title: string }>(
        `SELECT id, title FROM project_ideas WHERE project_id = $1 AND id = ANY($2::int[])`,
        [projectId, ids]
    );
    if (result.rows.length !== ids.length) throw new AppError("Idea not found!", 404);
    return new Map(result.rows.map((r) => [r.id, r.title]));
}

function canDelete(ctx: { isOwner: boolean }, createdBy: number | null, userId: number): boolean {
    return ctx.isOwner || createdBy === userId;
}

/* ---------- Prototypes ---------- */

async function insertPrototypeFiles(db: Db, prototypeId: number, files: ProjectFileInput[], userId: number): Promise<void> {
    for (const file of files) {
        if (!file.buffer?.length) throw new AppError(`${file.originalname} is empty!`, 400);
        await db.query(
            `INSERT INTO project_prototype_files (prototype_id, name, mimetype, data, uploaded_by) VALUES ($1, $2, $3, $4, $5)`,
            [prototypeId, file.originalname, file.mimetype || "application/octet-stream", file.buffer, userId]
        );
    }
}

/** New version: numbered one after the newest version of the project. */
async function createPrototype(data: PrototypeCreateInput): Promise<ProjectWork> {
    const { projectId, userId } = data;
    const title = data.title?.trim();
    if (!title) throw new AppError("Give the prototype a title!", 400);
    if ((data.files?.length ?? 0) > MAX_FILES_PER_PROTOTYPE) throw new AppError(`A prototype can have up to ${MAX_FILES_PER_PROTOTYPE} files.`, 400);

    return change(projectId, userId, async (db) => {
        const ideas = await checkIdeas(db, projectId, data.ideaIds ?? []);

        // The project row is locked, so two uploads can't get the same number.
        const inserted = await db.query<{ id: number, version: number }>(
            `INSERT INTO project_prototypes (project_id, version, title, notes, status, link, created_by)
             VALUES ($1, (SELECT COALESCE(MAX(version), 0) + 1 FROM project_prototypes WHERE project_id = $1), $2, $3, $4, $5, $6)
             RETURNING id, version`,
            [projectId, title, data.notes ?? null, data.status ?? "draft", data.link ?? null, userId]
        );
        const { id, version } = inserted.rows[0];

        await insertPrototypeFiles(db, id, data.files ?? [], userId);
        for (const ideaId of ideas.keys()) {
            await db.query(`INSERT INTO project_idea_prototypes (idea_id, prototype_id, linked_by) VALUES ($1, $2, $3)`, [ideaId, id, userId]);
        }

        const details = [
            `status ${STATUS_LABEL[data.status ?? "draft"]}`,
            data.files?.length ? plural(data.files.length, "file") : null,
            ideas.size ? `ideas: ${[...ideas.values()].join(", ")}` : null
        ].filter(Boolean).join(" · ");

        await ActivityService.log(db, {
            projectId, actorId: userId, action: "prototype.created",
            targetType: "prototype", targetId: id, targetLabel: protoLabel({ version, title }), summary: details
        });
    });
}

async function editPrototype(data: PrototypeEditInput): Promise<ProjectWork> {
    const { projectId, prototypeId, userId } = data;

    return change(projectId, userId, async (db) => {
        const current = await findPrototype(db, projectId, prototypeId);
        const changes: string[] = [];
        const updates: [string, unknown][] = [];

        if (data.title !== undefined) {
            const title = data.title?.trim();
            if (!title) throw new AppError("Give the prototype a title!", 400);
            if (title !== current.title) {
                updates.push(["title", title]);
                changes.push(`renamed from "${current.title}"`);
            }
        }
        if (data.notes !== undefined && (data.notes ?? null) !== current.notes) {
            updates.push(["notes", data.notes]);
            changes.push("notes edited");
        }
        if (data.status !== undefined && data.status !== current.status) {
            updates.push(["status", data.status]);
            changes.push(`status ${STATUS_LABEL[current.status]} → ${STATUS_LABEL[data.status]}`);
        }
        if (data.link !== undefined && (data.link ?? null) !== current.link) {
            updates.push(["link", data.link]);
            changes.push(data.link ? "link set" : "link removed");
        }

        if (updates.length) {
            // Column names come from the fixed list above, never from the request.
            const set = updates.map(([column], i) => `${column} = $${i + 2}`).join(", ");
            await db.query(`UPDATE project_prototypes SET ${set}, updatedat = now() WHERE id = $1`, [prototypeId, ...updates.map(([, v]) => v)]);
        }

        const removeIds = [...new Set(data.removeFileIds ?? [])];
        if (removeIds.length) {
            const removed = await db.query<{ name: string }>(
                `DELETE FROM project_prototype_files WHERE prototype_id = $1 AND id = ANY($2::int[]) RETURNING name`,
                [prototypeId, removeIds]
            );
            if (removed.rowCount !== removeIds.length) throw new AppError("File not found!", 404);
            changes.push(`removed ${removed.rows.map((r) => r.name).join(", ")}`);
        }

        const files = data.files ?? [];
        if (files.length) {
            const count = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM project_prototype_files WHERE prototype_id = $1`, [prototypeId]);
            if (count.rows[0].n + files.length > MAX_FILES_PER_PROTOTYPE) {
                throw new AppError(`A prototype can have up to ${MAX_FILES_PER_PROTOTYPE} files.`, 400);
            }
            await insertPrototypeFiles(db, prototypeId, files, userId);
            changes.push(`added ${files.map((f) => f.originalname).join(", ")}`);
        }

        if (data.ideaIds !== undefined) {
            const ideas = await checkIdeas(db, projectId, data.ideaIds);
            const before = await db.query<{ idea_id: number, title: string }>(
                `SELECT l.idea_id, i.title FROM project_idea_prototypes l JOIN project_ideas i ON i.id = l.idea_id WHERE l.prototype_id = $1`,
                [prototypeId]
            );
            const had = new Map(before.rows.map((r) => [r.idea_id, r.title]));
            const added = [...ideas.keys()].filter((id) => !had.has(id));
            const dropped = [...had.keys()].filter((id) => !ideas.has(id));

            if (dropped.length) {
                await db.query(`DELETE FROM project_idea_prototypes WHERE prototype_id = $1 AND idea_id = ANY($2::int[])`, [prototypeId, dropped]);
                changes.push(`unlinked ${dropped.map((id) => `"${had.get(id)}"`).join(", ")}`);
            }
            for (const ideaId of added) {
                await db.query(`INSERT INTO project_idea_prototypes (idea_id, prototype_id, linked_by) VALUES ($1, $2, $3)`, [ideaId, prototypeId, userId]);
            }
            if (added.length) changes.push(`linked ${added.map((id) => `"${ideas.get(id)}"`).join(", ")}`);
        }

        if (!changes.length) return;
        if (!updates.length) await db.query(`UPDATE project_prototypes SET updatedat = now() WHERE id = $1`, [prototypeId]);

        await ActivityService.log(db, {
            projectId, actorId: userId,
            action: data.status !== undefined && data.status !== current.status ? "prototype.status" : "prototype.updated",
            targetType: "prototype", targetId: prototypeId,
            targetLabel: protoLabel({ version: current.version, title: (updates.find(([c]) => c === "title")?.[1] as string) ?? current.title }),
            summary: changes.join(" · ")
        });
    });
}

async function removePrototype(projectId: number, prototypeId: number, userId: number): Promise<ProjectWork> {
    return change(projectId, userId, async (db, ctx) => {
        const current = await findPrototype(db, projectId, prototypeId);
        if (!canDelete(ctx, current.created_by, userId)) {
            throw new AppError("Only the person who added it or the project owner can delete this prototype.", 403);
        }

        await db.query(`DELETE FROM project_comments WHERE project_id = $1 AND target_type = 'prototype' AND target_id = $2`, [projectId, prototypeId]);
        await db.query(`DELETE FROM project_prototypes WHERE id = $1`, [prototypeId]);
        await ActivityService.log(db, {
            projectId, actorId: userId, action: "prototype.deleted",
            targetType: "prototype", targetId: prototypeId, targetLabel: protoLabel(current)
        });
    });
}

/** One prototype file with its contents (base64). */
async function prototypeFile(projectId: number, fileId: number, userId: number): Promise<PrototypeFile> {
    return read(async (db) => {
        await access(db, projectId, userId);
        const result = await db.query(
            `SELECT f.id, f.name, f.mimetype, octet_length(f.data)::int AS size, f.createdat, f.data,
                    f.uploaded_by, u.name AS uploaded_by_name
             FROM project_prototype_files f
             JOIN project_prototypes p ON p.id = f.prototype_id
             LEFT JOIN users u ON u.id = f.uploaded_by
             WHERE f.id = $1 AND p.project_id = $2`,
            [fileId, projectId]
        );
        const row = result.rows[0];
        if (!row) throw new AppError("File not found!", 404);
        return { ...toPrototypeFile(row), data: Buffer.from(row.data).toString("base64") };
    });
}

/* ---------- Prototype images ---------- */

/**
 * The image type, read from the file's first bytes. The name and the type
 * the browser sent are ignored, so a renamed file can't pass as an image.
 * SVG isn't accepted: it can carry scripts.
 */
function detectImageType(buffer: Buffer): ImageType | null {
    if (buffer.length < 12) return null;
    if (buffer[0] === 0x89 && buffer.subarray(1, 4).toString("latin1") === "PNG") return "image/png";
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
    const head = buffer.subarray(0, 6).toString("latin1");
    if (head === "GIF87a" || head === "GIF89a") return "image/gif";
    if (buffer.subarray(0, 4).toString("latin1") === "RIFF" && buffer.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
    if (buffer.subarray(4, 8).toString("latin1") === "ftyp" && /^avi[fs]$/.test(buffer.subarray(8, 12).toString("latin1"))) return "image/avif";
    return null;
}

/** Any member adds images; they go to the end of the gallery. */
async function addImages(data: PrototypeImageInput): Promise<ProjectWork> {
    const { projectId, prototypeId, userId, images } = data;
    if (!images.length) throw new AppError("Choose at least one image!", 400);

    const typed = images.map((image) => {
        const type = image.buffer?.length ? detectImageType(image.buffer) : null;
        if (!type) throw new AppError(`${image.originalname} isn't a PNG, JPEG, GIF, WebP or AVIF image.`, 415);
        return { image, type };
    });

    return change(projectId, userId, async (db) => {
        const proto = await findPrototype(db, projectId, prototypeId);
        const count = await db.query<{ n: number, last: number }>(
            `SELECT count(*)::int AS n, COALESCE(MAX(position), -1)::int AS last FROM project_prototype_images WHERE prototype_id = $1`,
            [prototypeId]
        );
        const { n, last } = count.rows[0];
        if (n + images.length > MAX_IMAGES_PER_PROTOTYPE) {
            throw new AppError(`A prototype can have up to ${MAX_IMAGES_PER_PROTOTYPE} images (${n} already).`, 400);
        }

        for (const [i, { image, type }] of typed.entries()) {
            const caption = data.captions?.[i]?.trim().slice(0, 300) || null;
            await db.query(
                `INSERT INTO project_prototype_images (prototype_id, name, mimetype, data, caption, position, uploaded_by)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [prototypeId, image.originalname.slice(0, 255), type, image.buffer, caption, last + 1 + i, userId]
            );
        }
        await db.query(`UPDATE project_prototypes SET updatedat = now() WHERE id = $1`, [prototypeId]);

        const names = images.map((f) => f.originalname);
        await ActivityService.log(db, {
            projectId, actorId: userId, action: "prototype.images",
            targetType: "prototype", targetId: prototypeId, targetLabel: protoLabel(proto),
            summary: `added ${plural(images.length, "image")}: ${names.join(", ")}`
        });
    });
}

type ImageRow = { id: number, prototype_id: number, name: string, caption: string | null, position: number, version: number, title: string };

async function findImage(db: Db, projectId: number, imageId: number): Promise<ImageRow> {
    const result = await db.query<ImageRow>(
        `SELECT i.id, i.prototype_id, i.name, i.caption, i.position, p.version, p.title
         FROM project_prototype_images i
         JOIN project_prototypes p ON p.id = i.prototype_id
         WHERE i.id = $1 AND p.project_id = $2`,
        [imageId, projectId]
    );
    if (!result.rows[0]) throw new AppError("Image not found!", 404);
    return result.rows[0];
}

/** Caption and "make it the cover"; any member. */
async function editImage(data: PrototypeImageEditInput): Promise<ProjectWork> {
    const { projectId, imageId, userId } = data;

    return change(projectId, userId, async (db) => {
        const image = await findImage(db, projectId, imageId);
        const changes: string[] = [];

        if (data.caption !== undefined) {
            const caption = data.caption?.trim().slice(0, 300) || null;
            if (caption !== image.caption) {
                await db.query(`UPDATE project_prototype_images SET caption = $2 WHERE id = $1`, [imageId, caption]);
                changes.push(caption ? `captioned ${image.name}: "${caption}"` : `removed the caption of ${image.name}`);
            }
        }
        if (data.cover) {
            const first = await db.query<{ min: number, id: number }>(
                `SELECT position AS min, id FROM project_prototype_images WHERE prototype_id = $1 ORDER BY position, id LIMIT 1`,
                [image.prototype_id]
            );
            if (first.rows[0].id !== imageId) {
                await db.query(`UPDATE project_prototype_images SET position = $2 WHERE id = $1`, [imageId, first.rows[0].min - 1]);
                changes.push(`made ${image.name} the cover image`);
            }
        }
        if (!changes.length) return;

        await ActivityService.log(db, {
            projectId, actorId: userId, action: "prototype.images",
            targetType: "prototype", targetId: image.prototype_id, targetLabel: protoLabel(image), summary: changes.join(" · ")
        });
    });
}

/** Any member, like the prototype's files; the history keeps who did it. */
async function removeImage(projectId: number, imageId: number, userId: number): Promise<ProjectWork> {
    return change(projectId, userId, async (db) => {
        const image = await findImage(db, projectId, imageId);
        await db.query(`DELETE FROM project_prototype_images WHERE id = $1`, [imageId]);
        await ActivityService.log(db, {
            projectId, actorId: userId, action: "prototype.images",
            targetType: "prototype", targetId: image.prototype_id, targetLabel: protoLabel(image), summary: `removed image ${image.name}`
        });
    });
}

/** The image's bytes and type, for serving it as is. */
async function imageData(projectId: number, imageId: number, userId: number): Promise<{ data: Buffer, mimetype: ImageType, name: string }> {
    return read(async (db) => {
        await access(db, projectId, userId);
        const result = await db.query(
            `SELECT i.data, i.mimetype, i.name
             FROM project_prototype_images i
             JOIN project_prototypes p ON p.id = i.prototype_id
             WHERE i.id = $1 AND p.project_id = $2`,
            [imageId, projectId]
        );
        if (!result.rows[0]) throw new AppError("Image not found!", 404);
        return result.rows[0];
    });
}

/* ---------- Ideas ---------- */

async function createIdea(data: IdeaCreateInput): Promise<ProjectWork> {
    const title = data.title?.trim();
    if (!title) throw new AppError("Give the idea a title!", 400);

    return change(data.projectId, data.userId, async (db) => {
        const inserted = await db.query<{ id: number }>(
            `INSERT INTO project_ideas (project_id, title, description, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
            [data.projectId, title, data.description ?? null, data.userId]
        );
        await ActivityService.log(db, {
            projectId: data.projectId, actorId: data.userId, action: "idea.created",
            targetType: "idea", targetId: inserted.rows[0].id, targetLabel: title
        });
    });
}

/** Title and description: whoever added the idea, or the owner. */
async function editIdea(data: IdeaEditInput): Promise<ProjectWork> {
    return change(data.projectId, data.userId, async (db, ctx) => {
        const idea = await findIdea(db, data.projectId, data.ideaId);
        if (!canDelete(ctx, idea.created_by, data.userId)) {
            throw new AppError("Only the person who added the idea or the project owner can edit it.", 403);
        }

        const changes: string[] = [];
        const title = data.title === undefined ? idea.title : data.title.trim();
        if (!title) throw new AppError("Give the idea a title!", 400);
        if (title !== idea.title) changes.push(`renamed from "${idea.title}"`);
        const description = data.description === undefined ? idea.description : data.description;
        if ((description ?? null) !== idea.description) changes.push("description edited");
        if (!changes.length) return;

        await db.query(`UPDATE project_ideas SET title = $2, description = $3, updatedat = now() WHERE id = $1`, [idea.id, title, description ?? null]);
        await ActivityService.log(db, {
            projectId: data.projectId, actorId: data.userId, action: "idea.updated",
            targetType: "idea", targetId: idea.id, targetLabel: title, summary: changes.join(" · ")
        });
    });
}

async function removeIdea(projectId: number, ideaId: number, userId: number): Promise<ProjectWork> {
    return change(projectId, userId, async (db, ctx) => {
        const idea = await findIdea(db, projectId, ideaId);
        if (!canDelete(ctx, idea.created_by, userId)) {
            throw new AppError("Only the person who added the idea or the project owner can delete it.", 403);
        }
        await db.query(`DELETE FROM project_comments WHERE project_id = $1 AND target_type = 'idea' AND target_id = $2`, [projectId, ideaId]);
        await db.query(`DELETE FROM project_ideas WHERE id = $1`, [ideaId]);
        await ActivityService.log(db, {
            projectId, actorId: userId, action: "idea.deleted", targetType: "idea", targetId: ideaId, targetLabel: idea.title
        });
    });
}

async function voteIdea(projectId: number, ideaId: number, userId: number, vote: boolean): Promise<ProjectWork> {
    return change(projectId, userId, async (db) => {
        const idea = await findIdea(db, projectId, ideaId);
        const result = vote
            ? await db.query(`INSERT INTO project_idea_votes (idea_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [ideaId, userId])
            : await db.query(`DELETE FROM project_idea_votes WHERE idea_id = $1 AND user_id = $2`, [ideaId, userId]);
        if (!result.rowCount) return;

        await ActivityService.log(db, {
            projectId, actorId: userId, action: vote ? "idea.voted" : "idea.unvoted",
            targetType: "idea", targetId: ideaId, targetLabel: idea.title
        });
    });
}

const STATUS_ACTION: Record<IdeaStatus, string> = {
    open: "idea.reopened",
    approved: "idea.approved",
    in_progress: "idea.started",
    done: "idea.done",
    rejected: "idea.rejected"
};

/**
 * Owner: approve, reject or reopen. Members: move an approved idea to
 * "in progress" or "done" (and back).
 */
async function setIdeaStatus(data: IdeaStatusInput): Promise<ProjectWork> {
    const { projectId, ideaId, userId, status } = data;

    return change(projectId, userId, async (db, ctx) => {
        const idea = await findIdea(db, projectId, ideaId);
        if (idea.status === status) return;

        // Approving an open/rejected idea is a decision; moving a started idea
        // back to "approved" is just progress tracking.
        const isDecision = (status === "approved" && !PLANNED.includes(idea.status)) || status === "rejected" || status === "open";
        if (isDecision && !ctx.isOwner) {
            throw new AppError("Only the project owner can approve, reject or reopen ideas.", 403);
        }
        if ((status === "in_progress" || status === "done") && !PLANNED.includes(idea.status)) {
            throw new AppError("The idea has to be approved first.", 400);
        }

        const note = data.note?.trim() || null;
        if (isDecision) {
            await db.query(
                `UPDATE project_ideas
                 SET status = $2::varchar, decided_by = $3, decided_at = CASE WHEN $2::varchar = 'open' THEN NULL ELSE now() END,
                     decision_note = $4, updatedat = now()
                 WHERE id = $1`,
                [ideaId, status, status === "open" ? null : userId, status === "open" ? null : note]
            );
        } else {
            await db.query(`UPDATE project_ideas SET status = $2, updatedat = now() WHERE id = $1`, [ideaId, status]);
        }

        await ActivityService.log(db, {
            projectId, actorId: userId, action: STATUS_ACTION[status], targetType: "idea", targetId: ideaId, targetLabel: idea.title,
            summary: [`${STATUS_LABEL[idea.status]} → ${STATUS_LABEL[status]}`, note && `"${note}"`].filter(Boolean).join(" · ")
        });
    });
}

function requirePlanned(idea: IdeaRow) {
    if (!PLANNED.includes(idea.status)) throw new AppError("Approve the idea before planning it.", 400);
}

async function setIdeaPlan(data: IdeaPlanInput): Promise<ProjectWork> {
    return change(data.projectId, data.userId, async (db) => {
        const idea = await findIdea(db, data.projectId, data.ideaId);
        requirePlanned(idea);

        const impl = data.implementationPlan === undefined ? idea.implementation_plan : data.implementationPlan;
        const test = data.testPlan === undefined ? idea.test_plan : data.testPlan;
        const changes = [
            (impl ?? null) !== idea.implementation_plan && "implementation plan",
            (test ?? null) !== idea.test_plan && "test plan"
        ].filter(Boolean);
        if (!changes.length) return;

        await db.query(
            `UPDATE project_ideas SET implementation_plan = $2, test_plan = $3, updatedat = now() WHERE id = $1`,
            [idea.id, impl ?? null, test ?? null]
        );
        await ActivityService.log(db, {
            projectId: data.projectId, actorId: data.userId, action: "idea.planned",
            targetType: "idea", targetId: idea.id, targetLabel: idea.title, summary: `edited ${changes.join(" and ")}`
        });
    });
}

/* ---------- Plan checklist ---------- */

const KIND_LABEL: Record<TaskKind, string> = { implement: "step", test: "test" };

async function addTask(projectId: number, ideaId: number, userId: number, kind: TaskKind, text: string): Promise<ProjectWork> {
    const value = text?.trim();
    if (!value) throw new AppError("The task needs a text!", 400);

    return change(projectId, userId, async (db) => {
        const idea = await findIdea(db, projectId, ideaId);
        requirePlanned(idea);

        const count = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM project_idea_tasks WHERE idea_id = $1`, [ideaId]);
        if (count.rows[0].n >= MAX_TASKS_PER_IDEA) throw new AppError(`An idea can have up to ${MAX_TASKS_PER_IDEA} tasks.`, 400);

        await db.query(`INSERT INTO project_idea_tasks (idea_id, kind, text, created_by) VALUES ($1, $2, $3, $4)`, [ideaId, kind, value, userId]);
        await ActivityService.log(db, {
            projectId, actorId: userId, action: "task.added", targetType: "idea", targetId: ideaId, targetLabel: idea.title,
            summary: `${KIND_LABEL[kind]}: ${value}`
        });
    });
}

type TaskRow = { id: number, idea_id: number, kind: TaskKind, text: string, done: boolean, idea_title: string, idea_status: IdeaStatus };

async function findTask(db: Db, projectId: number, taskId: number): Promise<TaskRow> {
    const result = await db.query<TaskRow>(
        `SELECT t.id, t.idea_id, t.kind, t.text, t.done, i.title AS idea_title, i.status AS idea_status
         FROM project_idea_tasks t
         JOIN project_ideas i ON i.id = t.idea_id
         WHERE t.id = $1 AND i.project_id = $2`,
        [taskId, projectId]
    );
    if (!result.rows[0]) throw new AppError("Task not found!", 404);
    return result.rows[0];
}

/** Ticking the first task of an approved idea moves it to "in progress". */
async function setTaskDone(projectId: number, taskId: number, userId: number, done: boolean): Promise<ProjectWork> {
    return change(projectId, userId, async (db) => {
        const task = await findTask(db, projectId, taskId);
        if (!PLANNED.includes(task.idea_status)) throw new AppError("Approve the idea before working on its plan.", 400);
        if (task.done === done) return;

        await db.query(
            `UPDATE project_idea_tasks
             SET done = $2::boolean, done_by = CASE WHEN $2::boolean THEN $3::int END, done_at = CASE WHEN $2::boolean THEN now() END
             WHERE id = $1`,
            [taskId, done, userId]
        );

        const passed = task.kind === "test";
        await ActivityService.log(db, {
            projectId, actorId: userId,
            action: done ? (passed ? "task.passed" : "task.completed") : "task.reopened",
            targetType: "idea", targetId: task.idea_id, targetLabel: task.idea_title,
            summary: `${KIND_LABEL[task.kind]}: ${task.text}`
        });

        if (done && task.idea_status === "approved") {
            await db.query(`UPDATE project_ideas SET status = 'in_progress', updatedat = now() WHERE id = $1`, [task.idea_id]);
            await ActivityService.log(db, {
                projectId, actorId: userId, action: "idea.started", targetType: "idea", targetId: task.idea_id, targetLabel: task.idea_title,
                summary: "approved → in progress (first task done)"
            });
        }
    });
}

async function removeTask(projectId: number, taskId: number, userId: number): Promise<ProjectWork> {
    return change(projectId, userId, async (db) => {
        const task = await findTask(db, projectId, taskId);
        await db.query(`DELETE FROM project_idea_tasks WHERE id = $1`, [taskId]);
        await ActivityService.log(db, {
            projectId, actorId: userId, action: "task.removed", targetType: "idea", targetId: task.idea_id, targetLabel: task.idea_title,
            summary: `${KIND_LABEL[task.kind]}: ${task.text}`
        });
    });
}

/* ---------- Idea ↔ prototype ---------- */

async function linkIdea(projectId: number, ideaId: number, prototypeId: number, userId: number, linked: boolean): Promise<ProjectWork> {
    return change(projectId, userId, async (db) => {
        const idea = await findIdea(db, projectId, ideaId);
        const proto = await findPrototype(db, projectId, prototypeId);

        const result = linked
            ? await db.query(
                `INSERT INTO project_idea_prototypes (idea_id, prototype_id, linked_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
                [ideaId, prototypeId, userId]
            )
            : await db.query(`DELETE FROM project_idea_prototypes WHERE idea_id = $1 AND prototype_id = $2`, [ideaId, prototypeId]);
        if (!result.rowCount) return;

        await ActivityService.log(db, {
            projectId, actorId: userId, action: linked ? "idea.linked" : "idea.unlinked",
            targetType: "idea", targetId: ideaId, targetLabel: idea.title,
            summary: `${linked ? "linked to" : "unlinked from"} ${protoLabel(proto)}`
        });
    });
}

/* ---------- Comments ---------- */

/** Name of the commented item, after checking it belongs to the project. */
async function targetLabel(db: Db, projectId: number, type: CommentTarget, id: number): Promise<string> {
    if (type === "idea") return (await findIdea(db, projectId, id)).title;
    return protoLabel(await findPrototype(db, projectId, id));
}

async function listComments(projectId: number, type: CommentTarget, targetId: number, userId: number): Promise<ProjectComment[]> {
    return read(async (db) => {
        await access(db, projectId, userId);
        await targetLabel(db, projectId, type, targetId);
        return queryComments(db, projectId, type, targetId);
    });
}

async function queryComments(db: Db, projectId: number, type: CommentTarget, targetId: number): Promise<ProjectComment[]> {
    const result = await db.query(
        `SELECT c.id, c.body, c.createdat, c.author, u.name AS author_name
         FROM project_comments c
         LEFT JOIN users u ON u.id = c.author
         WHERE c.project_id = $1 AND c.target_type = $2 AND c.target_id = $3
         ORDER BY c.createdat, c.id`,
        [projectId, type, targetId]
    );
    return result.rows.map((r: any) => ({ id: r.id, body: r.body, author: userRef(r.author, r.author_name), createdAt: r.createdat }));
}

async function addComment(projectId: number, type: CommentTarget, targetId: number, userId: number, body: string): Promise<ProjectComment[]> {
    const text = body?.trim();
    if (!text) throw new AppError("Write something first!", 400);

    return transaction(async (db) => {
        await access(db, projectId, userId);
        const label = await targetLabel(db, projectId, type, targetId);
        await db.query(
            `INSERT INTO project_comments (project_id, target_type, target_id, body, author) VALUES ($1, $2, $3, $4, $5)`,
            [projectId, type, targetId, text, userId]
        );
        await ActivityService.log(db, {
            projectId, actorId: userId, action: "comment.added", targetType: type, targetId, targetLabel: label,
            summary: text.length > 140 ? `${text.slice(0, 140)}…` : text
        });
        return queryComments(db, projectId, type, targetId);
    });
}

async function removeComment(projectId: number, commentId: number, userId: number): Promise<ProjectComment[]> {
    return transaction(async (db) => {
        const { isOwner } = await access(db, projectId, userId);
        const found = await db.query<{ target_type: CommentTarget, target_id: number, author: number | null, body: string }>(
            `SELECT target_type, target_id, author, body FROM project_comments WHERE id = $1 AND project_id = $2`,
            [commentId, projectId]
        );
        const comment = found.rows[0];
        if (!comment) throw new AppError("Comment not found!", 404);
        if (!isOwner && comment.author !== userId) throw new AppError("You can only delete your own comments.", 403);

        const label = await targetLabel(db, projectId, comment.target_type, comment.target_id).catch(() => undefined);
        await db.query(`DELETE FROM project_comments WHERE id = $1`, [commentId]);
        await ActivityService.log(db, {
            projectId, actorId: userId, action: "comment.deleted", targetType: comment.target_type, targetId: comment.target_id, targetLabel: label,
            summary: comment.body.length > 140 ? `${comment.body.slice(0, 140)}…` : comment.body
        });
        return queryComments(db, projectId, comment.target_type, comment.target_id);
    });
}

export = {
    get,
    createPrototype,
    editPrototype,
    removePrototype,
    prototypeFile,
    addImages,
    editImage,
    removeImage,
    imageData,
    createIdea,
    editIdea,
    removeIdea,
    voteIdea,
    setIdeaStatus,
    setIdeaPlan,
    addTask,
    setTaskDone,
    removeTask,
    linkIdea,
    listComments,
    addComment,
    removeComment
};
