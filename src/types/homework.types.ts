import {Subject} from "./subject.types";

export interface HomeworkCreationInput {
    subjectId: number;
    date: Date | string;
    userId: number;
    info?: string[];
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
    /** Left out = keep the current info. */
    info?: string[];
    /** Left out = keep the current state. */
    done?: boolean;
}

export interface HomeworkDoneInput {
    homeworkId: number;
    userId: number;
    done: boolean;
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
    done: boolean | null;
    info: string[] | null;
}

export interface Homework {
    id: number;
    subject: Subject;
    dueto: Date | string;
    done: boolean;
    /** Details such as "p. 42 exc. 4a-c". */
    info: string[];
}