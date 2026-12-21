import { z } from "zod";
import { formId, formIdList, toList } from "./form.schem";
import { dateOnly } from "./date.schem";
import { COMMENT_TARGETS, IDEA_STATUSES, PROTOTYPE_STATUSES, TASK_KINDS } from "../types/project-work.types";

/**
 * Optional text that can be cleared: "" / "null" (multipart) or null mean
 * "clear", leaving it out means "keep".
 */
const clearable = <T extends z.ZodType>(schema: T) =>
    z.preprocess(
        (value) => (value === null || value === "null" || (typeof value === "string" && !value.trim()) ? null : value),
        schema.nullable().optional()
    );

const id = z.int().positive();
const webLink = z.string().trim().max(2000).pipe(z.url({ protocol: /^https?$/, message: "Must be an http(s) link" }));

/* ---------- Prototypes (JSON or multipart, for files) ---------- */

const prototypeFields = {
    title: z.string().trim().min(1).max(120),
    notes: clearable(z.string().trim().max(10000)),
    status: z.enum(PROTOTYPE_STATUSES).optional(),
    link: clearable(webLink),
    ideaIds: formIdList(200)
};

export const PrototypeCreateSchema = z.object({
    body: z.object({ projectId: formId, ...prototypeFields })
});

export const PrototypeEditSchema = z.object({
    body: z.object({
        projectId: formId,
        prototypeId: formId,
        ...prototypeFields,
        title: prototypeFields.title.optional(),
        removeFileIds: formIdList(100)
    })
});

export const PrototypeIdSchema = z.object({
    body: z.object({ projectId: id, prototypeId: id })
});

export const PrototypeFileSchema = z.object({
    body: z.object({ projectId: id, fileId: id })
});

/* ---------- Ideas ---------- */

export const IdeaCreateSchema = z.object({
    body: z.object({
        projectId: id,
        title: z.string().trim().min(1).max(160),
        description: clearable(z.string().trim().max(5000))
    })
});

export const IdeaEditSchema = z.object({
    body: z.object({
        projectId: id,
        ideaId: id,
        title: z.string().trim().min(1).max(160).optional(),
        description: clearable(z.string().trim().max(5000))
    })
});

export const IdeaIdSchema = z.object({
    body: z.object({ projectId: id, ideaId: id })
});

export const IdeaVoteSchema = z.object({
    body: z.object({ projectId: id, ideaId: id, vote: z.boolean() })
});

export const IdeaStatusSchema = z.object({
    body: z.object({
        projectId: id,
        ideaId: id,
        status: z.enum(IDEA_STATUSES),
        note: clearable(z.string().trim().max(1000))
    })
});

export const IdeaPlanSchema = z.object({
    body: z.object({
        projectId: id,
        ideaId: id,
        implementationPlan: clearable(z.string().trim().max(10000)),
        testPlan: clearable(z.string().trim().max(10000))
    })
});

export const TaskAddSchema = z.object({
    body: z.object({
        projectId: id,
        ideaId: id,
        kind: z.enum(TASK_KINDS),
        text: z.string().trim().min(1).max(300)
    })
});

export const TaskDoneSchema = z.object({
    body: z.object({ projectId: id, taskId: id, done: z.boolean() })
});

export const TaskIdSchema = z.object({
    body: z.object({ projectId: id, taskId: id })
});

export const IdeaLinkSchema = z.object({
    body: z.object({ projectId: id, ideaId: id, prototypeId: id, linked: z.boolean() })
});

/* ---------- Comments ---------- */

const commentTarget = {
    projectId: id,
    targetType: z.enum(COMMENT_TARGETS),
    targetId: id
};

export const CommentListSchema = z.object({ body: z.object(commentTarget) });

export const CommentAddSchema = z.object({
    body: z.object({ ...commentTarget, body: z.string().trim().min(1).max(4000) })
});

export const CommentIdSchema = z.object({
    body: z.object({ projectId: id, commentId: id })
});

/* ---------- History ---------- */

export const HistorySchema = z.object({
    body: z.object({
        projectId: id,
        q: z.string().trim().max(200).optional(),
        actorId: id.optional(),
        targetType: z.enum(["project", "member", "invite", "file", "link", "prototype", "idea", "task", "comment"]).optional(),
        targetId: id.optional(),
        from: dateOnly.optional(),
        to: dateOnly.optional(),
        before: id.optional(),
        limit: z.int().min(1).max(100).optional()
    })
});

export const ProjectIdOnlySchema = z.object({
    body: z.object({ projectId: id })
});

/* ---------- Prototype images ---------- */

/** Multipart: images in "images", optional captions as a JSON list in "captions". */
export const PrototypeImagesAddSchema = z.object({
    body: z.object({
        projectId: formId,
        prototypeId: formId,
        captions: z.preprocess(toList, z.array(z.string().max(300).nullable()).max(30).optional())
    })
});

export const PrototypeImageEditSchema = z.object({
    body: z.object({
        projectId: id,
        imageId: id,
        caption: clearable(z.string().trim().max(300)),
        cover: z.boolean().optional()
    })
});

export const PrototypeImageIdSchema = z.object({
    body: z.object({ projectId: id, imageId: id })
});
