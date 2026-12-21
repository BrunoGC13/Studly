import {IUser} from "../user.types";
import {Subject} from "../subject.types";
import {Exam} from "../exam.types";

/**
 * An uploaded file as it arrives from multer (memory storage).
 */
export interface AIFileInput {
    originalname: string,
    mimetype: string,
    buffer: Buffer
}

export interface Summary {
    provided_information: string[],
    summary: string,
    additional_data?: string[],
    /** Names of the files that were sent to the model. */
    additional_files?: string[],
}

export interface ExamSummaryInput {
    provided_information: string[],
    additional_data?: string[],
    additional_files?: AIFileInput[],
    user: IUser,
    exam: Exam
}

export interface FreeSummaryInput {
    title?: string,
    /** The student's own material (notes, pasted text…). */
    text?: string,
    provided_information: string[],
    additional_data?: string[],
    additional_files?: AIFileInput[],
    user: IUser
}

export interface QuizCreationInput {
    provided_information: string[],
    additional_data?: string[],
    additional_files?: AIFileInput[],
    questions_needed: number,
    user: IUser,
    subject: Subject
}

export interface AISummary extends Summary {
    model: string,
    user: IUser
}

export interface FreeSummary extends AISummary {
    title: string
}

export interface ExamTopicSummary extends AISummary {
    subject: Subject,
    exam: Exam
}

export interface Quiz {
    provided_information: string[],
    additional_data?: string[],
    /** Names of the files that were sent to the model. */
    additional_files?: string[],
    user: IUser,
    subject: Subject,
    model: string,
    questions: Question[]
}

export interface Question {
    question: string,
    answer: string,
    additional_wrong_answers: string[]
}

/* ---------- Saved summaries and quizzes ---------- */

/** "exam": made for an exam, "free": from text/topics, "custom": written by the student. */
export type SummaryKind = "exam" | "free" | "custom";

export interface SummarySaveInput {
    userId: number,
    kind: SummaryKind,
    title: string,
    content: string,
    provided_information?: string[],
    additional_data?: string[],
    additional_files?: string[],
    model?: string | null,
    examId?: number | null,
    subjectId?: number | null,
    /** The student's own text the summary was based on (free summaries). */
    source_text?: string | null,
    /** Worksheets from the collection that were used, for regenerating. */
    worksheetIds?: number[]
}

/** Leaving a field out keeps its value. */
export interface SummaryUpdateInput {
    summaryId: number,
    userId: number,
    title?: string,
    content?: string
}

export interface SavedItemInput {
    id: number,
    userId: number
}

/**
 * Raw row of the summaries table.
 */
export interface SummaryRecord {
    id: number,
    owner: number,
    kind: SummaryKind,
    title: string,
    content: string,
    provided_information: string[],
    additional_data: string[],
    additional_files: string[],
    model: string | null,
    exam_id: number | null,
    subject_id: number | null,
    source_text: string | null,
    worksheet_ids: number[],
    createdat: Date,
    updatedat: Date
}

export interface SavedSummary {
    id: number,
    kind: SummaryKind,
    title: string,
    /** Left out in lists; sent when a single summary is retrieved. */
    content?: string,
    provided_information: string[],
    additional_data: string[],
    additional_files: string[],
    model: string | null,
    exam: { id: number, name: string, date: Date | string } | null,
    subject: Subject | null,
    /** Left out in lists. */
    source_text?: string | null,
    worksheetIds: number[],
    createdAt: Date,
    updatedAt: Date
}

export interface QuizSaveInput {
    userId: number,
    title: string,
    questions: Question[],
    provided_information?: string[],
    additional_data?: string[],
    additional_files?: string[],
    model?: string | null,
    subjectId?: number | null,
    worksheetIds?: number[]
}

/** Leaving a field out keeps its value. */
export interface QuizUpdateInput {
    quizId: number,
    userId: number,
    title?: string,
    questions?: Question[]
}

export interface QuizAttempt {
    score: number,
    total: number,
    at: string
}

export interface QuizAttemptInput {
    quizId: number,
    userId: number,
    score: number,
    total: number
}

/**
 * Raw row of the quizzes table.
 */
export interface QuizRecord {
    id: number,
    owner: number,
    title: string,
    questions: Question[],
    provided_information: string[],
    additional_data: string[],
    additional_files: string[],
    model: string | null,
    subject_id: number | null,
    worksheet_ids: number[],
    attempts: QuizAttempt[],
    createdat: Date,
    updatedat: Date
}

export interface SavedQuiz {
    id: number,
    title: string,
    question_count: number,
    /** Left out in lists; sent when a single quiz is retrieved. */
    questions?: Question[],
    provided_information: string[],
    additional_data: string[],
    additional_files: string[],
    model: string | null,
    subject: Subject | null,
    worksheetIds: number[],
    attempts: QuizAttempt[],
    createdAt: Date,
    updatedAt: Date
}

/* ---------- Changing saved items with AI ---------- */

export interface MoreQuestionsInput {
    user: IUser,
    title: string,
    subjectName?: string | null,
    topics: string[],
    notes: string[],
    existing: Question[],
    count: number,
    instruction?: string | null
}

export interface ChatTurn {
    role: "user" | "assistant",
    content: string
}

