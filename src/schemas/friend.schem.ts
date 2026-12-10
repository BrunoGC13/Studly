import { z } from "zod";

const id = z.int().positive();

export const BrowseUsersSchema = z.object({
    body: z.object({
        search: z.string().trim().max(100).default(""),
        page: z.int().min(1).max(1000).default(1)
    })
});

export const FriendRequestSchema = z.object({
    body: z.object({ userId: id })
});

export const FriendRespondSchema = z.object({
    body: z.object({
        requestId: id,
        accept: z.boolean()
    })
});

export const FriendRequestIdSchema = z.object({
    body: z.object({ requestId: id })
});

export const FriendRemoveSchema = z.object({
    body: z.object({ userId: id })
});
