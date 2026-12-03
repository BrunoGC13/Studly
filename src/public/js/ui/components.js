/**
 * Shared presentational building blocks.
 */

import { h } from "./dom.js";
import { icon } from "./icons.js";
import { store } from "../core/store.js";
import { addDays, toISODate, today } from "../util/date.js";

export const SUBJECT_COLORS = [
    "#6366f1", "#8b5cf6", "#ec4899", "#ef4444", "#f97316",
    "#eab308", "#22c55e", "#14b8a6", "#06b6d4", "#3b82f6", "#64748b",
];

export function pageHeader({ title, description, iconName, actions }) {
    return h(
        "header",
        { class: "page-head" },
        h(
            "div",
            null,
            iconName && h("div", { class: "page-icon" }, icon(iconName)),
            h("h1", null, title),
            description && h("p", null, description),
        ),
        actions && h("div", { class: "actions" }, actions),
    );
}

export function emptyState({ iconName = "sparkles", title, text, action }) {
    return h(
        "div",
        { class: "empty" },
        h("div", { class: "empty-icon" }, icon(iconName)),
        h("h3", null, title),
        text && h("p", null, text),
        action,
    );
}

export function skeletonList(n = 4) {
    return h("div", null, Array.from({ length: n }, (_, i) => h("div", { class: "skeleton skeleton-row", style: { opacity: 1 - i * 0.18 } })));
}

export function button(label, { variant = "secondary", iconName, onClick, type = "button", size, ...rest } = {}) {
    return h(
        "button",
        { type, class: ["btn", `btn-${variant}`, size && `btn-${size}`], onClick, ...rest },
        iconName && icon(iconName),
        label,
    );
}

export function field(label, control, hint) {
    const id = control.id || `f-${Math.random().toString(36).slice(2, 8)}`;
    const target = control.matches?.("input, select, textarea") ? control : control.querySelector?.("input, select, textarea");
    if (target && !target.id) target.id = id;
    return h(
        "div",
        { class: "field" },
        h("label", { class: "label", for: target?.id || id }, label),
        control,
        hint && h("span", { class: "hint" }, hint),
    );
}

/* ---------- Subjects ---------- */

/**
 * Accepts a subject id or a subject object (as embedded in homework/exams).
 * Prefers the live copy from the store so edits show up immediately, and
 * falls back to the embedded object.
 */
export function subjectById(ref) {
    const id = ref != null && typeof ref === "object" ? ref.id : ref;
    const live = store.get("subjects").find((s) => s.id === id);
    return live || (ref != null && typeof ref === "object" ? ref : undefined);
}

export function subjectColor(subject) {
    return subjectById(subject)?.color || "#9b9b96";
}

export function subjectPill(subject) {
    const s = subjectById(subject);
    return h(
        "span",
        { class: "pill", style: { "--c": s?.color || "#9b9b96" }, title: s?.name },
        h("span", { class: "dot" }),
        s?.name || "Unknown subject",
    );
}

export function subjectSelect({ name = "subjectId", value, required = true, placeholder = "Choose a subject…", disabled } = {}) {
    const subjects = store.get("subjects").filter((s) => !String(s.id).startsWith("tmp-"));
    return h(
        "select",
        { class: "select", name, required, disabled },
        h("option", { value: "", disabled: true, selected: value == null }, placeholder),
        subjects.map((s) => h("option", { value: s.id, selected: s.id === value }, s.name)),
    );
}

/** Colour picker with presets + a custom colour input. Writes to a hidden input. */
export function colorPicker({ name = "color", value = SUBJECT_COLORS[0] } = {}) {
    const hidden = h("input", { type: "hidden", name, value });
    const wrap = h("div", { class: "swatches", role: "radiogroup", "aria-label": "Colour" });

    const select = (color) => {
        hidden.value = color;
        wrap.querySelectorAll(".swatch").forEach((el) => {
            const match = el.dataset.color?.toLowerCase() === color.toLowerCase();
            el.setAttribute("aria-checked", String(match));
        });
        const isPreset = SUBJECT_COLORS.some((c) => c.toLowerCase() === color.toLowerCase());
        custom.setAttribute("aria-checked", String(!isPreset));
        custom.style.setProperty("--c", color);
        if (!isPreset) custom.style.background = color;
    };

    SUBJECT_COLORS.forEach((c) =>
        wrap.append(
            h("button", {
                type: "button",
                class: "swatch",
                role: "radio",
                "aria-label": c,
                dataset: { color: c },
                style: { "--c": c },
                onClick: () => select(c),
            }),
        ),
    );

    const customInput = h("input", {
        type: "color",
        "aria-label": "Custom colour",
        value: value.length === 7 ? value : "#6366f1",
        onInput: (e) => select(e.target.value),
    });
    const custom = h("label", { class: "swatch swatch-custom", title: "Custom colour", role: "radio" }, customInput);
    wrap.append(custom, hidden);

    queueMicrotask(() => select(value));
    return wrap;
}

/**
 * Tag-style input. Enter / comma adds; Backspace removes the last chip.
 * With `splitOnComma: false` only Enter adds, so values may contain commas.
 */
export function chipsInput({ name = "topics", values = [], placeholder = "Add a topic and press Enter", label = "Topics", splitOnComma = true } = {}) {
    let items = [...values];
    const hidden = h("input", { type: "hidden", name });
    const input = h("input", { type: "text", placeholder, "aria-label": label });
    const wrap = h("div", { class: "chips", onClick: () => input.focus() });

    const sync = () => {
        hidden.value = JSON.stringify(items);
        wrap.querySelectorAll(".chip").forEach((c) => c.remove());
        items.forEach((t, i) =>
            wrap.insertBefore(
                h(
                    "span",
                    { class: "chip" },
                    t,
                    h(
                        "button",
                        {
                            type: "button",
                            "aria-label": `Remove ${t}`,
                            onClick: (e) => {
                                e.stopPropagation();
                                items.splice(i, 1);
                                sync();
                            },
                        },
                        icon("x"),
                    ),
                ),
                input,
            ),
        );
        input.placeholder = items.length ? "" : placeholder;
    };

    const commit = () => {
        const parts = (splitOnComma ? input.value.split(",") : [input.value]).map((s) => s.trim()).filter(Boolean);
        parts.forEach((p) => {
            if (!items.includes(p)) items.push(p);
        });
        input.value = "";
        sync();
    };

    input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || (e.key === "," && splitOnComma)) {
            if (input.value.trim()) {
                e.preventDefault();
                commit();
            } else if (e.key === ",") e.preventDefault();
        } else if (e.key === "Backspace" && !input.value && items.length) {
            items.pop();
            sync();
        }
    });
    input.addEventListener("blur", () => input.value.trim() && commit());

    wrap.append(input, hidden);
    sync();

    wrap.getValues = () => {
        if (input.value.trim()) commit();
        return [...items];
    };
    return wrap;
}

/** Quick date chips: Today / Tomorrow / Next week. */
export function dateShortcuts(dateInput) {
    const options = [
        ["Today", 0],
        ["Tomorrow", 1],
        ["Next week", 7],
    ];
    const wrap = h("div", { class: "date-shortcuts" });
    const refresh = () =>
        wrap.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === dateInput.value)));

    options.forEach(([label, offset]) =>
        wrap.append(
            h(
                "button",
                {
                    type: "button",
                    dataset: { value: toISODate(addDays(new Date(), offset)) },
                    onClick: (e) => {
                        dateInput.value = e.currentTarget.dataset.value;
                        refresh();
                    },
                },
                label,
            ),
        ),
    );
    dateInput.addEventListener("input", refresh);
    queueMicrotask(refresh);
    return wrap;
}

export function dateInput({ name = "date", value = today(), required = true } = {}) {
    return h("input", { class: "input", type: "date", name, value, required });
}

export function initials(name = "") {
    return name.trim().slice(0, 1).toUpperCase() || "?";
}
