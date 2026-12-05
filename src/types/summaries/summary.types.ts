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
