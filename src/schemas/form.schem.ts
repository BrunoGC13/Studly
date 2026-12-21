import { z } from "zod";

/**
 * Multipart forms send every field as a string, so list fields accept:
 * - a real array (JSON body, or repeated multipart fields),
 * - a JSON array string ('["a","b"]'),
 * - a single plain string ("a").
 */
export const toList = (value: unknown) => {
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

/** Positive integer id; also accepts "12" from multipart forms. */
export const formId = z.coerce.number().int().positive();

/** A list of ids, from an array, a JSON string or a single value. */
export const formIdList = (max: number) => z.preprocess(toList, z.array(formId).max(max).optional());
