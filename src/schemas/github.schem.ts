import { z } from "zod";

const projectId = z.int().positive();
/** Branch, tag or commit; GitHub refs can contain "/". */
const ref = z.string().trim().min(1).max(250).optional();
const path = z.string().trim().max(1000)
    .refine((p) => !p.split("/").some((s) => s === ".." || s === "."), { message: "Invalid path" })
    .default("");
const state = z.enum(["open", "closed", "all"]).default("open");
const page = z.int().min(1).max(1000).default(1);

export const GitHubRepoSchema = z.object({
    body: z.object({ projectId })
});

export const GitHubTreeSchema = z.object({
    body: z.object({ projectId, ref })
});

export const GitHubContentsSchema = z.object({
    body: z.object({ projectId, ref, path })
});

export const GitHubListSchema = z.object({
    body: z.object({ projectId, state, page })
});

export const GitHubIssueSchema = z.object({
    body: z.object({ projectId, number: z.int().positive() })
});
