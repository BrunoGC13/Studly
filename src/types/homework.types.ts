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

export interface Homework {
    id: number;
    subject: number;
    dueto: Date | string;
    owner?: number;
}