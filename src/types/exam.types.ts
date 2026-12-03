import {Subject} from "./subject.types";

export interface ExamCreationInput {
    name: string;
    subjectId: number;
    date: Date | string;
    userId: number;
    topics: string[];
}

export interface ExamRemovalInput {
    examId: number;
    userId: number;
}

export interface ExamUpdateInput {
    examId: number;
    name: string;
    date: Date | string;
    userId: number;
    topics: string[];
}

export interface ExamGetInput {
    userId: number;
}

/**
 * Raw row of the exams table.
 */
export interface ExamRecord {
    id: number;
    name: string;
    subject: number;
    owner: number;
    date: Date | string;
    topics: string[];
}

export interface Exam {
    id?: number;
    name: string;
    subject: Subject;
    date: Date | string;
    topics: string[];
}