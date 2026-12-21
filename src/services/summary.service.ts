import pool from "../db/pool.db";
import { AppError } from "../util/app.error";
import logger from "../util/logger";
import StudyChatService from "./study-chat.service";
import {
    SavedItemInput,
    SavedSummary,
    SummaryRecord,
    SummarySaveInput,
    SummaryUpdateInput
} from "../types/summaries/summary.types";

/** Summary row plus the linked exam and subject (null when unlinked or deleted). */
type SummaryRow = SummaryRecord & {
    exam_name: string | null,
    exam_date: Date | null,
    subject_name: string | null,
    subject_color: string | null
};

const SELECT = `
    SELECT s.id, s.owner, s.kind, s.title, s.content, s.provided_information, s.additional_data,
           s.additional_files, s.model, s.exam_id, s.subject_id, s.source_text, s.worksheet_ids,
           s.createdat, s.updatedat, e.name AS exam_name, e.date AS exam_date, sub.name AS subject_name, sub.color AS subject_color
    FROM summaries s
    LEFT JOIN exams e ON e.id = s.exam_id
    LEFT JOIN subjects sub ON sub.id = s.subject_id
`;

function rethrow(err: unknown): never {
    if (err instanceof AppError) throw err;

    logger.error(err);
    throw new AppError("Internal Server Error", 500);
}

function toSummary(row: SummaryRow, withContent: boolean): SavedSummary {
    return {
        id: row.id,
        kind: row.kind,
        title: row.title,
        ...(withContent && { content: row.content }),
        provided_information: row.provided_information ?? [],
        additional_data: row.additional_data ?? [],
        additional_files: row.additional_files ?? [],
        model: row.model,
        exam: row.exam_id != null && row.exam_name != null
            ? { id: row.exam_id, name: row.exam_name, date: row.exam_date ?? "" }
            : null,
        subject: row.subject_id != null && row.subject_name != null
            ? { id: row.subject_id, name: row.subject_name, color: row.subject_color ?? "" }
            : null,
        ...(withContent && { source_text: row.source_text }),
        worksheetIds: row.worksheet_ids ?? [],
        createdAt: row.createdat,
        updatedAt: row.updatedat
    };
}

async function getRow(summaryId: number, userId: number): Promise<SummaryRow> {
    const result = await pool.query<SummaryRow>(`${SELECT} WHERE s.id = $1 AND s.owner = $2`, [summaryId, userId]);
    const row = result.rows[0];
    if (!row) throw new AppError("Summary not found!", 404);
    return row;
}

/**
 * Checks the exam and subject belong to the user. When only an exam is
 * given, its subject is used.
 */
async function resolveLinks(userId: number, examId?: number | null, subjectId?: number | null) {
    let examSubject: number | null = null;

    if (examId != null) {
        const exam = await pool.query<{ subject: number }>(
            `SELECT subject FROM exams WHERE id = $1 AND owner = $2`,
            [examId, userId]
        );
        if (!exam.rows[0]) throw new AppError("Exam not found!", 404);
        examSubject = exam.rows[0].subject;
    }

    if (subjectId != null) {
        const found = await pool.query(`SELECT 1 FROM subjects WHERE id = $1 AND owner = $2`, [subjectId, userId]);
        if (found.rowCount === 0) throw new AppError("Subject not found!", 404);
    }

    return { examId: examId ?? null, subjectId: subjectId ?? examSubject };
}

async function save(data: SummarySaveInput): Promise<SavedSummary> {
    if (!data) throw new AppError("Please provide the needed data!", 400);
    const { userId, kind, title, content } = data;

    if (kind === "exam" && data.examId == null) {
        throw new AppError("Please provide the exam of this summary!", 400);
    }

    try {
        const links = await resolveLinks(userId, data.examId, data.subjectId);

        const result = await pool.query<Pick<SummaryRecord, "id">>(
            `INSERT INTO summaries (owner, kind, title, content, provided_information, additional_data,
                                    additional_files, model, exam_id, subject_id, source_text, worksheet_ids)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
             RETURNING id`,
            [
                userId,
                kind,
                title,
                content,
                data.provided_information ?? [],
                data.additional_data ?? [],
                data.additional_files ?? [],
                data.model ?? null,
                links.examId,
                links.subjectId,
                data.source_text || null,
                data.worksheetIds ?? []
            ]
        );

        if (result.rowCount !== 1) throw new AppError("Could not save summary!", 500);

        return toSummary(await getRow(result.rows[0].id, userId), true);
    } catch (err) {
        rethrow(err);
    }
}

/** Every saved summary of the user, newest first, without the content. */
async function get(userId: number): Promise<SavedSummary[]> {
    try {
        const result = await pool.query<SummaryRow>(
            `${SELECT} WHERE s.owner = $1 ORDER BY s.createdat DESC, s.id DESC`,
            [userId]
        );
        return result.rows.map((row) => toSummary(row, false));
    } catch (err) {
        rethrow(err);
    }
}

async function getSpecific(data: SavedItemInput): Promise<SavedSummary> {
    try {
        return toSummary(await getRow(data.id, data.userId), true);
    } catch (err) {
        rethrow(err);
    }
}

async function edit(data: SummaryUpdateInput): Promise<SavedSummary> {
    const { summaryId, userId } = data;

    const updates: [string, unknown][] = [];
    if (data.title !== undefined) updates.push(["title", data.title]);
    if (data.content !== undefined) updates.push(["content", data.content]);

    try {
        if (updates.length) {
            // Column names come from the fixed list above, never from the request.
            const set = updates.map(([column], i) => `${column} = $${i + 3}`).join(", ");
            const result = await pool.query(
                `UPDATE summaries SET ${set}, updatedat = now() WHERE id = $1 AND owner = $2`,
                [summaryId, userId, ...updates.map(([, value]) => value)]
            );
            if (result.rowCount !== 1) throw new AppError("Summary not found!", 404);
        }

        return toSummary(await getRow(summaryId, userId), true);
    } catch (err) {
        rethrow(err);
    }
}

async function remove(data: SavedItemInput): Promise<void> {
    try {
        const result = await pool.query(`DELETE FROM summaries WHERE id = $1 AND owner = $2`, [data.id, data.userId]);
        if (result.rowCount !== 1) throw new AppError("Summary not found!", 404);
        await StudyChatService.removeFor(pool, data.userId, "summary", data.id);
    } catch (err) {
        rethrow(err);
    }
}

export = {
    save,
    get,
    getSpecific,
    edit,
    remove
};
