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

export interface Worksheet {
    id: number;
    name?: string;
    data?: Buffer;
}