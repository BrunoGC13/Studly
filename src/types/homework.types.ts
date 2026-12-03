import {Subject} from "./subject.types";

export interface HomeworkCreationInput {
    subjectId: number;
    date: Date | string;
    userId: number;
}

export interface HomeworkRemovalInput {
    homeworkId: number;
    userId: number;
}

export interface HomeworkUpdateInput {
    homeworkId: number;
    subjectId: number;
    date: Date | string;
    userId: number;
}

export interface HomeworkGetInput {
    userId: number;
}

/**
 * Raw row of the homework table.
 */
export interface HomeworkRecord {
    id: number;
    subject: number;
    owner: number;
    dueto: Date | string;
}

export interface Homework {
    id: number;
    subject: Subject;
    dueto: Date | string;
}