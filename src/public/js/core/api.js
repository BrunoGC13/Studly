/**
 * Thin client for the Studly REST API (/api/v1).
 *
 * Every backend response uses the envelope
 *   { success, error, msg, code, data?, details? }
 * `request()` unwraps `data` on success and throws an ApiError otherwise.
 */

import { auth } from "./auth.js";

const BASE = "/api/v1";

export class ApiError extends Error {
    constructor(message, status, details, body) {
        super(message);
        this.name = "ApiError";
        this.status = status;
        this.details = details;
        this.body = body;
    }

    /** The server answered with Express' generic 404 (endpoint not mounted). */
    get isMissingRoute() {
        return this.status === 404 && this.body?.msg === "Route not found";
    }
}

function messageFrom(json, res) {
    // Zod validation errors → first human readable issue
    const issues = json?.details;
    if (Array.isArray(issues) && issues.length && issues[0]?.message) {
        const issue = issues[0];
        const field = Array.isArray(issue.path) ? issue.path.filter((p) => p !== "body").join(".") : "";
        return field ? `${capitalize(field)}: ${issue.message}` : issue.message;
    }
    if (json?.msg) return json.msg;
    if (typeof json?.error === "string") return json.error; // rate limiter
    if (res.status === 0) return "Network error — check your connection.";
    return res.statusText || "Something went wrong";
}

function capitalize(s) {
    return s.charAt(0).toUpperCase() + s.slice(1);
}

export async function request(path, { method = "POST", body, form, auth: withAuth = true } = {}) {
    const headers = { Accept: "application/json" };
    let payload;

    if (form) {
        payload = form; // browser sets multipart boundary
    } else if (body !== undefined) {
        headers["Content-Type"] = "application/json";
        payload = JSON.stringify(body);
    }

    if (withAuth && auth.token) headers.Authorization = `Bearer ${auth.token}`;

    let res;
    try {
        res = await fetch(BASE + path, { method, headers, body: payload });
    } catch {
        throw new ApiError("Network error — check your connection.", 0);
    }

    let json = null;
    try {
        json = await res.json();
    } catch {
        /* non-JSON response */
    }

    if (!res.ok || json?.success === false) {
        const err = new ApiError(messageFrom(json, res), res.status, json?.details, json);
        // Token missing / invalid / expired → end the session.
        if (withAuth && (res.status === 401 || res.status === 403) && /token/i.test(err.message)) {
            auth.logout("expired");
        }
        throw err;
    }

    return json?.data;
}

/**
 * Like request(), for endpoints that answer with a file instead of JSON.
 * Resolves to a Blob; errors still come as the JSON envelope.
 */
export async function requestBlob(path, body) {
    const headers = { Accept: "*/*", "Content-Type": "application/json" };
    if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
    let res;
    try {
        res = await fetch(BASE + path, { method: "POST", headers, body: JSON.stringify(body) });
    } catch {
        throw new ApiError("Network error — check your connection.", 0);
    }
    if (!res.ok) {
        const json = await res.json().catch(() => null);
        throw new ApiError(messageFrom(json, res), res.status, json?.details, json);
    }
    return res.blob();
}

function aiForm(fields, { topics, notes, files, worksheetIds } = {}) {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) {
        if (value !== undefined && value !== null) form.append(key, String(value));
    }
    if (topics?.length) form.append("provided_information", JSON.stringify(topics));
    if (notes?.length) form.append("additional_data", JSON.stringify(notes));
    if (worksheetIds?.length) form.append("worksheetIds", JSON.stringify(worksheetIds));
    (files || []).forEach((file) => form.append("additional_files", file, file.name));
    return form;
}

/**
 * Multipart body for project create/edit. `null` clears a field (sent as ""),
 * `undefined` leaves it out; lists are JSON-encoded.
 */
function projectForm(fields, files = []) {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) form.append(key, JSON.stringify(value));
        else form.append(key, value === null ? "" : String(value));
    }
    files.forEach((file) => form.append("files", file, file.name));
    return form;
}

/* --------------------------------------------------------------------------
   Endpoints — one object per backend controller.
   -------------------------------------------------------------------------- */

export const api = {
    user: {
        register: ({ name, email, password }) =>
            request("/user/register", { body: { name, email, password }, auth: false }),
        login: ({ name, password }) => request("/user/login", { body: { name, password }, auth: false }),
        verify: (token) =>
            request(`/user/verify?token=${encodeURIComponent(token)}`, { method: "GET", auth: false }),
    },

    subjects: {
        list: () => request("/subjects/get", { body: {} }),
        create: ({ name, color }) => request("/subjects/create", { body: { name, color } }),
        update: ({ id, name, color }) => request("/subjects/edit", { method: "PUT", body: { id, name, color } }),
        remove: (id) => request("/subjects/remove", { method: "DELETE", body: { id } }),
    },

    homework: {
        list: () => request("/homework/get", { body: {} }),
        create: ({ subjectId, date, info }) => request("/homework/create", { body: { subjectId, date, info } }),
        update: ({ homeworkId, subjectId, date, info }) =>
            request("/homework/edit", { method: "PUT", body: { homeworkId, subjectId, date, info } }),
        setDone: (homeworkId, done) => request("/homework/done", { method: "PUT", body: { homeworkId, done } }),
        remove: (homeworkId) => request("/homework/remove", { method: "DELETE", body: { homeworkId } }),
    },

    exams: {
        list: () => request("/exams/get", { body: {} }),
        create: ({ name, subjectId, date, topics }) =>
            request("/exams/create", { body: { name, subjectId, date, topics } }),
        update: ({ examId, name, date, topics }) =>
            request("/exams/edit", { method: "PUT", body: { examId, name, date, topics } }),
        remove: (examId) => request("/exams/delete", { method: "DELETE", body: { examId } }),
    },

    worksheets: {
        list: () => request("/worksheets/get", { body: {} }),
        limits: () => request("/worksheets/limits", { method: "GET" }),
        /** Uploads several PDFs at once, optionally into a subject. Resolves with the new worksheets. */
        upload: (files, subjectId) => {
            const form = new FormData();
            if (subjectId) form.append("subjectId", String(subjectId));
            files.forEach((file) => form.append("file", file, file.name));
            return request("/worksheets/upload", { form });
        },
        retrieve: (id) => request("/worksheets/retrieve", { body: { id } }),
        setSubject: (id, subjectId) => request("/worksheets/subject", { method: "PUT", body: { id, subjectId } }),
        remove: (id) => request("/worksheets/remove", { method: "DELETE", body: { id } }),
    },

    // AI study tools. Always sent as multipart so PDFs can ride along; list
    // fields are JSON-encoded strings, which the backend schema accepts.
    ai: {
        examSummary: ({ examId, topics, notes, files, worksheetIds }) =>
            request("/ai/exam-summary", { form: aiForm({ examId }, { topics, notes, files, worksheetIds }) }),
        summary: ({ title, text, topics, notes, files, worksheetIds }) =>
            request("/ai/summary", { form: aiForm({ title, text }, { topics, notes, files, worksheetIds }) }),
        quiz: ({ subjectId, topics, notes, questions, files, worksheetIds }) =>
            request("/ai/quiz", {
                form: aiForm({ subjectId, questions_needed: questions }, { topics, notes, files, worksheetIds }),
            }),
    },

    // Saved AI summaries (also hand-written ones) and quizzes.
    summaries: {
        list: () => request("/summaries/get", { body: {} }),
        get: (summaryId) => request("/summaries/details", { body: { summaryId } }),
        save: (summary) => request("/summaries/save", { body: summary }),
        update: ({ summaryId, title, content }) => request("/summaries/edit", { method: "PUT", body: { summaryId, title, content } }),
        remove: (summaryId) => request("/summaries/remove", { method: "DELETE", body: { summaryId } }),
        /** AI applies the change; returns { content, model } without saving. */
        revise: (summaryId, instruction) => request("/summaries/revise", { body: { summaryId, instruction } }),
        chat: (summaryId) => request("/summaries/chat", { body: { summaryId } }),
        chatSend: (summaryId, message) => request("/summaries/chat/send", { body: { summaryId, message } }),
        chatClear: (summaryId) => request("/summaries/chat/clear", { method: "DELETE", body: { summaryId } }),
    },

    quizzes: {
        list: () => request("/quizzes/get", { body: {} }),
        get: (quizId) => request("/quizzes/details", { body: { quizId } }),
        save: (quiz) => request("/quizzes/save", { body: quiz }),
        update: ({ quizId, title, questions }) => request("/quizzes/edit", { method: "PUT", body: { quizId, title, questions } }),
        attempt: ({ quizId, score, total }) => request("/quizzes/attempt", { body: { quizId, score, total } }),
        remove: (quizId) => request("/quizzes/remove", { method: "DELETE", body: { quizId } }),
        /** New AI questions; returns { questions, model } without saving. */
        moreQuestions: (quizId, count, instruction) => request("/quizzes/more-questions", { body: { quizId, count, instruction } }),
        chat: (quizId) => request("/quizzes/chat", { body: { quizId } }),
        chatSend: (quizId, message) => request("/quizzes/chat/send", { body: { quizId, message } }),
        chatClear: (quizId) => request("/quizzes/chat/clear", { method: "DELETE", body: { quizId } }),
    },

    // create/edit are multipart so files can be attached in the same request.
    projects: {
        list: () => request("/projects/get", { body: {} }),
        get: (projectId) => request("/projects/details", { body: { projectId } }),
        create: (fields, files) => request("/projects/create", { form: projectForm(fields, files) }),
        update: (fields, files) => request("/projects/edit", { method: "PUT", form: projectForm(fields, files) }),
        remove: (projectId) => request("/projects/remove", { method: "DELETE", body: { projectId } }),
        file: (projectId, fileId) => request("/projects/file", { body: { projectId, fileId } }),
        invite: (projectId, userIds) => request("/projects/invite", { body: { projectId, userIds } }),
        invites: () => request("/projects/invites", { body: {} }),
        respondInvite: (inviteId, accept) => request("/projects/invites/respond", { method: "PUT", body: { inviteId, accept } }),
        cancelInvite: (inviteId) => request("/projects/invites/cancel", { method: "DELETE", body: { inviteId } }),
        leave: (projectId) => request("/projects/leave", { body: { projectId } }),
        addLink: (projectId, label, url) => request("/projects/links/add", { body: { projectId, label, url } }),
        removeLink: (projectId, linkId) => request("/projects/links/remove", { method: "DELETE", body: { projectId, linkId } }),
        /** Keeps only these members (owner only); used to remove someone. */
        // Prototypes, ideas board, comments and history. Board calls return { ideas, prototypes }.
        work: (projectId) => request("/projects/work", { body: { projectId } }),
        createPrototype: (fields, files) => request("/projects/prototypes/create", { form: projectForm(fields, files) }),
        updatePrototype: (fields, files) => request("/projects/prototypes/edit", { method: "PUT", form: projectForm(fields, files) }),
        addPrototypeImages: (projectId, prototypeId, images, captions) => {
            const form = new FormData();
            form.append("projectId", String(projectId));
            form.append("prototypeId", String(prototypeId));
            if (captions?.some(Boolean)) form.append("captions", JSON.stringify(captions.map((c) => c || null)));
            images.forEach((image) => form.append("images", image, image.name));
            return request("/projects/prototypes/images/add", { form });
        },
        editPrototypeImage: (projectId, imageId, fields) => request("/projects/prototypes/images/edit", { method: "PUT", body: { projectId, imageId, ...fields } }),
        removePrototypeImage: (projectId, imageId) => request("/projects/prototypes/images/remove", { method: "DELETE", body: { projectId, imageId } }),
        /** The image as a Blob. */
        prototypeImage: (projectId, imageId) => requestBlob("/projects/prototypes/image", { projectId, imageId }),
        removePrototype: (projectId, prototypeId) => request("/projects/prototypes/remove", { method: "DELETE", body: { projectId, prototypeId } }),
        prototypeFile: (projectId, fileId) => request("/projects/prototypes/file", { body: { projectId, fileId } }),
        createIdea: (projectId, title, description) => request("/projects/ideas/create", { body: { projectId, title, description } }),
        updateIdea: (projectId, ideaId, fields) => request("/projects/ideas/edit", { method: "PUT", body: { projectId, ideaId, ...fields } }),
        removeIdea: (projectId, ideaId) => request("/projects/ideas/remove", { method: "DELETE", body: { projectId, ideaId } }),
        voteIdea: (projectId, ideaId, vote) => request("/projects/ideas/vote", { method: "PUT", body: { projectId, ideaId, vote } }),
        setIdeaStatus: (projectId, ideaId, status, note) => request("/projects/ideas/status", { method: "PUT", body: { projectId, ideaId, status, note } }),
        setIdeaPlan: (projectId, ideaId, implementationPlan, testPlan) =>
            request("/projects/ideas/plan", { method: "PUT", body: { projectId, ideaId, implementationPlan, testPlan } }),
        linkIdea: (projectId, ideaId, prototypeId, linked) => request("/projects/ideas/link", { method: "PUT", body: { projectId, ideaId, prototypeId, linked } }),
        addTask: (projectId, ideaId, kind, text) => request("/projects/ideas/tasks/add", { body: { projectId, ideaId, kind, text } }),
        setTaskDone: (projectId, taskId, done) => request("/projects/ideas/tasks/done", { method: "PUT", body: { projectId, taskId, done } }),
        removeTask: (projectId, taskId) => request("/projects/ideas/tasks/remove", { method: "DELETE", body: { projectId, taskId } }),
        comments: (projectId, targetType, targetId) => request("/projects/comments", { body: { projectId, targetType, targetId } }),
        addComment: (projectId, targetType, targetId, body) => request("/projects/comments/add", { body: { projectId, targetType, targetId, body } }),
        removeComment: (projectId, commentId) => request("/projects/comments/remove", { method: "DELETE", body: { projectId, commentId } }),
        history: (projectId, filters = {}) => request("/projects/history", { body: { projectId, ...filters } }),
        historyPeople: (projectId) => request("/projects/history/people", { body: { projectId } }),
        setMembers: (projectId, userIds) => request("/projects/edit", { method: "PUT", form: projectForm({ projectId, team_mates: userIds }) }),
    },

    friends: {
        overview: () => request("/friends/get", { body: {} }),
        browse: (search = "", page = 1) => request("/friends/users", { body: { search, page } }),
        request: (userId) => request("/friends/request", { body: { userId } }),
        respond: (requestId, accept) => request("/friends/respond", { method: "PUT", body: { requestId, accept } }),
        cancel: (requestId) => request("/friends/cancel", { method: "DELETE", body: { requestId } }),
        remove: (userId) => request("/friends/remove", { method: "DELETE", body: { userId } }),
    },

    // Read-only view of the project's GitHub repo, proxied by the backend.
    github: {
        repo: (projectId) => request("/projects/github/repo", { body: { projectId } }),
        tree: (projectId, ref) => request("/projects/github/tree", { body: { projectId, ref } }),
        contents: (projectId, path, ref) => request("/projects/github/contents", { body: { projectId, path, ref } }),
        issues: (projectId, state, page = 1) => request("/projects/github/issues", { body: { projectId, state, page } }),
        pulls: (projectId, state, page = 1) => request("/projects/github/pulls", { body: { projectId, state, page } }),
        issue: (projectId, number) => request("/projects/github/issue", { body: { projectId, number } }),
    },

    // NOTE: habit.controller exists in the backend but is not mounted in
    // v1handler.route.ts yet. The UI detects this and shows a notice.
    habits: {
        get: (id) => request("/habits/get", { body: { id } }),
        create: ({ name, date }) => request("/habits/create", { body: { name, date } }),
        update: ({ id, name, date }) => request("/habits/edit", { method: "PUT", body: { id, name, date } }),
        remove: (id) => request("/habits/remove", { method: "DELETE", body: { id } }),
    },
};
