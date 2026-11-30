import { api, clearSession } from "./api.js";

const colors = [
    "#879b87",
    "#9b9b91",
    "#b39b78",
    "#7f929d",
    "#ae8176",
    "#5f6661"
];

const state = {
    page: "overview",
    subjects: [],
    homework: [],
    exams: []
};

export async function renderDashboard(app) {
    const username = localStorage.getItem("studly_user") || "Student";

    app.innerHTML = `
        <main class="dashboard">
            <aside class="sidebar">
                <div class="brand">
                    <div class="brand-mark">S</div>
                    <span>studly</span>
                </div>

                <nav class="nav">
                    <button data-page="overview" class="active">
                        <span>⌂</span>
                        <span>Overview</span>
                    </button>

                    <button data-page="subjects">
                        <span>◈</span>
                        <span>Subjects</span>
                    </button>

                    <button data-page="homework">
                        <span>✓</span>
                        <span>Homework</span>
                    </button>

                    <button data-page="exams">
                        <span>▣</span>
                        <span>Exams</span>
                    </button>
                </nav>

                <div class="sidebar-footer">
                    <div class="profile">
                        <div class="avatar">${getInitials(username)}</div>

                        <div class="profile-copy">
                            <strong>${escapeHtml(username)}</strong>
                            <span>Student account</span>
                        </div>
                    </div>

                    <button class="logout" id="logout">
                        ↪ &nbsp; Log out
                    </button>
                </div>
            </aside>

            <section class="main" id="dashboard-content">
                <div class="loading">Loading your study space...</div>
            </section>
        </main>
    `;

    document.querySelectorAll("[data-page]").forEach((button) => {
        button.addEventListener("click", () => {
            state.page = button.dataset.page;
            updateNavigation();
            renderPage();
        });
    });

    document.querySelector("#logout").addEventListener("click", () => {
        clearSession();
        window.dispatchEvent(new Event("studly:logged-out"));
    });

    await loadData();
    renderPage();
}

async function loadData() {
    const [subjects, homework, exams] = await Promise.all([
        api.getSubjects(),
        api.getHomework(),
        api.getExams()
    ]);

    state.subjects = Array.isArray(subjects) ? subjects : [];
    state.homework = Array.isArray(homework) ? homework : [];
    state.exams = Array.isArray(exams) ? exams : [];
}

function renderPage() {
    const content = document.querySelector("#dashboard-content");

    if (!content) {
        return;
    }

    if (state.page === "subjects") {
        renderSubjectsPage(content);
        return;
    }

    if (state.page === "homework") {
        renderHomeworkPage(content);
        return;
    }

    if (state.page === "exams") {
        renderExamsPage(content);
        return;
    }

    renderOverview(content);
}

function renderOverview(content) {
    const username = localStorage.getItem("studly_user") || "Student";

    content.innerHTML = `
        ${renderHeader(
        "Your overview",
        `Good morning, ${escapeHtml(username)}.`,
        "Let’s make today a productive one."
    )}

        <section class="stats">
            ${statCard("Active subjects", state.subjects.length, "Your current classes")}
            ${statCard("Homework tasks", state.homework.length, "Keep it moving")}
            ${statCard("Upcoming exams", state.exams.length, "Prepare early")}
            ${statCard("Completion rate", "—", "Track your progress")}
        </section>

        <section class="content-grid">
            <article class="panel">
                <div class="panel-header">
                    <h2>Your subjects</h2>
                    <button class="text-button" id="overview-add-subject">
                        + Add subject
                    </button>
                </div>

                ${renderSubjectCards()}
            </article>

            <article class="panel">
                <div class="panel-header">
                    <h2>Upcoming homework</h2>
                    <button class="text-button" id="overview-add-homework">
                        + Add task
                    </button>
                </div>

                ${renderHomeworkList(5)}
            </article>
        </section>
    `;

    document
        .querySelector("#overview-add-subject")
        .addEventListener("click", openSubjectModal);

    document
        .querySelector("#overview-add-homework")
        .addEventListener("click", openHomeworkModal);

    bindItemActions();
}

function renderSubjectsPage(content) {
    content.innerHTML = `
        ${renderHeader(
        "Subjects",
        "Your subjects.",
        "Keep your classes organised in one place."
    )}

        <article class="panel">
            <div class="panel-header">
                <h2>All subjects</h2>
                <button class="text-button" id="add-subject">
                    + Add subject
                </button>
            </div>

            ${renderSubjectCards(true)}
        </article>
    `;

    document
        .querySelector("#add-subject")
        .addEventListener("click", openSubjectModal);

    bindItemActions();
}

function renderHomeworkPage(content) {
    content.innerHTML = `
        ${renderHeader(
        "Homework",
        "Your homework.",
        "Stay ahead of every due date."
    )}

        <article class="panel">
            <div class="panel-header">
                <h2>All homework</h2>
                <button class="text-button" id="add-homework">
                    + Add task
                </button>
            </div>

            ${renderHomeworkList()}
        </article>
    `;

    document
        .querySelector("#add-homework")
        .addEventListener("click", openHomeworkModal);

    bindItemActions();
}

function renderExamsPage(content) {
    content.innerHTML = `
        ${renderHeader(
        "Exams",
        "Upcoming exams.",
        "Give yourself enough time to prepare."
    )}

        <article class="panel">
            <div class="panel-header">
                <h2>Exam schedule</h2>
                <button class="text-button" id="add-exam">
                    + Add exam
                </button>
            </div>

            ${renderExamList()}
        </article>
    `;

    document
        .querySelector("#add-exam")
        .addEventListener("click", openExamModal);

    bindItemActions();
}

function renderHeader(eyebrow, title, subtitle) {
    const date = new Intl.DateTimeFormat("en", {
        weekday: "long",
        month: "long",
        day: "numeric"
    }).format(new Date());

    return `
        <header class="topbar">
            <div>
                <p class="eyebrow">${eyebrow}</p>
                <h1>${title}</h1>
                <p>${subtitle}</p>
            </div>

            <div class="date">${date}</div>
        </header>
    `;
}

function statCard(label, value, note) {
    return `
        <article class="stat-card">
            <span class="stat-label">${label}</span>
            <strong class="stat-value">${value}</strong>
            <span class="stat-note">${note}</span>
        </article>
    `;
}

function renderSubjectCards(showActions = false) {
    if (!state.subjects.length) {
        return `<div class="empty">No subjects yet. Add your first subject.</div>`;
    }

    return `
        <div class="subjects">
            ${state.subjects.map((subject) => `
                <article class="subject-card" style="background:${safeColor(subject.color)}18">
                    <div
                        class="subject-icon"
                        style="background:${safeColor(subject.color)}"
                    >
                        ${escapeHtml(String(subject.name || "?").charAt(0).toUpperCase())}
                    </div>

                    <h3>${escapeHtml(subject.name)}</h3>
                    <p>${countHomework(subject.id)} homework tasks</p>

                    ${
        showActions
            ? `
                                <div class="item-actions">
                                    <button
                                        class="icon-button"
                                        data-edit-subject="${subject.id}"
                                    >
                                        Edit
                                    </button>

                                    <button
                                        class="icon-button"
                                        data-remove-subject="${subject.id}"
                                    >
                                        Remove
                                    </button>
                                </div>
                            `
            : ""
    }
                </article>
            `).join("")}
        </div>
    `;
}

function renderHomeworkList(limit = Infinity) {
    const items = state.homework.slice(0, limit);

    if (!items.length) {
        return `<div class="empty">No homework tasks yet.</div>`;
    }

    return `
        <div class="homework-list">
            ${items.map((task) => {
        const date = normalizeDate(task.dueto || task.date);
        const status = getDueStatus(date);
        const subject = findSubject(task.subject);

        return `
                    <article class="list-item">
                        <div class="item-copy">
                            <strong>
                                ${escapeHtml(subject?.name || "Homework task")}
                            </strong>

                            <span>
                                ${escapeHtml(subject?.name || "Unknown subject")}
                            </span>
                        </div>

                        <span class="due due-${status}">
                            ${formatDueDate(date)}
                        </span>

                        <div class="item-actions">
                            <button
                                class="icon-button"
                                data-remove-homework="${task.id}"
                            >
                                Remove
                            </button>
                        </div>
                    </article>
                `;
    }).join("")}
        </div>
    `;
}

function renderExamList() {
    if (!state.exams.length) {
        return `<div class="empty">No exams scheduled yet.</div>`;
    }

    return `
        <div class="exam-list">
            ${state.exams.map((exam) => `
                <article class="list-item">
                    <div class="item-copy">
                        <strong>${escapeHtml(exam.name || "Exam")}</strong>
                        <span>${escapeHtml(findSubject(exam.subjectId)?.name || "Unknown subject")}</span>
                    </div>

                    <span class="due due-upcoming">
                        ${formatDueDate(normalizeDate(exam.date))}
                    </span>

                    <div class="item-actions">
                        <button
                            class="icon-button"
                            data-remove-exam="${exam.id}"
                        >
                            Remove
                        </button>
                    </div>
                </article>
            `).join("")}
        </div>
    `;
}

function openSubjectModal() {
    openModal(`
        <h2>Add a subject</h2>

        <form id="modal-form">
            <div class="field">
                <label for="subject-name">Subject name</label>
                <input id="subject-name" name="name" required placeholder="Computer Science">
            </div>

            <div class="field">
                <label for="subject-color">Subject color</label>
                <select id="subject-color" name="color" required>
                    ${colors.map((color) => `
                        <option value="${color}">${color}</option>
                    `).join("")}
                </select>
            </div>

            ${modalActions("Add subject")}
        </form>
    `, async (values, close) => {
        await api.createSubject({
            name: values.name,
            color: values.color
        });

        close();
        await refresh();
    });
}

function openHomeworkModal() {
    if (!state.subjects.length) {
        showToast("Create a subject before adding homework.");
        return;
    }

    openModal(`
        <h2>Add homework</h2>

        <form id="modal-form">
            <div class="field">
                <label for="homework-subject">Subject</label>
                <select id="homework-subject" name="subjectId" required>
                    ${state.subjects.map((subject) => `
                        <option value="${subject.id}">
                            ${escapeHtml(subject.name)}
                        </option>
                    `).join("")}
                </select>
            </div>

            <div class="field">
                <label for="homework-date">Due date</label>
                <input id="homework-date" name="date" type="date" required>
            </div>

            ${modalActions("Add homework")}
        </form>
    `, async (values, close) => {
        await api.createHomework({
            subjectId: Number(values.subjectId),
            date: values.date
        });

        close();
        await refresh();
    });
}

function openExamModal() {
    if (!state.subjects.length) {
        showToast("Create a subject before adding an exam.");
        return;
    }

    openModal(`
        <h2>Add an exam</h2>

        <form id="modal-form">
            <div class="field">
                <label for="exam-name">Exam name</label>
                <input id="exam-name" name="name" required placeholder="Physics midterm">
            </div>

            <div class="field">
                <label for="exam-subject">Subject</label>
                <select id="exam-subject" name="subjectId" required>
                    ${state.subjects.map((subject) => `
                        <option value="${subject.id}">
                            ${escapeHtml(subject.name)}
                        </option>
                    `).join("")}
                </select>
            </div>

            <div class="field">
                <label for="exam-date">Exam date</label>
                <input id="exam-date" name="date" type="date" required>
            </div>

            ${modalActions("Add exam")}
        </form>
    `, async (values, close) => {
        await api.createExam({
            name: values.name,
            subjectId: Number(values.subjectId),
            date: values.date
        });

        close();
        await refresh();
    });
}

function modalActions(label) {
    return `
        <div class="modal-actions">
            <button type="button" class="secondary-button" id="close-modal">
                Cancel
            </button>

            <button type="submit" class="primary-button">
                ${label}
            </button>
        </div>
    `;
}

function openModal(content, submitHandler) {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";

    backdrop.innerHTML = `
        <section class="modal">
            ${content}
        </section>
    `;

    document.body.appendChild(backdrop);

    const close = () => backdrop.remove();

    backdrop.querySelector("#close-modal").addEventListener("click", close);

    backdrop.querySelector("#modal-form").addEventListener("submit", async (event) => {
        event.preventDefault();

        const submitButton = event.currentTarget.querySelector("button[type=submit]");
        const values = Object.fromEntries(new FormData(event.currentTarget).entries());

        submitButton.disabled = true;

        try {
            await submitHandler(values, close);
        } catch (error) {
            showToast(error.message);
            submitButton.disabled = false;
        }
    });
}

function bindItemActions() {
    document.querySelectorAll("[data-remove-subject]").forEach((button) => {
        button.addEventListener("click", async () => {
            if (!confirm("Remove this subject?")) {
                return;
            }

            try {
                await api.removeSubject(Number(button.dataset.removeSubject));
                await refresh();
            } catch (error) {
                showToast(error.message);
            }
        });
    });

    document.querySelectorAll("[data-remove-homework]").forEach((button) => {
        button.addEventListener("click", async () => {
            if (!confirm("Remove this homework task?")) {
                return;
            }

            try {
                await api.removeHomework(Number(button.dataset.removeHomework));
                await refresh();
            } catch (error) {
                showToast(error.message);
            }
        });
    });

    document.querySelectorAll("[data-remove-exam]").forEach((button) => {
        button.addEventListener("click", async () => {
            if (!confirm("Remove this exam?")) {
                return;
            }

            try {
                await api.removeExam(Number(button.dataset.removeExam));
                await refresh();
            } catch (error) {
                showToast(error.message);
            }
        });
    });
}

async function refresh() {
    await loadData();
    renderPage();
}

function updateNavigation() {
    document.querySelectorAll("[data-page]").forEach((button) => {
        button.classList.toggle(
            "active",
            button.dataset.page === state.page
        );
    });
}

function findSubject(id) {
    return state.subjects.find((subject) =>
        String(subject.id) === String(id)
    );
}

function countHomework(subjectId) {
    return state.homework.filter((task) =>
        String(task.subject) === String(subjectId)
    ).length;
}

function normalizeDate(value) {
    if (!value) {
        return "";
    }

    return String(value).slice(0, 10);
}

function getToday() {
    const date = new Date();

    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
    ].join("-");
}

function getDueStatus(date) {
    if (!date) {
        return "upcoming";
    }

    if (date < getToday()) {
        return "overdue";
    }

    if (date === getToday()) {
        return "today";
    }

    return "upcoming";
}

function formatDueDate(value) {
    if (!value) {
        return "No date";
    }

    const date = new Date(`${value}T00:00:00`);

    return new Intl.DateTimeFormat("en", {
        month: "short",
        day: "numeric"
    }).format(date);
}

function getInitials(name) {
    return name
        .split(/\s+/)
        .map((part) => part.charAt(0))
        .join("")
        .slice(0, 2)
        .toUpperCase();
}

function safeColor(color) {
    return /^#[0-9a-f]{6}$/i.test(color || "")
        ? color
        : "#879b87";
}

function escapeHtml(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

function showToast(message) {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;

    document.body.appendChild(toast);

    setTimeout(() => toast.remove(), 3500);
}