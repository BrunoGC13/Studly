import { api } from "../core/api.js";
import { auth } from "../core/auth.js";
import { storage } from "../core/storage.js";
import { store, loadCollection, optimisticCreate, optimisticUpdate, optimisticRemove, isTempId } from "../core/store.js";
import { h, keyedList, animateOut, mount } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { openModal } from "../ui/modal.js";
import { toast } from "../ui/toast.js";
import {
    pageHeader, emptyState, button, field, subjectSelect, subjectById, subjectPill, subjectColor, chipsInput, dateInput, skeletonList,
} from "../ui/components.js";
import { daysUntil, formatLong, toISODate, addDays } from "../util/date.js";
import { openSubjectForm } from "./subjects.js";
import { openSummaryForm } from "./study.js";

/* ---------- Topic cache ----------
   The exams "get" endpoint doesn't return topics, so we remember the topics
   the user entered locally and merge them back in. */

const topicsKey = () => `examTopics.${auth.user?.id ?? "anon"}`;
const readTopics = () => storage.get(topicsKey(), {});
function saveTopics(id, topics) {
    const all = readTopics();
    if (topics?.length) all[id] = topics;
    else delete all[id];
    storage.set(topicsKey(), all);
}

/* ---------- Data ---------- */

export function loadExams() {
    return loadCollection("exams", api.exams.list, {
        emptyOn: [404],
        transform: (rows) => {
            const cache = readTopics();
            return rows.map((e) => ({ ...e, topics: e.topics?.length ? e.topics : cache[e.id] || [] }));
        },
    });
}

export function createExam({ name, subjectId, date, topics }) {
    return optimisticCreate(
        "exams",
        { name, subject: subjectById(subjectId), date, topics },
        () => api.exams.create({ name, subjectId, date, topics }),
        {
            errorPrefix: "Couldn't add exam",
            onSuccess: (saved) => saveTopics(saved.id, topics),
        },
    );
}

export function updateExam(id, { name, date, topics }) {
    saveTopics(id, topics);
    return optimisticUpdate("exams", id, { name, date, topics }, async () => {
        const saved = await api.exams.update({ examId: id, name, date, topics });
        // keep local topics — the backend doesn't persist edits to them
        return saved ? { ...saved, topics } : saved;
    }, { errorPrefix: "Couldn't update exam" });
}

export async function deleteExam(exam, el) {
    if (el) await animateOut(el);
    try {
        await optimisticRemove("exams", exam.id, () => api.exams.remove(exam.id), { errorPrefix: "Couldn't delete exam" });
        saveTopics(exam.id, null);
        toast.success(`Deleted "${exam.name}"`, {
            action: {
                label: "Undo",
                onClick: () =>
                    createExam({ name: exam.name, subjectId: exam.subject?.id, date: toISODate(exam.date), topics: exam.topics || [] }).catch(() => {}),
            },
        });
    } catch {
        /* rolled back */
    }
}

export function upcomingExams() {
    return [...store.get("exams")].filter((e) => daysUntil(e.date) >= 0).sort((a, b) => daysUntil(a.date) - daysUntil(b.date));
}

/* ---------- Form ---------- */

export function openExamForm(exam, { subjectId } = {}) {
    if (!store.get("subjects").some((s) => !isTempId(s.id))) {
        toast.info("Create a subject first — exams belong to a subject.", {
            action: { label: "New subject", onClick: () => openSubjectForm() },
        });
        return;
    }

    const isEdit = Boolean(exam);
    const name = h("input", {
        class: "input",
        name: "name",
        placeholder: "e.g. Midterm — Algebra",
        value: exam?.name || "",
        autofocus: true,
        autocomplete: "off",
        maxlength: 120,
    });
    const subject = subjectSelect({ value: exam?.subject?.id ?? subjectId, disabled: isEdit });
    const date = dateInput({ value: exam ? toISODate(exam.date) : toISODate(addDays(new Date(), 14)) });
    const topics = chipsInput({ values: exam?.topics || [] });

    openModal({
        title: isEdit ? "Edit exam" : "New exam",
        submitLabel: isEdit ? "Save changes" : "Add exam",
        body: [
            field("Name", name),
            h(
                "div",
                { class: "field-row" },
                field("Subject", subject, isEdit ? "Subject can't be changed after creation." : null),
                field("Date", date),
            ),
            h("div", { style: { marginTop: "16px" } }, field("Topics", topics, "What will the exam cover? Press Enter after each topic.")),
        ],
        onSubmit: () => {
            const n = name.value.trim();
            if (!n) {
                name.setAttribute("aria-invalid", "true");
                throw new Error("Give the exam a name.");
            }
            if (!date.value) throw new Error("Pick a date.");
            const t = topics.getValues();

            if (isEdit) {
                updateExam(exam.id, { name: n, date: date.value, topics: t }).catch(() => {});
            } else {
                const sid = Number(subject.value);
                if (!sid) throw new Error("Pick a subject.");
                createExam({ name: n, subjectId: sid, date: date.value, topics: t })
                    .then(() => toast.success("Exam added — you've got this."))
                    .catch(() => {});
            }
        },
    });
}

/* ---------- View ---------- */

function countdown(days) {
    if (days === 0) return [h("strong", null, "Today"), h("span", null, "good luck!")];
    if (days < 0) return [h("strong", null, String(-days)), h("span", null, -days === 1 ? "day ago" : "days ago")];
    return [h("strong", null, String(days)), h("span", null, days === 1 ? "day left" : "days left")];
}

export function examCard(exam) {
    const days = daysUntil(exam.date);
    const pending = isTempId(exam.id);
    const urgency = days < 0 ? null : days <= 3 ? "danger" : days <= 7 ? "warning" : "accent";

    return h(
        "article",
        { class: ["card interactive exam-card", pending && "is-pending", days < 0 && "past"], style: { "--c": subjectColor(exam.subject) } },
        h(
            "div",
            { class: "exam-top" },
            subjectPill(exam.subject),
            h(
                "div",
                { class: "card-actions" },
                !pending &&
                    h(
                        "button",
                        { class: "icon-btn", "aria-label": "AI summary", title: "AI summary", onClick: () => openSummaryForm({ examId: exam.id }) },
                        icon("sparkles"),
                    ),
                h("button", { class: "icon-btn", "aria-label": "Edit exam", onClick: () => openExamForm(exam) }, icon("edit")),
                h(
                    "button",
                    { class: "icon-btn danger", "aria-label": "Delete exam", onClick: (e) => deleteExam(exam, e.currentTarget.closest(".exam-card")) },
                    icon("trash"),
                ),
            ),
        ),
        h("h3", null, exam.name),
        h("div", { class: "countdown" }, countdown(days)),
        exam.topics?.length ? h("div", { class: "topics" }, exam.topics.map((t) => h("span", { class: "badge" }, t))) : null,
        h(
            "div",
            { class: "exam-foot" },
            h("span", { style: { display: "inline-flex", alignItems: "center", gap: "6px" } }, icon("calendar", { size: 14 }), formatLong(exam.date)),
            urgency && h("span", { class: `badge ${urgency}` }, days <= 3 ? "Soon" : days <= 7 ? "This week" : "Upcoming"),
        ),
    );
}

function mountView(root) {
    let tab = "upcoming";
    const grid = h("div", { class: "exam-grid" });
    const body = h("div");

    const tabs = h(
        "div",
        { class: "segmented", role: "tablist" },
        [
            ["upcoming", "Upcoming"],
            ["past", "Past"],
        ].map(([id, label]) =>
            h(
                "button",
                {
                    role: "tab",
                    "aria-selected": String(id === tab),
                    onClick: (e) => {
                        tab = id;
                        tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", String(b === e.currentTarget)));
                        grid.__keys = null; // replay the enter animation on tab switch
                        render();
                    },
                },
                label,
            ),
        ),
    );

    root.append(
        pageHeader({
            title: "Exams",
            description: "Count down to every test and keep track of what to study.",
            iconName: "exam",
            actions: button("New exam", { variant: "primary", iconName: "plus", onClick: () => openExamForm() }),
        }),
        h("div", { class: "toolbar" }, tabs),
        body,
    );

    const render = () => {
        if (store.status("exams") === "loading") return mount(body, skeletonList(3));
        const all = store.get("exams");
        const list =
            tab === "upcoming"
                ? upcomingExams()
                : all.filter((e) => daysUntil(e.date) < 0).sort((a, b) => daysUntil(b.date) - daysUntil(a.date));

        if (!list.length) {
            grid.__keys = null;
            return mount(
                body,
                emptyState({
                    iconName: "exam",
                    title: tab === "upcoming" ? "No upcoming exams" : "No past exams",
                    text: tab === "upcoming" ? "Enjoy the calm. Add an exam as soon as it's announced so you can plan ahead." : "Exams you've already taken will show up here.",
                    action: tab === "upcoming" ? button("Add an exam", { variant: "primary", iconName: "plus", onClick: () => openExamForm() }) : null,
                }),
            );
        }

        if (!grid.isConnected) mount(body, grid);
        keyedList(grid, list, (e) => `exam-${e.id}`, examCard);
    };

    render();
    return store.subscribe(["exams", "subjects"], render);
}

export default {
    id: "exams",
    path: "/exams",
    label: "Exams",
    icon: "exam",
    load: loadExams,
    count: () => upcomingExams().length || null,
    mount: mountView,
    commands: [{ label: "New exam", icon: "plus", run: () => openExamForm() }],
};
