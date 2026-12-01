import {IUser} from "../user.types";
import {Subject} from "../subject.types";
import {Exam} from "../exam.types";

export interface Summary {
    provided_information: string[],
    summary: string
}

export interface SummaryInput {
    provided_information: string[],
    additional_data?: string[],
    additional_files?: File[],
    user: IUser,
    exam: Exam
}

export interface AISummary extends Summary {
    model: string,
    user: IUser
}

export interface ExamTopicSummary extends AISummary {
    subject: Subject,
    exam: Exam,
    additional_data?: string[]
}