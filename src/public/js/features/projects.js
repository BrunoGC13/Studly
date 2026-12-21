import { api } from "../core/api.js";
import { auth } from "../core/auth.js";
import { store, loadCollection } from "../core/store.js";
import { navigate } from "../core/router.js";
import { h, keyedList, mount, append } from "../ui/dom.js";

/** Like el.append(), but skips null/false children instead of printing them. */
const put = (el, ...children) => append(el, children);
import { icon } from "../ui/icons.js";
import { openModal, confirmDialog } from "../ui/modal.js";
import { toast } from "../ui/toast.js";
import { pageHeader, emptyState, skeletonList, button, field, initials } from "../ui/components.js";
import { daysUntil, formatLong, relativeDay, relativeDayAt } from "../util/date.js";
import { renderMarkdown, loadKatex, hasMath } from "../util/markdown.js";
import { formatSize } from "./worksheets.js";
import { friendList, loadFriends } from "./friends.js";
import { createHighlighter, highlightLines, languageOf, LANGUAGE_NAMES } from "../util/highlight.js";
import { mountPrototypes, mountIdeas, mountHistory, recentActivitySection } from "./project-work.js";

/*
 * Projects: details, attached files and — when the project has a GitHub
 * link — a read-only view of the repo: code, issues and pull requests.
 *
 * Every view is addressed by the URL, e.g.
 *   #/projects?id=4&tab=code&ref=main&path=src/app.ts
 *   #/projects?id=4&tab=pulls&state=closed
 *   #/projects?id=4&tab=issues&number=12
 *   #/projects?id=4&tab=ideas&idea=7          (see project-work.js)
 * so the browser's back button and links work as on GitHub.
 */

const MB = 1024 * 1024;
const MAX_FILE_BYTES = 20 * MB;
const MAX_LINES = 3000;

/* ---------- Small session cache for GitHub calls ----------
   Moving through folders re-renders the view; cached answers keep that
   instant and spare the API rate limits. */

const CACHE_TTL = 2 * 60_000;
const cache = new Map();

function cached(key, load, ttl = CACHE_TTL) {
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.promise;
    const promise = load();
    cache.set(key, { promise, expires: Date.now() + ttl });
    promise.catch(() => cache.delete(key));
    return promise;
}

function clearProjectCache(projectId) {
    for (const key of cache.keys()) if (key.startsWith(`${projectId}:`)) cache.delete(key);
}

const gh = {
    repo: (id) => cached(`${id}:repo`, () => api.github.repo(id)),
    tree: (id, ref) => cached(`${id}:tree:${ref}`, () => api.github.tree(id, ref)),
    contents: (id, path, ref) => cached(`${id}:contents:${ref}:${path}`, () => api.github.contents(id, path, ref)),
    issues: (id, state, page) => cached(`${id}:issues:${state}:${page}`, () => api.github.issues(id, state, page), 60_000),
    pulls: (id, state, page) => cached(`${id}:pulls:${state}:${page}`, () => api.github.pulls(id, state, page), 60_000),
    issue: (id, number) => cached(`${id}:issue:${number}`, () => api.github.issue(id, number), 60_000),
};

/** Same rule as the backend: github.com/owner/repo[...]. */
export function parseGitHubLink(link) {
    if (!link) return null;
    try {
        const url = new URL(link);
        if (!/^(www\.)?github\.com$/i.test(url.hostname)) return null;
        const [owner, repo] = url.pathname.split("/").filter(Boolean);
        if (!owner || !repo) return null;
        return { owner, repo: repo.replace(/\.git$/i, "") };
    } catch {
        return null;
    }
}

/* ---------- Helpers ---------- */

export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

export function timeAgo(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    const s = Math.round((Date.now() - d.getTime()) / 1000);
    if (s < 60) return "just now";
    const m = Math.round(s / 60);
    if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
    const hours = Math.round(m / 60);
    if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
    const days = Math.round(hours / 24);
    if (days < 30) return days === 1 ? "yesterday" : `${days} days ago`;
    return `on ${formatLong(d)}`;
}

const compact = (n) => (n == null ? "–" : n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));

/** Readable text colour on a GitHub label colour. */
function labelStyle(hex) {
    const c = /^[0-9a-f]{6}$/i.test(hex || "") ? hex : "9b9b96";
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16));
    const light = (r * 299 + g * 587 + b * 114) / 1000 > 150;
    return { "--label": `#${c}`, color: light ? "#1d1d1b" : "#ffffff" };
}

function withMath(texts, fn) {
    fn();
    if (!window.katex && texts.some(hasMath)) loadKatex().then((k) => k && fn());
}

export function markdownBlock(src, className = "prose gh-markdown") {
    const el = h("div", { class: className });
    if (!src?.trim()) {
        el.append(h("p", { class: "muted" }, "No description provided."));
        return el;
    }
    withMath([src], () => (el.innerHTML = renderMarkdown(src)));
    return el;
}

function avatar(user, size = 20) {
    if (!user) return h("span", { class: "gh-avatar", style: { width: `${size}px`, height: `${size}px` } });
    return h("img", { class: "gh-avatar", src: `${user.avatar_url}${user.avatar_url.includes("?") ? "&" : "?"}s=${size * 2}`, alt: "", width: size, height: size, loading: "lazy" });
}

function errorState(err, retry) {
    return emptyState({
        iconName: "alert",
        title: err.status === 429 ? "GitHub is busy" : err.status === 404 ? "Not found" : "Couldn't load this",
        text: err.message,
        action: retry && button("Try again", { iconName: "refresh", onClick: retry }),
    });
}

export const projectUrl = (id, params = {}) => {
    const q = new URLSearchParams({ id: String(id) });
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
    return `#/projects?${q}`;
};

/* ---------- Data ---------- */

export function loadProjects() {
    return Promise.all([
        loadCollection("projects", api.projects.list, { emptyOn: [404] }),
        loadCollection("projectInvites", api.projects.invites, { emptyOn: [404] }),
    ]);
}

/* ---------- Invitations ---------- */

async function respondInvite(invite, accept) {
    try {
        const project = await api.projects.respondInvite(invite.id, accept);
        store.set("projectInvites", store.get("projectInvites").filter((i) => i.id !== invite.id));
        if (accept && project) {
            upsert(project);
            toast.success(`You joined "${invite.project.name}"`, { action: { label: "Open", onClick: () => navigate(projectUrl(project.id)) } });
        } else {
            toast.success(`Declined the invitation to "${invite.project.name}"`);
        }
    } catch (err) {
        toast.error(err.message);
        loadCollection("projectInvites", api.projects.invites, { emptyOn: [404] });
    }
}

function inviteCard(invite, highlight) {
    const { project } = invite;
    return h(
        "div",
        { class: ["card project-invite", highlight && "is-highlighted"] },
        h("span", { class: "project-card-icon" }, icon("mail", { size: 16 })),
        h(
            "div",
            { class: "project-invite-main" },
            h("strong", null, project.name),
            h(
                "span",
                { class: "row-meta" },
                `${invite.invitedBy?.name || project.owner.name} invited you · ${plural(project.member_count, "member")} · ${relativeDayAt(invite.createdAt)}`,
            ),
            project.description && h("p", { class: "project-card-desc" }, project.description),
        ),
        h(
            "div",
            { class: "project-invite-actions" },
            button("Decline", { size: "sm", onClick: () => respondInvite(invite, false) }),
            button("Join", { size: "sm", variant: "primary", iconName: "check", onClick: () => respondInvite(invite, true) }),
        ),
    );
}

/** Email link: "#/projects?invite=<id>&action=accept|decline" → confirm first. */
async function handleInviteLink(params) {
    const id = Number(params.invite);
    if (!id) return;
    history.replaceState(null, "", "#/projects");

    await loadCollection("projectInvites", api.projects.invites, { emptyOn: [404] });
    const invite = store.get("projectInvites").find((i) => i.id === id);
    if (!invite) {
        toast.info("This invitation was withdrawn or already answered.");
        return;
    }

    const accept = params.action !== "decline";
    openModal({
        title: accept ? `Join "${invite.project.name}"?` : `Decline "${invite.project.name}"?`,
        body: h(
            "p",
            { class: "muted" },
            accept
                ? `${invite.invitedBy?.name || invite.project.owner.name} invited you. As a member you can see and edit the project, its files and repository.`
                : "You won't join the project. The owner can invite you again later.",
        ),
        submitLabel: accept ? "Join project" : "Decline",
        tone: accept ? "primary" : "danger",
        onSubmit: () => respondInvite(invite, accept),
    });
}

/** Owner: pick friends to invite. */
async function openInviteForm(project, onDone) {
    if (store.status("friends") !== "ready") await loadFriends();
    const taken = new Set([project.owner.id, ...project.team_mates.map((m) => m.id), ...project.invites.map((i) => i.user.id)]);
    const friends = friendList().filter((f) => !taken.has(f.id));

    if (!friendList().length) {
        toast.info("Add friends first — you can only invite friends to a project.", { action: { label: "Find people", onClick: () => navigate("/friends?tab=find") } });
        return;
    }
    if (!friends.length) {
        toast.info("All your friends are already in this project or invited.");
        return;
    }

    const boxes = friends.map((f) => h("input", { type: "checkbox", value: String(f.id) }));
    openModal({
        title: `Invite friends to "${project.name}"`,
        submitLabel: "Send invitations",
        body: [
            h("p", { class: "hint", style: { marginBottom: "12px" } }, "Each friend gets an email and joins once they accept."),
            h(
                "div",
                { class: "invite-picker" },
                friends.map((f, i) => h("label", { class: "invite-option" }, boxes[i], h("span", { class: "avatar friend-avatar" }, initials(f.name)), f.name)),
            ),
        ],
        onSubmit: async () => {
            const ids = boxes.filter((b) => b.checked).map((b) => Number(b.value));
            if (!ids.length) throw new Error("Pick at least one friend.");
            const saved = await api.projects.invite(project.id, ids);
            clearProjectCache(project.id);
            upsert(saved);
            Object.assign(project, saved);
            toast.success(`Sent ${plural(ids.length, "invitation")}`);
            onDone();
        },
    });
}

/* ---------- Links to outside pages ---------- */

const MAX_LINKS = 25;

/** Host as the browser sees it (punycode for look-alike domains), without "www.". */
function hostOf(url) {
    try {
        return new URL(url).hostname.replace(/^www\./, "");
    } catch {
        return url;
    }
}

/** Only ever open http(s) links, even if something else got into the data. */
function isWebLink(url) {
    try {
        return ["http:", "https:"].includes(new URL(url).protocol);
    } catch {
        return false;
    }
}

/**
 * Every link opens through this notice: the page is outside Studly, and
 * Studly doesn't run, check or vouch for it.
 */
export function openExternalLink(link) {
    if (!isWebLink(link.url)) {
        toast.error("This link can't be opened.");
        return;
    }
    const url = new URL(link.url);

    openModal({
        title: "You're leaving Studly",
        className: "external-modal",
        submitLabel: "Open link",
        cancelLabel: "Stay here",
        body: h(
            "div",
            { class: "external-notice" },
            h(
                "div",
                { class: "external-target" },
                h("span", { class: "external-icon" }, icon("external", { size: 18 })),
                h(
                    "div",
                    { class: "external-target-text" },
                    h("strong", null, link.label),
                    h("span", { class: "external-host" }, hostOf(link.url)),
                ),
            ),
            h("code", { class: "external-url" }, link.url),
            url.protocol === "http:" && h("p", { class: "external-warning" }, icon("alert", { size: 14 }), "This link isn't encrypted (http). Don't enter passwords or personal data there."),
            h(
                "p",
                { class: "external-disclaimer" },
                `This link was added by ${link.addedBy?.name ? link.addedBy.name : "a project member"} and leads to an external website. ` +
                    "Studly doesn't run, check or endorse that website and isn't responsible for its content, safety or how it handles your data. " +
                    "Only continue if you trust the link.",
            ),
        ),
        onSubmit: () => {
            // noopener/noreferrer: the page gets no handle on Studly and no referrer.
            const win = window.open(url.href, "_blank", "noopener,noreferrer");
            if (!win) {
                const a = h("a", { href: url.href, target: "_blank", rel: "noopener noreferrer" });
                document.body.append(a);
                a.click();
                a.remove();
            }
        },
    });
}

function openAddLinkForm(project, onDone) {
    const label = h("input", { class: "input", name: "label", maxlength: 60, required: true, placeholder: "e.g. Shared Drive", autocomplete: "off", autofocus: true });
    const url = h("input", { class: "input", name: "url", type: "url", maxlength: 2000, required: true, placeholder: "https://…", autocomplete: "off" });

    // Fill the name from the domain when it's left empty.
    url.addEventListener("blur", () => {
        if (!/^[a-z][a-z0-9+.-]*:/i.test(url.value.trim()) && url.value.trim()) url.value = `https://${url.value.trim()}`;
        if (!label.value.trim() && isWebLink(url.value.trim())) label.value = hostOf(url.value.trim()).slice(0, 60);
    });

    openModal({
        title: "Add a link",
        submitLabel: "Add link",
        body: [
            h("div", { class: "field-row" }, field("Name", label), field("Link", url)),
            h("p", { class: "hint", style: { marginTop: "12px" } }, "Everyone in the project can open it. Studly shows a short notice before leaving to the external page."),
        ],
        onSubmit: async (form) => {
            let value = url.value.trim();
            if (value && !/^[a-z][a-z0-9+.-]*:/i.test(value)) value = `https://${value}`;
            if (!isWebLink(value)) throw new Error("Enter a web link starting with https:// or http://");
            const name = label.value.trim() || hostOf(value);
            if (!name) throw new Error("Give the link a short name.");

            const submit = form.querySelector("button[type=submit]");
            submit.disabled = true;
            try {
                const saved = await api.projects.addLink(project.id, name.slice(0, 60), value);
                clearProjectCache(project.id);
                upsert(saved);
                Object.assign(project, saved);
                toast.success(`Added "${name}"`);
                onDone();
            } catch (err) {
                submit.disabled = false;
                throw err;
            }
        },
    });
}

function linksSection(project, rerender) {
    const links = project.links || [];

    const remove = async (link) => {
        const ok = await confirmDialog({ title: `Remove "${link.label}"?`, message: "The link is removed for everyone in the project.", confirmLabel: "Remove" });
        if (!ok) return;
        try {
            const saved = await api.projects.removeLink(project.id, link.id);
            clearProjectCache(project.id);
            upsert(saved);
            Object.assign(project, saved);
            toast.success(`Removed "${link.label}"`);
            rerender();
        } catch (err) {
            toast.error(err.message);
        }
    };

    return h(
        "section",
        { class: "section" },
        h(
            "div",
            { class: "section-head" },
            h("h2", null, icon("link", { size: 14 }), `Links${links.length ? ` (${links.length})` : ""}`),
            links.length < MAX_LINKS && h("button", { class: "link", type: "button", onClick: () => openAddLinkForm(project, rerender) }, "Add link"),
        ),
        links.length
            ? h(
                  "div",
                  { class: "project-links" },
                  links.map((link) =>
                      h(
                          "div",
                          { class: "project-link" },
                          h(
                              "button",
                              { type: "button", class: "project-link-open", title: link.url, onClick: () => openExternalLink(link) },
                              h("span", { class: "project-link-icon" }, icon("link", { size: 14 })),
                              h("span", { class: "project-link-text" }, h("strong", null, link.label), h("span", null, hostOf(link.url))),
                              icon("external", { size: 13, className: "project-link-ext" }),
                          ),
                          h(
                              "button",
                              { type: "button", class: "icon-btn project-link-remove", title: "Remove link", "aria-label": `Remove ${link.label}`, onClick: () => remove(link) },
                              icon("x", { size: 14 }),
                          ),
                      ),
                  ),
              )
            : h("p", { class: "hint project-empty-files" }, "Add quick links to shared docs, boards, drives or anything else the team uses."),
    );
}

/* ---------- Members ---------- */

function membersSection(project, rerender) {
    const me = auth.user?.id;
    const isOwner = project.owner.id === me;

    const removeMember = async (member) => {
        const ok = await confirmDialog({ title: `Remove ${member.name}?`, message: "They lose access to the project. You can invite them again later.", confirmLabel: "Remove" });
        if (!ok) return;
        try {
            const saved = await api.projects.setMembers(project.id, project.team_mates.filter((m) => m.id !== member.id).map((m) => m.id));
            clearProjectCache(project.id);
            upsert(saved);
            Object.assign(project, saved);
            toast.success(`Removed ${member.name}`);
            rerender();
        } catch (err) {
            toast.error(err.message);
        }
    };

    const withdraw = async (invite) => {
        try {
            const saved = await api.projects.cancelInvite(invite.id);
            clearProjectCache(project.id);
            upsert(saved);
            Object.assign(project, saved);
            toast.success(`Withdrew the invitation to ${invite.user.name}`);
            rerender();
        } catch (err) {
            toast.error(err.message);
        }
    };

    const leave = async () => {
        const ok = await confirmDialog({ title: `Leave "${project.name}"?`, message: "You lose access until someone invites you again.", confirmLabel: "Leave project" });
        if (!ok) return;
        try {
            await api.projects.leave(project.id);
            store.set("projects", store.get("projects").filter((p) => p.id !== project.id));
            clearProjectCache(project.id);
            toast.success(`You left "${project.name}"`);
            navigate("/projects");
        } catch (err) {
            toast.error(err.message);
        }
    };

    const person = (user, meta, actions) =>
        h(
            "div",
            { class: "row" },
            h("span", { class: "avatar friend-avatar" }, initials(user.name)),
            h("div", { class: "row-main" }, h("span", { class: "row-title" }, user.name, user.id === me ? h("span", { class: "muted" }, " (you)") : null), h("span", { class: "row-meta" }, meta)),
            actions,
        );

    return h(
        "section",
        { class: "section" },
        h(
            "div",
            { class: "section-head" },
            h("h2", null, icon("users", { size: 14 }), `Members (${project.team_mates.length + 1})`),
            isOwner
                ? h("button", { class: "link", type: "button", onClick: () => openInviteForm(project, rerender) }, "Invite friends")
                : h("button", { class: "link", type: "button", onClick: leave }, "Leave project"),
        ),
        h(
            "div",
            { class: "list" },
            person(project.owner, "Owner"),
            project.team_mates.map((m) =>
                person(
                    m,
                    "Member",
                    isOwner && h("div", { class: "row-actions" }, h("button", { class: "icon-btn danger", title: "Remove from project", "aria-label": `Remove ${m.name}`, onClick: () => removeMember(m) }, icon("userMinus"))),
                ),
            ),
            project.invites.map((inv) =>
                person(
                    inv.user,
                    `Invited ${relativeDayAt(inv.createdAt).toLowerCase()}${inv.invitedBy ? ` by ${inv.invitedBy.name}` : ""} · waiting for an answer`,
                    isOwner ? button("Withdraw", { size: "sm", onClick: () => withdraw(inv) }) : h("span", { class: "badge" }, icon("clock", { size: 11 }), "Invited"),
                ),
            ),
        ),
    );
}

function upsert(project) {
    const list = store.get("projects");
    store.set("projects", list.some((p) => p.id === project.id) ? list.map((p) => (p.id === project.id ? project : p)) : [...list, project]);
}

/* ---------- Forms ---------- */

export function fileAttach() {
    let files = [];
    const list = h("div", { class: "chips attach-list" });
    const input = h("input", {
        type: "file",
        multiple: true,
        hidden: true,
        onChange: () => {
            for (const file of input.files) {
                if (file.size > MAX_FILE_BYTES) {
                    toast.error(`${file.name} is larger than 20 MB.`);
                    continue;
                }
                if (!files.some((f) => f.name === file.name && f.size === file.size)) files.push(file);
            }
            input.value = "";
            sync();
        },
    });
    const sync = () => {
        mount(
            list,
            files.map((file, i) =>
                h(
                    "span",
                    { class: "chip" },
                    file.name,
                    h("button", { type: "button", "aria-label": `Remove ${file.name}`, onClick: () => (files.splice(i, 1), sync()) }, icon("x")),
                ),
            ),
        );
        list.hidden = !files.length;
    };
    const wrap = h("div", { class: "attach" }, button("Attach files", { iconName: "paperclip", onClick: () => input.click() }), input, list);
    sync();
    wrap.getFiles = () => [...files];
    return wrap;
}

export function openProjectForm(project) {
    const editing = Boolean(project);
    const name = h("input", { class: "input", name: "name", required: true, maxlength: 120, value: project?.name || "", placeholder: "e.g. Physics group project", autocomplete: "off", autofocus: true });
    const description = h("textarea", { class: "textarea", name: "description", rows: 4, maxlength: 2000, placeholder: "What is the project about? Markdown works." });
    description.value = project?.description || "";
    const github = h("input", { class: "input", name: "github_link", type: "url", maxlength: 500, value: project?.github_link || "", placeholder: "https://github.com/owner/repo" });
    const due = h("input", { class: "input", name: "due_to", type: "date", value: project?.due_to ? String(project.due_to).slice(0, 10) : "" });
    const files = editing ? null : fileAttach();

    openModal({
        title: editing ? "Edit project" : "New project",
        submitLabel: editing ? "Save changes" : "Create project",
        body: [
            field("Name", name),
            h("div", { style: { marginTop: "16px" } }, field("Description", description, "Optional.")),
            h(
                "div",
                { class: "field-row", style: { marginTop: "16px" } },
                field("GitHub repository", github, "Optional — shows the code, issues and pull requests."),
                field("Due date", due),
            ),
            files && h("div", { style: { marginTop: "16px" } }, field("Files", files, "Optional — any file type, 20 MB each.")),
        ],
        onSubmit: async (form) => {
            const fields = {
                name: name.value.trim(),
                description: description.value.trim() || null,
                github_link: github.value.trim() || null,
                due_to: due.value || null,
            };
            if (!fields.name) throw new Error("Give the project a name.");
            if (fields.github_link && !/^https?:\/\//i.test(fields.github_link)) throw new Error("The GitHub link must start with https://");
            if (fields.github_link && !parseGitHubLink(fields.github_link)) {
                throw new Error("That isn't a GitHub repository link — use https://github.com/owner/repo");
            }

            const submit = form.querySelector("button[type=submit]");
            submit.disabled = true;
            try {
                const saved = editing
                    ? await api.projects.update({ projectId: project.id, ...fields })
                    : await api.projects.create(fields, files.getFiles());
                clearProjectCache(saved.id);
                upsert(saved);
                toast.success(editing ? "Project updated" : "Project created");
                navigate(projectUrl(saved.id).slice(1));
            } catch (err) {
                submit.disabled = false;
                throw err;
            }
        },
    });
}

async function deleteProject(project) {
    const ok = await confirmDialog({
        title: `Delete "${project.name}"?`,
        message: "The project and its attached files are deleted for every member. The GitHub repo isn't touched.",
    });
    if (!ok) return;
    try {
        await api.projects.remove(project.id);
        store.set("projects", store.get("projects").filter((p) => p.id !== project.id));
        clearProjectCache(project.id);
        toast.success(`Deleted "${project.name}"`);
        navigate("/projects");
    } catch (err) {
        toast.error(`Couldn't delete project: ${err.message}`);
    }
}

/* ---------- Attached files ---------- */

export function base64ToBlob(data, type) {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    return new Blob([bytes], { type: type || "application/octet-stream" });
}

async function downloadFile(project, file) {
    try {
        const full = await api.projects.file(project.id, file.id);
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

function filesSection(project, rerender) {
    const input = h("input", {
        type: "file",
        multiple: true,
        hidden: true,
        onChange: async () => {
            const chosen = [...input.files].filter((f) => {
                if (f.size <= MAX_FILE_BYTES) return true;
                toast.error(`${f.name} is larger than 20 MB.`);
                return false;
            });
            input.value = "";
            if (!chosen.length) return;
            const pending = toast.info(`Uploading ${plural(chosen.length, "file")}…`, { duration: 60_000 });
            try {
                const saved = await api.projects.update({ projectId: project.id }, chosen);
                upsert(saved);
                Object.assign(project, saved);
                toast.success(`Uploaded ${plural(chosen.length, "file")}`);
                rerender();
            } catch (err) {
                toast.error(`Upload failed: ${err.message}`);
            } finally {
                pending();
            }
        },
    });

    const remove = async (file) => {
        const ok = await confirmDialog({ title: `Delete ${file.name}?`, message: "It's removed for every project member." });
        if (!ok) return;
        try {
            const saved = await api.projects.update({ projectId: project.id, removeFileIds: [file.id] });
            upsert(saved);
            Object.assign(project, saved);
            toast.success(`Deleted ${file.name}`);
            rerender();
        } catch (err) {
            toast.error(`Couldn't delete ${file.name}: ${err.message}`);
        }
    };

    return h(
        "section",
        { class: "section" },
        h(
            "div",
            { class: "section-head" },
            h("h2", null, icon("paperclip", { size: 14 }), "Files"),
            h("button", { class: "link", type: "button", onClick: () => input.click() }, "Upload"),
            input,
        ),
        project.files.length
            ? h(
                  "div",
                  { class: "list" },
                  project.files.map((file) =>
                      h(
                          "div",
                          { class: "row" },
                          h("span", { class: "file-icon project-file-icon" }, icon("file")),
                          h(
                              "div",
                              { class: "row-main" },
                              h("span", { class: "row-title" }, file.name),
                              h(
                                  "span",
                                  { class: "row-meta" },
                                  [formatSize(file.size), file.uploadedBy && `by ${file.uploadedBy.name}`, relativeDayAt(file.createdAt)].filter(Boolean).join(" · "),
                              ),
                          ),
                          h(
                              "div",
                              { class: "row-actions" },
                              h("button", { class: "icon-btn", "aria-label": `Download ${file.name}`, title: "Download", onClick: () => downloadFile(project, file) }, icon("download")),
                              h("button", { class: "icon-btn danger", "aria-label": `Delete ${file.name}`, title: "Delete", onClick: () => remove(file) }, icon("trash")),
                          ),
                      ),
                  ),
              )
            : h("p", { class: "hint project-empty-files" }, "No files yet. Upload notes, drafts or anything else the team needs."),
    );
}

/* ---------- Overview tab ---------- */

function membersLine(project) {
    const people = [project.owner, ...project.team_mates];
    return h(
        "span",
        { class: "project-members" },
        h(
            "span",
            { class: "avatar-stack" },
            people.slice(0, 5).map((p) => h("span", { class: "avatar", title: p.name }, initials(p.name))),
        ),
        people.length === 1 ? project.owner.name : `${project.owner.name} + ${plural(people.length - 1, "member")}`,
    );
}

function dueBadge(project) {
    if (!project.due_to) return null;
    const n = daysUntil(project.due_to);
    const tone = n < 0 ? "danger" : n <= 3 ? "warning" : "accent";
    const text = n < 0 ? `Was due ${relativeDay(project.due_to).toLowerCase()}` : n === 0 ? "Due today" : `Due ${relativeDay(project.due_to).toLowerCase()}`;
    return h("span", { class: `badge ${tone}`, title: formatLong(project.due_to) }, icon("calendar", { size: 11 }), text);
}

function repoCard(project) {
    const card = h("div", { class: "card gh-repo-card" }, skeletonList(2));
    gh.repo(project.id).then(
        (repo) =>
            mount(
                card,
                h(
                    "div",
                    { class: "gh-repo-head" },
                    icon("github", { size: 18 }),
                    h("a", { href: repo.html_url, target: "_blank", rel: "noopener noreferrer", class: "gh-repo-name" }, repo.full_name),
                    h("span", { class: "badge" }, repo.private ? "Private" : "Public"),
                    repo.archived && h("span", { class: "badge warning" }, "Archived"),
                ),
                repo.description && h("p", { class: "gh-repo-desc" }, repo.description),
                repo.topics.length > 0 && h("div", { class: "gh-topics" }, repo.topics.map((t) => h("span", { class: "gh-topic" }, t))),
                h(
                    "div",
                    { class: "gh-repo-stats" },
                    repo.language && h("span", null, h("span", { class: "gh-lang-dot" }), repo.language),
                    h("span", { title: "Stars" }, icon("star", { size: 13 }), compact(repo.stars)),
                    h("span", { title: "Forks" }, icon("fork", { size: 13 }), compact(repo.forks)),
                    h("span", { title: "Branches" }, icon("branch", { size: 13 }), plural(repo.branches.length, "branch", "branches")),
                    repo.license && h("span", null, icon("scale", { size: 13 }), repo.license),
                    repo.pushed_at && h("span", null, icon("clock", { size: 13 }), `Updated ${timeAgo(repo.pushed_at)}`),
                ),
                h(
                    "div",
                    { class: "gh-repo-links" },
                    h("a", { href: projectUrl(project.id, { tab: "code" }) }, icon("code", { size: 14 }), "Browse code"),
                    h("a", { href: projectUrl(project.id, { tab: "issues" }) }, icon("issue", { size: 14 }), `${compact(repo.counts.issues.open)} open issues`),
                    h("a", { href: projectUrl(project.id, { tab: "pulls" }) }, icon("pr", { size: 14 }), `${compact(repo.counts.pulls.open)} open pull requests`),
                ),
            ),
        (err) => mount(card, h("div", { class: "gh-inline-error" }, icon("alert", { size: 15 }), err.message)),
    );
    return card;
}

function mountOverview(body, project, rerender) {
    const repo = parseGitHubLink(project.github_link);
    mount(
        body,
        project.description && h("section", { class: "section" }, markdownBlock(project.description, "prose project-description")),
        h(
            "dl",
            { class: "study-details project-facts" },
            h("dt", null, "Owner"),
            h("dd", null, project.owner.name),
            h("dt", null, "Due"),
            h("dd", null, project.due_to ? formatLong(project.due_to) : h("span", { class: "muted" }, "No due date")),
            project.github_link && [
                h("dt", null, "Link"),
                h("dd", null, h("a", { class: "text-link", href: project.github_link, target: "_blank", rel: "noopener noreferrer" }, project.github_link)),
            ],
        ),
        linksSection(project, rerender),
        repo && h("section", { class: "section" }, repoCard(project)),
        recentActivitySection(project),
        membersSection(project, rerender),
        filesSection(project, rerender),
    );
}

/* ---------- Code tab ---------- */

/** Builds "folder path → children" from the recursive tree. */
function indexTree(entries) {
    const dirs = new Map([["", []]]);
    for (const e of entries) {
        const parent = e.path.includes("/") ? e.path.slice(0, e.path.lastIndexOf("/")) : "";
        if (!dirs.has(parent)) dirs.set(parent, []);
        dirs.get(parent).push(e);
        if (e.type === "dir" && !dirs.has(e.path)) dirs.set(e.path, []);
    }
    return dirs;
}

const sortEntries = (entries) =>
    [...entries].sort((a, b) => (a.type === "dir") !== (b.type === "dir") ? (a.type === "dir" ? -1 : 1) : a.path.localeCompare(b.path, undefined, { sensitivity: "base", numeric: true }));

const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);
const isReadme = (path) => /^readme(\.(md|markdown|txt|rst))?$/i.test(baseName(path));
const isMarkdown = (path) => /\.(md|markdown|mdx)$/i.test(path);
const isImage = (path) => /\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)$/i.test(path);

function fileIcon(entry) {
    if (entry.type === "dir") return icon("folder", { size: 16, className: "gh-icon-dir" });
    if (entry.type === "submodule") return icon("folderGit", { size: 16, className: "gh-icon-dir" });
    return icon("file", { size: 16, className: "gh-icon-file" });
}

/** Folder listing: from the cached tree, or the contents API for huge repos. */
async function listFolder(projectId, path, ref) {
    const tree = await gh.tree(projectId, ref);
    if (!tree.truncated) {
        const dirs = indexTree(tree.entries);
        if (!dirs.has(path)) return null;
        return { entries: sortEntries(dirs.get(path)), tree };
    }
    const contents = await gh.contents(projectId, path, ref);
    if (contents.kind !== "dir") return null;
    return { entries: sortEntries(contents.entries), tree };
}

async function pathType(projectId, path, ref) {
    if (!path) return "dir";
    const tree = await gh.tree(projectId, ref);
    if (!tree.truncated) return tree.entries.find((e) => e.path === path)?.type || null;
    const contents = await gh.contents(projectId, path, ref);
    return contents.kind;
}

function breadcrumbs(project, repo, path, ref) {
    const parts = path ? path.split("/") : [];
    return h(
        "nav",
        { class: "gh-crumbs", "aria-label": "Path" },
        h("a", { href: projectUrl(project.id, { tab: "code", ref }) }, repo.name),
        parts.map((part, i) => [
            h("span", { class: "gh-crumb-sep" }, "/"),
            i === parts.length - 1
                ? h("strong", null, part)
                : h("a", { href: projectUrl(project.id, { tab: "code", ref, path: parts.slice(0, i + 1).join("/") }) }, part),
        ]),
    );
}

function branchSelect(project, repo, ref, path) {
    const select = h(
        "select",
        {
            class: "select gh-branch",
            "aria-label": "Branch",
            onChange: () => navigate(projectUrl(project.id, { tab: "code", ref: select.value, path }).slice(1)),
        },
        (repo.branches.includes(ref) ? repo.branches : [ref, ...repo.branches]).map((b) => h("option", { value: b, selected: b === ref }, b)),
    );
    return h("label", { class: "gh-branch-wrap" }, icon("branch", { size: 14 }), select);
}

function folderTable(project, entries, path, ref) {
    const rows = [];
    if (path) {
        const up = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
        rows.push(
            h("a", { class: "gh-file-row", href: projectUrl(project.id, { tab: "code", ref, path: up }) }, icon("folder", { size: 16, className: "gh-icon-dir" }), h("span", { class: "gh-file-name" }, ".."), h("span")),
        );
    }
    for (const e of entries) {
        const name = baseName(e.path);
        const content = [fileIcon(e), h("span", { class: "gh-file-name" }, name), h("span", { class: "gh-file-size" }, e.type === "file" && e.size != null ? formatSize(e.size) : "")];
        rows.push(
            e.type === "submodule"
                ? h("div", { class: "gh-file-row is-submodule", title: "Git submodule" }, content)
                : h("a", { class: "gh-file-row", href: projectUrl(project.id, { tab: "code", ref, path: e.path }) }, content),
        );
    }
    if (!entries.length) rows.push(h("div", { class: "gh-file-row is-empty" }, h("span", { class: "muted" }, "This folder is empty.")));
    return h("div", { class: "card gh-files" }, rows);
}

/** Source with line numbers (the numbers come from CSS, so copying skips them). */
/** Numbered lines; `html` is already escaped and highlighted (see util/highlight.js). */
const allLines = (html) =>
    h("pre", { class: "gh-code hl" }, h("code", null, html.map((line, i) => h("span", { class: "gh-line" }, h("span", { class: "gh-ln", "data-n": String(i + 1) }), h("span", { html: line }), "\n"))));

/** Code with line numbers, coloured for the file's language. */
function codeLines(text, path) {
    const source = text.replace(/\n$/, "");
    const lines = highlightLines(source, languageOf(path));
    const pre = allLines(lines.slice(0, MAX_LINES));
    if (lines.length <= MAX_LINES) return pre;
    return h(
        "div",
        null,
        pre,
        h(
            "div",
            { class: "gh-more" },
            `Showing the first ${MAX_LINES.toLocaleString()} of ${lines.length.toLocaleString()} lines. `,
            button("Show all", {
                size: "sm",
                onClick: (e) => e.currentTarget.closest(".gh-more").parentElement.replaceWith(allLines(lines)),
            }),
        ),
    );
}
function fileView(project, repo, file, ref) {
    const lineCount = file.content != null ? file.content.replace(/\n$/, "").split("\n").length : null;
    const body = h("div", { class: "gh-file-body" });
    const markdown = file.content != null && isMarkdown(file.path);
    let mode = markdown ? "preview" : "code";

    const toggle =
        markdown &&
        h(
            "div",
            { class: "segmented gh-view-toggle", role: "tablist" },
            [
                ["preview", "Preview"],
                ["code", "Code"],
            ].map(([id, label]) =>
                h(
                    "button",
                    {
                        type: "button",
                        role: "tab",
                        "aria-selected": String(id === mode),
                        onClick: (e) => {
                            mode = id;
                            toggle.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", String(b === e.currentTarget)));
                            renderBody();
                        },
                    },
                    label,
                ),
            ),
        );

    function renderBody() {
        if (file.content != null) {
            return mount(body, mode === "preview" ? markdownBlock(file.content, "prose gh-markdown gh-readme") : codeLines(file.content, file.path));
        }
        if (isImage(file.path) && file.download_url && !repo.private) {
            return mount(body, h("div", { class: "gh-image" }, h("img", { src: file.download_url, alt: file.name })));
        }
        mount(
            body,
            h(
                "div",
                { class: "gh-binary" },
                icon("file", { size: 22 }),
                h("p", null, file.too_large ? "This file is too large to show here." : "This is a binary file and can't be shown."),
                h("a", { class: "btn btn-secondary", href: file.html_url, target: "_blank", rel: "noopener noreferrer" }, icon("external"), "View on GitHub"),
            ),
        );
    }
    renderBody();

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(file.content);
            toast.success("Copied file contents");
        } catch {
            toast.error("Couldn't copy — your browser blocked it.");
        }
    };

    return h(
        "div",
        { class: "card gh-file" },
        h(
            "div",
            { class: "gh-file-head" },
            toggle,
            h("span", { class: "gh-file-info" }, [lineCount != null && plural(lineCount, "line"), formatSize(file.size)].filter(Boolean).join(" · ")),
            file.content != null && languageOf(file.path) && h("span", { class: "gh-lang-tag" }, h("span", { class: `gh-lang-dot lang-${languageOf(file.path)}` }), LANGUAGE_NAMES[languageOf(file.path)]),
            h("span", { class: "spacer" }),
            file.content != null && h("button", { class: "icon-btn", type: "button", title: "Copy", "aria-label": "Copy file contents", onClick: copy }, icon("copy")),
            file.download_url && !repo.private && h("a", { class: "icon-btn", href: file.download_url, target: "_blank", rel: "noopener noreferrer", title: "Raw", "aria-label": "Open raw file" }, icon("code")),
            h("a", { class: "icon-btn", href: file.html_url, target: "_blank", rel: "noopener noreferrer", title: "View on GitHub", "aria-label": "View on GitHub" }, icon("external")),
        ),
        body,
    );
}

async function mountCode(body, project, params, isDisposed) {
    mount(body, skeletonList(6));
    const repo = await gh.repo(project.id);
    const ref = params.ref || repo.default_branch;
    const path = (params.path || "").replace(/^\/+|\/+$/g, "");

    const head = h(
        "div",
        { class: "gh-code-head" },
        branchSelect(project, repo, ref, path),
        breadcrumbs(project, repo, path, ref),
        h("span", { class: "spacer" }),
        h("a", { class: "btn btn-ghost btn-sm", href: `${repo.html_url}/tree/${encodeURIComponent(ref)}${path ? `/${path.split("/").map(encodeURIComponent).join("/")}` : ""}`, target: "_blank", rel: "noopener noreferrer" }, icon("external"), "GitHub"),
    );

    const type = await pathType(project.id, path, ref);
    if (isDisposed()) return;

    if (type === "file") {
        const file = await gh.contents(project.id, path, ref);
        if (isDisposed()) return;
        return mount(body, head, fileView(project, repo, file, ref));
    }

    if (type !== "dir") {
        return mount(body, head, emptyState({ iconName: "alert", title: "Not found", text: `"${path}" doesn't exist on ${ref}.`, action: button("Back to the root", { onClick: () => navigate(projectUrl(project.id, { tab: "code", ref }).slice(1)) }) }));
    }

    const folder = await listFolder(project.id, path, ref);
    if (isDisposed()) return;
    if (!folder) return mount(body, head, emptyState({ iconName: "folder", title: "This repository is empty" }));

    const readmeEntry = folder.entries.find((e) => e.type === "file" && isReadme(e.path));
    const readme = h("div");

    mount(
        body,
        head,
        folder.tree.truncated && h("div", { class: "banner gh-note" }, icon("info", { size: 15 }), "This repository is very large, so folders are loaded one at a time."),
        folderTable(project, folder.entries, path, ref),
        readme,
    );

    if (readmeEntry) {
        gh.contents(project.id, readmeEntry.path, ref)
            .then((file) => {
                if (isDisposed() || file.content == null) return;
                mount(
                    readme,
                    h(
                        "div",
                        { class: "card gh-file gh-readme-card" },
                        h("div", { class: "gh-file-head" }, icon("book", { size: 15 }), h("strong", null, baseName(readmeEntry.path))),
                        isMarkdown(readmeEntry.path) ? markdownBlock(file.content, "prose gh-markdown gh-readme") : codeLines(file.content, readmeEntry.path),
                    ),
                );
            })
            .catch(() => {
                /* the README is a bonus */
            });
    }
}

/* ---------- Issues & pull requests ---------- */

function stateIcon(item) {
    if (item.is_pull_request) {
        if (item.merged_at) return h("span", { class: "gh-state merged", title: "Merged" }, icon("merged", { size: 16 }));
        if (item.state === "closed") return h("span", { class: "gh-state closed", title: "Closed" }, icon("prClosed", { size: 16 }));
        if (item.draft) return h("span", { class: "gh-state draft", title: "Draft" }, icon("pr", { size: 16 }));
        return h("span", { class: "gh-state open", title: "Open" }, icon("pr", { size: 16 }));
    }
    if (item.state === "open") return h("span", { class: "gh-state open", title: "Open" }, icon("issue", { size: 16 }));
    if (item.state_reason === "not_planned") return h("span", { class: "gh-state draft", title: "Closed as not planned" }, icon("issueSkip", { size: 16 }));
    return h("span", { class: "gh-state done", title: "Closed as completed" }, icon("issueDone", { size: 16 }));
}

function stateBadge(item) {
    const [cls, label, iconName] = item.is_pull_request
        ? item.merged_at
            ? ["merged", "Merged", "merged"]
            : item.state === "closed"
              ? ["closed", "Closed", "prClosed"]
              : item.draft
                ? ["draft", "Draft", "pr"]
                : ["open", "Open", "pr"]
        : item.state === "open"
          ? ["open", "Open", "issue"]
          : item.state_reason === "not_planned"
            ? ["draft", "Closed", "issueSkip"]
            : ["done", "Closed", "issueDone"];
    return h("span", { class: `gh-state-badge ${cls}` }, icon(iconName, { size: 14 }), label);
}

function labelChips(labels) {
    return labels.map((l) => h("span", { class: "gh-label", style: labelStyle(l.color), title: l.description || l.name }, l.name));
}

function itemRow(project, tab, item) {
    const when = item.state === "open" ? `opened ${timeAgo(item.created_at)}` : item.merged_at ? `merged ${timeAgo(item.merged_at)}` : `closed ${timeAgo(item.closed_at || item.updated_at)}`;
    return h(
        "a",
        { class: "gh-item", href: projectUrl(project.id, { tab, number: item.number }) },
        stateIcon(item),
        h(
            "div",
            { class: "gh-item-main" },
            h("div", { class: "gh-item-title" }, h("span", null, item.title), labelChips(item.labels)),
            h("div", { class: "gh-item-meta" }, `#${item.number} ${when}${item.user ? ` by ${item.user.login}` : ""}`, item.draft && !item.merged_at && item.state === "open" ? " · Draft" : ""),
        ),
        item.comments > 0 && h("span", { class: "gh-item-comments", title: plural(item.comments, "comment") }, icon("comment", { size: 14 }), item.comments),
    );
}

async function mountList(body, project, tab, params, isDisposed) {
    const state = ["open", "closed", "all"].includes(params.state) ? params.state : "open";
    const isPulls = tab === "pulls";
    mount(body, skeletonList(6));

    const repo = await gh.repo(project.id);
    if (isDisposed()) return;
    const counts = isPulls ? repo.counts.pulls : repo.counts.issues;

    const filter = h(
        "div",
        { class: "gh-list-filter" },
        [
            ["open", isPulls ? "pr" : "issue", "Open", counts.open],
            ["closed", "check", "Closed", counts.closed],
            ["all", null, "All", counts.open != null && counts.closed != null ? counts.open + counts.closed : null],
        ].map(([id, iconName, label, n]) =>
            h(
                "a",
                { class: ["gh-filter", id === state && "active"], href: projectUrl(project.id, { tab, state: id === "open" ? undefined : id }), "aria-current": id === state ? "page" : undefined },
                iconName && icon(iconName, { size: 14 }),
                `${n != null ? `${n.toLocaleString()} ` : ""}${label}`,
            ),
        ),
        h("span", { class: "spacer" }),
        h("a", { class: "btn btn-ghost btn-sm", href: `${repo.html_url}/${isPulls ? "pulls" : "issues"}`, target: "_blank", rel: "noopener noreferrer" }, icon("external"), "GitHub"),
    );

    const list = h("div", { class: "gh-items" });
    const more = h("div", { class: "gh-load-more" });
    const box = h("div", { class: "card gh-list" }, filter, list);
    mount(body, box, more);

    let page = 1;
    let shown = 0;
    const load = async () => {
        const data = await (isPulls ? gh.pulls(project.id, state, page) : gh.issues(project.id, state, page));
        if (isDisposed()) return;
        data.items.forEach((item) => list.append(itemRow(project, tab, item)));
        shown += data.items.length;
        const nextPage = data.next_page;

        if (!shown && !nextPage) {
            mount(
                list,
                h(
                    "div",
                    { class: "gh-items-empty" },
                    icon(isPulls ? "pr" : "issue", { size: 22 }),
                    h("p", null, `No ${state === "all" ? "" : `${state} `}${isPulls ? "pull requests" : "issues"}.`),
                ),
            );
        }
        mount(
            more,
            nextPage &&
                button("Load more", {
                    onClick: async (e) => {
                        const btn = e.currentTarget;
                        const previous = page;
                        btn.disabled = true;
                        mount(btn, h("span", { class: "spinner" }), "Loading…");
                        page = nextPage;
                        try {
                            await load();
                        } catch (err) {
                            page = previous;
                            btn.disabled = false;
                            mount(btn, "Load more");
                            toast.error(err.message);
                        }
                    },
                }),
        );
    };
    await load();
}

/* ---------- Pull request diff ---------- */

/**
 * A unified diff, coloured for the file's language. The old and new side
 * keep their own highlighter, so a comment opened in removed lines doesn't
 * colour the added ones; both restart at every hunk.
 */
function diffView(patch, filename) {
    const lang = languageOf(filename);
    const before = createHighlighter(lang);
    const after = createHighlighter(lang);

    return h(
        "pre",
        { class: "gh-diff hl" },
        h(
            "code",
            null,
            patch.split("\n").map((line) => {
                if (line.startsWith("@@")) {
                    before.reset();
                    after.reset();
                    return h("span", { class: "gh-diff-line hunk" }, line + "\n");
                }
                if (line.startsWith("\\")) return h("span", { class: "gh-diff-line note" }, line + "\n"); // "\ No newline at end of file"
                const sign = line[0] === "+" || line[0] === "-" ? line[0] : " ";
                const code = line.slice(1);
                let html;
                if (sign === "+") html = after.line(code);
                else if (sign === "-") html = before.line(code);
                else {
                    before.line(code);
                    html = after.line(code);
                }
                return h(
                    "span",
                    { class: ["gh-diff-line", sign === "+" ? "add" : sign === "-" ? "del" : null] },
                    h("span", { class: "gh-diff-sign" }, sign === " " ? " " : sign),
                    h("span", { html }),
                    "\n",
                );
            }),
        ),
    );
}

function changedFiles(pull, htmlUrl) {
    return h(
        "section",
        { class: "section" },
        h("div", { class: "section-head" }, h("h2", null, icon("file", { size: 14 }), `Files changed (${pull.changed_files})`)),
        pull.files.map((f, i) => {
            const details = h(
                "details",
                { class: "card gh-diff-file", open: i < 5 && Boolean(f.patch) },
                h(
                    "summary",
                    null,
                    h("span", { class: `gh-file-status ${f.status}` }, f.status),
                    h("span", { class: "gh-diff-name" }, f.previous_filename && f.previous_filename !== f.filename ? `${f.previous_filename} → ${f.filename}` : f.filename),
                    h("span", { class: "spacer" }),
                    h("span", { class: "gh-add" }, `+${f.additions}`),
                    h("span", { class: "gh-del" }, `−${f.deletions}`),
                ),
                f.patch
                    ? diffView(f.patch, f.filename)
                    : h(
                          "p",
                          { class: "gh-diff-empty" },
                          f.patch_truncated ? "This diff is too large to show here. " : "No text changes to show (binary file or rename). ",
                          h("a", { class: "text-link", href: `${htmlUrl}/files`, target: "_blank", rel: "noopener noreferrer" }, "See it on GitHub"),
                      ),
            );
            return details;
        }),
        pull.changed_files > pull.files.length &&
            h("p", { class: "hint" }, `Showing ${pull.files.length} of ${pull.changed_files} files. `, h("a", { class: "text-link", href: `${htmlUrl}/files`, target: "_blank", rel: "noopener noreferrer" }, "See all on GitHub")),
    );
}

async function mountIssue(body, project, tab, number, isDisposed) {
    mount(body, skeletonList(5));
    const item = await gh.issue(project.id, number);
    if (isDisposed()) return;

    // A PR number under "issues" (or the other way round) goes to the right tab.
    const realTab = item.is_pull_request ? "pulls" : "issues";
    const pull = item.pull;

    const comment = (user, created, text, url, isAuthor) =>
        h(
            "div",
            { class: "gh-comment" },
            avatar(user, 32),
            h(
                "div",
                { class: "card gh-comment-box" },
                h(
                    "div",
                    { class: "gh-comment-head" },
                    h("strong", null, user?.login || "ghost"),
                    h("span", { class: "muted" }, ` commented ${timeAgo(created)}`),
                    isAuthor && h("span", { class: "badge" }, "Author"),
                    h("span", { class: "spacer" }),
                    url && h("a", { class: "icon-btn", href: url, target: "_blank", rel: "noopener noreferrer", title: "Open on GitHub", "aria-label": "Open comment on GitHub" }, icon("external", { size: 14 })),
                ),
                markdownBlock(text),
            ),
        );

    const summary = pull
        ? h(
              "div",
              { class: "gh-issue-sub" },
              stateBadge(item),
              h(
                  "span",
                  null,
                  h("strong", null, item.user?.login || "ghost"),
                  pull.merged ? ` merged ${plural(pull.commits, "commit")} into ` : ` wants to merge ${plural(pull.commits, "commit")} into `,
                  h("code", { class: "gh-ref" }, pull.base),
                  " from ",
                  h("code", { class: "gh-ref" }, pull.head),
              ),
          )
        : h(
              "div",
              { class: "gh-issue-sub" },
              stateBadge(item),
              h("span", null, h("strong", null, item.user?.login || "ghost"), ` opened this issue ${timeAgo(item.created_at)} · ${plural(item.comment_list.length, "comment")}`),
          );

    mount(
        body,
        h("a", { class: "back-link", href: projectUrl(project.id, { tab: realTab }) }, icon("arrowLeft", { size: 14 }), realTab === "pulls" ? "All pull requests" : "All issues"),
        h(
            "div",
            { class: "gh-issue-head" },
            h("h2", null, item.title, " ", h("span", { class: "gh-issue-number" }, `#${item.number}`)),
            h("a", { class: "btn btn-ghost btn-sm", href: item.html_url, target: "_blank", rel: "noopener noreferrer" }, icon("external"), "GitHub"),
        ),
        summary,
        item.labels.length > 0 && h("div", { class: "gh-issue-labels" }, labelChips(item.labels)),
        pull &&
            h(
                "div",
                { class: "gh-pr-stats" },
                h("span", null, icon("commit", { size: 14 }), plural(pull.commits, "commit")),
                h("span", null, icon("file", { size: 14 }), plural(pull.changed_files, "file") + " changed"),
                h("span", { class: "gh-add" }, `+${pull.additions.toLocaleString()}`),
                h("span", { class: "gh-del" }, `−${pull.deletions.toLocaleString()}`),
                pull.merged && pull.merged_by && h("span", null, icon("merged", { size: 14 }), `Merged by ${pull.merged_by.login} ${timeAgo(item.merged_at)}`),
                !pull.merged && item.state === "closed" && h("span", null, icon("prClosed", { size: 14 }), `Closed ${timeAgo(item.closed_at)}`),
            ),
        h(
            "div",
            { class: "gh-timeline" },
            comment(item.user, item.created_at, item.body, null, false),
            item.comment_list.map((c) => comment(c.user, c.created_at, c.body, c.html_url, c.user?.login && c.user.login === item.user?.login)),
            item.state === "closed" &&
                h(
                    "div",
                    { class: "gh-timeline-event" },
                    stateIcon(item),
                    item.merged_at
                        ? `Merged ${timeAgo(item.merged_at)}`
                        : item.state_reason === "not_planned"
                          ? `Closed as not planned ${timeAgo(item.closed_at)}`
                          : `Closed ${timeAgo(item.closed_at)}`,
                ),
        ),
        pull && changedFiles(pull, item.html_url),
    );
}

/* ---------- Project detail ---------- */

function tabBar(project, active, repoInfo) {
    const repo = parseGitHubLink(project.github_link);
    const count = (n) => (n != null ? h("span", { class: "gh-tab-count" }, compact(n)) : null);
    const tabs = [
        ["overview", "Overview", "home"],
        ["prototypes", "Prototypes", "layers"],
        ["ideas", "Ideas", "lightbulb"],
        ["history", "History", "history"],
        repo && ["code", "Code", "code"],
        repo && ["issues", "Issues", "issue", repoInfo?.counts.issues.open],
        repo && ["pulls", "Pull requests", "pr", repoInfo?.counts.pulls.open],
    ].filter(Boolean);

    return h(
        "nav",
        { class: "gh-tabs", "aria-label": "Project sections" },
        tabs.map(([id, label, iconName, n]) =>
            h("a", { class: ["gh-tab", id === active && "active"], href: projectUrl(project.id, id === "overview" ? {} : { tab: id }), "aria-current": id === active ? "page" : undefined }, icon(iconName, { size: 15 }), label, count(n)),
        ),
    );
}

/** Tabs every project has, and tabs that need a GitHub repo. */
const WORK_TABS = ["prototypes", "ideas", "history"];
const REPO_TABS = ["code", "issues", "pulls"];

function mountProject(root, params) {
    const id = Number(params.id);
    const tab = [...WORK_TABS, ...REPO_TABS].includes(params.tab) ? params.tab : "overview";
    let disposed = false;
    const isDisposed = () => disposed;

    const head = h("div");
    const tabsSlot = h("div");
    const body = h("div", { class: "project-body" });
    put(root, h("a", { class: "back-link", href: "#/projects" }, icon("arrowLeft", { size: 14 }), "All projects"), head, tabsSlot, body);
    mount(body, skeletonList(5));

    const known = store.get("projects").find((p) => p.id === id);
    const projectPromise = cached(`${id}:project`, () => api.projects.get(id), 30_000);

    const renderHead = (project) => {
        const isOwner = project.owner.id === auth.user?.id;
        mount(
            head,
            pageHeader({
                title: project.name,
                iconName: "project",
                actions: [
                    project.github_link && h("a", { class: "btn btn-secondary", href: project.github_link, target: "_blank", rel: "noopener noreferrer" }, icon("github"), "Repository"),
                    button("Edit", { iconName: "edit", onClick: () => openProjectForm(project) }),
                    isOwner && h("button", { class: "icon-btn danger", "aria-label": "Delete project", title: "Delete project", onClick: () => deleteProject(project) }, icon("trash")),
                ],
            }),
            h("div", { class: "study-meta" }, membersLine(project), dueBadge(project)),
        );
    };

    if (known) renderHead(known);

    projectPromise
        .then(async (project) => {
            if (disposed) return;
            upsert(project);
            renderHead(project);
            const repo = parseGitHubLink(project.github_link);
            mount(tabsSlot, tabBar(project, tab, null));
            if (repo) gh.repo(id).then((info) => !disposed && mount(tabsSlot, tabBar(project, tab, info)), () => {});

            const rerenderOverview = () => mountOverview(body, project, rerenderOverview);
            if (REPO_TABS.includes(tab) && !repo) {
                history.replaceState(null, "", projectUrl(id));
                return rerenderOverview();
            }

            const run = () => {
                const job =
                    tab === "prototypes"
                        ? mountPrototypes(body, project, params, isDisposed)
                        : tab === "ideas"
                        ? mountIdeas(body, project, params, isDisposed)
                        : tab === "history"
                        ? mountHistory(body, project, params, isDisposed)
                        : tab === "code"
                        ? mountCode(body, project, params, isDisposed)
                        : tab === "overview"
                          ? Promise.resolve(rerenderOverview())
                          : params.number
                            ? mountIssue(body, project, tab, Number(params.number), isDisposed)
                            : mountList(body, project, tab, params, isDisposed);
                job.catch((err) => {
                    if (disposed) return;
                    mount(body, errorState(err, () => {
                        clearProjectCache(id);
                        cache.set(`${id}:project`, { promise: Promise.resolve(project), expires: Date.now() + 30_000 });
                        run();
                    }));
                });
            };
            run();
        })
        .catch((err) => {
            if (disposed) return;
            mount(head);
            mount(body, errorState(err, null), h("div", { style: { textAlign: "center" } }, button("Back to projects", { onClick: () => navigate("/projects") })));
        });

    return () => {
        disposed = true;
    };
}

/* ---------- Project list ---------- */

function projectCard(project) {
    const repo = parseGitHubLink(project.github_link);
    return h(
        "a",
        { class: "card interactive project-card", href: projectUrl(project.id) },
        h(
            "div",
            { class: "project-card-head" },
            h("span", { class: "project-card-icon" }, icon("project", { size: 16 })),
            h("strong", null, project.name),
        ),
        project.description && h("p", { class: "project-card-desc" }, project.description),
        h(
            "div",
            { class: "project-card-meta" },
            dueBadge(project),
            repo && h("span", { class: "badge" }, icon("github", { size: 11 }), `${repo.owner}/${repo.repo}`),
            project.files.length > 0 && h("span", { class: "badge" }, icon("paperclip", { size: 11 }), project.files.length),
            h("span", { class: "spacer" }),
            h("span", { class: "avatar-stack" }, [project.owner, ...project.team_mates].slice(0, 4).map((p) => h("span", { class: "avatar", title: p.name }, initials(p.name)))),
        ),
    );
}

function mountProjects(root, params = {}) {
    const grid = h("div", { class: "project-grid" });
    const body = h("div");
    const invitesBox = h("div");
    const highlightInvite = Number(params.invite) || null;

    const renderInvites = () => {
        const invites = store.get("projectInvites");
        mount(
            invitesBox,
            invites.length > 0 &&
                h(
                    "section",
                    { class: "section" },
                    h("div", { class: "section-head" }, h("h2", null, icon("mail", { size: 14 }), `Invitations (${invites.length})`)),
                    h("div", { class: "project-invites" }, invites.map((i) => inviteCard(i, i.id === highlightInvite))),
                ),
        );
    };

    put(root, 
        pageHeader({
            title: "Projects",
            description: "Group work, files and — with a GitHub link — the repo's code, issues and pull requests.",
            iconName: "project",
            actions: button("New project", { variant: "primary", iconName: "plus", onClick: () => openProjectForm() }),
        }),
        invitesBox,
        body,
    );

    const render = () => {
        const status = store.status("projects");
        if (status === "loading" || status === "idle") return mount(body, skeletonList(3));
        if (status === "error") {
            return mount(body, emptyState({ iconName: "alert", title: "Couldn't load your projects", action: button("Try again", { iconName: "refresh", onClick: () => loadProjects() }) }));
        }
        const items = [...store.get("projects")].sort((a, b) => (a.due_to ? daysUntil(a.due_to) : Infinity) - (b.due_to ? daysUntil(b.due_to) : Infinity) || a.name.localeCompare(b.name));
        if (!items.length) {
            grid.__keys = null;
            return mount(
                body,
                emptyState({
                    iconName: "project",
                    title: "No projects yet",
                    text: "Create one for your next group assignment. Add a GitHub link to browse the repo right here.",
                    action: button("Create a project", { variant: "primary", iconName: "plus", onClick: () => openProjectForm() }),
                }),
            );
        }
        if (!grid.isConnected) mount(body, grid);
        keyedList(grid, items, (p) => p.id, projectCard);
    };

    render();
    renderInvites();
    const unsubscribe = [store.subscribe("projects", render), store.subscribe("projectInvites", renderInvites)];
    if (params.invite) handleInviteLink(params);
    return () => unsubscribe.forEach((fn) => fn());
}

/* ---------- Router entry ---------- */

export default {
    id: "projects",
    path: "/projects",
    label: "Projects",
    icon: "project",
    load: loadProjects,
    count: () => store.get("projectInvites").length || null,
    mount: (root, params = {}) => (params.id ? mountProject(root, params) : mountProjects(root, params)),
    commands: [{ label: "New project", icon: "project", run: () => openProjectForm(), keywords: "project group github repo" }],
};
