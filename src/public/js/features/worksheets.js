import { api } from "../core/api.js";
import { auth } from "../core/auth.js";
import { storage } from "../core/storage.js";
import { store, loadCollection, optimisticUpdate, optimisticRemove, isTempId } from "../core/store.js";
import { h, keyedList, animateOut, mount, debounce } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { toast } from "../ui/toast.js";
import { confirmDialog } from "../ui/modal.js";
import { pageHeader, emptyState, button, subjectById, subjectPill, subjectColor, skeletonList } from "../ui/components.js";
import { relativeDayAt } from "../util/date.js";

/* Worksheets live on the server. Each one can belong to a subject, which is
   shown as a folder; worksheets without a subject sit in "No subject". */

const MB = 1024 * 1024;
// Replaced by the server's limits once /worksheets/limits has answered.
const limits = { maxFiles: 30, maxFileSize: 20 * MB };

const NO_SUBJECT = "none";
let tempCounter = 0;

export function formatSize(bytes) {
    if (!Number.isFinite(bytes)) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < MB) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB`;
}

const isPdfFile = (file) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);

/** The worksheet's subject, preferring the live copy from the store. */
const worksheetSubject = (ws) => (ws.subject ? subjectById(ws.subject) || ws.subject : null);
const folderOf = (ws) => (ws.subject ? String(ws.subject.id) : NO_SUBJECT);

export function loadWorksheets() {
    // Older versions remembered uploads in localStorage; the server keeps the list now.
    storage.remove(`worksheets.${auth.user?.id ?? "anon"}`);

    api.worksheets
        .limits()
        .then((l) => {
            if (l?.maxFiles > 0) limits.maxFiles = l.maxFiles;
            if (l?.maxFileSize > 0) limits.maxFileSize = l.maxFileSize;
        })
        .catch(() => {
            /* keep the defaults */
        });

    return loadCollection("worksheets", api.worksheets.list, { emptyOn: [404] });
}

/* ---------- Actions ---------- */

/**
 * Uploads PDFs in batches of `limits.maxFiles`. Files that aren't PDFs or are
 * too large are skipped with a message.
 */
export async function uploadWorksheets(fileList, { subjectId = null } = {}) {
    const all = [...(fileList || [])];
    if (!all.length) return;

    const notPdf = all.filter((f) => !isPdfFile(f));
    const tooLarge = all.filter((f) => isPdfFile(f) && f.size > limits.maxFileSize);
    const files = all.filter((f) => isPdfFile(f) && f.size <= limits.maxFileSize);

    if (notPdf.length) toast.error(`${notPdf.length === 1 ? `${notPdf[0].name} isn't` : `${notPdf.length} files aren't`} a PDF.`);
    if (tooLarge.length) {
        toast.error(
            `${tooLarge.length === 1 ? `${tooLarge[0].name} is` : `${tooLarge.length} files are`} larger than ${formatSize(limits.maxFileSize)}.`,
        );
    }
    if (!files.length) return;

    const subject = subjectId ? subjectById(Number(subjectId)) || null : null;
    let uploaded = 0;

    for (let i = 0; i < files.length; i += limits.maxFiles) {
        const batch = files.slice(i, i + limits.maxFiles);
        const temps = batch.map((file) => ({
            id: `tmp-ws-${++tempCounter}`,
            name: file.name,
            subject,
            size: file.size,
            createdAt: new Date().toISOString(),
            _pending: true,
        }));
        const tempIds = new Set(temps.map((t) => t.id));
        store.set("worksheets", [...temps, ...store.get("worksheets")]);

        try {
            const saved = (await api.worksheets.upload(batch, subject?.id)) || [];
            store.set("worksheets", [...saved, ...store.get("worksheets").filter((w) => !tempIds.has(w.id))]);
            uploaded += saved.length;
        } catch (err) {
            store.set("worksheets", store.get("worksheets").filter((w) => !tempIds.has(w.id)));
            toast.error(`Upload failed${batch.length > 1 ? ` (${batch.length} files)` : ` (${batch[0].name})`}: ${err.message}`);
        }
    }

    if (uploaded) {
        toast.success(
            `Uploaded ${uploaded === 1 ? files[0].name : `${uploaded} worksheets`}${subject ? ` to ${subject.name}` : ""}`,
        );
    }
}

export async function setWorksheetSubject(ws, subjectId, { undo = true } = {}) {
    const next = subjectId ? subjectById(Number(subjectId)) || null : null;
    const previous = ws.subject || null;
    if ((previous?.id ?? null) === (next?.id ?? null)) return;

    try {
        await optimisticUpdate(
            "worksheets",
            ws.id,
            { subject: next },
            () => api.worksheets.setSubject(ws.id, next?.id ?? null),
            { errorPrefix: "Couldn't move worksheet" },
        );
        toast.success(next ? `Moved to ${next.name}` : "Removed from subject", {
            action: undo ? { label: "Undo", onClick: () => setWorksheetSubject(ws, previous?.id ?? null, { undo: false }) } : undefined,
        });
    } catch {
        /* toast shown by optimisticUpdate */
    }
}

async function deleteWorksheet(ws, el) {
    const ok = await confirmDialog({
        title: "Delete this worksheet?",
        message: `${ws.name} will be deleted for good.`,
        confirmLabel: "Delete",
    });
    if (!ok) return;
    await animateOut(el);
    try {
        await optimisticRemove("worksheets", ws.id, () => api.worksheets.remove(ws.id), { errorPrefix: "Couldn't delete worksheet" });
        toast.success(`Deleted ${ws.name}`);
    } catch {
        /* toast shown by optimisticRemove */
    }
}

function toBytes(data) {
    if (!data) return null;
    if (Array.isArray(data)) return new Uint8Array(data);
    if (Array.isArray(data.data)) return new Uint8Array(data.data); // Node Buffer JSON
    if (typeof data === "string") {
        if (data.startsWith("\\x")) {
            // Postgres bytea hex format
            return new Uint8Array((data.slice(2).match(/.{2}/g) || []).map((b) => parseInt(b, 16)));
        }
        return Uint8Array.from(atob(data), (c) => c.charCodeAt(0)); // base64
    }
    return null;
}

export async function openWorksheet(id, name) {
    // Open the tab synchronously so pop-up blockers allow it.
    const win = window.open("", "_blank");
    if (win) win.document.title = name || "Loading worksheet…";

    try {
        const result = await api.worksheets.retrieve(Number(id));
        const bytes = toBytes(result?.data);
        if (!bytes) throw new Error("The worksheet is empty.");

        const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        if (win) {
            win.location.href = url;
        } else {
            const a = h("a", { href: url, download: name || `worksheet-${id}.pdf` });
            document.body.append(a);
            a.click();
            a.remove();
        }
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
        win?.close();
        toast.error(`Couldn't open worksheet: ${err.message}`);
    }
}

function pickFiles(subjectId) {
    const input = h("input", { type: "file", accept: "application/pdf,.pdf", multiple: true });
    input.addEventListener("change", () => uploadWorksheets(input.files, { subjectId }));
    input.click();
}

/* ---------- Folders ---------- */

/** Every subject is a folder (also empty ones), plus "No subject". */
function buildFolders(items) {
    const subjects = store.get("subjects").filter((s) => !isTempId(s.id));
    const known = new Set(subjects.map((s) => String(s.id)));
    // Worksheets can point at a subject the store doesn't know (yet).
    const extra = new Map();
    items.forEach((ws) => {
        if (ws.subject && !known.has(String(ws.subject.id))) extra.set(String(ws.subject.id), ws.subject);
    });

    const count = (key) => items.filter((ws) => folderOf(ws) === key).length;
    return [
        ...[...subjects, ...extra.values()]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((s) => ({ key: String(s.id), subject: s, name: s.name, count: count(String(s.id)) })),
        { key: NO_SUBJECT, subject: null, name: "No subject", count: count(NO_SUBJECT) },
    ];
}

/** Subject picker used in each row: "move to folder". */
function subjectMoveSelect(ws) {
    const subjects = store.get("subjects").filter((s) => !isTempId(s.id));
    const current = ws.subject?.id ?? "";
    return h(
        "select",
        {
            class: "select select-sm",
            "aria-label": `Subject of ${ws.name}`,
            title: "Move to subject",
            disabled: isTempId(ws.id),
            onClick: (e) => e.stopPropagation(),
            onChange: (e) => setWorksheetSubject(ws, e.target.value ? Number(e.target.value) : null),
        },
        h("option", { value: "", selected: current === "" }, "No subject"),
        subjects.map((s) => h("option", { value: s.id, selected: s.id === current }, s.name)),
    );
}

/* ---------- View ---------- */

function worksheetRow(ws, { showSubject }) {
    const pending = isTempId(ws.id);
    const subject = worksheetSubject(ws);
    return h(
        "div",
        { class: ["row", "worksheet-row", pending && "is-pending"] },
        h("span", { class: "file-icon" }, pending ? h("span", { class: "spinner" }) : icon("worksheet")),
        h(
            "div",
            { class: "row-main" },
            h("span", { class: "row-title", title: ws.name }, ws.name || `Worksheet #${ws.id}`),
            h(
                "span",
                { class: "row-meta" },
                showSubject && subject && subjectPill(subject),
                pending
                    ? "Uploading…"
                    : [formatSize(ws.size), ws.createdAt && `Added ${relativeDayAt(ws.createdAt).toLowerCase()}`].filter(Boolean).join(" · "),
            ),
        ),
        h(
            "div",
            { class: "row-actions" },
            subjectMoveSelect(ws),
            h(
                "button",
                { class: "icon-btn", "aria-label": `Open ${ws.name}`, title: "Open", disabled: pending, onClick: () => openWorksheet(ws.id, ws.name) },
                icon("external"),
            ),
            h(
                "button",
                {
                    class: "icon-btn danger",
                    "aria-label": `Delete ${ws.name}`,
                    title: "Delete",
                    disabled: pending,
                    onClick: (e) => deleteWorksheet(ws, e.currentTarget.closest(".row")),
                },
                icon("trash"),
            ),
        ),
    );
}

function folderCard(folder, { active, onSelect }) {
    return h(
        "button",
        {
            type: "button",
            class: ["folder-card", active && "active", !folder.count && "empty"],
            style: { "--c": folder.subject ? subjectColor(folder.subject) : "var(--text-3)" },
            "aria-pressed": String(active),
            onClick: () => onSelect(folder.key),
        },
        h("span", { class: "folder-icon" }, icon(folder.key === "all" ? "worksheet" : "folder")),
        h("span", { class: "folder-name" }, folder.name),
        h("span", { class: "folder-count" }, String(folder.count)),
    );
}

function mountView(root, params = {}) {
    let folder = params.folder || "all";
    let query = "";

    const subjectIdForUploads = () => (folder !== "all" && folder !== NO_SUBJECT ? Number(folder) : null);

    const dropHint = h("span", { class: "hint" });
    const drop = h(
        "div",
        {
            class: "dropzone",
            role: "button",
            tabindex: "0",
            onClick: () => pickFiles(subjectIdForUploads()),
            onKeydown: (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), pickFiles(subjectIdForUploads())),
            onDragover: (e) => {
                e.preventDefault();
                drop.classList.add("dragging");
            },
            onDragleave: () => drop.classList.remove("dragging"),
            onDrop: (e) => {
                e.preventDefault();
                drop.classList.remove("dragging");
                uploadWorksheets(e.dataTransfer.files, { subjectId: subjectIdForUploads() });
            },
        },
        icon("upload"),
        h("div", null, h("strong", null, "Click to upload"), " or drag PDFs here"),
        dropHint,
    );

    const search = h("input", {
        class: "input",
        type: "search",
        placeholder: "Search worksheets…",
        "aria-label": "Search worksheets",
        onInput: debounce((e) => {
            query = e.target.value.trim().toLowerCase();
            render();
        }, 120),
        onKeydown: (e) => {
            if (e.key === "Escape" && search.value) {
                e.stopPropagation();
                search.value = "";
                query = "";
                render();
            }
        },
    });

    const folderGrid = h("div", { class: "folder-grid", role: "group", "aria-label": "Folders" });
    const heading = h("div", { class: "section-head" });
    const body = h("div");

    const selectFolder = (key) => {
        folder = key;
        history.replaceState(null, "", key === "all" ? "#/worksheets" : `#/worksheets?folder=${encodeURIComponent(key)}`);
        render();
    };

    root.append(
        pageHeader({
            title: "Worksheets",
            description: "Keep your worksheets and handouts in one place, sorted by subject.",
            iconName: "worksheet",
            actions: button("Upload", { variant: "primary", iconName: "upload", onClick: () => pickFiles(subjectIdForUploads()) }),
        }),
        drop,
        h("div", { class: "toolbar worksheet-toolbar" }, h("label", { class: "search-field" }, icon("search", { size: 15 }), search)),
        folderGrid,
        h("section", { class: "section" }, heading, body),
    );

    const matches = (ws) => {
        if (!query) return true;
        const subject = worksheetSubject(ws);
        return ws.name.toLowerCase().includes(query) || (subject?.name || "").toLowerCase().includes(query);
    };

    const list = (items, opts) => {
        const el = h("div", { class: "list" });
        keyedList(el, items, (w) => `ws-${w.id}`, (w) => worksheetRow(w, opts));
        return el;
    };

    function render() {
        const items = store.get("worksheets");
        const folders = buildFolders(items);
        if (folder !== "all" && !folders.some((f) => f.key === folder)) folder = "all"; // subject was deleted

        const current = folders.find((f) => f.key === folder);
        const uploadSubject = current?.subject;
        dropHint.textContent = `PDF · up to ${formatSize(limits.maxFileSize)} each · ${limits.maxFiles} at once${uploadSubject ? ` · Goes into ${uploadSubject.name}` : ""}`;

        mount(
            folderGrid,
            [{ key: "all", name: "All worksheets", count: items.length }, ...folders].map((f) =>
                folderCard(f, { active: f.key === folder, onSelect: selectFolder }),
            ),
        );

        const scoped = folder === "all" ? items : items.filter((ws) => folderOf(ws) === folder);
        const visible = scoped.filter(matches);

        mount(
            heading,
            h(
                "h2",
                { class: "folder-crumbs" },
                folder === "all"
                    ? "All worksheets"
                    : [
                          h("button", { type: "button", class: "crumb-link", onClick: () => selectFolder("all") }, "All worksheets"),
                          icon("chevronRight", { size: 14 }),
                          current?.subject ? subjectPill(current.subject) : current?.name,
                      ],
            ),
            h("span", { class: "badge" }, query ? `${visible.length} of ${scoped.length}` : String(scoped.length)),
        );

        if (store.status("worksheets") === "loading" && !items.length) return mount(body, skeletonList(4));

        if (!scoped.length) {
            return mount(
                body,
                emptyState({
                    iconName: folder === "all" ? "worksheet" : "folder",
                    title: folder === "all" ? "No worksheets yet" : "This folder is empty",
                    text:
                        folder === "all"
                            ? "Upload PDFs above. You can sort each one into a subject afterwards."
                            : uploadSubject
                              ? `Upload PDFs here, or move worksheets into ${uploadSubject.name} with the subject menu on a worksheet.`
                              : "Worksheets without a subject show up here.",
                }),
            );
        }

        if (!visible.length) {
            return mount(body, emptyState({ iconName: "search", title: "No matches", text: `Nothing matches “${search.value.trim()}”.` }));
        }

        // A specific folder, or search results: one flat list.
        if (folder !== "all" || query) return mount(body, list(visible, { showSubject: folder === "all" }));

        // "All": one group per folder, like opening every folder at once.
        mount(
            body,
            folders
                .map((f) => ({ ...f, items: visible.filter((ws) => folderOf(ws) === f.key) }))
                .filter((f) => f.items.length)
                .map((f) =>
                    h(
                        "div",
                        { class: "folder-group" },
                        h(
                            "button",
                            { type: "button", class: "folder-group-head", onClick: () => selectFolder(f.key), title: `Open ${f.name}` },
                            h("span", { class: "folder-icon", style: { "--c": f.subject ? subjectColor(f.subject) : "var(--text-3)" } }, icon("folder")),
                            h("span", null, f.name),
                            h("span", { class: "folder-count" }, String(f.items.length)),
                            icon("chevronRight", { size: 14 }),
                        ),
                        list(f.items, { showSubject: false }),
                    ),
                ),
        );
    }

    render();
    return store.subscribe(["worksheets", "subjects"], render);
}

/* ---------- Picker for the AI forms ---------- */

/**
 * Checkbox list to pick worksheets from the collection. `getIds()` returns
 * the picked ids, `getSelected()` the worksheets, `setPreferredSubject(id)`
 * lists that subject's worksheets first.
 */
export function worksheetPicker({ max = 10, selected = [], preferredSubjectId = null } = {}) {
    const picked = new Set(selected.map(Number));
    let preferred = preferredSubjectId;
    let query = "";

    const available = () => store.get("worksheets").filter((ws) => !isTempId(ws.id));

    const count = h("span", { class: "hint" });
    const listEl = h("div", { class: "ws-picker-list", role: "group", "aria-label": "Worksheets" });
    const search = h("input", {
        class: "input",
        type: "search",
        placeholder: "Search worksheets…",
        "aria-label": "Search worksheets",
        // Enter would submit the modal form.
        onKeydown: (e) => e.key === "Enter" && e.preventDefault(),
        onInput: (e) => {
            query = e.target.value.trim().toLowerCase();
            render();
        },
    });

    const wrap = h("div", { class: "ws-picker" });

    function render() {
        const all = available();
        // Drop ids that no longer exist.
        [...picked].forEach((id) => all.some((ws) => ws.id === id) || picked.delete(id));

        if (!all.length) {
            return mount(
                wrap,
                h(
                    "p",
                    { class: "hint" },
                    "No worksheets yet. Upload PDFs under ",
                    h("a", { href: "#/worksheets", class: "text-link" }, "Worksheets"),
                    " to use them here.",
                ),
            );
        }

        const rank = (ws) => (preferred != null && ws.subject?.id === preferred ? 0 : picked.has(ws.id) ? 1 : 2);
        const items = all
            .filter((ws) => !query || ws.name.toLowerCase().includes(query) || (worksheetSubject(ws)?.name || "").toLowerCase().includes(query))
            .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));

        count.textContent = picked.size ? `${picked.size} selected${picked.size >= max ? ` (max ${max})` : ""}` : `Up to ${max}`;

        mount(
            listEl,
            items.length
                ? items.map((ws) => {
                      const checked = picked.has(ws.id);
                      const subject = worksheetSubject(ws);
                      return h(
                          "label",
                          { class: ["ws-picker-item", checked && "checked"] },
                          h("input", {
                              type: "checkbox",
                              checked,
                              disabled: !checked && picked.size >= max,
                              onChange: (e) => {
                                  if (e.target.checked) picked.add(ws.id);
                                  else picked.delete(ws.id);
                                  render();
                              },
                          }),
                          h("span", { class: "ws-picker-name", title: ws.name }, ws.name),
                          subject && subjectPill(subject),
                          h("span", { class: "hint" }, formatSize(ws.size)),
                      );
                  })
                : h("p", { class: "hint ws-picker-empty" }, "No worksheets match."),
        );

        if (listEl.parentNode !== wrap) mount(wrap, h("div", { class: "ws-picker-head" }, search, count), listEl);
    }

    render();
    // Stop listening once the form (modal) that holds the picker is gone.
    let shown = false;
    const unsubscribe = store.subscribe(["worksheets", "subjects"], () => {
        if (wrap.isConnected) {
            shown = true;
            render();
        } else if (shown) unsubscribe();
    });

    wrap.getIds = () => [...picked];
    wrap.getSelected = () => available().filter((ws) => picked.has(ws.id));
    wrap.setPreferredSubject = (id) => {
        preferred = id ?? null;
        render();
    };
    return wrap;
}

export default {
    id: "worksheets",
    path: "/worksheets",
    label: "Worksheets",
    icon: "worksheet",
    load: loadWorksheets,
    count: () => null,
    mount: mountView,
    commands: [{ label: "Upload worksheets", icon: "upload", run: () => pickFiles(null) }],
};
