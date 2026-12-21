import pool from "../db/pool.db";
import { AppError } from "../util/app.error";
import { Db, rethrow, transaction } from "./project.common";
import AIService from "./ai.service";
import { ChatTurn, Question } from "../types/summaries/summary.types";

/**
 * A small AI chat about one saved summary or quiz. Messages are kept so the
 * conversation is still there next time.
 *
 * Chatting doesn't use the daily AI actions (those are for generating);
 * instead each user can send AI_CHAT_LIMIT messages a day (default 40).
 */

type ChatTarget = "summary" | "quiz";

interface ChatMessage {
    id: number,
    role: "user" | "assistant",
    content: string,
    createdAt: Date
}

interface ChatUsage {
    /** Messages sent today. */
    used: number,
    limit: number
}

const DAILY_LIMIT = Number(process.env.AI_CHAT_LIMIT) || 40;
/** Earlier messages sent to the model as context. */
const HISTORY_TURNS = 20;
/** Long summaries are cut so the request stays a sane size. */
const MAX_MATERIAL = 60_000;

/** Title and text of the item the chat is about; 404 when it isn't the user's. */
async function material(db: Db, userId: number, type: ChatTarget, id: number): Promise<{ title: string, text: string }> {
    if (type === "summary") {
        const result = await db.query<{ title: string, content: string }>(`SELECT title, content FROM summaries WHERE id = $1 AND owner = $2`, [id, userId]);
        const row = result.rows[0];
        if (!row) throw new AppError("Summary not found!", 404);
        return { title: row.title, text: row.content.slice(0, MAX_MATERIAL) };
    }

    const result = await db.query<{ title: string, questions: Question[] }>(`SELECT title, questions FROM quizzes WHERE id = $1 AND owner = $2`, [id, userId]);
    const row = result.rows[0];
    if (!row) throw new AppError("Quiz not found!", 404);
    const text = row.questions
        .map((q, i) => `${i + 1}. ${q.question}\n   Correct answer: ${q.answer}\n   Wrong answers: ${q.additional_wrong_answers.join(" | ")}`)
        .join("\n");
    return { title: row.title, text: text.slice(0, MAX_MATERIAL) };
}

async function usage(db: Db, userId: number): Promise<ChatUsage> {
    const result = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM study_chat_messages WHERE owner = $1 AND role = 'user' AND createdat >= current_date`,
        [userId]
    );
    return { used: result.rows[0].n, limit: DAILY_LIMIT };
}

const toMessage = (r: any): ChatMessage => ({ id: Number(r.id), role: r.role, content: r.content, createdAt: r.createdat });

async function list(userId: number, type: ChatTarget, targetId: number): Promise<{ messages: ChatMessage[], usage: ChatUsage }> {
    try {
        await material(pool, userId, type, targetId);
        const result = await pool.query(
            `SELECT id, role, content, createdat FROM study_chat_messages
             WHERE owner = $1 AND target_type = $2 AND target_id = $3 AND NOT hidden
             ORDER BY id`,
            [userId, type, targetId]
        );
        return { messages: result.rows.map(toMessage), usage: await usage(pool, userId) };
    } catch (err) {
        rethrow(err);
    }
}

/** Sends one message and returns it with the AI's answer. */
async function send(userId: number, type: ChatTarget, targetId: number, text: string): Promise<{ messages: ChatMessage[], usage: ChatUsage }> {
    const content = text?.trim();
    if (!content) throw new AppError("Write a message first!", 400);

    // Count and store the question atomically, so parallel requests can't pass the limit.
    const { question, source } = await transaction(async (db) => {
        await db.query(`SELECT pg_advisory_xact_lock(hashtext('study_chat'), $1)`, [userId]);
        const source = await material(db, userId, type, targetId);
        const { used } = await usage(db, userId);
        if (used >= DAILY_LIMIT) {
            throw new AppError(`You've used all ${DAILY_LIMIT} chat messages for today. They reset at midnight.`, 429);
        }
        const inserted = await db.query(
            `INSERT INTO study_chat_messages (owner, target_type, target_id, role, content)
             VALUES ($1, $2, $3, 'user', $4) RETURNING id, role, content, createdat`,
            [userId, type, targetId, content]
        );
        return { question: toMessage(inserted.rows[0]), source };
    });

    try {
        const recent = await pool.query<ChatTurn>(
            `SELECT role, content FROM (
                 SELECT id, role, content FROM study_chat_messages
                 WHERE owner = $1 AND target_type = $2 AND target_id = $3 AND NOT hidden
                 ORDER BY id DESC LIMIT $4
             ) t ORDER BY id`,
            [userId, type, targetId, HISTORY_TURNS]
        );

        const reply = await AIService.chatAboutMaterial(type, source.title, source.text, recent.rows);

        const saved = await pool.query(
            `INSERT INTO study_chat_messages (owner, target_type, target_id, role, content)
             VALUES ($1, $2, $3, 'assistant', $4) RETURNING id, role, content, createdat`,
            [userId, type, targetId, reply]
        );
        return { messages: [question, toMessage(saved.rows[0])], usage: await usage(pool, userId) };
    } catch (err) {
        // No answer: take the question back, so it doesn't count and can be asked again.
        await pool.query(`DELETE FROM study_chat_messages WHERE id = $1`, [question.id]).catch(() => {});
        rethrow(err);
    }
}

/** Deletes the conversation (the day's message count stays). */
async function clear(userId: number, type: ChatTarget, targetId: number): Promise<{ messages: ChatMessage[], usage: ChatUsage }> {
    try {
        await material(pool, userId, type, targetId);
        // Today's questions are only hidden, so clearing doesn't reset the daily limit.
        await pool.query(
            `DELETE FROM study_chat_messages
             WHERE owner = $1 AND target_type = $2 AND target_id = $3 AND NOT (role = 'user' AND createdat >= current_date)`,
            [userId, type, targetId]
        );
        await pool.query(
            `UPDATE study_chat_messages SET hidden = true WHERE owner = $1 AND target_type = $2 AND target_id = $3`,
            [userId, type, targetId]
        );
        return { messages: [], usage: await usage(pool, userId) };
    } catch (err) {
        rethrow(err);
    }
}

/**
 * Called when a summary or quiz is deleted: the conversation goes, today's
 * questions stay (hidden) so they still count for the limit.
 */
async function removeFor(db: Db, userId: number, type: ChatTarget, targetId: number): Promise<void> {
    await db.query(
        `DELETE FROM study_chat_messages
         WHERE owner = $1 AND target_type = $2 AND target_id = $3 AND NOT (role = 'user' AND createdat >= current_date)`,
        [userId, type, targetId]
    );
    await db.query(`UPDATE study_chat_messages SET hidden = true WHERE owner = $1 AND target_type = $2 AND target_id = $3`, [userId, type, targetId]);
}

export = {
    list,
    send,
    clear,
    removeFor,
    DAILY_LIMIT
};
