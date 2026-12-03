import { z } from "zod";

const info = z.array(z.string().trim().min(1).max(200)).max(30);

export const HomeworkCreationSchema = z.object({
    body: z.object({
        subjectId: z.int(),
        info: info.optional()
    })
});

export const HomeworkDeletionSchema = z.object({
    body: z.object({
        homeworkId: z.int()
    })
});

export const HomeworkEditSchema = z.object({
    body: z.object({
        homeworkId: z.int(),
        subjectId: z.int(),
        info: info.optional(),
        done: z.boolean().optional()
    })
});

export const HomeworkDoneSchema = z.object({
    body: z.object({
        homeworkId: z.int(),
        done: z.boolean()
    })
});