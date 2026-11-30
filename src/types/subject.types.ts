export interface SubjectCreationInput {
    name: string,
    color: string,
    userId: number
}

export interface SubjectUpdateInput {
    id: number,
    name: string,
    color: string,
    userId: number
}

export interface SubjectRemovalInput {
    id: number,
    userId: number
}

export interface Subject {
    id: number;
    name: string;
    color: string;
}

export interface SubjectRecord {
    id: number;
    name: string;
    color: string;
    owner: number;
}