import { z } from "zod";

/**
 * Multipart forms send every field as a string, so list fields accept:
 * - a real array (JSON body, or repeated multipart fields),
 * - a JSON array string ('["a","b"]'),
 * - a single plain string ("a").
 */
const toList = (value: unknown) => {
    if (value === undefined || value === null || value === "") return undefined;
    if (Array.isArray(value)) return value;
    if (typeof value === "string") {
        const trimmed = value.trim();
        if (trimmed.startsWith("[")) {
            try {
                return JSON.parse(trimmed);
            } catch {
                return value;
            }
        }
        return [trimmed];
    }
    return value;
};

const listEntry = z.string().trim().min(1).max(500);

const optionalList = z.preprocess(toList, z.array(listEntry).max(25).optional());
const requiredList = z.preprocess(toList, z.array(listEntry).min(1).max(25));

const id = z.coerce.number().int().positive();

/** Max worksheets from the collection that can be used in one AI request. */
export const MAX_AI_WORKSHEETS = 10;

const worksheetIds = z.preprocess(toList, z.array(id).max(MAX_AI_WORKSHEETS).optional());

const optionalText = (max: number) =>
    z.preprocess(
        (value) => (typeof value === "string" && !value.trim() ? undefined : value),
        z.string().trim().max(max).optional()
    );

export const ExamSummarySchema = z.object({
    body: z.object({
        examId: id,
        // Falls back to the exam's own topics when left out.
        provided_information: optionalList,
        additional_data: optionalList,
        worksheetIds: worksheetIds
    })
});

/** A summary that isn't tied to an exam or subject: just text and topics. */
export const FreeSummarySchema = z.object({
    body: z.object({
        title: optionalText(120),
        // The student's own material (notes, pasted text…).
        text: optionalText(30000),
        provided_information: requiredList,
        additional_data: optionalList,
        worksheetIds: worksheetIds
    })
});

export const QuizCreationSchema = z.object({
    body: z.object({
        subjectId: id,
        provided_information: requiredList,
        additional_data: optionalList,
        questions_needed: z.coerce.number().int().min(1).max(25).default(10),
        worksheetIds: worksheetIds
    })
});
