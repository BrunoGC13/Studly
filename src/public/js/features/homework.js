import { api } from "../core/api.js";
import { store, loadCollection, optimisticCreate, optimisticUpdate, optimisticRemove, isTempId } from "../core/store.js";
import { h, keyedList, animateOut, mount } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { openModal } from "../ui/modal.js";
import { toast } from "../ui/toast.js";
import {
    pageHeader, emptyState, button, field, subjectSelect, subjectById, dateInput, dateShortcuts, skeletonList,
} from "../ui/components.js";
import { daysUntil, relativeDay, formatLong, toISODate } from "../util/date.js";
import { openSubjectForm } from "./subjects.js";

/* ---------- Data ---------- */

export function loadHomework() {
    return loadCollection("homework", api.homework.list, { emptyOn: [404] });
}

export function createHomework({ subjectId, date }) {
    return optimisticCreate(
        "homework",
        { subject: subjectById(subjectId), dueto: date },
        () => api.homework.create({ subjectId, date }),
        { errorPrefix: "Couldn't add homework" },
    );
}

export function updateHomework(id, { subjectId, date }) {
    return optimisticUpdate(
        "homework",
        id,
        { subject: subjectById(subjectId), dueto: date },
        () => api.homework.update({ homeworkId: id, subjectId, date }),
        { errorPrefix: "Couldn't update homework" },
    );
}

/** Mark as done = remove it, with an Undo that re-creates it. */
export async function completeHomework(item, { el, verb = "done" } = {}) {
    if (el) await animateOut(el);
    try {
        await optimisticRemove("homework", item.id, () => api.homework.remove(item.id), {
            errorPrefix: "Couldn't update homework",
        });
        const subject = subjectById(item.subject);
        toast.success(verb === "done" ? `${subject?.name || "Homework"} done — nice work!` : "Homework deleted", {
            action: {
                label: "Undo",
                onClick: () => createHomework({ subjectId: item.subject?.id, date: toISODate(item.dueto) }).catch(() => {}),
            },
        });
    } catch {
        /* rolled back */
    }
}

export function sortedHomework() {
    return [...store.get("homework")].sort((a, b) => daysUntil(a.dueto) - daysUntil(b.dueto));
}

/* ---------- Forms ---------- */

function requireSubjects() {
    if (store.get("subjects").some((s) => !isTempId(s.id))) return true;
    toast.info("Create a subject first — homework is organised by subject.", {
        action: { label: "New subject", onClick: () => openSubjectForm() },
    });
    return false;
}

export function openHomeworkForm(item, { subjectId } = {}) {
    if (!requireSubjects()) return;
    const isEdit = Boolean(item);
    const date = dateInput({ value: item ? toISODate(item.dueto) : toISODate(new Date(Date.now() + 86_400_000)) });
    const select = subjectSelect({ value: item?.subject?.id ?? subjectId });
    select.autofocus = !isEdit;

    openModal({
        title: isEdit ? "Edit homework" : "New homework",
        submitLabel: isEdit ? "Save changes" : "Add homework",
        body: [
            field("Subject", select),
            field("Due date", h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } }, date, dateShortcuts(date))),
        ],
        onSubmit: () => {
            const sid = Number(select.value);
            if (!sid) throw new Error("Pick a subject.");
            if (!date.value) throw new Error("Pick a due date.");
            if (isEdit) updateHomework(item.id, { subjectId: sid, date: date.value }).catch(() => {});
            else createHomework({ subjectId: sid, date: date.value }).then(() => toast.success("Homework added")).catch(() => {});
        },
    });
}

/* ---------- View pieces (also used by the dashboard) ---------- */

export function dueLabel(value) {
    const n = daysUntil(value);
    const cls = n < 0 ? "overdue" : n <= 1 ? "soon" : "";
    return h("span", { class: `due ${cls}`, title: formatLong(value) }, n < 0 ? (n === -1 ? "Overdue · yesterday" : `Overdue · ${-n}d`) : relativeDay(value));
}

export function homeworkRow(item, { compact = false } = {}) {
    const subject = subjectById(item.subject);
    const pending = isTempId(item.id) || item._pending;
    const check = h(
        "button",
        {
            class: "check",
            "aria-label": "Mark as done",
            title: "Mark as done",
            disabled: pending,
            onClick: (e) => {
                e.currentTarget.classList.add("checked");
                const row = e.currentTarget.closest(".row");
                setTimeout(() => completeHomework(item, { el: row }), 160);
            },
        },
        icon("check"),
    );

    return h(
        "div",
        { class: ["row", pending && "is-pending"] },
        check,
        h("span", { class: "dot", style: { "--c": subject?.color } }),
        h(
            "div",
            { class: "row-main" },
            h("span", { class: "row-title" }, subject?.name || "Unknown subject"),
            !compact && h("span", { class: "row-meta hide-sm" }, `Due ${formatLong(item.dueto)}`),
        ),
        dueLabel(item.dueto),
        !compact &&
            h(
                "div",
                { class: "row-actions" },
                h("button", { class: "icon-btn", "aria-label": "Edit", title: "Edit", onClick: () => openHomeworkForm(item) }, icon("edit")),
                h(
                    "button",
                    {
                        class: "icon-btn danger",
                        "aria-label": "Delete",
                        title: "Delete",
                        onClick: (e) => completeHomework(item, { el: e.currentTarget.closest(".row"), verb: "deleted" }),
                    },
                    icon("trash"),
                ),
            ),
    );
}

const GROUPS = [
    { id: "overdue", label: "Overdue", test: (n) => n < 0 },
    { id: "today", label: "Today", test: (n) => n === 0 },
    { id: "tomorrow", label: "Tomorrow", test: (n) => n === 1 },
    { id: "week", label: "This week", test: (n) => n > 1 && n < 7 },
    { id: "later", label: "Later", test: (n) => n >= 7 },
];

/* ---------- View ---------- */

function quickAdd(getFilter) {
    const select = subjectSelect({ name: "subjectId", value: getFilter() });
    const date = dateInput({ value: toISODate(new Date(Date.now() + 86_400_000)) });

    const form = h(
        "form",
        {
            class: "quick-add",
            onSubmit: (e) => {
                e.preventDefault();
                if (!requireSubjects()) return;
                const sid = Number(select.value);
                if (!sid) {
                    select.focus();
                    return toast.info("Pick a subject first.");
                }
                if (!date.value) return date.focus();
                createHomework({ subjectId: sid, date: date.value }).catch(() => {});
            },
        },
        h("span", { class: "lead" }, icon("plus")),
        select,
        dateShortcuts(date),
        date,
        button("Add", { variant: "primary", type: "submit" }),
    );

    form.refreshSubjects = () => {
        const current = Number(select.value) || getFilter();
        const fresh = subjectSelect({ name: "subjectId", value: current });
        select.replaceChildren(...fresh.childNodes);
        if (current) select.value = String(current);
    };
    return form;
}

function mountView(root, params) {
    let filter = params.subject ? Number(params.subject) : null;
    const getFilter = () => filter;

    const filterSelect = h("select", { class: "select", style: { width: "200px", height: "32px" }, "aria-label": "Filter by subject" });
    const fillFilter = () => {
        filterSelect.replaceChildren(
            h("option", { value: "" }, "All subjects"),
            ...store.get("subjects").filter((s) => !isTempId(s.id)).map((s) => h("option", { value: s.id, selected: s.id === filter }, s.name)),
        );
    };
    filterSelect.addEventListener("change", () => {
        filter = filterSelect.value ? Number(filterSelect.value) : null;
        // keep URL in sync without re-mounting the view
        history.replaceState(null, "", filter ? `#/homework?subject=${filter}` : "#/homework");
        render();
    });

    const qa = quickAdd(getFilter);
    const body = h("div");
    const countBadge = h("span", { class: "subtle" });

    root.append(
        pageHeader({
            title: "Homework",
            description: "Tick things off as you go. Everything is saved instantly.",
            iconName: "homework",
            actions: button("New homework", { variant: "primary", iconName: "plus", onClick: () => openHomeworkForm(null, { subjectId: filter }) }),
        }),
        qa,
        h("div", { class: "toolbar" }, filterSelect, h("span", { class: "spacer" }), countBadge),
        body,
    );

    const groupLists = new Map();

    const render = () => {
        fillFilter();
        if (store.status("homework") === "loading") return mount(body, skeletonList(4));

        const items = sortedHomework().filter((x) => !filter || x.subject?.id === filter);
        countBadge.textContent = items.length ? `${items.length} open` : "";

        if (!items.length) {
            groupLists.clear();
            const hasSubjects = store.get("subjects").length > 0;
            return mount(
                body,
                emptyState({
                    iconName: "homework",
                    title: filter ? "Nothing due for this subject" : "All caught up",
                    text: hasSubjects
                        ? "No open homework. Add something above when your teacher assigns it."
                        : "Start by creating a subject, then add homework to it.",
                    action: hasSubjects
                        ? null
                        : button("Create a subject", { variant: "primary", iconName: "plus", onClick: () => openSubjectForm() }),
                }),
            );
        }

        const sections = [];
        for (const group of GROUPS) {
            const groupItems = items.filter((x) => group.test(daysUntil(x.dueto)));
            if (!groupItems.length) {
                groupLists.delete(group.id);
                continue;
            }
            let list = groupLists.get(group.id);
            if (!list) {
                list = h("div", { class: "list" });
                groupLists.set(group.id, list);
            }
            keyedList(list, groupItems, (x) => `hw-${x.id}`, (x) => homeworkRow(x));
            sections.push(
                h(
                    "section",
                    { class: `group ${group.id}` },
                    h("div", { class: "group-head" }, group.label, h("span", { class: "badge" }, groupItems.length)),
                    list,
                ),
            );
        }
        mount(body, sections);
    };

    render();
    const unsubs = [
        store.subscribe("homework", render),
        store.subscribe("subjects", () => {
            qa.refreshSubjects();
            render();
        }),
    ];
    return () => unsubs.forEach((u) => u());
}

export default {
    id: "homework",
    path: "/homework",
    label: "Homework",
    icon: "homework",
    load: loadHomework,
    count: () => store.get("homework").length || null,
    mount: mountView,
    commands: [{ label: "New homework", icon: "plus", run: () => openHomeworkForm() }],
};
