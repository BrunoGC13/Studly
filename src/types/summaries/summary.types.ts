import {IUser} from "../user.types";
import {Subject} from "../subject.types";
import {Exam} from "../exam.types";

export interface Summary {
    provided_information: string[],
    summary: string,
    additional_data?: string[],
    additional_files?: File[],
}

export interface ExamSummaryInput {
    provided_information: string[],
    additional_data?: string[],
    additional_files?: File[],
    user: IUser,
    exam: Exam
}

export interface QuizCreationInput {
    provided_information: string[],
    additional_data?: string[],
    additional_files?: File[],
    questions_needed: number,
    user: IUser,
    subject: Subject
}

export interface AISummary extends Summary {
    model: string,
    user: IUser
}

export interface ExamTopicSummary extends AISummary {
    subject: Subject,
    exam: Exam
}

export interface Quiz {
    provided_information: string[],
    additional_data?: string[],
    additional_files?: File[],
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