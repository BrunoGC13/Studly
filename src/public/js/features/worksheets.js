import { api } from "../core/api.js";
import { auth } from "../core/auth.js";
import { storage } from "../core/storage.js";
import { store, optimisticCreate, isTempId } from "../core/store.js";
import { h, keyedList, animateOut, mount } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { toast } from "../ui/toast.js";
import { pageHeader, emptyState, button } from "../ui/components.js";
import { relativeDay } from "../util/date.js";

/* The backend has upload + retrieve-by-id but no "list" endpoint, so the
   worksheets you upload from this device are remembered locally. */

const MAX_BYTES = 15 * 1024 * 1024;
const key = () => `worksheets.${auth.user?.id ?? "anon"}`;

function persist() {
    storage.set(
        key(),
        store.get("worksheets").filter((w) => !isTempId(w.id)).map(({ id, name, uploadedAt }) => ({ id, name, uploadedAt })),
    );
}

export function loadWorksheets() {
    store.set("worksheets", storage.get(key(), []));
    store.setStatus("worksheets", "ready");
}

export async function uploadWorksheet(file) {
    if (!file) return;
    if (file.type && file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
        return toast.error("Only PDF files are supported.");
    }
    if (file.size > MAX_BYTES) return toast.error("That file is larger than 15 MB.");

    try {
        await optimisticCreate(
            "worksheets",
            { name: file.name, uploadedAt: new Date().toISOString() },
            () => api.worksheets.upload(file),
            { errorPrefix: `Upload failed (${file.name})` },
        );
        persist();
        toast.success(`Uploaded ${file.name}`);
    } catch {
        /* toast shown by optimisticCreate */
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

        if (!store.find("worksheets", Number(id))) {
            store.set("worksheets", [...store.get("worksheets"), { id: Number(id), name: name || `Worksheet #${id}`, uploadedAt: new Date().toISOString() }]);
            persist();
        }
    } catch (err) {
        win?.close();
        toast.error(`Couldn't open worksheet: ${err.message}`);
    }
}

async function forget(ws, el) {
    await animateOut(el);
    const previous = store.get("worksheets");
    store.set("worksheets", previous.filter((w) => w.id !== ws.id));
    persist();
    toast.info(`Removed ${ws.name} from this list`, {
        action: {
            label: "Undo",
            onClick: () => {
                store.set("worksheets", previous);
                persist();
            },
        },
    });
}

function pickFiles() {
    const input = h("input", { type: "file", accept: "application/pdf,.pdf", multiple: true });
    input.addEventListener("change", () => [...input.files].forEach(uploadWorksheet));
    input.click();
}

/* ---------- View ---------- */

function worksheetRow(ws) {
    const pending = isTempId(ws.id);
    return h(
        "div",
        { class: ["row", pending && "is-pending"] },
        h("span", { class: "file-icon" }, pending ? h("span", { class: "spinner" }) : icon("worksheet")),
        h(
            "div",
            { class: "row-main" },
            h("span", { class: "row-title" }, ws.name || `Worksheet #${ws.id}`),
            h(
                "span",
                { class: "row-meta" },
                pending ? "Uploading…" : [`#${ws.id}`, ws.uploadedAt ? ` · Added ${relativeDay(ws.uploadedAt).toLowerCase()}` : ""].join(""),
            ),
        ),
        h(
            "div",
            { class: "row-actions" },
            h("button", { class: "icon-btn", "aria-label": "Open", title: "Open", onClick: () => openWorksheet(ws.id, ws.name) }, icon("external")),
            h(
                "button",
                { class: "icon-btn danger", "aria-label": "Remove from list", title: "Remove from list", onClick: (e) => forget(ws, e.currentTarget.closest(".row")) },
                icon("x"),
            ),
        ),
    );
}

function mountView(root) {
    const drop = h(
        "div",
        {
            class: "dropzone",
            role: "button",
            tabindex: "0",
            onClick: pickFiles,
            onKeydown: (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), pickFiles()),
            onDragover: (e) => {
                e.preventDefault();
                drop.classList.add("dragging");
            },
            onDragleave: () => drop.classList.remove("dragging"),
            onDrop: (e) => {
                e.preventDefault();
                drop.classList.remove("dragging");
                [...e.dataTransfer.files].forEach(uploadWorksheet);
            },
        },
        icon("upload"),
        h("div", null, h("strong", null, "Click to upload"), " or drag PDFs here"),
        h("span", { class: "hint" }, "PDF · up to 15 MB"),
    );

    const idInput = h("input", { class: "input", type: "number", min: "1", placeholder: "Worksheet ID", "aria-label": "Worksheet ID" });
    const openById = h(
        "form",
        {
            class: "inline-form",
            onSubmit: (e) => {
                e.preventDefault();
                const id = Number(idInput.value);
                if (!Number.isInteger(id) || id < 1) return idInput.focus();
                openWorksheet(id);
                idInput.value = "";
            },
        },
        idInput,
        button("Open", { type: "submit" }),
    );

    const list = h("div", { class: "list" });
    const body = h("div");

    root.append(
        pageHeader({
            title: "Worksheets",
            description: "Keep your worksheets and handouts in one place.",
            iconName: "worksheet",
            actions: button("Upload", { variant: "primary", iconName: "upload", onClick: pickFiles }),
        }),
        drop,
        h(
            "section",
            { class: "section" },
            h("div", { class: "section-head" }, h("h2", null, "Your worksheets"), openById),
            body,
        ),
    );

    const render = () => {
        const items = [...store.get("worksheets")].sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
        if (!items.length) {
            list.__keys = null;
            return mount(
                body,
                emptyState({
                    iconName: "worksheet",
                    title: "No worksheets yet",
                    text: "Upload a PDF above. Worksheets uploaded on another device can be opened by their ID.",
                }),
            );
        }
        if (!list.isConnected) mount(body, list);
        keyedList(list, items, (w) => `ws-${w.id}`, worksheetRow);
    };

    render();
    return store.subscribe("worksheets", render);
}

export default {
    id: "worksheets",
    path: "/worksheets",
    label: "Worksheets",
    icon: "worksheet",
    load: loadWorksheets,
    count: () => null,
    mount: mountView,
    commands: [{ label: "Upload worksheet", icon: "upload", run: pickFiles }],
};
