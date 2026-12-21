import pool from "../db/pool.db";
import { AppError } from "../util/app.error";
import logger from "../util/logger";
import StudyChatService from "./study-chat.service";
import {
    QuizAttemptInput,
    QuizRecord,
    QuizSaveInput,
    QuizUpdateInput,
    SavedItemInput,
    SavedQuiz
} from "../types/summaries/summary.types";

/** Quiz row plus the linked subject (null when unlinked or deleted). */
type QuizRow = QuizRecord & {
    question_count: number,
    subject_name: string | null,
    subject_color: string | null
};

const SELECT = `
    SELECT q.id, q.owner, q.title, q.questions, jsonb_array_length(q.questions) AS question_count,
           q.provided_information, q.additional_data, q.additional_files, q.model, q.subject_id, q.worksheet_ids, q.attempts,
           q.createdat, q.updatedat, sub.name AS subject_name, sub.color AS subject_color
    FROM quizzes q
    LEFT JOIN subjects sub ON sub.id = q.subject_id
`;

function rethrow(err: unknown): never {
    if (err instanceof AppError) throw err;

    logger.error(err);
    throw new AppError("Internal Server Error", 500);
}

function toQuiz(row: QuizRow, withQuestions: boolean): SavedQuiz {
    return {
        id: row.id,
        title: row.title,
        question_count: row.question_count,
        ...(withQuestions && { questions: row.questions }),
        provided_information: row.provided_information ?? [],
        additional_data: row.additional_data ?? [],
        additional_files: row.additional_files ?? [],
        model: row.model,
        subject: row.subject_id != null && row.subject_name != null
            ? { id: row.subject_id, name: row.subject_name, color: row.subject_color ?? "" }
            : null,
        worksheetIds: row.worksheet_ids ?? [],
        attempts: row.attempts ?? [],
        createdAt: row.createdat,
        updatedAt: row.updatedat
    };
}

async function getRow(quizId: number, userId: number): Promise<QuizRow> {
    const result = await pool.query<QuizRow>(`${SELECT} WHERE q.id = $1 AND q.owner = $2`, [quizId, userId]);
    const row = result.rows[0];
    if (!row) throw new AppError("Quiz not found!", 404);
    return row;
}

async function save(data: QuizSaveInput): Promise<SavedQuiz> {
    if (!data) throw new AppError("Please provide the needed data!", 400);
    const { userId, title, questions, subjectId } = data;

    try {
        if (subjectId != null) {
            const found = await pool.query(`SELECT 1 FROM subjects WHERE id = $1 AND owner = $2`, [subjectId, userId]);
            if (found.rowCount === 0) throw new AppError("Subject not found!", 404);
        }

        const result = await pool.query<Pick<QuizRecord, "id">>(
            `INSERT INTO quizzes (owner, title, questions, provided_information, additional_data,
                                  additional_files, model, subject_id, worksheet_ids)
             VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9)
             RETURNING id`,
            [
                userId,
                title,
                JSON.stringify(questions),
                data.provided_information ?? [],
                data.additional_data ?? [],
                data.additional_files ?? [],
                data.model ?? null,
                subjectId ?? null,
                data.worksheetIds ?? []
            ]
        );

        if (result.rowCount !== 1) throw new AppError("Could not save quiz!", 500);

        return toQuiz(await getRow(result.rows[0].id, userId), true);
    } catch (err) {
        rethrow(err);
    }
}

/** Every saved quiz of the user, newest first, without the questions. */
async function get(userId: number): Promise<SavedQuiz[]> {
    try {
        const result = await pool.query<QuizRow>(
            `${SELECT} WHERE q.owner = $1 ORDER BY q.createdat DESC, q.id DESC`,
            [userId]
        );
        return result.rows.map((row) => toQuiz(row, false));
    } catch (err) {
        rethrow(err);
    }
}

async function getSpecific(data: SavedItemInput): Promise<SavedQuiz> {
    try {
        return toQuiz(await getRow(data.id, data.userId), true);
    } catch (err) {
        rethrow(err);
    }
}

async function edit(data: QuizUpdateInput): Promise<SavedQuiz> {
    const { quizId, userId } = data;

    const updates: [string, unknown][] = [];
    if (data.title !== undefined) updates.push(["title", data.title]);
    if (data.questions !== undefined) updates.push(["questions", JSON.stringify(data.questions)]);

    try {
        if (updates.length) {
            // Column names come from the fixed list above, never from the request.
            const set = updates
                .map(([column], i) => `${column} = $${i + 3}${column === "questions" ? "::jsonb" : ""}`)
                .join(", ");
            const result = await pool.query(
                `UPDATE quizzes SET ${set}, updatedat = now() WHERE id = $1 AND owner = $2`,
                [quizId, userId, ...updates.map(([, value]) => value)]
            );
            if (result.rowCount !== 1) throw new AppError("Quiz not found!", 404);
        }

        return toQuiz(await getRow(quizId, userId), true);
    } catch (err) {
        rethrow(err);
    }
}

/** Keeps the latest attempts only. */
const MAX_ATTEMPTS = 50;

/** Records one finished round; resolves with the updated quiz. */
async function addAttempt(data: QuizAttemptInput): Promise<SavedQuiz> {
    const { quizId, userId, score, total } = data;
    const attempt = { score, total, at: new Date().toISOString() };

    try {
        // Appends, then drops the oldest entries past MAX_ATTEMPTS.
        const result = await pool.query(
            `UPDATE quizzes
             SET attempts = (
                 SELECT COALESCE(jsonb_agg(a ORDER BY i), '[]'::jsonb)
                 FROM jsonb_array_elements(attempts || $3::jsonb) WITH ORDINALITY AS t(a, i)
                 WHERE i > jsonb_array_length(attempts || $3::jsonb) - $4
             )
             WHERE id = $1 AND owner = $2`,
            [quizId, userId, JSON.stringify([attempt]), MAX_ATTEMPTS]
        );
        if (result.rowCount !== 1) throw new AppError("Quiz not found!", 404);

        return toQuiz(await getRow(quizId, userId), false);
    } catch (err) {
        rethrow(err);
    }
}

async function remove(data: SavedItemInput): Promise<void> {
    try {
        const result = await pool.query(`DELETE FROM quizzes WHERE id = $1 AND owner = $2`, [data.id, data.userId]);
        if (result.rowCount !== 1) throw new AppError("Quiz not found!", 404);
        await StudyChatService.removeFor(pool, data.userId, "quiz", data.id);
    } catch (err) {
        rethrow(err);
    }
}

export = {
    save,
    get,
    getSpecific,
    edit,
    addAttempt,
    remove
};
