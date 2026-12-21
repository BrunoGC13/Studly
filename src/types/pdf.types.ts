import { Subject } from "./subject.types";

export interface WorksheetUploadInput {
    files: {
        originalname: string;
        buffer: Buffer;
    }[];
    /** Optional subject (folder) the new worksheets go into. */
    subjectId?: number | null;
    userId: number;
}

export interface WorksheetRetrievalInput {
    id: number;
    userId: number;
}

export interface WorksheetSubjectInput {
    id: number;
    /** null moves the worksheet out of its subject. */
    subjectId: number | null;
    userId: number;
}

export interface WorksheetRemovalInput {
    id: number;
    userId: number;
}

/**
 * Raw row of the worksheets table.
 */
export interface WorksheetRecord {
    id: number;
    name: string;
    data: Buffer;
    owner: number;
    subject: number | null;
    createdat: Date;
}

export interface Worksheet {
    id: number;
    name: string;
    /** The subject (folder) the worksheet belongs to, if any. */
    subject: Subject | null;
    createdAt: Date;
    /** File size in bytes. */
    size?: number;
    /** PDF contents, base64 encoded. Only sent when a single worksheet is retrieved. */
    data?: string;
}
