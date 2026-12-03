export interface WorksheetUploadInput {
    file: {
        originalname: string;
        buffer: Buffer;
    };
    userId: number;
}

export interface WorksheetRetrievalInput {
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
}

export interface Worksheet {
    id: number;
    name?: string;
    /** PDF contents, base64 encoded. */
    data?: string;
}