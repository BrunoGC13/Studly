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

export interface Exam {
    id?: number;
    name: string;
    subject: number;
    date: Date | string;
    topics: string[];
}