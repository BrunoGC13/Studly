import { api } from "../core/api.js";
import { auth } from "../core/auth.js";
import { navigate } from "../core/router.js";
import { h, mount, debounce } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { openModal, confirmDialog } from "../ui/modal.js";
import { toast } from "../ui/toast.js";
import { emptyState, skeletonList, button, field, initials } from "../ui/components.js";
import { formatLong, relativeDay, relativeDayAt, toISODate } from "../util/date.js";
import { formatSize } from "./worksheets.js";
import { projectUrl, timeAgo, markdownBlock, plural, base64ToBlob, fileAttach, openExternalLink } from "./projects.js";

/*
 * Prototypes, ideas board and history of a project.
 *
 *   #/projects?id=4&tab=prototypes                 version timeline
 *   #/projects?id=4&tab=prototypes&prototype=9     one version
 *   #/projects?id=4&tab=ideas                      board
 *   #/projects?id=4&tab=ideas&idea=12              one idea with plan
 *   #/projects?id=4&tab=history&type=idea&item=12  filtered history
 */

/* ---------- Statuses ---------- */

const PROTOTYPE_STATUS = {
    draft: { label: "Draft", tone: "", icon: "edit" },
    testing: { label: "Testing", tone: "warning", icon: "flask" },
    approved: { label: "Approved", tone: "success", icon: "check" },
    discarded: { label: "Discarded", tone: "danger", icon: "x" },
};

const IDEA_STATUS = {
    open: { label: "Open", tone: "", icon: "lightbulb" },
    approved: { label: "Approved", tone: "accent", icon: "check" },
    in_progress: { label: "In progress", tone: "warning", icon: "clock" },
    done: { label: "Done", tone: "success", icon: "issueDone" },
    rejected: { label: "Rejected", tone: "danger", icon: "x" },
};

const PLANNED = ["approved", "in_progress", "done"];

const statusBadge = (map, status) => {
    const s = map[status] || { label: status, tone: "" };
    return h("span", { class: ["badge", s.tone, "work-status"] }, s.icon && icon(s.icon, { size: 11 }), s.label);
};

const versionTag = (p) => h("span", { class: "proto-version" }, `v${p.version}`);
const protoName = (p) => `v${p.version} · ${p.title}`;
const me = () => auth.user?.id;
const isOwnerOf = (project) => project.owner.id === me();
const canManage = (project, createdBy) => isOwnerOf(project) || createdBy?.id === me();

/** Local date and time of a timestamp, for tooltips. */
const stamp = (value) => (value ? new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "");

function by(user, date) {
    return [user ? user.name : "Someone", timeAgo(date)].filter(Boolean).join(" · ");
}

function personChip(user) {
    return h("span", { class: "work-person", title: user?.name }, h("span", { class: "avatar avatar-xs" }, initials(user?.name || "?")), user?.name || "Deleted user");
}

/** Plain-text preview of markdown. */
function excerpt(text, max = 180) {
    if (!text) return "";
    const plain = text.replace(/```[\s\S]*?```/g, " ").replace(/[#>*_`~\-\[\]()!]/g, " ").replace(/\s+/g, " ").trim();
    return plain.length > max ? `${plain.slice(0, max)}…` : plain;
}

/* ---------- Board state ----------
   Every change answers with the whole board, so a mount just keeps the last
   answer and re-renders. */

function board(project, render) {
    const state = { work: null };
    const set = (work) => {
        state.work = work;
        render();
    };
    state.load = () => api.projects.work(project.id).then(set);
    /** Runs a change; returns true when it went through. */
    state.apply = async (promise, success) => {
        try {
            set(await promise);
            if (success) toast.success(success);
            return true;
        } catch (err) {
            toast.error(err.message);
            return false;
        }
    };
    return state;
}

/* ---------- Comments ---------- */

function commentsSection(project, targetType, targetId) {
    const list = h("div", { class: "work-comments" }, skeletonList(2));
    const input = h("textarea", { class: "textarea", rows: 2, maxlength: 4000, placeholder: "Write a comment… (Ctrl+Enter to send)" });
    const send = button("Comment", { variant: "primary", size: "sm", iconName: "message" });
    const title = h("h2", null, icon("message", { size: 14 }), "Comments");

    const render = (comments) => {
        title.lastChild.textContent = comments.length ? `Comments (${comments.length})` : "Comments";
        mount(
            list,
            comments.length
                ? comments.map((c) =>
                      h(
                          "div",
                          { class: "work-comment" },
                          h("span", { class: "avatar" }, initials(c.author?.name || "?")),
                          h(
                              "div",
                              { class: "work-comment-main" },
                              h(
                                  "div",
                                  { class: "work-comment-head" },
                                  h("strong", null, c.author?.name || "Deleted user"),
                                  h("span", { class: "muted", title: stamp(c.createdAt) }, timeAgo(c.createdAt)),
                                  (c.author?.id === me() || isOwnerOf(project)) &&
                                      h("button", { type: "button", class: "icon-btn danger work-comment-delete", title: "Delete comment", "aria-label": "Delete comment", onClick: () => remove(c) }, icon("trash", { size: 13 })),
                              ),
                              h("div", { class: "work-comment-body" }, c.body),
                          ),
                      ),
                  )
                : h("p", { class: "hint" }, "No comments yet. Share feedback, test results or questions."),
        );
    };

    const remove = async (comment) => {
        if (!(await confirmDialog({ title: "Delete comment?", message: "It's removed for everyone. The history keeps a note that it was deleted." }))) return;
        try {
            render(await api.projects.removeComment(project.id, comment.id));
        } catch (err) {
            toast.error(err.message);
        }
    };

    const submit = async () => {
        const text = input.value.trim();
        if (!text) return;
        send.disabled = true;
        try {
            render(await api.projects.addComment(project.id, targetType, targetId, text));
            input.value = "";
        } catch (err) {
            toast.error(err.message);
        } finally {
            send.disabled = false;
        }
    };
    send.addEventListener("click", submit);
    input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit();
    });

    api.projects.comments(project.id, targetType, targetId).then(render, (err) => mount(list, h("p", { class: "hint" }, err.message)));

    return h(
        "section",
        { class: "section" },
        h("div", { class: "section-head" }, title),
        list,
        h("div", { class: "work-comment-form" }, input, send),
    );
}

/* ---------- History ---------- */

const ACTIONS = {
    "project.created": "created the project",
    "project.updated": "updated the project",
    "member.removed": "removed {t} from the project",
    "member.joined": "joined the project",
    "member.left": "left the project",
    "invite.sent": "invited {t}",
    "invite.cancelled": "withdrew the invitation to {t}",
    "invite.declined": "declined the invitation",
    "file.uploaded": "uploaded {t}",
    "file.removed": "deleted the file {t}",
    "link.added": "added the link {t}",
    "link.removed": "removed the link {t}",
    "prototype.created": "added prototype {t}",
    "prototype.updated": "updated prototype {t}",
    "prototype.status": "changed the status of prototype {t}",
    "prototype.deleted": "deleted prototype {t}",
    "prototype.images": "updated the images of prototype {t}",
    "idea.created": "added the idea {t}",
    "idea.updated": "edited the idea {t}",
    "idea.deleted": "deleted the idea {t}",
    "idea.voted": "voted for {t}",
    "idea.unvoted": "took back their vote for {t}",
    "idea.approved": "approved the idea {t}",
    "idea.rejected": "rejected the idea {t}",
    "idea.reopened": "reopened the idea {t}",
    "idea.started": "started working on {t}",
    "idea.done": "finished the idea {t}",
    "idea.planned": "updated the plan of {t}",
    "idea.linked": "linked {t} to a prototype",
    "idea.unlinked": "unlinked {t} from a prototype",
    "task.added": "added a task to {t}",
    "task.completed": "completed a step of {t}",
    "task.passed": "checked off a test of {t}",
    "task.reopened": "unchecked a task of {t}",
    "task.removed": "removed a task from {t}",
    "comment.added": "commented on {t}",
    "comment.deleted": "deleted a comment on {t}",
};

const ACTION_ICON = {
    project: "project", member: "users", invite: "mail", file: "paperclip", link: "link",
    prototype: "layers", idea: "lightbulb", task: "listChecks", comment: "message",
};

const TYPE_FILTERS = [
    ["", "Everything"],
    ["prototype", "Prototypes"],
    ["idea", "Ideas & plans"],
    ["comment", "Comments"],
    ["file", "Files"],
    ["link", "Links"],
    ["member", "Members"],
    ["invite", "Invitations"],
    ["project", "Project details"],
];

function entryTarget(project, entry) {
    const label = entry.targetLabel || "";
    if (entry.targetId && (entry.targetType === "prototype" || entry.targetType === "idea") && !entry.action.endsWith(".deleted")) {
        const param = entry.targetType === "prototype" ? { tab: "prototypes", prototype: entry.targetId } : { tab: "ideas", idea: entry.targetId };
        return h("a", { class: "history-target", href: projectUrl(project.id, param) }, label);
    }
    return label ? h("strong", { class: "history-target" }, label) : null;
}

function entrySentence(project, entry) {
    const text = ACTIONS[entry.action] || entry.action;
    const [before, after = ""] = text.split("{t}");
    const hasTarget = text.includes("{t}");
    return h(
        "span",
        { class: "history-text" },
        h("strong", null, entry.actor?.name || "Someone"),
        ` ${before}`,
        hasTarget && entryTarget(project, entry),
        after,
    );
}

function historyEntry(project, entry) {
    const kind = entry.action.split(".")[0];
    return h(
        "li",
        { class: ["history-entry", `history-${kind}`] },
        h("span", { class: "history-icon" }, icon(ACTION_ICON[kind] || "clock", { size: 13 })),
        h(
            "div",
            { class: "history-main" },
            entrySentence(project, entry),
            entry.summary && h("span", { class: "history-summary" }, entry.summary),
        ),
        h("time", { class: "history-time", datetime: entry.createdAt, title: stamp(entry.createdAt) }, timeAgo(entry.createdAt)),
    );
}

function dayHeading(day) {
    const rel = relativeDay(day);
    return rel === "Today" || rel === "Yesterday" ? rel : formatLong(day);
}

/** Entries grouped under day headings. */
function historyGroups(project, entries) {
    const groups = [];
    for (const entry of entries) {
        const day = toISODate(new Date(entry.createdAt));
        if (groups.at(-1)?.day !== day) groups.push({ day, entries: [] });
        groups.at(-1).entries.push(entry);
    }
    return groups.map((g) =>
        h("div", { class: "history-day" }, h("h3", { class: "history-day-title" }, dayHeading(g.day)), h("ol", { class: "history-list" }, g.entries.map((e) => historyEntry(project, e)))),
    );
}

/**
 * Searchable, filterable history. `fixed` filters (e.g. one item) can't be
 * changed; `compact` hides the filter bar and shows `limit` entries.
 */
function historyView(project, { fixed = {}, initial = {}, compact = false, limit } = {}) {
    const filters = { q: "", actorId: "", targetType: "", from: "", to: "", ...initial };
    const results = h("div", { class: "history-results" }, skeletonList(3));
    const more = h("div", { class: "history-more" });
    let entries = [];
    let cursor = null;
    let token = 0;

    const query = () => {
        const f = { ...fixed };
        if (filters.q.trim()) f.q = filters.q.trim();
        if (filters.actorId) f.actorId = Number(filters.actorId);
        if (filters.targetType && !fixed.targetType) f.targetType = filters.targetType;
        if (filters.from) f.from = filters.from;
        if (filters.to) f.to = filters.to;
        if (limit) f.limit = limit;
        return f;
    };

    const render = () => {
        if (!entries.length) {
            const filtered = filters.q || filters.actorId || filters.targetType || filters.from || filters.to;
            mount(results, compact ? h("p", { class: "hint" }, "Nothing happened here yet.") : emptyState({ iconName: "history", title: filtered ? "No matching entries" : "No history yet", text: filtered ? "Try other words or remove a filter." : "Changes to prototypes, ideas, files, links and members show up here." }));
        } else {
            mount(results, historyGroups(project, entries));
        }
        mount(more, !compact && cursor && button("Load older entries", { onClick: () => load(true) }));
    };

    const load = async (append = false) => {
        const mine = ++token;
        if (!append) mount(results, skeletonList(3));
        try {
            const page = await api.projects.history(project.id, { ...query(), before: append ? cursor : undefined });
            if (mine !== token) return;
            entries = append ? [...entries, ...page.entries] : page.entries;
            cursor = page.nextCursor;
            render();
        } catch (err) {
            if (mine === token) mount(results, h("p", { class: "hint" }, err.message));
        }
    };

    if (compact) {
        load();
        return h("div", { class: "history compact" }, results);
    }

    const search = h("input", { class: "input", type: "search", placeholder: "Search people, items, changes…", value: filters.q, "aria-label": "Search history" });
    search.addEventListener("input", debounce(() => ((filters.q = search.value), load()), 250));

    const person = h("select", { class: "select", "aria-label": "Person" }, h("option", { value: "" }, "Anyone"));
    api.projects.historyPeople(project.id).then((people) => {
        people.forEach((p) => person.append(h("option", { value: String(p.id), selected: String(p.id) === String(filters.actorId) }, p.name)));
    }, () => {});
    person.addEventListener("change", () => ((filters.actorId = person.value), load()));

    const type = h("select", { class: "select", "aria-label": "Type", disabled: Boolean(fixed.targetType) }, TYPE_FILTERS.map(([v, l]) => h("option", { value: v, selected: v === (fixed.targetType || filters.targetType) }, l)));
    type.addEventListener("change", () => ((filters.targetType = type.value), load()));

    const from = h("input", { class: "input", type: "date", value: filters.from, "aria-label": "From" });
    const to = h("input", { class: "input", type: "date", value: filters.to, "aria-label": "To" });
    from.addEventListener("change", () => ((filters.from = from.value), load()));
    to.addEventListener("change", () => ((filters.to = to.value), load()));

    const exportCsv = () => {
        if (!entries.length) return toast.info("Nothing to export.");
        const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
        const rows = [["When", "Who", "Action", "Item", "Details"], ...entries.map((e) => [new Date(e.createdAt).toISOString(), e.actor?.name, (ACTIONS[e.action] || e.action).replace(" {t}", "").replace("{t}", ""), e.targetLabel, e.summary])];
        const url = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(",")).join("\n")], { type: "text/csv" }));
        const a = h("a", { href: url, download: `${project.name.replace(/[^\w-]+/g, "_")}-history.csv` });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
    };

    load();
    return h(
        "div",
        { class: "history" },
        h(
            "div",
            { class: "history-filters" },
            h("div", { class: "history-search" }, icon("search", { size: 15 }), search),
            person,
            type,
            h("div", { class: "history-dates" }, from, h("span", { class: "muted" }, "–"), to),
            h("button", { type: "button", class: "icon-btn", title: "Download the shown entries as CSV", "aria-label": "Download CSV", onClick: exportCsv }, icon("download")),
        ),
        results,
        more,
    );
}

/** Last few changes, for the overview. */
export function recentActivitySection(project) {
    return h(
        "section",
        { class: "section" },
        h(
            "div",
            { class: "section-head" },
            h("h2", null, icon("history", { size: 14 }), "Recent activity"),
            h("a", { class: "link", href: projectUrl(project.id, { tab: "history" }) }, "Full history"),
        ),
        historyView(project, { compact: true, limit: 6 }),
    );
}

function itemHistorySection(project, targetType, targetId) {
    return h(
        "section",
        { class: "section" },
        h(
            "div",
            { class: "section-head" },
            h("h2", null, icon("history", { size: 14 }), "History"),
            h("a", { class: "link", href: projectUrl(project.id, { tab: "history", type: targetType, item: targetId }) }, "Search this history"),
        ),
        historyView(project, { fixed: { targetType, targetId }, compact: true, limit: 50 }),
    );
}

export async function mountHistory(body, project, params) {
    const fixed = params.type && params.item ? { targetType: params.type, targetId: Number(params.item) } : {};
    mount(
        body,
        fixed.targetId &&
            h(
                "div",
                { class: "history-scope" },
                icon("info", { size: 14 }),
                `Showing the history of one ${params.type === "prototype" ? "prototype" : "idea"}.`,
                h("a", { class: "text-link", href: projectUrl(project.id, { tab: "history" }) }, "Show everything"),
            ),
        historyView(project, { fixed, initial: { targetType: params.type || "", actorId: params.actor || "" } }),
    );
}

/* ---------- Prototype images ---------- */

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGES = 30;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"];

/** Object URLs of loaded images, per image id. Images never change, so they're kept for the session. */
const imageUrls = new Map();

function imageUrl(project, image) {
    if (!imageUrls.has(image.id)) {
        const promise = api.projects.prototypeImage(project.id, image.id).then((blob) => URL.createObjectURL(blob));
        promise.catch(() => imageUrls.delete(image.id));
        imageUrls.set(image.id, promise);
    }
    return imageUrls.get(image.id);
}

/** <img> that only downloads once it scrolls into view. */
function lazyImage(project, image, className) {
    const img = h("img", { class: className, alt: image.caption || image.name, draggable: "false" });
    const wrap = h("span", { class: ["img-frame", "loading"] }, img);
    const load = () =>
        imageUrl(project, image).then(
            (url) => {
                img.src = url;
                img.addEventListener("load", () => wrap.classList.remove("loading"), { once: true });
            },
            () => {
                wrap.classList.remove("loading");
                wrap.classList.add("failed");
                wrap.title = "Couldn't load this image";
            },
        );
    if ("IntersectionObserver" in window) {
        const io = new IntersectionObserver((entries) => {
            if (entries.some((e) => e.isIntersecting)) {
                io.disconnect();
                load();
            }
        }, { rootMargin: "200px" });
        io.observe(wrap);
    } else load();
    return wrap;
}

/** Keeps only images the server accepts; tells the user about the rest. */
function acceptImages(files) {
    return [...files].filter((file) => {
        if (!IMAGE_TYPES.includes(file.type)) {
            toast.error(`${file.name || "That file"} isn't a PNG, JPEG, GIF, WebP or AVIF image.`);
            return false;
        }
        if (file.size > MAX_IMAGE_BYTES) {
            toast.error(`${file.name} is larger than 10 MB.`);
            return false;
        }
        return true;
    });
}

/** Image chooser with previews and a caption per image. */
function imagePicker(initial = [], { room = MAX_IMAGES } = {}) {
    let items = [];
    const grid = h("div", { class: "image-picker-grid" });
    const input = h("input", { type: "file", accept: IMAGE_TYPES.join(","), multiple: true, hidden: true, onChange: () => (add(input.files), (input.value = "")) });
    const choose = button("Choose images", { iconName: "image", size: "sm", onClick: () => input.click() });

    const add = (files) => {
        for (const file of acceptImages(files)) {
            if (items.length >= room) {
                toast.error(`A prototype can have up to ${MAX_IMAGES} images.`);
                break;
            }
            // Pasted screenshots are all called "image.png"; give them a unique name.
            const named = file.name && file.name !== "image.png" ? file : new File([file], `screenshot-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}-${items.length + 1}.${file.type.split("/")[1]}`, { type: file.type });
            items.push({ file: named, url: URL.createObjectURL(named), caption: "" });
        }
        sync();
    };

    const sync = () => {
        mount(
            grid,
            items.map((item, i) => {
                const caption = h("input", { class: "input input-sm", maxlength: 300, placeholder: "Caption (optional)", value: item.caption, "aria-label": `Caption for ${item.file.name}` });
                caption.addEventListener("input", () => (item.caption = caption.value));
                return h(
                    "div",
                    { class: "image-picker-item" },
                    h("span", { class: "img-frame" }, h("img", { src: item.url, alt: "" })),
                    h("button", { type: "button", class: "icon-btn image-picker-remove", title: "Remove", "aria-label": `Remove ${item.file.name}`, onClick: () => (URL.revokeObjectURL(item.url), items.splice(i, 1), sync()) }, icon("x", { size: 13 })),
                    caption,
                );
            }),
        );
        grid.hidden = !items.length;
    };

    const wrap = h(
        "div",
        {
            class: "image-picker",
            onDragover: (e) => (e.preventDefault(), wrap.classList.add("dragging")),
            onDragleave: () => wrap.classList.remove("dragging"),
            onDrop: (e) => (e.preventDefault(), wrap.classList.remove("dragging"), add(e.dataTransfer.files)),
        },
        h("div", { class: "image-picker-bar" }, choose, h("span", { class: "hint" }, "or drop / paste images here · 10 MB each")),
        input,
        grid,
    );
    wrap.add = add;
    wrap.getImages = () => ({ files: items.map((i) => i.file), captions: items.map((i) => i.caption.trim()) });
    wrap.dispose = () => items.forEach((i) => URL.revokeObjectURL(i.url));
    add(initial);
    return wrap;
}

/** Upload dialog for one prototype, optionally pre-filled (drop / paste). */
function openImageUpload(project, state, p, files = []) {
    const room = MAX_IMAGES - p.images.length;
    if (room <= 0) return toast.error(`${protoName(p)} already has ${MAX_IMAGES} images.`);
    const picker = imagePicker(files, { room });

    // Pasting while the dialog is open adds the pasted images.
    const onPaste = (e) => {
        const pasted = [...(e.clipboardData?.files || [])];
        if (pasted.length) {
            e.preventDefault();
            picker.add(pasted);
        }
    };
    document.addEventListener("paste", onPaste);

    openModal({
        title: `Add images to ${protoName(p)}`,
        className: "modal-wide",
        submitLabel: "Upload",
        body: picker,
        onClose: () => {
            document.removeEventListener("paste", onPaste);
            picker.dispose();
        },
        onSubmit: async (form) => {
            const { files: chosen, captions } = picker.getImages();
            if (!chosen.length) throw new Error("Choose at least one image.");
            const submit = form.querySelector("button[type=submit]");
            submit.disabled = true;
            try {
                state.work = await api.projects.addPrototypeImages(project.id, p.id, chosen, captions);
                toast.success(`Added ${plural(chosen.length, "image")}`);
                state.rerender();
            } catch (err) {
                submit.disabled = false;
                throw err;
            }
        },
    });
}

/** Full-size viewer with arrows, caption, cover, download and delete. */
function openImageViewer(project, state, p, startIndex) {
    let index = startIndex;
    const stage = h("div", { class: "viewer-stage" });
    const info = h("div", { class: "viewer-info" });
    let handle;

    const act = async (promise, msg) => {
        if (await state.apply(promise, msg)) {
            handle.close();
            state.rerender();
        }
    };

    const download = async (image) => {
        const url = await imageUrl(project, image);
        const a = h("a", { href: url, download: image.name });
        document.body.append(a);
        a.click();
        a.remove();
    };

    const editCaption = (image) => {
        const text = h("input", { class: "input", maxlength: 300, value: image.caption || "", placeholder: "What does this image show?", autofocus: true });
        openModal({
            title: "Caption",
            body: field("Caption", text, "Leave empty to remove it."),
            onSubmit: async () => {
                state.work = await api.projects.editPrototypeImage(project.id, image.id, { caption: text.value.trim() || null });
                handle.close();
                state.rerender();
            },
        });
    };

    const remove = async (image) => {
        if (!(await confirmDialog({ title: `Delete ${image.name}?`, message: "It's removed from the prototype for everyone. The history keeps a note." }))) return;
        act(api.projects.removePrototypeImage(project.id, image.id), "Image removed");
    };

    const show = () => {
        const images = p.images;
        const image = images[index];
        mount(stage, lazyImage(project, image, "viewer-img"));
        mount(
            info,
            h(
                "div",
                { class: "viewer-text" },
                h("strong", null, image.caption || image.name),
                h("span", { class: "muted" }, `${index + 1} / ${images.length} · ${image.uploadedBy?.name || "Someone"} · ${timeAgo(image.createdAt)} · ${formatSize(image.size)}`),
            ),
            h(
                "div",
                { class: "viewer-actions" },
                index > 0 ? button("Make cover", { size: "sm", iconName: "star", onClick: () => act(api.projects.editPrototypeImage(project.id, image.id, { cover: true }), "Cover image set") }) : h("span", { class: "badge accent" }, icon("star", { size: 11 }), "Cover"),
                button(image.caption ? "Edit caption" : "Add caption", { size: "sm", iconName: "edit", onClick: () => editCaption(image) }),
                h("button", { type: "button", class: "icon-btn", title: "Download", "aria-label": "Download", onClick: () => download(image) }, icon("download")),
                h("button", { type: "button", class: "icon-btn danger", title: "Delete image", "aria-label": "Delete image", onClick: () => remove(image) }, icon("trash")),
            ),
        );
        prev.disabled = index === 0;
        next.disabled = index === images.length - 1;
    };
    const go = (step) => {
        const to = index + step;
        if (to >= 0 && to < p.images.length) {
            index = to;
            show();
        }
    };
    const prev = h("button", { type: "button", class: "viewer-nav viewer-prev", "aria-label": "Previous image", onClick: () => go(-1) }, icon("arrowLeft"));
    const next = h("button", { type: "button", class: "viewer-nav viewer-next", "aria-label": "Next image", onClick: () => go(1) }, icon("arrowRight"));

    const onKey = (e) => {
        if (e.target.matches?.("input, textarea")) return;
        if (e.key === "ArrowLeft") go(-1);
        if (e.key === "ArrowRight") go(1);
    };
    document.addEventListener("keydown", onKey);

    handle = openModal({
        bare: true,
        className: "image-viewer",
        onClose: () => document.removeEventListener("keydown", onKey),
        body: [
            h("button", { type: "button", class: "icon-btn viewer-close", "aria-label": "Close", onClick: () => handle.close() }, icon("x")),
            h("div", { class: "viewer-main" }, prev, stage, next),
            info,
        ],
    });
    show();
}

function imagesSection(project, state, p) {
    const full = p.images.length >= MAX_IMAGES;
    const section = h(
        "section",
        {
            class: "section image-section",
            onDragover: (e) => {
                if (full || !e.dataTransfer?.types.includes("Files")) return;
                e.preventDefault();
                section.classList.add("dragging");
            },
            onDragleave: (e) => !section.contains(e.relatedTarget) && section.classList.remove("dragging"),
            onDrop: (e) => {
                if (full) return;
                e.preventDefault();
                section.classList.remove("dragging");
                const files = acceptImages(e.dataTransfer.files);
                if (files.length) openImageUpload(project, state, p, files);
            },
        },
        h(
            "div",
            { class: "section-head" },
            h("h2", null, icon("image", { size: 14 }), `Images${p.images.length ? ` (${p.images.length})` : ""}`),
            !full && h("button", { class: "link", type: "button", onClick: () => openImageUpload(project, state, p) }, "Upload images"),
        ),
        p.images.length
            ? h(
                  "div",
                  { class: "image-grid" },
                  p.images.map((image, i) =>
                      h(
                          "button",
                          { type: "button", class: "image-tile", title: image.caption || image.name, onClick: () => openImageViewer(project, state, p, i) },
                          lazyImage(project, image, "image-thumb"),
                          i === 0 && p.images.length > 1 && h("span", { class: "image-cover-tag" }, "Cover"),
                          image.caption && h("span", { class: "image-caption" }, image.caption),
                      ),
                  ),
              )
            : h(
                  "button",
                  { type: "button", class: "image-drop", onClick: () => openImageUpload(project, state, p) },
                  icon("image", { size: 22 }),
                  h("strong", null, "Add screenshots or photos (optional)"),
                  h("span", null, "Drop images here, paste a screenshot, or click to choose."),
              ),
    );

    // Ctrl+V a screenshot anywhere on the prototype page.
    const onPaste = (e) => {
        if (!section.isConnected) return document.removeEventListener("paste", onPaste);
        if (full || document.querySelector(".modal") || e.target.matches?.("input, textarea")) return;
        const files = acceptImages(e.clipboardData?.files || []);
        if (files.length) {
            e.preventDefault();
            openImageUpload(project, state, p, files);
        }
    };
    document.addEventListener("paste", onPaste);
    return section;
}

/* ---------- Prototype form ---------- */

function ideaPicker(ideas, selected) {
    if (!ideas.length) return h("p", { class: "hint" }, "No ideas yet — add some on the Ideas board to link them here.");
    const boxes = ideas.map((idea) => {
        const box = h("input", { type: "checkbox", value: String(idea.id), checked: selected.includes(idea.id) });
        return h("label", { class: "work-pick" }, box, h("span", { class: "work-pick-title" }, idea.title), statusBadge(IDEA_STATUS, idea.status));
    });
    const wrap = h("div", { class: "work-picker" }, boxes);
    wrap.getValues = () => boxes.map((b) => b.querySelector("input")).filter((b) => b.checked).map((b) => Number(b.value));
    return wrap;
}

function openPrototypeForm(project, state, prototype, { ideaIds = [] } = {}) {
    const editing = Boolean(prototype);
    const { ideas, prototypes } = state.work;
    const next = (prototypes[0]?.version || 0) + 1;

    const title = h("input", { class: "input", required: true, maxlength: 120, value: prototype?.title || "", placeholder: "e.g. Clickable login flow", autocomplete: "off", autofocus: true });
    const status = h("select", { class: "select" }, Object.entries(PROTOTYPE_STATUS).map(([v, s]) => h("option", { value: v, selected: v === (prototype?.status || "draft") }, s.label)));
    const link = h("input", { class: "input", type: "url", maxlength: 2000, value: prototype?.link || "", placeholder: "https://… (demo, Figma, build)" });
    const notes = h("textarea", { class: "textarea", rows: 6, maxlength: 10000, placeholder: "What's new in this version, what to try, known issues… Markdown works." });
    notes.value = prototype?.notes || "";
    const picker = ideaPicker(ideas.filter((i) => i.status !== "rejected" || prototype?.ideaIds.includes(i.id)), prototype?.ideaIds || ideaIds);
    const files = fileAttach();
    const images = imagePicker([], { room: MAX_IMAGES - (prototype?.images.length || 0) });
    const removeBoxes = (prototype?.files || []).map((f) => h("label", { class: "work-pick" }, h("input", { type: "checkbox", value: String(f.id) }), h("span", { class: "work-pick-title" }, f.name), h("span", { class: "muted" }, "delete")));

    openModal({
        title: editing ? `Edit ${protoName(prototype)}` : `New prototype · v${next}`,
        className: "modal-wide",
        submitLabel: editing ? "Save changes" : `Add v${next}`,
        body: [
            h("div", { class: "field-row" }, field("Title", title), field("Status", status)),
            h("div", { style: { marginTop: "16px" } }, field("Notes", notes, "Optional — the changelog of this version.")),
            h("div", { style: { marginTop: "16px" } }, field("Link", link, "Optional — opens with a notice that it leaves Studly.")),
            h("div", { style: { marginTop: "16px" } }, field("Ideas this version implements", picker)),
            removeBoxes.length > 0 && h("div", { style: { marginTop: "16px" } }, field("Attached files", h("div", { class: "work-picker" }, removeBoxes))),
            h("div", { style: { marginTop: "16px" } }, field(editing ? "Add images" : "Images", images, "Optional — screenshots or photos, shown as a gallery.")),
            h("div", { style: { marginTop: "16px" } }, field(editing ? "Add files" : "Files", files, "Optional — builds, exports, documents… 20 MB each.")),
        ],
        onClose: () => images.dispose(),
        onSubmit: async (form) => {
            let url = link.value.trim();
            if (url && !/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
            if (url && !/^https?:\/\//i.test(url)) throw new Error("The link must start with https:// or http://");
            if (!title.value.trim()) throw new Error("Give the prototype a title.");

            const fields = {
                projectId: project.id,
                title: title.value.trim(),
                status: status.value,
                notes: notes.value.trim() || null,
                link: url || null,
                ideaIds: picker.getValues ? picker.getValues() : undefined,
            };
            if (editing) {
                fields.prototypeId = prototype.id;
                fields.removeFileIds = removeBoxes.map((l) => l.querySelector("input")).filter((b) => b.checked).map((b) => Number(b.value));
            }

            const submit = form.querySelector("button[type=submit]");
            submit.disabled = true;
            try {
                let work = editing ? await api.projects.updatePrototype(fields, files.getFiles()) : await api.projects.createPrototype(fields, files.getFiles());
                const target = editing ? prototype.id : work.prototypes[0].id;
                const chosen = images.getImages();
                if (chosen.files.length) {
                    try {
                        work = await api.projects.addPrototypeImages(project.id, target, chosen.files, chosen.captions);
                    } catch (err) {
                        // The prototype is saved; only the images failed.
                        toast.error(`Saved, but the images weren't uploaded: ${err.message}`);
                    }
                }
                state.work = work;
                if (editing) {
                    toast.success(`Saved ${protoName({ ...prototype, title: fields.title })}`);
                    state.rerender?.();
                } else {
                    const created = work.prototypes[0];
                    toast.success(`Added ${protoName(created)}`);
                    navigate(projectUrl(project.id, { tab: "prototypes", prototype: created.id }).slice(1));
                }
            } catch (err) {
                submit.disabled = false;
                throw err;
            }
        },
    });
}

async function downloadPrototypeFile(project, file) {
    try {
        const full = await api.projects.prototypeFile(project.id, file.id);
        const url = URL.createObjectURL(base64ToBlob(full.data, full.mimetype));
        const a = h("a", { href: url, download: file.name });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
        toast.error(`Couldn't download ${file.name}: ${err.message}`);
    }
}

/* ---------- Prototypes tab ---------- */

function ideaChips(project, ideas, ids) {
    const linked = ids.map((id) => ideas.find((i) => i.id === id)).filter(Boolean);
    if (!linked.length) return null;
    return h(
        "div",
        { class: "work-chips" },
        linked.map((i) => h("a", { class: "work-chip", href: projectUrl(project.id, { tab: "ideas", idea: i.id }), title: IDEA_STATUS[i.status]?.label }, icon("lightbulb", { size: 12 }), i.title)),
    );
}

function prototypeCard(project, state, p) {
    return h(
        "li",
        { class: ["proto-item", `proto-${p.status}`] },
        h("span", { class: "proto-dot" }),
        h(
            "a",
            { class: ["card interactive proto-card", p.images.length && "has-cover"], href: projectUrl(project.id, { tab: "prototypes", prototype: p.id }) },
            h(
                "div",
                { class: "proto-card-text" },
                h("div", { class: "proto-card-head" }, versionTag(p), h("strong", { class: "proto-title" }, p.title), statusBadge(PROTOTYPE_STATUS, p.status)),
                p.notes && h("p", { class: "proto-excerpt" }, excerpt(p.notes)),
                ideaChips(project, state.work.ideas, p.ideaIds),
                h(
                    "div",
                    { class: "proto-meta" },
                    h("span", { title: stamp(p.createdAt) }, by(p.createdBy, p.createdAt)),
                    p.images.length > 0 && h("span", null, icon("image", { size: 12 }), p.images.length),
                    p.files.length > 0 && h("span", null, icon("paperclip", { size: 12 }), p.files.length),
                    p.link && h("span", null, icon("link", { size: 12 }), "Link"),
                    p.commentCount > 0 && h("span", null, icon("message", { size: 12 }), p.commentCount),
                ),
            ),
            p.images.length > 0 && h("span", { class: "proto-cover" }, lazyImage(project, p.images[0], "image-thumb")),
        ),
    );
}

function prototypeList(body, project, state) {
    let filter = "all";
    let search = "";
    const list = h("ol", { class: "proto-timeline" });
    const counts = h("div", { class: "segmented", role: "tablist" });

    const renderList = () => {
        const all = state.work.prototypes;
        mount(
            counts,
            [["all", "All", all.length], ...Object.entries(PROTOTYPE_STATUS).map(([k, s]) => [k, s.label, all.filter((p) => p.status === k).length])].map(([k, label, n]) =>
                h("button", { type: "button", role: "tab", "aria-selected": String(k === filter), onClick: () => ((filter = k), renderList()) }, `${label} ${n}`),
            ),
        );
        const q = search.toLowerCase();
        const shown = all.filter((p) => (filter === "all" || p.status === filter) && (!q || `${protoName(p)} ${p.notes || ""} ${p.createdBy?.name || ""} ${p.images.map((i) => i.caption || "").join(" ")}`.toLowerCase().includes(q)));
        mount(list, shown.length ? shown.map((p) => prototypeCard(project, state, p)) : h("li", { class: "hint proto-none" }, "No prototypes match."));
    };

    if (!state.work.prototypes.length) {
        return mount(
            body,
            emptyState({
                iconName: "layers",
                title: "No prototypes yet",
                text: "Add the first version of what you're building — a sketch, a mockup, a demo build. Every new version is numbered so you can see how the project evolved.",
                action: button("Add the first prototype", { variant: "primary", iconName: "plus", onClick: () => openPrototypeForm(project, state) }),
            }),
        );
    }

    const searchInput = h("input", { class: "input", type: "search", placeholder: "Search versions…", "aria-label": "Search prototypes" });
    searchInput.addEventListener("input", debounce(() => ((search = searchInput.value.trim()), renderList()), 150));

    mount(
        body,
        h(
            "div",
            { class: "work-toolbar" },
            counts,
            h("div", { class: "history-search" }, icon("search", { size: 15 }), searchInput),
            h("span", { class: "spacer" }),
            button("New prototype", { variant: "primary", iconName: "plus", onClick: () => openPrototypeForm(project, state) }),
        ),
        list,
    );
    renderList();
}

function prototypeDetail(body, project, state, prototypeId) {
    const { prototypes, ideas } = state.work;
    const p = prototypes.find((x) => x.id === prototypeId);
    const back = h("a", { class: "back-link", href: projectUrl(project.id, { tab: "prototypes" }) }, icon("arrowLeft", { size: 14 }), "All prototypes");
    if (!p) return mount(body, back, emptyState({ iconName: "layers", title: "Prototype not found", text: "It may have been deleted. The history still shows what happened to it." }));

    const index = prototypes.indexOf(p);
    const newer = prototypes[index - 1];
    const older = prototypes[index + 1];

    const statusSelect = h(
        "select",
        { class: "select select-sm", "aria-label": "Status", onChange: (e) => state.apply(api.projects.updatePrototype({ projectId: project.id, prototypeId: p.id, status: e.target.value }), "Status updated") },
        Object.entries(PROTOTYPE_STATUS).map(([v, s]) => h("option", { value: v, selected: v === p.status }, s.label)),
    );

    const remove = async () => {
        const ok = await confirmDialog({ title: `Delete ${protoName(p)}?`, message: "Its images, files and comments are deleted for everyone. Later versions keep their numbers; the history keeps a note." });
        if (!ok) return;
        if (await state.apply(api.projects.removePrototype(project.id, p.id), `Deleted ${protoName(p)}`)) navigate(projectUrl(project.id, { tab: "prototypes" }).slice(1));
    };

    const linkable = ideas.filter((i) => !p.ideaIds.includes(i.id) && i.status !== "rejected");
    const linkSelect =
        linkable.length > 0 &&
        h(
            "select",
            {
                class: "select select-sm",
                "aria-label": "Link an idea",
                onChange: (e) => e.target.value && state.apply(api.projects.linkIdea(project.id, Number(e.target.value), p.id, true), "Idea linked"),
            },
            h("option", { value: "" }, "Link an idea…"),
            linkable.map((i) => h("option", { value: String(i.id) }, i.title)),
        );

    const linked = p.ideaIds.map((id) => ideas.find((i) => i.id === id)).filter(Boolean);

    mount(
        body,
        back,
        h(
            "div",
            { class: "work-detail-head" },
            h("div", { class: "work-detail-title" }, versionTag(p), h("h2", null, p.title), statusBadge(PROTOTYPE_STATUS, p.status)),
            h(
                "div",
                { class: "work-detail-actions" },
                statusSelect,
                p.link && button("Open link", { iconName: "external", size: "sm", onClick: () => openExternalLink({ label: protoName(p), url: p.link, addedBy: p.createdBy }) }),
                button("Edit", { iconName: "edit", size: "sm", onClick: () => openPrototypeForm(project, state, p) }),
                canManage(project, p.createdBy) && h("button", { class: "icon-btn danger", title: "Delete prototype", "aria-label": "Delete prototype", onClick: remove }, icon("trash")),
            ),
        ),
        h(
            "div",
            { class: "work-detail-meta" },
            personChip(p.createdBy),
            h("span", { title: stamp(p.createdAt) }, `added ${timeAgo(p.createdAt)}`),
            p.updatedAt && new Date(p.updatedAt) - new Date(p.createdAt) > 60_000 && h("span", null, `updated ${timeAgo(p.updatedAt)}`),
        ),
        h("section", { class: "section" }, markdownBlock(p.notes, "prose work-prose")),
        imagesSection(project, state, p),
        h(
            "section",
            { class: "section" },
            h("div", { class: "section-head" }, h("h2", null, icon("lightbulb", { size: 14 }), `Implements ideas${linked.length ? ` (${linked.length})` : ""}`), linkSelect),
            linked.length
                ? h(
                      "div",
                      { class: "list" },
                      linked.map((i) =>
                          h(
                              "div",
                              { class: "row" },
                              h("span", { class: "work-row-icon" }, icon("lightbulb", { size: 15 })),
                              h("a", { class: "row-main", href: projectUrl(project.id, { tab: "ideas", idea: i.id }) }, h("span", { class: "row-title" }, i.title), h("span", { class: "row-meta" }, IDEA_STATUS[i.status].label)),
                              h("div", { class: "row-actions" }, h("button", { class: "icon-btn", title: "Unlink", "aria-label": `Unlink ${i.title}`, onClick: () => state.apply(api.projects.linkIdea(project.id, i.id, p.id, false), "Idea unlinked") }, icon("x"))),
                          ),
                      ),
                  )
                : h("p", { class: "hint" }, "Link the ideas this version builds or tries out, so the team can see which ideas made it into which prototype."),
        ),
        h(
            "section",
            { class: "section" },
            h("div", { class: "section-head" }, h("h2", null, icon("paperclip", { size: 14 }), `Files${p.files.length ? ` (${p.files.length})` : ""}`), h("button", { class: "link", type: "button", onClick: () => openPrototypeForm(project, state, p) }, "Add files")),
            p.files.length
                ? h(
                      "div",
                      { class: "list" },
                      p.files.map((f) =>
                          h(
                              "div",
                              { class: "row" },
                              h("span", { class: "file-icon project-file-icon" }, icon("file")),
                              h("div", { class: "row-main" }, h("span", { class: "row-title" }, f.name), h("span", { class: "row-meta" }, [formatSize(f.size), f.uploadedBy && `by ${f.uploadedBy.name}`, relativeDayAt(f.createdAt)].filter(Boolean).join(" · "))),
                              h("div", { class: "row-actions" }, h("button", { class: "icon-btn", title: "Download", "aria-label": `Download ${f.name}`, onClick: () => downloadPrototypeFile(project, f) }, icon("download"))),
                          ),
                      ),
                  )
                : h("p", { class: "hint" }, "No files attached to this version."),
        ),
        h(
            "nav",
            { class: "proto-nav" },
            older ? h("a", { class: "card interactive", href: projectUrl(project.id, { tab: "prototypes", prototype: older.id }) }, h("span", { class: "muted" }, "← Older"), h("strong", null, protoName(older))) : h("span"),
            newer ? h("a", { class: "card interactive proto-nav-next", href: projectUrl(project.id, { tab: "prototypes", prototype: newer.id }) }, h("span", { class: "muted" }, "Newer →"), h("strong", null, protoName(newer))) : h("span"),
        ),
        commentsSection(project, "prototype", p.id),
        itemHistorySection(project, "prototype", p.id),
    );
}

export async function mountPrototypes(body, project, params, isDisposed) {
    const render = () => {
        if (isDisposed()) return;
        if (params.prototype) prototypeDetail(body, project, state, Number(params.prototype));
        else prototypeList(body, project, state);
    };
    const state = board(project, render);
    state.rerender = render;
    await state.load();
}

/* ---------- Idea forms ---------- */

function openIdeaForm(project, state, idea) {
    const editing = Boolean(idea);
    const title = h("input", { class: "input", required: true, maxlength: 160, value: idea?.title || "", placeholder: "e.g. Dark mode for the dashboard", autocomplete: "off", autofocus: true });
    const description = h("textarea", { class: "textarea", rows: 5, maxlength: 5000, placeholder: "What's the idea, why would it help? Markdown works." });
    description.value = idea?.description || "";

    openModal({
        title: editing ? "Edit idea" : "New idea",
        submitLabel: editing ? "Save" : "Add idea",
        body: [field("Title", title), h("div", { style: { marginTop: "16px" } }, field("Description", description, "Optional."))],
        onSubmit: async () => {
            if (!title.value.trim()) throw new Error("Give the idea a title.");
            const desc = description.value.trim() || null;
            const work = editing
                ? await api.projects.updateIdea(project.id, idea.id, { title: title.value.trim(), description: desc })
                : await api.projects.createIdea(project.id, title.value.trim(), desc);
            state.work = work;
            toast.success(editing ? "Idea saved" : "Idea added");
            state.rerender();
        },
    });
}

/** Approve / reject with an optional note. */
function openDecision(project, state, idea, status) {
    const approve = status === "approved";
    const note = h("textarea", { class: "textarea", rows: 3, maxlength: 1000, placeholder: approve ? "Optional — conditions, priorities, who takes it…" : "Optional — why not (helps the team)" });
    openModal({
        title: `${approve ? "Approve" : "Reject"} "${idea.title}"?`,
        submitLabel: approve ? "Approve" : "Reject",
        tone: approve ? "primary" : "danger",
        body: [
            h("p", { class: "hint", style: { marginBottom: "12px" } }, approve ? "Once approved, the team can write an implementation and test plan and tick off its steps." : "The idea stays on the board under Rejected and can be reopened later."),
            field("Note", note),
        ],
        onSubmit: async () => {
            state.work = await api.projects.setIdeaStatus(project.id, idea.id, status, note.value.trim() || null);
            toast.success(approve ? "Idea approved — time to plan it" : "Idea rejected");
            state.rerender();
        },
    });
}

function openPlanForm(project, state, idea, which) {
    const impl = which === "implementation";
    const text = h("textarea", { class: "textarea work-plan-input", rows: 12, maxlength: 10000, autofocus: true, placeholder: impl ? "How will you build it? Approach, parts, who does what, timeline… Markdown works." : "How will you know it works? Test cases, who tests, what counts as passed… Markdown works." });
    text.value = (impl ? idea.implementationPlan : idea.testPlan) || "";
    openModal({
        title: impl ? "Implementation plan" : "Test plan",
        className: "modal-wide",
        submitLabel: "Save plan",
        body: [h("p", { class: "hint", style: { marginBottom: "12px" } }, "Concrete steps and tests can be added as a checklist below the plan."), text],
        onSubmit: async () => {
            const value = text.value.trim() || null;
            state.work = await api.projects.setIdeaPlan(project.id, idea.id, impl ? value : undefined, impl ? undefined : value);
            toast.success("Plan saved");
            state.rerender();
        },
    });
}

/* ---------- Ideas board ---------- */

function progress(tasks) {
    if (!tasks.length) return null;
    const done = tasks.filter((t) => t.done).length;
    return h(
        "span",
        { class: "work-progress", title: `${done} of ${tasks.length} tasks done` },
        h("span", { class: "work-progress-bar" }, h("span", { style: { width: `${Math.round((done / tasks.length) * 100)}%` } })),
        `${done}/${tasks.length}`,
    );
}

function voteButton(project, state, idea) {
    return h(
        "button",
        {
            type: "button",
            class: ["work-vote", idea.voted && "active"],
            title: idea.voted ? "Take back your vote" : "Vote for this idea",
            "aria-pressed": String(idea.voted),
            onClick: (e) => {
                e.preventDefault();
                e.stopPropagation();
                state.apply(api.projects.voteIdea(project.id, idea.id, !idea.voted));
            },
        },
        icon("arrowUp", { size: 13 }),
        String(idea.votes),
    );
}

function ideaCard(project, state, idea) {
    const protos = idea.prototypeIds.map((id) => state.work.prototypes.find((p) => p.id === id)).filter(Boolean);
    return h(
        "a",
        { class: "card interactive idea-card", href: projectUrl(project.id, { tab: "ideas", idea: idea.id }) },
        h("div", { class: "idea-card-head" }, h("strong", null, idea.title), voteButton(project, state, idea)),
        idea.description && h("p", { class: "idea-excerpt" }, excerpt(idea.description, 120)),
        protos.length > 0 && h("div", { class: "work-chips" }, protos.map((p) => h("span", { class: "work-chip" }, icon("layers", { size: 12 }), `v${p.version}`))),
        h(
            "div",
            { class: "idea-meta" },
            h("span", { title: stamp(idea.createdAt) }, idea.createdBy?.name || "Someone"),
            progress(idea.tasks),
            idea.commentCount > 0 && h("span", null, icon("message", { size: 12 }), idea.commentCount),
        ),
    );
}

const COLUMNS = ["open", "approved", "in_progress", "done"];

function ideaBoard(body, project, state) {
    let search = "";
    let sort = "votes";
    const columns = h("div", { class: "idea-board" });
    const rejectedBox = h("div");

    const renderBoard = () => {
        const q = search.toLowerCase();
        const shown = state.work.ideas
            .filter((i) => !q || `${i.title} ${i.description || ""} ${i.createdBy?.name || ""}`.toLowerCase().includes(q))
            .sort((a, b) => (sort === "votes" ? b.votes - a.votes : 0) || new Date(b.createdAt) - new Date(a.createdAt));

        mount(
            columns,
            COLUMNS.map((status) => {
                const items = shown.filter((i) => i.status === status);
                return h(
                    "div",
                    { class: ["idea-column", `idea-col-${status}`] },
                    h("div", { class: "idea-column-head" }, statusBadge(IDEA_STATUS, status), h("span", { class: "muted" }, items.length), status === "open" && h("button", { type: "button", class: "icon-btn", title: "New idea", "aria-label": "New idea", onClick: () => openIdeaForm(project, state) }, icon("plus"))),
                    h("div", { class: "idea-column-body" }, items.length ? items.map((i) => ideaCard(project, state, i)) : h("p", { class: "idea-empty" }, status === "open" ? "Nothing new. Got an idea?" : "—")),
                );
            }),
        );

        const rejected = shown.filter((i) => i.status === "rejected");
        mount(
            rejectedBox,
            rejected.length > 0 &&
                h(
                    "details",
                    { class: "idea-rejected" },
                    h("summary", null, `Rejected ideas (${rejected.length})`),
                    h("div", { class: "idea-rejected-list" }, rejected.map((i) => ideaCard(project, state, i))),
                ),
        );
    };

    if (!state.work.ideas.length) {
        return mount(
            body,
            emptyState({
                iconName: "lightbulb",
                title: "No ideas yet",
                text: "Collect features, improvements and wild thoughts here. Everyone can add and vote; the owner approves the ones to build, then the team plans and tests them.",
                action: button("Add the first idea", { variant: "primary", iconName: "plus", onClick: () => openIdeaForm(project, state) }),
            }),
        );
    }

    const searchInput = h("input", { class: "input", type: "search", placeholder: "Search ideas…", "aria-label": "Search ideas" });
    searchInput.addEventListener("input", debounce(() => ((search = searchInput.value.trim()), renderBoard()), 150));
    const sortSelect = h(
        "select",
        { class: "select", "aria-label": "Sort", onChange: (e) => ((sort = e.target.value), renderBoard()) },
        h("option", { value: "votes" }, "Most votes"),
        h("option", { value: "new" }, "Newest"),
    );

    mount(
        body,
        h(
            "div",
            { class: "work-toolbar" },
            h("div", { class: "history-search" }, icon("search", { size: 15 }), searchInput),
            sortSelect,
            h("span", { class: "spacer" }),
            button("New idea", { variant: "primary", iconName: "plus", onClick: () => openIdeaForm(project, state) }),
        ),
        columns,
        rejectedBox,
    );
    renderBoard();
}

function taskList(project, state, idea, kind) {
    const tasks = idea.tasks.filter((t) => t.kind === kind);
    const input = h("input", { class: "input input-sm", maxlength: 300, placeholder: kind === "implement" ? "Add a step…" : "Add a test case…", "aria-label": kind === "implement" ? "New step" : "New test" });
    const add = async () => {
        const text = input.value.trim();
        if (!text) return;
        input.disabled = true;
        if (await state.apply(api.projects.addTask(project.id, idea.id, kind, text))) {
            // The page re-rendered; focus the new input of the same list.
            document.querySelector(`.work-tasks-${kind} input.input`)?.focus();
        } else input.disabled = false;
    };
    input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
            e.preventDefault();
            add();
        }
    });
    const done = tasks.filter((t) => t.done).length;

    return h(
        "div",
        { class: ["work-tasks", `work-tasks-${kind}`] },
        h("h3", null, icon(kind === "implement" ? "listChecks" : "flask", { size: 14 }), kind === "implement" ? "Steps" : "Tests", tasks.length > 0 && h("span", { class: "muted" }, ` ${done}/${tasks.length}`)),
        h(
            "ul",
            null,
            tasks.map((t) =>
                h(
                    "li",
                    { class: ["work-task", t.done && "done"] },
                    h(
                        "label",
                        null,
                        h("input", { type: "checkbox", checked: t.done, onChange: (e) => state.apply(api.projects.setTaskDone(project.id, t.id, e.target.checked)) }),
                        h("span", { class: "work-task-text" }, t.text),
                    ),
                    t.done && t.doneBy && h("span", { class: "work-task-by", title: t.doneAt ? stamp(t.doneAt) : "" }, `${kind === "test" ? "passed" : "done"} · ${t.doneBy.name}`),
                    h("button", { type: "button", class: "icon-btn work-task-remove", title: "Remove", "aria-label": `Remove ${t.text}`, onClick: () => state.apply(api.projects.removeTask(project.id, t.id)) }, icon("x", { size: 13 })),
                ),
            ),
        ),
        h("div", { class: "work-task-add" }, input, h("button", { type: "button", class: "icon-btn", title: "Add", "aria-label": "Add", onClick: add }, icon("plus"))),
    );
}

function planSection(project, state, idea) {
    if (!PLANNED.includes(idea.status)) {
        return h(
            "section",
            { class: "section" },
            h("div", { class: "section-head" }, h("h2", null, icon("listChecks", { size: 14 }), "Plan")),
            h("p", { class: "hint work-plan-locked" }, icon("lock", { size: 13 }), idea.status === "rejected" ? "This idea was rejected. Reopen it to plan it." : isOwnerOf(project) ? "Approve the idea to plan how to implement and test it." : "Once the owner approves this idea, the team can plan how to implement and test it."),
        );
    }

    const planBox = (which, label, text) =>
        h(
            "div",
            { class: "card work-plan" },
            h("div", { class: "work-plan-head" }, h("h3", null, label), h("button", { type: "button", class: "link", onClick: () => openPlanForm(project, state, idea, which) }, text ? "Edit" : "Write")),
            text ? markdownBlock(text, "prose work-prose") : h("p", { class: "hint" }, which === "implementation" ? "How will the team build it?" : "How will you check that it works?"),
        );

    const all = idea.tasks;
    const allDone = all.length > 0 && all.every((t) => t.done);

    return h(
        "section",
        { class: "section" },
        h("div", { class: "section-head" }, h("h2", null, icon("listChecks", { size: 14 }), "Plan"), progress(all)),
        allDone && idea.status === "in_progress" &&
            h("div", { class: "work-callout" }, icon("issueDone", { size: 16 }), h("span", null, "Every step and test is done."), button("Mark idea done", { size: "sm", variant: "primary", onClick: () => state.apply(api.projects.setIdeaStatus(project.id, idea.id, "done"), "Idea done 🎉") })),
        h(
            "div",
            { class: "work-plan-grid" },
            h("div", null, planBox("implementation", "How to implement", idea.implementationPlan), taskList(project, state, idea, "implement")),
            h("div", null, planBox("test", "How to test", idea.testPlan), taskList(project, state, idea, "test")),
        ),
    );
}

function ideaActions(project, state, idea) {
    const owner = isOwnerOf(project);
    const set = (status, msg) => () => state.apply(api.projects.setIdeaStatus(project.id, idea.id, status), msg);
    const actions = [];

    if (owner && (idea.status === "open" || idea.status === "rejected")) actions.push(button("Approve", { size: "sm", variant: "primary", iconName: "check", onClick: () => openDecision(project, state, idea, "approved") }));
    if (owner && idea.status !== "rejected" && idea.status !== "done") actions.push(button("Reject", { size: "sm", iconName: "x", onClick: () => openDecision(project, state, idea, "rejected") }));
    if (idea.status === "approved") actions.push(button("Start", { size: "sm", variant: "primary", iconName: "clock", onClick: set("in_progress", "Work started") }));
    if (idea.status === "in_progress") actions.push(button("Mark done", { size: "sm", variant: "primary", iconName: "issueDone", onClick: set("done", "Idea done") }));
    if (idea.status === "done") actions.push(button("Back to in progress", { size: "sm", onClick: set("in_progress", "Moved back to in progress") }));
    if (owner && idea.status !== "open") actions.push(button("Reopen", { size: "sm", iconName: "refresh", onClick: set("open", "Idea reopened") }));
    return actions;
}

function ideaDetail(body, project, state, ideaId) {
    const { ideas, prototypes } = state.work;
    const idea = ideas.find((i) => i.id === ideaId);
    const back = h("a", { class: "back-link", href: projectUrl(project.id, { tab: "ideas" }) }, icon("arrowLeft", { size: 14 }), "Ideas board");
    if (!idea) return mount(body, back, emptyState({ iconName: "lightbulb", title: "Idea not found", text: "It may have been deleted. The history still shows what happened to it." }));

    const remove = async () => {
        if (!(await confirmDialog({ title: `Delete "${idea.title}"?`, message: "The idea, its plan, tasks and comments are deleted for everyone. Linked prototypes stay." }))) return;
        if (await state.apply(api.projects.removeIdea(project.id, idea.id), "Idea deleted")) navigate(projectUrl(project.id, { tab: "ideas" }).slice(1));
    };

    const linked = idea.prototypeIds.map((id) => prototypes.find((p) => p.id === id)).filter(Boolean).sort((a, b) => b.version - a.version);
    const linkable = prototypes.filter((p) => !idea.prototypeIds.includes(p.id));
    const linkSelect =
        linkable.length > 0 &&
        h(
            "select",
            { class: "select select-sm", "aria-label": "Link a prototype", onChange: (e) => e.target.value && state.apply(api.projects.linkIdea(project.id, idea.id, Number(e.target.value), true), "Prototype linked") },
            h("option", { value: "" }, "Link a prototype…"),
            linkable.map((p) => h("option", { value: String(p.id) }, protoName(p))),
        );

    const decision =
        idea.decidedBy &&
        (idea.status !== "open") &&
        h(
            "div",
            { class: ["work-decision", idea.status === "rejected" ? "rejected" : "approved"] },
            icon(idea.status === "rejected" ? "x" : "check", { size: 14 }),
            h(
                "div",
                null,
                h("span", null, h("strong", null, idea.decidedBy.name), ` ${idea.status === "rejected" ? "rejected" : "approved"} this idea `, h("span", { title: stamp(idea.decidedAt) }, timeAgo(idea.decidedAt))),
                idea.decisionNote && h("p", { class: "work-decision-note" }, idea.decisionNote),
            ),
        );

    mount(
        body,
        back,
        h(
            "div",
            { class: "work-detail-head" },
            h("div", { class: "work-detail-title" }, h("h2", null, idea.title), statusBadge(IDEA_STATUS, idea.status)),
            h(
                "div",
                { class: "work-detail-actions" },
                voteButton(project, state, idea),
                ideaActions(project, state, idea),
                canManage(project, idea.createdBy) && button("Edit", { size: "sm", iconName: "edit", onClick: () => openIdeaForm(project, state, idea) }),
                canManage(project, idea.createdBy) && h("button", { class: "icon-btn danger", title: "Delete idea", "aria-label": "Delete idea", onClick: remove }, icon("trash")),
            ),
        ),
        h("div", { class: "work-detail-meta" }, personChip(idea.createdBy), h("span", { title: stamp(idea.createdAt) }, `suggested ${timeAgo(idea.createdAt)}`), h("span", null, plural(idea.votes, "vote"))),
        decision,
        h("section", { class: "section" }, markdownBlock(idea.description, "prose work-prose")),
        planSection(project, state, idea),
        h(
            "section",
            { class: "section" },
            h(
                "div",
                { class: "section-head" },
                h("h2", null, icon("layers", { size: 14 }), `Prototypes${linked.length ? ` (${linked.length})` : ""}`),
                h("div", { class: "work-head-actions" }, linkSelect, h("button", { type: "button", class: "link", onClick: () => openPrototypeForm(project, state, null, { ideaIds: [idea.id] }) }, "New prototype for this idea")),
            ),
            linked.length
                ? h(
                      "div",
                      { class: "list" },
                      linked.map((p) =>
                          h(
                              "div",
                              { class: "row" },
                              versionTag(p),
                              h("a", { class: "row-main", href: projectUrl(project.id, { tab: "prototypes", prototype: p.id }) }, h("span", { class: "row-title" }, p.title), h("span", { class: "row-meta" }, `${PROTOTYPE_STATUS[p.status].label} · ${by(p.createdBy, p.createdAt)}`)),
                              h("div", { class: "row-actions" }, h("button", { class: "icon-btn", title: "Unlink", "aria-label": `Unlink ${protoName(p)}`, onClick: () => state.apply(api.projects.linkIdea(project.id, idea.id, p.id, false), "Prototype unlinked") }, icon("x"))),
                          ),
                      ),
                  )
                : h("p", { class: "hint" }, "No prototype tries this idea yet. Link an existing version or add a new one."),
        ),
        commentsSection(project, "idea", idea.id),
        itemHistorySection(project, "idea", idea.id),
    );
}

export async function mountIdeas(body, project, params, isDisposed) {
    const render = () => {
        if (isDisposed()) return;
        if (params.idea) ideaDetail(body, project, state, Number(params.idea));
        else ideaBoard(body, project, state);
    };
    const state = board(project, render);
    state.rerender = render;
    await state.load();
}
