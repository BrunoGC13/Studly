import { api } from "../core/api.js";
import { h, mount, debounce } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { openModal, confirmDialog } from "../ui/modal.js";
import { toast } from "../ui/toast.js";
import { button, field, emptyState } from "../ui/components.js";
import { renderMarkdown, renderInline, loadKatex, hasMath } from "../util/markdown.js";

/*
 * Changing saved summaries and quizzes, and chatting with the AI about them.
 * study.js wires these into the summary page and the quiz page.
 *
 * AI changes are never saved straight away: the student sees a preview
 * (with the changed lines) or picks the questions to keep first.
 */

const MAX_CONTENT = 100000;
const MAX_QUESTIONS = 50;
const MAX_WRONG = 10;

function withMath(texts, fn) {
    fn();
    if (!window.katex && texts.some(hasMath)) loadKatex().then((k) => k && fn());
}

function markdown(src, className = "prose") {
    const el = h("div", { class: className });
    withMath([src], () => (el.innerHTML = renderMarkdown(src)));
    return el;
}

function setSubmit(form, { label, busy }) {
    const submit = form.querySelector("button[type=submit]");
    if (!submit) return;
    if (label) submit.textContent = label;
    submit.disabled = Boolean(busy);
    form.dataset.busy = busy ? "1" : "";
}

/* ---------- Line diff (for "what did the AI change?") ---------- */

/** Line-level LCS diff; null when the texts are too long to compare quickly. */
export function lineDiff(before, after) {
    const a = before.split("\n");
    const b = after.split("\n");
    const n = a.length;
    const m = b.length;
    if (n * m > 2_000_000) return null;

    const width = m + 1;
    const lcs = new Uint16Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            lcs[i * width + j] = a[i] === b[j] ? lcs[(i + 1) * width + j + 1] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
        }
    }

    const out = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
        if (a[i] === b[j]) {
            out.push({ type: "same", text: a[i] });
            i++;
            j++;
        } else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) out.push({ type: "del", text: a[i++] });
        else out.push({ type: "add", text: b[j++] });
    }
    while (i < n) out.push({ type: "del", text: a[i++] });
    while (j < m) out.push({ type: "add", text: b[j++] });
    return out;
}

/** Changed lines with a little context; long unchanged stretches fold away. */
function diffBlock(before, after) {
    const diff = lineDiff(before, after);
    if (!diff) return h("p", { class: "hint" }, "The texts are too long to compare line by line.");
    const added = diff.filter((d) => d.type === "add").length;
    const removed = diff.filter((d) => d.type === "del").length;
    if (!added && !removed) return h("p", { class: "hint" }, "Nothing changed.");

    const CONTEXT = 2;
    const keep = diff.map((d, i) => d.type !== "same" || diff.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some((x) => x.type !== "same"));
    const lines = [];
    for (let i = 0; i < diff.length; i++) {
        if (keep[i]) {
            const d = diff[i];
            lines.push(h("span", { class: ["gh-diff-line", d.type === "add" && "add", d.type === "del" && "del"] }, h("span", { class: "gh-diff-sign" }, d.type === "add" ? "+" : d.type === "del" ? "-" : " "), d.text, "\n"));
        } else {
            let j = i;
            while (j < diff.length && !keep[j]) j++;
            lines.push(h("span", { class: "gh-diff-line hunk" }, `⋯ ${j - i} unchanged line${j - i === 1 ? "" : "s"}\n`));
            i = j - 1;
        }
    }
    return h(
        "div",
        { class: "study-diff" },
        h("div", { class: "study-diff-stats" }, h("span", { class: "gh-add" }, `+${added}`), h("span", { class: "gh-del" }, `−${removed}`), h("span", { class: "muted" }, "lines")),
        h("pre", { class: "gh-diff study-diff-pre" }, h("code", null, lines)),
    );
}

/* ---------- Summary: add your own text ---------- */

/**
 * Adds the student's own text to a summary (end or start), optionally under
 * a heading. `onSaved` gets the saved summary from the server.
 */
export function openAddText(entry, onSaved) {
    const heading = h("input", { class: "input", maxlength: 120, placeholder: "e.g. My notes (optional)", autocomplete: "off" });
    const text = h("textarea", { class: "textarea study-editor", rows: 10, autofocus: true, placeholder: "Write your own notes, examples, mnemonics… Markdown and $math$ work." });
    const where = h("div", { class: "segmented", role: "radiogroup", "aria-label": "Where" });
    let position = "end";
    const setWhere = (value) => {
        position = value;
        where.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.value === value)));
    };
    [["end", "At the end"], ["start", "At the start"]].forEach(([value, label]) => where.append(h("button", { type: "button", dataset: { value }, onClick: () => setWhere(value) }, label)));
    setWhere("end");

    const preview = h("div", { class: "study-addtext-preview", hidden: true });
    const showPreview = debounce(() => {
        const block = compose();
        preview.hidden = !block;
        if (block) mount(preview, h("span", { class: "label" }, "Preview"), markdown(block, "prose study-mini-prose"));
    }, 300);
    text.addEventListener("input", showPreview);
    heading.addEventListener("input", showPreview);

    function compose() {
        const body = text.value.trim();
        if (!body) return "";
        const title = heading.value.trim();
        return title ? `## ${title}\n\n${body}` : body;
    }

    openModal({
        title: "Add your own text",
        className: "modal-wide",
        submitLabel: "Add to summary",
        body: [
            h("div", { class: "field-row" }, field("Heading", heading, "Shown as a section title."), field("Where", where)),
            h("div", { style: { marginTop: "16px" } }, field("Your text", text)),
            preview,
        ],
        onSubmit: async (form) => {
            const block = compose();
            if (!block) throw new Error("Write something first.");
            const current = entry.summary || "";
            const content = position === "end" ? `${current.trimEnd()}\n\n${block}` : `${block}\n\n${current.trimStart()}`;
            if (content.length > MAX_CONTENT) throw new Error("The summary would get too long (100,000 characters max).");
            setSubmit(form, { label: "Saving…", busy: true });
            try {
                onSaved(await api.summaries.update({ summaryId: entry.id, content }));
                toast.success("Added your text");
            } catch (err) {
                setSubmit(form, { label: "Add to summary", busy: false });
                throw err;
            }
        },
    });
}

/* ---------- Summary: change with AI ---------- */

const REVISE_IDEAS = [
    "Make it shorter and more to the point",
    "Explain it in simpler language",
    "Add a concrete example to each section",
    "Add a list of key terms with definitions at the end",
    "Add 5 self-check questions at the end",
    "Turn long paragraphs into bullet points",
];

/** Ask → preview (rendered or changed lines) → apply / try again / discard. */
export function openReviseSummary(entry, onSaved) {
    const instruction = h("textarea", { class: "textarea", rows: 4, maxlength: 2000, autofocus: true, placeholder: "What should change? e.g. “Explain section 2 with an everyday example”" });
    const ideas = h(
        "div",
        { class: "study-ideas" },
        REVISE_IDEAS.map((idea) => h("button", { type: "button", class: "chip study-idea", onClick: () => ((instruction.value = idea), instruction.focus()) }, idea)),
    );
    const askView = h(
        "div",
        null,
        field("Your request", instruction),
        h("div", { style: { marginTop: "10px" } }, ideas),
        h("p", { class: "hint ai-hint", style: { marginTop: "14px" } }, icon("sparkles", { size: 13 }), "Uses one of your daily AI actions. You'll see the result before anything is saved."),
    );

    const previewBox = h("div");
    let result = null;
    let stage = "ask";
    let tab = "result";

    const body = h("div", null, askView);

    function showPreview() {
        const tabs = h(
            "div",
            { class: "segmented", role: "tablist" },
            [["result", "New version"], ["changes", "Changes"]].map(([id, label]) =>
                h("button", { type: "button", role: "tab", "aria-selected": String(tab === id), onClick: () => ((tab = id), showPreview()) }, label),
            ),
        );
        mount(
            previewBox,
            h("div", { class: "study-revise-head" }, tabs, h("span", { class: "muted study-revise-request" }, `“${instruction.value.trim()}”`)),
            h("div", { class: "study-revise-body" }, tab === "result" ? markdown(result.content, "prose study-mini-prose") : diffBlock(entry.summary || "", result.content)),
        );
        mount(body, previewBox);
    }

    const handle = openModal({
        title: "Change with AI",
        className: "modal-wide study-revise-modal",
        submitLabel: "Make the change",
        body,
        footerStart: h("span", { class: "study-revise-footer" }),
        onSubmit: async (form) => {
            if (form.dataset.busy === "1") return false;
            if (stage === "ask") {
                const request = instruction.value.trim();
                if (!request) throw new Error("Describe the change you want.");
                setSubmit(form, { label: "Changing… (up to a minute)", busy: true });
                try {
                    result = await api.summaries.revise(entry.id, request);
                } catch (err) {
                    setSubmit(form, { label: "Make the change", busy: false });
                    throw err;
                }
                stage = "preview";
                tab = "changes";
                showPreview();
                setSubmit(form, { label: "Apply change", busy: false });
                mount(
                    form.querySelector(".study-revise-footer"),
                    button("Try something else", {
                        size: "sm",
                        iconName: "arrowLeft",
                        onClick: () => {
                            stage = "ask";
                            mount(body, askView);
                            mount(form.querySelector(".study-revise-footer"));
                            setSubmit(form, { label: "Make the change", busy: false });
                            instruction.focus();
                        },
                    }),
                );
                return false;
            }

            setSubmit(form, { label: "Saving…", busy: true });
            try {
                onSaved(await api.summaries.update({ summaryId: entry.id, content: result.content }));
                toast.success("Summary updated");
            } catch (err) {
                setSubmit(form, { label: "Apply change", busy: false });
                throw err;
            }
        },
    });
    return handle;
}

/* ---------- Quiz: question editor ---------- */

const blankQuestion = () => ({ question: "", answer: "", additional_wrong_answers: ["", "", ""] });

/** Problems with a question, or null when it can be saved. */
function questionProblem(q) {
    if (!q.question.trim()) return "The question is empty.";
    if (!q.answer.trim()) return "The correct answer is missing.";
    const wrong = q.additional_wrong_answers.map((w) => w.trim()).filter(Boolean);
    if (!wrong.length) return "Add at least one wrong answer.";
    if (wrong.some((w) => w.toLowerCase() === q.answer.trim().toLowerCase())) return "A wrong answer is the same as the correct one.";
    if (new Set(wrong.map((w) => w.toLowerCase())).size !== wrong.length) return "Two wrong answers are the same.";
    return null;
}

const cleanQuestion = (q) => ({
    question: q.question.trim(),
    answer: q.answer.trim(),
    additional_wrong_answers: q.additional_wrong_answers.map((w) => w.trim()).filter(Boolean),
});

/**
 * Full-page question editor. `onSave(questions)` must save and resolve;
 * `onCancel()` leaves the editor.
 */
export function mountQuizEditor(root, entry, { onSave, onCancel }) {
    let questions = (entry.questions || []).map((q) => ({ ...q, additional_wrong_answers: [...(q.additional_wrong_answers || [])] }));
    let dirty = false;
    let fresh = new Set(); // indexes added this session (highlighted)
    const list = h("div", { class: "qe-list" });
    const status = h("span", { class: "qe-status" });
    const count = h("span", { class: "muted" });
    const saveBtn = button("Save questions", { variant: "primary", iconName: "check", onClick: () => save() });

    const markDirty = () => {
        dirty = true;
        status.textContent = "Unsaved changes";
        status.classList.add("dirty");
    };

    const preview = (text) => {
        const el = h("div", { class: "qe-preview" });
        withMath([text], () => (el.innerHTML = renderInline(text)));
        return el;
    };

    function input(value, { placeholder, rows, onInput, className, label }) {
        const el = rows
            ? h("textarea", { class: ["textarea", className], rows, placeholder, "aria-label": label })
            : h("input", { class: ["input", className], placeholder, "aria-label": label });
        el.value = value;
        el.addEventListener("input", () => {
            onInput(el.value);
            markDirty();
        });
        return el;
    }

    function card(q, index) {
        const problemBox = h("p", { class: "qe-problem" });
        const check = () => {
            const problem = questionProblem(q);
            problemBox.textContent = problem || "";
            problemBox.hidden = !problem;
        };

        const wrongList = h("div", { class: "qe-wrong-list" });
        const renderWrong = () =>
            mount(
                wrongList,
                q.additional_wrong_answers.map((w, wi) =>
                    h(
                        "div",
                        { class: "qe-answer wrong" },
                        h("span", { class: "qe-answer-mark" }, icon("x", { size: 13 })),
                        input(w, { placeholder: `Wrong answer ${wi + 1}`, label: `Wrong answer ${wi + 1}`, onInput: (v) => ((q.additional_wrong_answers[wi] = v), check()) }),
                        q.additional_wrong_answers.length > 1 &&
                            h("button", { type: "button", class: "icon-btn", title: "Remove this answer", "aria-label": "Remove wrong answer", onClick: () => (q.additional_wrong_answers.splice(wi, 1), markDirty(), renderWrong(), check()) }, icon("x", { size: 13 })),
                    ),
                ),
                q.additional_wrong_answers.length < MAX_WRONG &&
                    h("button", { type: "button", class: "link qe-add-wrong", onClick: () => (q.additional_wrong_answers.push(""), markDirty(), renderWrong(), wrongList.querySelector(".qe-answer:last-of-type input")?.focus()) }, "+ Add a wrong answer"),
            );
        renderWrong();

        const questionInput = input(q.question, { placeholder: "Question — Markdown and $math$ work", rows: 2, label: `Question ${index + 1}`, className: "qe-question", onInput: (v) => ((q.question = v), check(), updatePreview()) });
        const previewSlot = h("div");
        const updatePreview = debounce(() => mount(previewSlot, hasMath(q.question) || /[*`_]/.test(q.question) ? preview(q.question) : null), 300);
        updatePreview();

        const move = (step) => {
            const to = index + step;
            if (to < 0 || to >= questions.length) return;
            [questions[index], questions[to]] = [questions[to], questions[index]];
            fresh = new Set([...fresh].map((i) => (i === index ? to : i === to ? index : i)));
            markDirty();
            render();
            list.children[to]?.querySelector("textarea")?.focus();
        };

        const el = h(
            "div",
            { class: ["card qe-card", fresh.has(index) && "is-new"] },
            h(
                "div",
                { class: "qe-card-head" },
                h("span", { class: "qe-number" }, index + 1),
                fresh.has(index) && h("span", { class: "badge accent" }, icon("sparkles", { size: 11 }), "New"),
                h("span", { class: "spacer" }),
                h("button", { type: "button", class: "icon-btn", title: "Move up", "aria-label": "Move up", disabled: index === 0, onClick: () => move(-1) }, icon("arrowUp", { size: 14 })),
                h("button", { type: "button", class: "icon-btn qe-down", title: "Move down", "aria-label": "Move down", disabled: index === questions.length - 1, onClick: () => move(1) }, icon("arrowUp", { size: 14 })),
                h(
                    "button",
                    {
                        type: "button",
                        class: "icon-btn danger",
                        title: "Delete question",
                        "aria-label": `Delete question ${index + 1}`,
                        onClick: () => {
                            questions.splice(index, 1);
                            fresh = new Set([...fresh].filter((i) => i !== index).map((i) => (i > index ? i - 1 : i)));
                            markDirty();
                            render();
                        },
                    },
                    icon("trash", { size: 14 }),
                ),
            ),
            questionInput,
            previewSlot,
            h(
                "div",
                { class: "qe-answer correct" },
                h("span", { class: "qe-answer-mark" }, icon("check", { size: 13 })),
                input(q.answer, { placeholder: "Correct answer", label: "Correct answer", onInput: (v) => ((q.answer = v), check()) }),
            ),
            wrongList,
            problemBox,
        );
        check();
        return el;
    }

    function render() {
        mount(list, questions.length ? questions.map(card) : emptyState({ iconName: "quiz", title: "No questions yet", text: "Add one yourself or let the AI suggest some." }));
        count.textContent = `${questions.length} / ${MAX_QUESTIONS} questions`;
        addBtn.disabled = aiBtn.disabled = questions.length >= MAX_QUESTIONS;
    }

    const add = () => {
        questions.push(blankQuestion());
        fresh.add(questions.length - 1);
        markDirty();
        render();
        list.lastElementChild?.querySelector("textarea")?.focus();
        list.lastElementChild?.scrollIntoView({ behavior: "smooth", block: "center" });
    };

    const addFromAI = () =>
        openMoreQuestions(entry, questions.map(cleanQuestion), MAX_QUESTIONS - questions.length, (picked) => {
            const start = questions.length;
            questions.push(...picked.map((q) => ({ ...q, additional_wrong_answers: [...q.additional_wrong_answers] })));
            picked.forEach((_, i) => fresh.add(start + i));
            markDirty();
            render();
            list.children[start]?.scrollIntoView({ behavior: "smooth", block: "start" });
            toast.success(`Added ${picked.length} question${picked.length === 1 ? "" : "s"} — save to keep them`);
        });

    const addBtn = button("Add question", { iconName: "plus", onClick: add });
    const aiBtn = button("Add with AI", { iconName: "sparkles", onClick: addFromAI });

    async function save() {
        if (!questions.length) return toast.error("A quiz needs at least one question.");
        const bad = questions.findIndex((q) => questionProblem(q));
        if (bad >= 0) {
            toast.error(`Question ${bad + 1}: ${questionProblem(questions[bad])}`);
            list.children[bad]?.scrollIntoView({ behavior: "smooth", block: "center" });
            return;
        }
        saveBtn.disabled = true;
        try {
            await onSave(questions.map(cleanQuestion));
            dirty = false;
        } catch (err) {
            toast.error(`Couldn't save: ${err.message}`);
        } finally {
            saveBtn.disabled = false;
        }
    }

    const cancel = async () => {
        if (dirty && !(await confirmDialog({ title: "Discard your changes?", message: "The questions you changed or added aren't saved yet.", confirmLabel: "Discard" }))) return;
        dirty = false;
        onCancel();
    };

    // Don't lose work by closing the tab.
    const beforeUnload = (e) => {
        if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", beforeUnload);

    root.append(
        h("a", { class: "back-link", href: "#", onClick: (e) => (e.preventDefault(), cancel()) }, icon("arrowLeft", { size: 14 }), "Back to the quiz"),
        h(
            "header",
            { class: "page-head" },
            h("div", null, h("div", { class: "page-icon" }, icon("edit")), h("h1", null, `Edit questions · ${entry.title}`), h("p", null, "Change, reorder or delete questions, write your own, or let the AI suggest more.")),
        ),
        h("div", { class: "qe-toolbar" }, addBtn, aiBtn, count, h("span", { class: "spacer" }), status, button("Cancel", { onClick: cancel }), saveBtn),
        list,
        h("div", { class: "qe-bottom" }, addBtn.cloneNode(true), h("span", { class: "spacer" }), saveBtn.cloneNode(true)),
    );
    // The bottom copies need their own listeners.
    const [bottomAdd, bottomSave] = root.querySelectorAll(".qe-bottom .btn");
    bottomAdd.addEventListener("click", add);
    bottomSave.addEventListener("click", save);

    render();
    return () => window.removeEventListener("beforeunload", beforeUnload);
}

/** Ask the AI for more questions, then pick which to add. */
export function openMoreQuestions(entry, existing, room, onAdd) {
    if (room <= 0) return toast.error(`A quiz can have up to ${MAX_QUESTIONS} questions.`);
    const countInput = h("input", { class: "input", type: "number", min: 1, max: Math.min(20, room), value: String(Math.min(5, room)) });
    const instruction = h("input", { class: "input", maxlength: 1000, placeholder: "Optional — e.g. harder questions, more about chapter 3, calculations", autocomplete: "off" });
    const body = h(
        "div",
        null,
        h("div", { class: "field-row" }, field("How many", countInput, `Up to ${Math.min(20, room)}.`), field("Focus", instruction)),
        h("p", { class: "hint ai-hint", style: { marginTop: "14px" } }, icon("sparkles", { size: 13 }), "Uses one of your daily AI actions. You choose which questions to keep."),
    );
    let suggestions = null;
    let boxes = [];

    openModal({
        title: "Add questions with AI",
        className: "modal-wide",
        submitLabel: "Suggest questions",
        body,
        onSubmit: async (form) => {
            if (form.dataset.busy === "1") return false;
            if (!suggestions) {
                const count = Math.max(1, Math.min(Number(countInput.value) || 5, 20, room));
                setSubmit(form, { label: "Thinking…", busy: true });
                try {
                    suggestions = (await api.quizzes.moreQuestions(entry.id, count, instruction.value.trim() || null)).questions;
                } catch (err) {
                    setSubmit(form, { label: "Suggest questions", busy: false });
                    throw err;
                }
                boxes = suggestions.map(() => h("input", { type: "checkbox", checked: true }));
                const items = suggestions.map((q, i) => {
                    const text = h("div", { class: "qe-suggest-text" });
                    withMath([q.question, q.answer], () => {
                        text.innerHTML = `<strong>${renderInline(q.question)}</strong><span class="qe-suggest-answer">✓ ${renderInline(q.answer)}</span><span class="qe-suggest-wrong">✗ ${q.additional_wrong_answers.map(renderInline).join(" · ")}</span>`;
                    });
                    return h("label", { class: "qe-suggest" }, boxes[i], text);
                });
                mount(body, h("p", { class: "hint", style: { marginBottom: "10px" } }, "Untick the ones you don't want. You can still edit them afterwards."), h("div", { class: "qe-suggest-list" }, items));
                setSubmit(form, { label: `Add ${suggestions.length} question${suggestions.length === 1 ? "" : "s"}`, busy: false });
                boxes.forEach((b) =>
                    b.addEventListener("change", () => {
                        const n = boxes.filter((x) => x.checked).length;
                        setSubmit(form, { label: n ? `Add ${n} question${n === 1 ? "" : "s"}` : "Choose at least one", busy: !n });
                        form.dataset.busy = "";
                    }),
                );
                return false;
            }
            const picked = suggestions.filter((_, i) => boxes[i].checked);
            if (!picked.length) throw new Error("Tick at least one question.");
            onAdd(picked);
        },
    });
}

/* ---------- Chat with the AI ---------- */

const SUGGESTIONS = {
    summary: ["Explain the main idea in simple words", "Give me a real-life example", "Quiz me with 3 questions", "What are the most important terms?"],
    quiz: ["Which topics should I review?", "Explain question 1 to me", "Give me a tip to remember the answers", "Make up a similar question for me"],
};

/**
 * Chat drawer about one saved summary or quiz. Returns { el, open(prefill) }.
 * `kind` is "summary" or "quiz".
 */
export function chatPanel(kind, entry) {
    const calls = kind === "quiz" ? api.quizzes : api.summaries;
    let messages = [];
    let usage = null;
    let loaded = false;
    let sending = false;

    const list = h("div", { class: "chat-messages", role: "log", "aria-live": "polite" });
    const input = h("textarea", { class: "textarea chat-input", rows: 1, maxlength: 4000, placeholder: "Ask anything about it…", "aria-label": "Your message" });
    const send = h("button", { type: "button", class: "btn btn-primary chat-send", "aria-label": "Send", title: "Send (Enter)" }, icon("arrowUp", { size: 16 }));
    const usageEl = h("span", { class: "chat-usage" });
    const clearBtn = h("button", { type: "button", class: "icon-btn", title: "Clear the chat", "aria-label": "Clear the chat", onClick: () => clear() }, icon("trash", { size: 14 }));

    const autoGrow = () => {
        input.style.height = "auto";
        input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
    };
    input.addEventListener("input", autoGrow);
    input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            submit();
        }
    });
    send.addEventListener("click", () => submit());

    function bubble(m, pending = false) {
        const content = m.role === "assistant" ? markdown(m.content, "prose chat-prose") : h("div", { class: "chat-user-text" }, m.content);
        return h(
            "div",
            { class: ["chat-msg", m.role, pending && "pending"] },
            m.role === "assistant" && h("span", { class: "chat-avatar" }, icon("sparkles", { size: 13 })),
            h(
                "div",
                { class: "chat-bubble" },
                content,
                m.role === "assistant" &&
                    !pending &&
                    h(
                        "button",
                        {
                            type: "button",
                            class: "chat-copy",
                            title: "Copy answer",
                            "aria-label": "Copy answer",
                            onClick: () => navigator.clipboard.writeText(m.content).then(() => toast.success("Copied"), () => toast.error("Couldn't copy")),
                        },
                        icon("copy", { size: 12 }),
                    ),
            ),
        );
    }

    function render(extra = []) {
        const empty = !messages.length && !extra.length;
        mount(
            list,
            empty
                ? h(
                      "div",
                      { class: "chat-empty" },
                      h("span", { class: "chat-empty-icon" }, icon("sparkles", { size: 18 })),
                      h("strong", null, `Ask about this ${kind}`),
                      h("p", null, "The AI knows the whole text and answers based on it."),
                      h("div", { class: "study-ideas" }, SUGGESTIONS[kind].map((s) => h("button", { type: "button", class: "chip study-idea", onClick: () => submit(s) }, s))),
                  )
                : [...messages.map((m) => bubble(m)), ...extra],
        );
        if (usage) {
            const left = Math.max(usage.limit - usage.used, 0);
            usageEl.textContent = `${left} of ${usage.limit} messages left today`;
            usageEl.classList.toggle("low", left <= 5);
        }
        clearBtn.hidden = !messages.length;
        list.scrollTop = list.scrollHeight;
    }

    async function load() {
        if (loaded) return;
        loaded = true;
        mount(list, h("div", { class: "chat-loading" }, h("span", { class: "chat-dots" }, h("i"), h("i"), h("i"))));
        try {
            ({ messages, usage } = await calls.chat(entry.id));
            render();
        } catch (err) {
            loaded = false;
            mount(list, h("p", { class: "hint chat-error" }, err.message));
        }
    }

    async function submit(text = input.value) {
        const message = text.trim();
        if (!message || sending) return;
        if (usage && usage.used >= usage.limit) return toast.error("You've used all your chat messages for today. They reset at midnight.");
        sending = true;
        send.disabled = true;
        input.value = "";
        autoGrow();
        const mine = { role: "user", content: message };
        render([bubble(mine), bubble({ role: "assistant", content: "" }, true)]);
        list.querySelector(".chat-msg.pending .chat-bubble").replaceChildren(h("span", { class: "chat-dots" }, h("i"), h("i"), h("i")));
        try {
            const result = await calls.chatSend(entry.id, message);
            messages = [...messages, ...result.messages];
            usage = result.usage;
            render();
        } catch (err) {
            toast.error(err.message);
            input.value = message; // give the question back
            autoGrow();
            render();
        } finally {
            sending = false;
            send.disabled = false;
            input.focus();
        }
    }

    async function clear() {
        if (!(await confirmDialog({ title: "Clear this chat?", message: "The conversation is deleted. Today's messages still count toward your daily limit.", confirmLabel: "Clear" }))) return;
        try {
            ({ messages, usage } = await calls.chatClear(entry.id));
            render();
        } catch (err) {
            toast.error(err.message);
        }
    }

    const panel = h(
        "aside",
        { class: "chat-panel", "aria-label": `Chat about this ${kind}`, hidden: true },
        h(
            "div",
            { class: "chat-head" },
            h("span", { class: "chat-head-icon" }, icon("sparkles", { size: 14 })),
            h("div", { class: "chat-head-text" }, h("strong", null, "Ask the AI"), usageEl),
            clearBtn,
            h("button", { type: "button", class: "icon-btn", title: "Close", "aria-label": "Close chat", onClick: () => close() }, icon("x")),
        ),
        list,
        h("div", { class: "chat-compose" }, input, send),
        h("p", { class: "chat-note" }, "AI answers can be wrong — check important facts."),
    );

    const fab = h("button", { type: "button", class: "chat-fab", onClick: () => open() }, icon("sparkles", { size: 16 }), "Ask AI");

    function open(prefill) {
        panel.hidden = false;
        fab.hidden = true;
        load();
        if (prefill) {
            input.value = prefill;
            autoGrow();
        }
        requestAnimationFrame(() => input.focus());
    }
    function close() {
        panel.hidden = true;
        fab.hidden = false;
    }
    const onKey = (e) => {
        if (e.key === "Escape" && !panel.hidden && !document.querySelector(".modal-backdrop") && panel.contains(document.activeElement)) close();
    };
    document.addEventListener("keydown", onKey);

    return { el: h("div", { class: "chat-root" }, panel, fab), open, dispose: () => document.removeEventListener("keydown", onKey) };
}
