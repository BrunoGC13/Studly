import { auth } from "../core/auth.js";
import { store } from "../core/store.js";
import { navigate } from "../core/router.js";
import { h, keyedList, mount } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { button, emptyState, subjectById, skeletonList } from "../ui/components.js";
import { addDays, daysUntil, formatWeekday, greeting, startOfDay, toISODate } from "../util/date.js";
import { homeworkRow, sortedHomework, openHomeworkForm } from "../features/homework.js";
import { examCard, upcomingExams, openExamForm } from "../features/exams.js";
import { openSubjectForm } from "../features/subjects.js";

const longDate = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

function stat({ label, iconName, value, sub, to }) {
    return h(
        "button",
        { class: "card interactive stat", onClick: () => navigate(to) },
        h("span", { class: "stat-label" }, icon(iconName), label),
        h("span", { class: "stat-value" }, value),
        h("span", { class: "stat-sub" }, sub),
    );
}

function weekStrip() {
    const start = startOfDay();
    const hw = store.get("homework").filter((x) => !x.done);
    const exams = store.get("exams");

    return h(
        "div",
        { class: "week" },
        Array.from({ length: 7 }, (_, i) => {
            const day = addDays(start, i);
            const iso = toISODate(day);
            const dayExams = exams.filter((e) => toISODate(e.date) === iso);
            const dayHw = hw.filter((x) => toISODate(x.dueto) === iso);
            return h(
                "div",
                { class: ["week-day", i === 0 && "today"] },
                h("div", { class: "wd-head" }, h("span", null, i === 0 ? "Today" : formatWeekday(day, { abbreviated: true })), h("span", null, day.getDate())),
                h(
                    "div",
                    { class: "wd-items" },
                    dayExams.map((e) =>
                        h("span", { class: "wd-item exam", style: { "--c": subjectById(e.subject)?.color }, title: `Exam: ${e.name}` }, e.name),
                    ),
                    dayHw.map((x) => {
                        const s = subjectById(x.subject);
                        return h("span", { class: "wd-item", style: { "--c": s?.color }, title: `Homework: ${s?.name || ""}` }, s?.name || "Homework");
                    }),
                ),
            );
        }),
    );
}

function onboarding() {
    const hasSubjects = store.get("subjects").length > 0;
    const steps = [
        { done: hasSubjects, label: "Create your first subject", run: () => openSubjectForm() },
        { done: store.get("homework").length > 0, label: "Add a homework assignment", run: () => openHomeworkForm() },
        { done: store.get("exams").length > 0, label: "Add an upcoming exam", run: () => openExamForm() },
    ];
    return h(
        "section",
        { class: "section" },
        h("div", { class: "section-head" }, h("h2", null, icon("sparkles", { size: 15 }), "Get started")),
        h(
            "div",
            { class: "list" },
            steps.map((s) =>
                h(
                    "button",
                    { class: "row", style: { textAlign: "left" }, onClick: s.run, disabled: s.done },
                    h("span", { class: ["check", s.done && "checked"] }, icon("check")),
                    h("span", { class: "row-main" }, h("span", { class: "row-title", style: s.done ? { textDecoration: "line-through", color: "var(--text-3)" } : null }, s.label)),
                    !s.done && icon("chevronRight", { size: 16 }),
                ),
            ),
        ),
    );
}

function mountView(root) {
    const user = auth.user;
    const body = h("div");
    const hwList = h("div", { class: "list" });
    const examGrid = h("div", { class: "exam-grid" });

    root.append(
        h(
            "div",
            { class: "greeting" },
            h("h1", null, `${greeting()}, ${user?.name || "there"}`),
            h("p", null, longDate.format(new Date())),
        ),
        body,
    );

    const render = () => {
        const loading = ["subjects", "homework", "exams"].some((c) => store.status(c) === "loading" || store.status(c) === "idle");
        if (loading) return mount(body, h("div", { style: { marginTop: "32px" } }, skeletonList(4)));

        const hw = sortedHomework();
        const overdue = hw.filter((x) => daysUntil(x.dueto) < 0).length;
        const dueSoon = hw.filter((x) => {
            const n = daysUntil(x.dueto);
            return n >= 0 && n <= 1;
        }).length;
        const exams = upcomingExams();
        const next = exams[0];
        const nextDays = next ? daysUntil(next.date) : null;

        const isNew = !store.get("subjects").length || (!hw.length && !store.get("exams").length);

        const upNext = hw.slice(0, 6);

        mount(
            body,
            h(
                "div",
                { class: "stats" },
                stat({
                    label: "Due soon",
                    iconName: "clock",
                    value: dueSoon,
                    sub: overdue ? `${overdue} overdue` : "today & tomorrow",
                    to: "/homework",
                }),
                stat({
                    label: "Open homework",
                    iconName: "homework",
                    value: hw.length,
                    sub: hw.length ? "keep going!" : "all clear",
                    to: "/homework",
                }),
                stat({
                    label: "Next exam",
                    iconName: "exam",
                    value: next ? (nextDays === 0 ? "Today" : `${nextDays}d`) : "—",
                    sub: next ? next.name : "nothing scheduled",
                    to: "/exams",
                }),
                stat({
                    label: "Subjects",
                    iconName: "subjects",
                    value: store.get("subjects").length,
                    sub: "this school year",
                    to: "/subjects",
                }),
            ),
            isNew && onboarding(),
            h(
                "section",
                { class: "section" },
                h("div", { class: "section-head" }, h("h2", null, icon("calendar", { size: 15 }), "Next 7 days")),
                weekStrip(),
            ),
            h(
                "section",
                { class: "section" },
                h(
                    "div",
                    { class: "section-head" },
                    h("h2", null, icon("homework", { size: 15 }), "Up next"),
                    h("a", { class: "link", href: "#/homework" }, hw.length > upNext.length ? `View all ${hw.length}` : "View all"),
                ),
                upNext.length
                    ? hwList
                    : emptyState({
                          iconName: "check",
                          title: "Nothing due",
                          text: "You're all caught up. Enjoy it!",
                          action: store.get("subjects").length
                              ? button("Add homework", { iconName: "plus", onClick: () => openHomeworkForm() })
                              : null,
                      }),
            ),
            exams.length > 0 &&
                h(
                    "section",
                    { class: "section" },
                    h(
                        "div",
                        { class: "section-head" },
                        h("h2", null, icon("exam", { size: 15 }), "Upcoming exams"),
                        h("a", { class: "link", href: "#/exams" }, "View all"),
                    ),
                    examGrid,
                ),
        );

        if (upNext.length) keyedList(hwList, upNext, (x) => `hw-${x.id}`, (x) => homeworkRow(x));
        else hwList.__keys = null;
        if (exams.length) keyedList(examGrid, exams.slice(0, 3), (e) => `exam-${e.id}`, examCard);
    };

    render();
    return store.subscribe(["subjects", "homework", "exams"], render);
}

export default {
    id: "home",
    path: "/",
    label: "Home",
    icon: "home",
    load: null,
    count: () => null,
    mount: mountView,
    commands: [],
};
