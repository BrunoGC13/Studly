/**
 * Central client state + optimistic mutation helpers.
 *
 * Every collection is an array of plain objects with an `id`. Mutations update
 * the UI immediately, then reconcile with the server response — or roll back
 * and show an error if the request fails.
 */

import { toast } from "../ui/toast.js";

const state = {
    subjects: [],
    homework: [],
    exams: [],
    worksheets: [],
    habits: [],
    summaries: [],
    quizzes: [],
    projects: [],
    projectInvites: [],
    friends: [],
    friendIncoming: [],
    friendOutgoing: [],
    status: {}, // collection -> "idle" | "loading" | "ready" | "error"
};

const listeners = new Map(); // collection -> Set<fn>
let tempCounter = 0;

function emit(collection) {
    for (const key of [collection, "*"]) {
        listeners.get(key)?.forEach((fn) => fn(state, collection));
    }
}

export const store = {
    state,

    get(collection) {
        return state[collection];
    },

    set(collection, items) {
        state[collection] = items;
        emit(collection);
    },

    status(collection) {
        return state.status[collection] || "idle";
    },

    setStatus(collection, status) {
        state.status[collection] = status;
        emit(collection);
    },

    find(collection, id) {
        return state[collection].find((x) => x.id === id);
    },

    /**
     * Subscribe to one or more collections ("*" = everything).
     * Returns an unsubscribe function.
     */
    subscribe(collections, fn) {
        const keys = Array.isArray(collections) ? collections : [collections];
        keys.forEach((k) => {
            if (!listeners.has(k)) listeners.set(k, new Set());
            listeners.get(k).add(fn);
        });
        return () => keys.forEach((k) => listeners.get(k)?.delete(fn));
    },

    emit,
};

export const isTempId = (id) => typeof id === "string" && id.startsWith("tmp-");

/* --------------------------------------------------------------------------
   Optimistic helpers
   -------------------------------------------------------------------------- */

export async function optimisticCreate(collection, draft, requestFn, { onSuccess, errorPrefix } = {}) {
    const temp = { ...draft, id: `tmp-${++tempCounter}`, _pending: true };
    state[collection] = [...state[collection], temp];
    emit(collection);

    try {
        const saved = await requestFn();
        const merged = { ...draft, ...(saved || {}), _pending: false };
        state[collection] = state[collection].map((x) => (x.id === temp.id ? merged : x));
        emit(collection);
        onSuccess?.(merged);
        return merged;
    } catch (err) {
        state[collection] = state[collection].filter((x) => x.id !== temp.id);
        emit(collection);
        toast.error(errorPrefix ? `${errorPrefix}: ${err.message}` : err.message);
        throw err;
    }
}

export async function optimisticUpdate(collection, id, patch, requestFn, { errorPrefix } = {}) {
    const previous = state[collection].find((x) => x.id === id);
    if (!previous) return;

    state[collection] = state[collection].map((x) => (x.id === id ? { ...x, ...patch } : x));
    emit(collection);

    try {
        const saved = await requestFn();
        if (saved && typeof saved === "object") {
            state[collection] = state[collection].map((x) => (x.id === id ? { ...x, ...saved } : x));
            emit(collection);
        }
        return state[collection].find((x) => x.id === id);
    } catch (err) {
        state[collection] = state[collection].map((x) => (x.id === id ? previous : x));
        emit(collection);
        toast.error(errorPrefix ? `${errorPrefix}: ${err.message}` : err.message);
        throw err;
    }
}

export async function optimisticRemove(collection, id, requestFn, { errorPrefix } = {}) {
    const index = state[collection].findIndex((x) => x.id === id);
    if (index === -1) return;
    const previous = state[collection][index];

    state[collection] = state[collection].filter((x) => x.id !== id);
    emit(collection);

    try {
        await requestFn();
        return previous;
    } catch (err) {
        const list = [...state[collection]];
        list.splice(Math.min(index, list.length), 0, previous);
        state[collection] = list;
        emit(collection);
        toast.error(errorPrefix ? `${errorPrefix}: ${err.message}` : err.message);
        throw err;
    }
}

/**
 * Load a collection once. "Nothing found" responses (the backend answers
 * with 404 for empty lists) are treated as an empty list.
 */
export async function loadCollection(collection, fetcher, { emptyOn = [404], transform } = {}) {
    store.setStatus(collection, "loading");
    try {
        const data = (await fetcher()) || [];
        state[collection] = transform ? transform(data) : data;
        store.setStatus(collection, "ready");
    } catch (err) {
        if (emptyOn.includes(err.status)) {
            state[collection] = [];
            store.setStatus(collection, "ready");
            return;
        }
        state[collection] = [];
        store.setStatus(collection, "error");
        toast.error(`Couldn't load ${collection}: ${err.message}`);
    }
}

export function resetStore() {
    for (const key of ["subjects", "homework", "exams", "worksheets", "habits", "summaries", "quizzes", "projects", "projectInvites", "friends", "friendIncoming", "friendOutgoing"]) state[key] = [];
    state.status = {};
    emit("*");
}
