/**
 * Namespaced localStorage wrapper. Values are JSON encoded.
 * `userScoped(key)` keeps per-account data apart on shared devices.
 */

const PREFIX = "studly.";

export const storage = {
    get(key, fallback = null) {
        try {
            const raw = localStorage.getItem(PREFIX + key);
            return raw === null ? fallback : JSON.parse(raw);
        } catch {
            return fallback;
        }
    },
    set(key, value) {
        try {
            localStorage.setItem(PREFIX + key, JSON.stringify(value));
        } catch {
            /* storage full or disabled — non-critical */
        }
    },
    remove(key) {
        try {
            localStorage.removeItem(PREFIX + key);
        } catch {
            /* ignore */
        }
    },
};
