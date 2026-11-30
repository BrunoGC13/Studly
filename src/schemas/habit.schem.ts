import { z } from "zod";

export const HabitCreationSchema = z.object({
    body: z.object({
        name: z.string().trim().min(1)
    })
});

export const HabitEditSchema = z.object({
    body: z.object({
        id: z.int(),
        name: z.string().trim().min(1)
    })
});

export const HabitRemovalSchema = z.object({
    body: z.object({
        id: z.int()
    })
});

export const HabitGetSchema = z.object({
    body: z.object({
        id: z.int()
    })
});