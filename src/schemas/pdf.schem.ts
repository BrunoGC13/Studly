import { z } from "zod";

const id = z.int().positive();

/** Multipart fields arrive as strings; "" / "null" mean "no subject". */
const optionalSubjectId = z.preprocess(
    (value) => (value === undefined || value === null || value === "" || value === "null" ? undefined : value),
    z.coerce.number().int().positive().optional()
);

export const WorksheetUploadSchema = z.object({
    body: z.object({
        subjectId: optionalSubjectId
    })
});

export const RetrieveWorksheetSchema = z.object({
    body: z.object({
        id: id
    })
});

export const WorksheetSubjectSchema = z.object({
    body: z.object({
        id: id,
        // null takes the worksheet out of its subject folder.
        subjectId: id.nullable()
    })
});

export const WorksheetRemovalSchema = z.object({
    body: z.object({
        id: id
    })
});
