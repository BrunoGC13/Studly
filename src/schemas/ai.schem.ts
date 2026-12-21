import { z } from "zod";
import { toList, formId, formIdList } from "./form.schem";

const listEntry = z.string().trim().min(1).max(500);

const optionalList = z.preprocess(toList, z.array(listEntry).max(25).optional());
const requiredList = z.preprocess(toList, z.array(listEntry).min(1).max(25));

const id = formId;

/** Max worksheets from the collection that can be used in one AI request. */
export const MAX_AI_WORKSHEETS = 10;

const worksheetIds = formIdList(MAX_AI_WORKSHEETS);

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
