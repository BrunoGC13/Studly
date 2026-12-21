import { z } from "zod";

const title = z.string().trim().min(1).max(120);
const listEntry = z.string().trim().min(1).max(500);
const list = z.array(listEntry).max(25).optional();
const fileNames = z.array(z.string().trim().min(1).max(255)).max(25).optional();
const model = z.string().trim().max(100).nullable().optional();
const optionalId = z.int().positive().nullable().optional();
const worksheetIds = z.array(z.int().positive()).max(10).optional();

/** Generated summaries are mid-sized; this leaves plenty of room for edits. */
const summaryContent = z.string().trim().min(1).max(100_000);

const question = z.object({
    question: z.string().trim().min(1).max(2000),
    answer: z.string().trim().min(1).max(1000),
    additional_wrong_answers: z.array(z.string().trim().min(1).max(1000)).min(1).max(10)
});
const questions = z.array(question).min(1).max(50);

/* ---------- Summaries ---------- */

export const SummarySaveSchema = z.object({
    body: z.object({
        kind: z.enum(["exam", "free", "custom"]).default("free"),
        title: title,
        // The generated text (the "summary" field of the AI response).
        content: summaryContent,
        provided_information: list,
        additional_data: list,
        additional_files: fileNames,
        model: model,
        examId: optionalId,
        subjectId: optionalId,
        // The student's own text a free summary was based on.
        source_text: z.string().trim().max(30_000).nullable().optional(),
        worksheetIds: worksheetIds
    })
});

export const SummaryEditSchema = z.object({
    body: z.object({
        summaryId: z.int().positive(),
        title: title.optional(),
        content: summaryContent.optional()
    })
});

export const SummaryIdSchema = z.object({
    body: z.object({
        summaryId: z.int().positive()
    })
});

/* ---------- Quizzes ---------- */

export const QuizSaveSchema = z.object({
    body: z.object({
        title: title,
        questions: questions,
        provided_information: list,
        additional_data: list,
        additional_files: fileNames,
        model: model,
        subjectId: optionalId,
        worksheetIds: worksheetIds
    })
});

export const QuizEditSchema = z.object({
    body: z.object({
        quizId: z.int().positive(),
        title: title.optional(),
        questions: questions.optional()
    })
});

export const QuizAttemptSchema = z.object({
    body: z.object({
        quizId: z.int().positive(),
        score: z.int().min(0),
        total: z.int().positive()
    }).refine((b) => b.score <= b.total, { message: "Score can't be higher than the total", path: ["score"] })
});

export const QuizIdSchema = z.object({
    body: z.object({
        quizId: z.int().positive()
    })
});

/* ---------- Changing with AI and chatting ---------- */

export const SummaryReviseSchema = z.object({
    body: z.object({
        summaryId: z.int().positive(),
        // What to change, e.g. "add an example to section 2".
        instruction: z.string().trim().min(1).max(2000)
    })
});

/** Max questions a quiz can hold (see `questions` above). */
export const MAX_QUESTIONS = 50;

export const QuizMoreQuestionsSchema = z.object({
    body: z.object({
        quizId: z.int().positive(),
        count: z.int().min(1).max(20),
        instruction: z.string().trim().max(1000).nullable().optional()
    })
});

export const SummaryChatSchema = z.object({ body: z.object({ summaryId: z.int().positive() }) });
export const QuizChatSchema = z.object({ body: z.object({ quizId: z.int().positive() }) });

const chatMessage = z.string().trim().min(1).max(4000);
export const SummaryChatSendSchema = z.object({ body: z.object({ summaryId: z.int().positive(), message: chatMessage }) });
export const QuizChatSendSchema = z.object({ body: z.object({ quizId: z.int().positive(), message: chatMessage }) });
