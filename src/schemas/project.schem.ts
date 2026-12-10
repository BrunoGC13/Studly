import { z } from "zod";
import { formId, formIdList } from "./form.schem";
import { dateOnly } from "./date.schem";

/** Max team mates besides the owner. */
export const MAX_TEAM_MATES = 50;

/**
 * Optional field that can be cleared: "" / "null" (multipart) or null mean
 * "clear", leaving it out means "keep".
 */
const clearable = <T extends z.ZodType>(schema: T) =>
    z.preprocess(
        (value) => (value === null || value === "null" || (typeof value === "string" && !value.trim()) ? null : value),
        schema.nullable().optional()
    );

const name = z.string().trim().min(1).max(120);
const description = clearable(z.string().trim().max(2000));
const github_link = clearable(z.string().trim().max(500).pipe(z.url({ protocol: /^https?$/, message: "Must be an http(s) link" })));
const due_to = clearable(dateOnly);
const team_mates = formIdList(MAX_TEAM_MATES);

export const ProjectCreationSchema = z.object({
    body: z.object({
        name: name,
        description: description,
        github_link: github_link,
        due_to: due_to,
        team_mates: team_mates
    })
});

export const ProjectEditSchema = z.object({
    body: z.object({
        projectId: formId,
        name: name.optional(),
        description: description,
        github_link: github_link,
        due_to: due_to,
        // Send [] to remove every team mate.
        team_mates: team_mates,
        removeFileIds: formIdList(100)
    })
});

export const ProjectInviteSchema = z.object({
    body: z.object({
        projectId: z.int().positive(),
        userIds: z.array(z.int().positive()).min(1).max(MAX_TEAM_MATES)
    })
});

export const ProjectInviteRespondSchema = z.object({
    body: z.object({
        inviteId: z.int().positive(),
        accept: z.boolean()
    })
});

export const ProjectInviteIdSchema = z.object({
    body: z.object({
        inviteId: z.int().positive()
    })
});

export const ProjectLinkAddSchema = z.object({
    body: z.object({
        projectId: z.int().positive(),
        label: z.string().trim().min(1).max(60),
        // http(s) only, so no "javascript:" or other schemes can be stored.
        url: z.string().trim().max(2000).pipe(z.url({ protocol: /^https?$/, message: "Must be an http(s) link" }))
    })
});

export const ProjectLinkRemoveSchema = z.object({
    body: z.object({
        projectId: z.int().positive(),
        linkId: z.int().positive()
    })
});

export const ProjectIdSchema = z.object({
    body: z.object({
        projectId: z.int().positive()
    })
});

export const ProjectFileSchema = z.object({
    body: z.object({
        projectId: z.int().positive(),
        fileId: z.int().positive()
    })
});
