import { api } from "../core/api.js";
import { auth } from "../core/auth.js";
import { storage } from "../core/storage.js";
import { store, isTempId } from "../core/store.js";
import { navigate } from "../core/router.js";
import { h, keyedList, animateOut, mount } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { openModal, confirmDialog } from "../ui/modal.js";
import { toast } from "../ui/toast.js";
import { pageHeader, emptyState, button, field, subjectSelect, subjectById, subjectPill, subjectColor, chipsInput } from "../ui/components.js";
import { daysUntil, formatLong, relativeDay } from "../util/date.js";
import { renderMarkdown, renderInline, loadKatex, hasMath } from "../util/markdown.js";
import { openExamForm } from "./exams.js";
import { openSubjectForm } from "./subjects.js";
import { worksheetPicker } from "./worksheets.js";

/* The AI endpoints only generate — nothing is stored on the server — so
   summaries and quizzes are kept on this device, per account. */

const MAX_SAVED = 30;
const MB = 1024 * 1024;
const MAX_FILES = 5;
const MAX_FILE_BYTES = 20 * MB;
const MAX_WORKSHEETS = 10;
const MAX_TOTAL_BYTES = 50 * MB; // attached PDFs + picked worksheets, as on the server
const MAX_TEXT = 30000;
const DEFAULT_QUESTIONS = 10;

const key = () => `study.${auth.user?.id ?? "anon"}`;
const read = () => ({ summaries: [], quizzes: [], ...storage.get(key(), {}) });
const write = (data) => storage.set(key(), data);
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function saveEntry(kind, entry) {
    const data = read();
    data[kind] = [entry, ...data[kind]].slice(0, MAX_SAVED);
    write(data);
    return entry;
}

function updateEntry(kind, id, patch) {
    const data = read();
    data[kind] = data[kind].map((e) => (e.id === id ? { ...e, ...patch } : e));
    write(data);
}

function removeEntry(kind, id) {
    const data = read();
    data[kind] = data[kind].filter((e) => e.id !== id);
    write(data);
}

function findEntry(kind, id) {
    return read()[kind].find((e) => e.id === id);
}

const shuffle = (list) => {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
};

/* ---------- Shared form pieces ---------- */

/** "Attach PDFs" control. Keeps the chosen files; `getFiles()` returns them. */
function fileAttach() {
    let files = [];
    const list = h("div", { class: "chips attach-list" });
    const input = h("input", {
        type: "file",
        accept: "application/pdf,.pdf",
        multiple: true,
        hidden: true,
        onChange: () => {
            for (const file of input.files) {
                if (files.length >= MAX_FILES) {
                    toast.error(`You can attach up to ${MAX_FILES} PDFs.`);
                    break;
                }
                if (file.type && file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
                    toast.error(`${file.name} isn't a PDF.`);
                    continue;
                }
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
                    icon("worksheet", { size: 12 }),
                    file.name,
                    h(
                        "button",
                        {
                            type: "button",
                            "aria-label": `Remove ${file.name}`,
                            onClick: () => {
                                files.splice(i, 1);
                                sync();
                            },
                        },
                        icon("x"),
                    ),
                ),
            ),
        );
        list.hidden = !files.length;
    };

    const wrap = h(
        "div",
        { class: "attach" },
        button("Attach PDFs", { iconName: "paperclip", onClick: () => input.click() }),
        input,
        list,
    );
    sync();
    wrap.getFiles = () => [...files];
    return wrap;
}

function setBusy(form, busy, label) {
    const submit = form.querySelector("button[type=submit]");
    if (!submit) return;
    form.dataset.busy = busy ? "1" : "";
    if (busy) {
        submit.dataset.label = submit.textContent;
        submit.disabled = true;
        mount(submit, h("span", { class: "spinner" }), label);
    } else {
        submit.disabled = false;
        mount(submit, submit.dataset.label || "Generate");
    }
}

/** Picked worksheets + attached PDFs, checked against the server's total limit. */
function material(files, picker) {
    const uploads = files.getFiles();
    const worksheets = picker.getSelected();
    const total = uploads.reduce((n, f) => n + f.size, 0) + worksheets.reduce((n, w) => n + (w.size || 0), 0);
    if (total > MAX_TOTAL_BYTES) throw new Error("The PDFs are too large together — keep them under 50 MB in total.");
    return { files: uploads, worksheetIds: worksheets.map((w) => w.id) };
}

const spaced = (...children) => h("div", { style: { marginTop: "16px" } }, ...children);

const materialFields = (picker, files) => [
    spaced(field("Worksheets", picker, `Optional — pick up to ${MAX_WORKSHEETS} PDFs from your collection.`)),
    spaced(field("Other PDFs", files, `Optional — up to ${MAX_FILES} more PDFs from your device, 20 MB each.`)),
];

const aiHint = () => h("p", { class: "hint ai-hint" }, icon("sparkles", { size: 13 }), "Uses one of your daily AI actions. This can take up to a minute.");

/**
 * Runs a generation from inside a modal. If the user closes the modal while
 * waiting, the result still arrives and is announced with a toast.
 */
function generateFromModal({ form, busyLabel, run, onDone, what }) {
    // Enter in a field submits again while waiting — ignore, keep the modal open.
    if (form.dataset.busy === "1") return false;
    setBusy(form, true, busyLabel);
    const modalClosed = () => !form.isConnected || form.closest(".modal-backdrop")?.classList.contains("closing");

    return run().then(
        (entry) => {
            if (modalClosed()) {
                toast.success(`Your ${what} is ready`, { action: { label: "Open", onClick: () => onDone(entry) }, duration: 8000 });
            } else {
                onDone(entry);
            }
        },
        (err) => {
            setBusy(form, false);
            if (modalClosed()) toast.error(`Couldn't generate ${what}: ${err.message}`);
            throw err;
        },
    );
}

/* ---------- Summary form ---------- */

const usableExams = () => {
    const exams = store.get("exams").filter((e) => !isTempId(e.id));
    const upcoming = exams.filter((e) => daysUntil(e.date) >= 0).sort((a, b) => daysUntil(a.date) - daysUntil(b.date));
    const past = exams.filter((e) => daysUntil(e.date) < 0).sort((a, b) => daysUntil(b.date) - daysUntil(a.date));
    return [...upcoming, ...past];
};

/**
 * Two kinds of summary: for one of your exams, or "free" — just a title,
 * your own text and the topics, no exam or subject needed.
 */
export function openSummaryForm({ mode, examId, topics: presetTopics, notes: presetNotes, title, text, worksheetIds } = {}) {
    const exams = usableExams();
    let kind = mode === "free" || !exams.length || (mode !== "exam" && examId == null && (title || text)) ? "free" : "exam";

    const selected = exams.find((e) => e.id === examId) || exams[0];
    const examSelect = h(
        "select",
        { class: "select", name: "examId" },
        exams.map((e) =>
            h("option", { value: e.id, selected: e.id === selected?.id }, `${e.name} — ${subjectById(e.subject)?.name || "Unknown subject"}`),
        ),
    );

    const titleInput = h("input", { class: "input", name: "title", maxlength: 120, placeholder: "e.g. Black holes", value: title || "", autocomplete: "off" });
    const textInput = h("textarea", {
        class: "textarea study-text",
        name: "text",
        rows: 7,
        maxlength: MAX_TEXT,
        placeholder: "Paste your notes, a textbook passage, an article…",
    });
    textInput.value = text || "";

    let examTopics = chipsInput({ values: kind === "exam" ? presetTopics || selected?.topics || [] : selected?.topics || [] });
    const freeTopics = chipsInput({ values: kind === "free" ? presetTopics || [] : [] });
    const examTopicsSlot = h("div", null, examTopics);

    const picker = worksheetPicker({ max: MAX_WORKSHEETS, selected: worksheetIds || [], preferredSubjectId: kind === "exam" ? selected?.subject?.id : null });

    examSelect.addEventListener("change", () => {
        const exam = exams.find((e) => e.id === Number(examSelect.value));
        examTopics = chipsInput({ values: exam?.topics || [] });
        mount(examTopicsSlot, examTopics);
        picker.setPreferredSubject(exam?.subject?.id);
    });

    const notes = chipsInput({ name: "notes", values: presetNotes || [], placeholder: "e.g. Explain with examples" });
    const files = fileAttach();

    const examFields = h(
        "div",
        { class: "summary-mode" },
        field("Exam", examSelect),
        spaced(field("Topics", examTopicsSlot, "Filled in from the exam. Add or remove topics to focus the summary.")),
    );
    const freeFields = h(
        "div",
        { class: "summary-mode" },
        field("Title", titleInput, "Optional — defaults to the first topics."),
        spaced(field("Topics", freeTopics, "What should the summary cover? Press Enter after each topic.")),
        spaced(field("Your text", textInput, `Optional — the summary is based on it. Up to ${MAX_TEXT.toLocaleString()} characters.`)),
    );

    const tabs = h(
        "div",
        { class: "segmented summary-tabs", role: "tablist", "aria-label": "Summary type" },
        [
            ["exam", "For an exam"],
            ["free", "Free text"],
        ].map(([id, label]) =>
            h(
                "button",
                {
                    type: "button",
                    role: "tab",
                    dataset: { mode: id },
                    onClick: () => setKind(id),
                },
                label,
            ),
        ),
    );

    function setKind(next) {
        if (next === "exam" && !exams.length) {
            toast.info("You don't have any exams yet.", { action: { label: "New exam", onClick: () => openExamForm() } });
            next = "free";
        }
        kind = next;
        tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.mode === kind)));
        examFields.hidden = kind !== "exam";
        freeFields.hidden = kind !== "free";
        const exam = exams.find((e) => e.id === Number(examSelect.value));
        picker.setPreferredSubject(kind === "exam" ? exam?.subject?.id : null);
    }
    setKind(kind);

    openModal({
        title: "New AI summary",
        submitLabel: "Generate summary",
        body: [tabs, examFields, freeFields, spaced(field("Instructions", notes, "Optional — anything the AI should keep in mind.")), ...materialFields(picker, files), aiHint()],
        onSubmit: (form) => {
            const n = notes.getValues();
            const attached = material(files, picker);

            if (kind === "free") {
                const t = freeTopics.getValues();
                if (!t.length) throw new Error("Add at least one topic to summarise.");
                const title = titleInput.value.trim();
                const body = textInput.value.trim();

                return generateFromModal({
                    form,
                    what: "summary",
                    busyLabel: "Generating…",
                    run: async () => {
                        const data = await api.ai.summary({ title, text: body, topics: t, notes: n, ...attached });
                        return saveEntry("summaries", {
                            id: newId(),
                            kind: "free",
                            createdAt: new Date().toISOString(),
                            title: data.title || title || t.slice(0, 3).join(", "),
                            exam: null,
                            subject: null,
                            text: body,
                            topics: data.provided_information || t,
                            notes: data.additional_data || n,
                            files: data.additional_files || [],
                            worksheetIds: attached.worksheetIds,
                            model: data.model,
                            summary: data.summary || "",
                        });
                    },
                    onDone: (entry) => navigate(`/study?summary=${entry.id}`),
                });
            }

            const exam = exams.find((e) => e.id === Number(examSelect.value));
            if (!exam) throw new Error("Pick an exam.");
            const t = examTopics.getValues();
            if (!t.length) throw new Error("Add at least one topic to summarise.");

            return generateFromModal({
                form,
                what: "summary",
                busyLabel: "Generating…",
                run: async () => {
                    const data = await api.ai.examSummary({ examId: exam.id, topics: t, notes: n, ...attached });
                    return saveEntry("summaries", {
                        id: newId(),
                        kind: "exam",
                        createdAt: new Date().toISOString(),
                        exam: { id: data.exam?.id ?? exam.id, name: data.exam?.name ?? exam.name, date: data.exam?.date ?? exam.date },
                        subject: data.subject || subjectById(exam.subject) || null,
                        topics: data.provided_information || t,
                        notes: data.additional_data || n,
                        files: data.additional_files || [],
                        worksheetIds: attached.worksheetIds,
                        model: data.model,
                        summary: data.summary || "",
                    });
                },
                onDone: (entry) => navigate(`/study?summary=${entry.id}`),
            });
        },
    });
}

/* ---------- Quiz form ---------- */

export function openQuizForm({ subjectId, topics: presetTopics, notes: presetNotes, questions, worksheetIds } = {}) {
    if (!store.get("subjects").some((s) => !isTempId(s.id))) {
        toast.info("Create a subject first — quizzes belong to a subject.", {
            action: { label: "New subject", onClick: () => openSubjectForm() },
        });
        return;
    }

    const subject = subjectSelect({ value: subjectId });
    const topics = chipsInput({ values: presetTopics || [] });
    const notes = chipsInput({ name: "notes", values: presetNotes || [], placeholder: "e.g. Beginner level" });
    const count = h("input", {
        class: "input",
        type: "number",
        name: "questions",
        min: 1,
        max: 25,
        step: 1,
        value: questions || DEFAULT_QUESTIONS,
    });
    const files = fileAttach();
    const picker = worksheetPicker({ max: MAX_WORKSHEETS, selected: worksheetIds || [], preferredSubjectId: subjectId ?? null });
    subject.addEventListener("change", () => picker.setPreferredSubject(Number(subject.value) || null));

    openModal({
        title: "New practice quiz",
        submitLabel: "Generate quiz",
        body: [
            h("div", { class: "field-row" }, field("Subject", subject), field("Questions", count)),
            h("div", { style: { marginTop: "16px" } }, field("Topics", topics, "What should the quiz test? Press Enter after each topic.")),
            spaced(field("Instructions", notes, "Optional — difficulty, style, focus…")),
            ...materialFields(picker, files),
            aiHint(),
        ],
        onSubmit: (form) => {
            const sid = Number(subject.value);
            if (!sid) throw new Error("Pick a subject.");
            const t = topics.getValues();
            if (!t.length) throw new Error("Add at least one topic.");
            const q = Number(count.value);
            if (!Number.isInteger(q) || q < 1 || q > 25) {
                count.setAttribute("aria-invalid", "true");
                throw new Error("Choose between 1 and 25 questions.");
            }
            const n = notes.getValues();
            const attached = material(files, picker);

            return generateFromModal({
                form,
                what: "quiz",
                busyLabel: "Generating…",
                run: async () => {
                    const data = await api.ai.quiz({ subjectId: sid, topics: t, notes: n, questions: q, ...attached });
                    if (!data?.questions?.length) throw new Error("The AI didn't return any questions.");
                    return saveEntry("quizzes", {
                        id: newId(),
                        createdAt: new Date().toISOString(),
                        subject: data.subject || subjectById(sid) || null,
                        topics: data.provided_information || t,
                        notes: data.additional_data || n,
                        files: data.additional_files || [],
                        worksheetIds: attached.worksheetIds,
                        model: data.model,
                        questions: data.questions,
                        attempts: [],
                    });
                },
                onDone: (entry) => navigate(`/study?quiz=${entry.id}`),
            });
        },
    });
}

/* ---------- Shared view pieces ---------- */

function backLink(tab) {
    return h(
        "a",
        { class: "back-link", href: tab === "quizzes" ? "#/study?tab=quizzes" : "#/study" },
        icon("arrowLeft", { size: 14 }),
        tab === "quizzes" ? "All quizzes" : "All summaries",
    );
}

function metaLine(entry) {
    return h(
        "div",
        { class: "study-meta" },
        entry.subject && subjectPill(entry.subject),
        h("span", null, `Created ${relativeDay(entry.createdAt).toLowerCase()}`),
        entry.model && h("span", { class: "badge" }, icon("sparkles", { size: 11 }), entry.model),
    );
}

function detailsBlock(entry) {
    const rows = [
        entry.topics?.length && ["Topics", entry.topics],
        entry.notes?.length && ["Instructions", entry.notes],
        entry.files?.length && ["Material", entry.files],
    ].filter(Boolean);
    if (!rows.length) return null;
    return h(
        "dl",
        { class: "study-details" },
        rows.map(([label, values]) => [h("dt", null, label), h("dd", null, values.map((v) => h("span", { class: "badge" }, v)))]),
    );
}

/** Re-renders `fn` once KaTeX is available, if the content needs it. */
function withMath(texts, fn) {
    fn();
    if (!window.katex && texts.some(hasMath)) loadKatex().then((k) => k && fn());
}

async function deleteEntry(kind, entry, { el, after } = {}) {
    const label = kind === "quizzes" ? "quiz" : "summary";
    const ok = await confirmDialog({
        title: `Delete this ${label}?`,
        message: "It's only stored on this device, so it can't be recovered.",
        confirmLabel: "Delete",
    });
    if (!ok) return;
    if (el) await animateOut(el);
    removeEntry(kind, entry.id);
    toast.success(`Deleted ${label}`);
    after?.();
}

/* ---------- Summary detail ---------- */

const summaryTitle = (entry) => entry.exam?.name || entry.title || "Summary";

function mountSummary(root, entry) {
    const prose = h("article", { class: "card prose" });
    withMath([entry.summary], () => (prose.innerHTML = renderMarkdown(entry.summary)));

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(entry.summary);
            toast.success("Copied to clipboard");
        } catch {
            toast.error("Couldn't copy — your browser blocked it.");
        }
    };

    root.append(
        backLink("summaries"),
        pageHeader({
            title: summaryTitle(entry),
            description: entry.exam ? (entry.exam.date ? `Exam summary · ${formatLong(entry.exam.date)}` : "Exam summary") : "Summary",
            iconName: "sparkles",
            actions: [
                button("Copy", { iconName: "copy", onClick: copy }),
                button("Regenerate", {
                    iconName: "refresh",
                    onClick: () =>
                        entry.exam
                            ? openSummaryForm({ mode: "exam", examId: entry.exam.id, topics: entry.topics, notes: entry.notes, worksheetIds: entry.worksheetIds })
                            : openSummaryForm({
                                  mode: "free",
                                  title: entry.title,
                                  text: entry.text,
                                  topics: entry.topics,
                                  notes: entry.notes,
                                  worksheetIds: entry.worksheetIds,
                              }),
                }),
                h(
                    "button",
                    {
                        class: "icon-btn danger",
                        "aria-label": "Delete summary",
                        title: "Delete summary",
                        onClick: () => deleteEntry("summaries", entry, { after: () => navigate("/study") }),
                    },
                    icon("trash"),
                ),
            ],
        }),
        metaLine(entry),
        detailsBlock(entry),
        prose,
    );
}

/* ---------- Quiz player ---------- */

function mountQuiz(root, entry) {
    const stage = h("div", { class: "quiz-stage" });
    const questions = entry.questions || [];
    const letters = ["A", "B", "C", "D", "E", "F"];
    let round;

    const best = () => (entry.attempts || []).reduce((m, a) => Math.max(m, a.score), 0);

    const start = () => {
        round = {
            index: 0,
            answers: [],
            order: questions.map((q) => shuffle([q.answer, ...(q.additional_wrong_answers || [])])),
        };
        renderQuestion();
    };

    const choose = (option) => {
        if (round.answers[round.index] !== undefined) return;
        round.answers[round.index] = option;
        renderQuestion();
    };

    const next = () => {
        if (round.answers[round.index] === undefined) return;
        if (round.index < questions.length - 1) {
            round.index++;
            renderQuestion();
        } else {
            finish();
        }
    };

    const onKey = (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (!round || !stage.isConnected || e.target.closest?.("input, textarea, select") || document.querySelector(".modal-backdrop")) return;
        if (round.index >= questions.length) return;
        const options = round.order[round.index];
        const n = /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : letters.indexOf(e.key.toUpperCase());
        if (n >= 0 && n < options.length && round.answers[round.index] === undefined) {
            e.preventDefault();
            choose(options[n]);
        } else if (e.key === "Enter" && round.answers[round.index] !== undefined) {
            e.preventDefault();
            next();
        }
    };
    document.addEventListener("keydown", onKey);

    function renderQuestion() {
        const q = questions[round.index];
        const options = round.order[round.index];
        const picked = round.answers[round.index];
        const answered = picked !== undefined;
        const correct = picked === q.answer;
        const isLast = round.index === questions.length - 1;

        const content = () =>
            mount(
                stage,
                h(
                    "div",
                    { class: "card quiz-card", style: { "--c": subjectColor(entry.subject) } },
                    h(
                        "div",
                        { class: "quiz-progress" },
                        h("span", null, `Question ${round.index + 1} of ${questions.length}`),
                        h("span", null, `${round.answers.filter((a, i) => a === questions[i].answer).length} correct`),
                    ),
                    h("div", { class: "progress" }, h("span", { style: { width: `${((round.index + (answered ? 1 : 0)) / questions.length) * 100}%` } })),
                    h("h2", { class: "quiz-question", html: renderInline(q.question) }),
                    h(
                        "div",
                        { class: "quiz-options", role: "group", "aria-label": "Answers" },
                        options.map((option, i) =>
                            h(
                                "button",
                                {
                                    type: "button",
                                    class: [
                                        "quiz-option",
                                        answered && option === q.answer && "correct",
                                        answered && option === picked && !correct && "wrong",
                                        answered && option !== q.answer && option !== picked && "faded",
                                    ],
                                    disabled: answered,
                                    onClick: () => choose(option),
                                },
                                h("span", { class: "quiz-letter" }, letters[i]),
                                h("span", { class: "quiz-option-text", html: renderInline(option) }),
                                answered && option === q.answer && icon("check", { size: 16 }),
                                answered && option === picked && !correct && icon("x", { size: 16 }),
                            ),
                        ),
                    ),
                    h(
                        "div",
                        { class: "quiz-foot" },
                        answered
                            ? h(
                                  "span",
                                  { class: ["quiz-feedback", correct ? "correct" : "wrong"] },
                                  icon(correct ? "check" : "alert", { size: 15 }),
                                  correct ? "Correct — nice!" : "Not quite. The right answer is highlighted.",
                              )
                            : h("span", { class: "hint" }, "Pick an answer — or press 1–4."),
                        h("span", { class: "spacer" }),
                        answered && button(isLast ? "See results" : "Next question", { variant: "primary", iconName: isLast ? "trophy" : "arrowRight", onClick: next }),
                    ),
                ),
            );

        withMath([q.question, ...options], content);
        stage.querySelector(".quiz-foot .btn-primary")?.focus({ preventScroll: true });
    }

    function finish() {
        const score = round.answers.filter((a, i) => a === questions[i].answer).length;
        const total = questions.length;
        const previousBest = best();
        entry.attempts = [...(entry.attempts || []), { score, total, at: new Date().toISOString() }];
        updateEntry("quizzes", entry.id, { attempts: entry.attempts });
        round.index = questions.length;

        const pct = Math.round((score / total) * 100);
        const message =
            pct === 100 ? "Perfect score — you've nailed it!" : pct >= 80 ? "Great work, you're well prepared." : pct >= 50 ? "Good effort — review the misses and try again." : "Keep going — another round will help it stick.";
        const tone = pct >= 80 ? "success" : pct >= 50 ? "warning" : "danger";

        const review = () =>
            h(
                "div",
                { class: "list quiz-review" },
                questions.map((q, i) => {
                    const ok = round.answers[i] === q.answer;
                    return h(
                        "div",
                        { class: "row" },
                        h("span", { class: ["quiz-mark", ok ? "correct" : "wrong"] }, icon(ok ? "check" : "x", { size: 14 })),
                        h(
                            "div",
                            { class: "row-main" },
                            h("span", { class: "row-title", html: renderInline(q.question) }),
                            h(
                                "span",
                                { class: "row-meta" },
                                ok
                                    ? h("span", { html: `Your answer: ${renderInline(q.answer)}` })
                                    : h("span", { html: `Your answer: ${renderInline(round.answers[i])} · Correct: <strong>${renderInline(q.answer)}</strong>` }),
                            ),
                        ),
                    );
                }),
            );

        const content = () =>
            mount(
                stage,
                h(
                    "div",
                    { class: "card quiz-card quiz-result", style: { "--c": subjectColor(entry.subject) } },
                    h("div", { class: "quiz-score" }, h("strong", null, `${score}`), h("span", null, `/ ${total}`)),
                    h("span", { class: `badge ${tone}` }, `${pct}%`),
                    h("p", null, message),
                    score > previousBest && entry.attempts.length > 1 && h("p", { class: "hint" }, icon("trophy", { size: 13 }), " New personal best!"),
                    h(
                        "div",
                        { class: "quiz-result-actions" },
                        button("Try again", { variant: "primary", iconName: "refresh", onClick: start }),
                        button("New quiz on these topics", {
                            iconName: "sparkles",
                            onClick: () =>
                                openQuizForm({ subjectId: entry.subject?.id, topics: entry.topics, notes: entry.notes, questions: total, worksheetIds: entry.worksheetIds }),
                        }),
                    ),
                ),
                h("section", { class: "section" }, h("div", { class: "section-head" }, h("h2", null, "Review")), review()),
            );

        withMath(questions.flatMap((q) => [q.question, q.answer, ...(q.additional_wrong_answers || [])]), content);
    }

    root.append(
        backLink("quizzes"),
        pageHeader({
            title: entry.subject?.name ? `${entry.subject.name} quiz` : "Practice quiz",
            description: `${questions.length} question${questions.length === 1 ? "" : "s"}${entry.attempts?.length ? ` · Best ${best()}/${questions.length}` : ""}`,
            iconName: "quiz",
            actions: h(
                "button",
                {
                    class: "icon-btn danger",
                    "aria-label": "Delete quiz",
                    title: "Delete quiz",
                    onClick: () => deleteEntry("quizzes", entry, { after: () => navigate("/study?tab=quizzes") }),
                },
                icon("trash"),
            ),
        }),
        metaLine(entry),
        detailsBlock(entry),
        stage,
    );

    if (questions.length) start();
    else mount(stage, emptyState({ iconName: "quiz", title: "This quiz has no questions", text: "Generate a new one to start practising." }));

    return () => document.removeEventListener("keydown", onKey);
}

/* ---------- List view ---------- */

function summaryRow(entry, rerender) {
    return h(
        "div",
        { class: "row study-row", tabindex: "0", onClick: () => navigate(`/study?summary=${entry.id}`), onKeydown: (e) => e.key === "Enter" && navigate(`/study?summary=${entry.id}`) },
        h("span", { class: "file-icon", style: { "--c": subjectColor(entry.subject) } }, icon("sparkles")),
        h(
            "div",
            { class: "row-main" },
            h("span", { class: "row-title" }, summaryTitle(entry)),
            h("span", { class: "row-meta" }, [entry.subject?.name, (entry.topics || []).join(", "), relativeDay(entry.createdAt)].filter(Boolean).join(" · ")),
        ),
        h(
            "div",
            { class: "row-actions" },
            h(
                "button",
                {
                    class: "icon-btn danger",
                    "aria-label": "Delete summary",
                    title: "Delete",
                    onClick: (e) => {
                        e.stopPropagation();
                        deleteEntry("summaries", entry, { el: e.currentTarget.closest(".row"), after: rerender });
                    },
                },
                icon("trash"),
            ),
        ),
    );
}

function quizRow(entry, rerender) {
    const total = entry.questions?.length || 0;
    const attempts = entry.attempts || [];
    const best = attempts.reduce((m, a) => Math.max(m, a.score), 0);
    return h(
        "div",
        { class: "row study-row", tabindex: "0", onClick: () => navigate(`/study?quiz=${entry.id}`), onKeydown: (e) => e.key === "Enter" && navigate(`/study?quiz=${entry.id}`) },
        h("span", { class: "file-icon", style: { "--c": subjectColor(entry.subject) } }, icon("quiz")),
        h(
            "div",
            { class: "row-main" },
            h("span", { class: "row-title" }, (entry.topics || []).join(", ") || "Practice quiz"),
            h("span", { class: "row-meta" }, [entry.subject?.name, `${total} questions`, relativeDay(entry.createdAt)].filter(Boolean).join(" · ")),
        ),
        attempts.length
            ? h("span", { class: `badge ${best === total ? "success" : "accent"}` }, `Best ${best}/${total}`)
            : h("span", { class: "badge" }, "Not started"),
        h(
            "div",
            { class: "row-actions" },
            h(
                "button",
                {
                    class: "icon-btn danger",
                    "aria-label": "Delete quiz",
                    title: "Delete",
                    onClick: (e) => {
                        e.stopPropagation();
                        deleteEntry("quizzes", entry, { el: e.currentTarget.closest(".row"), after: rerender });
                    },
                },
                icon("trash"),
            ),
        ),
    );
}

function mountList(root, params) {
    let tab = params.tab === "quizzes" ? "quizzes" : "summaries";
    const list = h("div", { class: "list" });
    const body = h("div");

    const tabs = h(
        "div",
        { class: "segmented", role: "tablist" },
        [
            ["summaries", "Summaries"],
            ["quizzes", "Quizzes"],
        ].map(([id, label]) =>
            h(
                "button",
                {
                    role: "tab",
                    "aria-selected": String(id === tab),
                    onClick: (e) => {
                        tab = id;
                        tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", String(b === e.currentTarget)));
                        history.replaceState(null, "", tab === "quizzes" ? "#/study?tab=quizzes" : "#/study");
                        list.__keys = null;
                        render();
                    },
                },
                label,
            ),
        ),
    );

    root.append(
        pageHeader({
            title: "Study",
            description: "Turn your notes and exam topics into AI summaries and practice quizzes.",
            iconName: "sparkles",
            actions: [
                button("New summary", { iconName: "sparkles", onClick: () => openSummaryForm() }),
                button("New quiz", { variant: "primary", iconName: "plus", onClick: () => openQuizForm() }),
            ],
        }),
        h("div", { class: "toolbar" }, tabs),
        body,
    );

    function render() {
        const data = read();
        const items = data[tab];

        if (!items.length) {
            list.__keys = null;
            return mount(
                body,
                tab === "summaries"
                    ? emptyState({
                          iconName: "sparkles",
                          title: "No summaries yet",
                          text: "Pick an exam, or just paste your own text and topics — the AI writes a focused study summary for you.",
                          action: button("Create a summary", { variant: "primary", iconName: "sparkles", onClick: () => openSummaryForm() }),
                      })
                    : emptyState({
                          iconName: "quiz",
                          title: "No quizzes yet",
                          text: "Test yourself with multiple-choice questions on any subject and topic.",
                          action: button("Create a quiz", { variant: "primary", iconName: "plus", onClick: () => openQuizForm() }),
                      }),
            );
        }

        if (!list.isConnected) mount(body, list, h("p", { class: "hint study-note" }, icon("info", { size: 13 }), "Summaries and quizzes are saved on this device."));
        keyedList(list, items, (e) => `${tab}-${e.id}`, (e) => (tab === "summaries" ? summaryRow(e, render) : quizRow(e, render)));
    }

    render();
    // Subject names/colours come from the store.
    return store.subscribe(["subjects", "exams"], render);
}

/* ---------- Router entry ---------- */

function mountView(root, params = {}) {
    if (params.summary) {
        const entry = findEntry("summaries", params.summary);
        if (entry) return mountSummary(root, entry);
        toast.error("That summary doesn't exist anymore.");
        history.replaceState(null, "", "#/study");
    } else if (params.quiz) {
        const entry = findEntry("quizzes", params.quiz);
        if (entry) return mountQuiz(root, entry);
        toast.error("That quiz doesn't exist anymore.");
        history.replaceState(null, "", "#/study?tab=quizzes");
        return mountList(root, { tab: "quizzes" });
    }
    return mountList(root, params);
}

export default {
    id: "study",
    path: "/study",
    label: "Study",
    icon: "sparkles",
    count: () => null,
    mount: mountView,
    commands: [
        { label: "New AI summary", icon: "sparkles", run: () => openSummaryForm(), keywords: "ai summary exam study" },
        { label: "New practice quiz", icon: "quiz", run: () => openQuizForm(), keywords: "ai quiz test practice" },
    ],
};
