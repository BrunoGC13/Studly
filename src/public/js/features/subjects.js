import { api } from "../core/api.js";
import { store, loadCollection, optimisticCreate, optimisticUpdate, optimisticRemove, isTempId } from "../core/store.js";
import { navigate } from "../core/router.js";
import { h, keyedList, animateOut, mount } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { openModal, confirmDialog } from "../ui/modal.js";
import { toast } from "../ui/toast.js";
import { pageHeader, emptyState, button, field, colorPicker, SUBJECT_COLORS, initials, skeletonList } from "../ui/components.js";
import { daysUntil } from "../util/date.js";

/* ---------- Data ---------- */

export function loadSubjects() {
    // The subjects service maps "no subjects" to a 500 (its catch block
    // re-wraps the 404), so a fresh account would otherwise show an error.
    return loadCollection("subjects", api.subjects.list, { emptyOn: [404, 500] });
}

export function createSubject({ name, color }) {
    return optimisticCreate("subjects", { name, color }, () => api.subjects.create({ name, color }), {
        errorPrefix: "Couldn't create subject",
    });
}

export function updateSubject(id, { name, color }) {
    return optimisticUpdate("subjects", id, { name, color }, () => api.subjects.update({ id, name, color }), {
        errorPrefix: "Couldn't update subject",
    });
}

export async function deleteSubject(subject) {
    const hw = store.get("homework").filter((x) => x.subject?.id === subject.id).length;
    const ex = store.get("exams").filter((x) => x.subject?.id === subject.id).length;
    const linked = hw + ex;

    const ok = await confirmDialog({
        title: `Delete "${subject.name}"?`,
        message: linked
            ? `This subject still has ${hw} homework and ${ex} exam${ex === 1 ? "" : "s"} attached. Remove those first if the server refuses.`
            : "This can't be undone.",
    });
    if (!ok) return;

    const el = document.querySelector(`[data-key="subject-${subject.id}"]`);
    await animateOut(el);
    try {
        await optimisticRemove("subjects", subject.id, () => api.subjects.remove(subject.id), {
            errorPrefix: "Couldn't delete subject",
        });
        // The database moves the subject's worksheets to "No subject".
        store.set(
            "worksheets",
            store.get("worksheets").map((w) => (w.subject?.id === subject.id ? { ...w, subject: null } : w)),
        );
        toast.success(`Deleted ${subject.name}`);
    } catch {
        /* rolled back + toast shown */
    }
}

/* ---------- Forms ---------- */

export function openSubjectForm(subject) {
    const isEdit = Boolean(subject);
    const nameInput = h("input", {
        class: "input",
        name: "name",
        placeholder: "e.g. Mathematics",
        value: subject?.name || "",
        autofocus: true,
        maxlength: 60,
        autocomplete: "off",
    });
    const used = new Set(store.get("subjects").map((s) => s.color?.toLowerCase()));
    const suggested = SUBJECT_COLORS.find((c) => !used.has(c.toLowerCase())) || SUBJECT_COLORS[0];

    openModal({
        title: isEdit ? "Edit subject" : "New subject",
        submitLabel: isEdit ? "Save changes" : "Create subject",
        body: [field("Name", nameInput), field("Colour", colorPicker({ value: subject?.color || suggested }))],
        onSubmit: (form) => {
            const data = Object.fromEntries(new FormData(form));
            const name = data.name.trim();
            if (!name) {
                nameInput.setAttribute("aria-invalid", "true");
                throw new Error("Give your subject a name.");
            }
            const dupe = store.get("subjects").find((s) => s.name.toLowerCase() === name.toLowerCase() && s.id !== subject?.id);
            if (dupe) throw new Error("You already have a subject with that name.");

            if (isEdit) updateSubject(subject.id, { name, color: data.color }).catch(() => {});
            else createSubject({ name, color: data.color }).catch(() => {});
        },
    });
}

/* ---------- View ---------- */

function subjectCard(s) {
    const hw = store.get("homework").filter((x) => x.subject?.id === s.id && !x.done).length;
    const upcoming = store.get("exams").filter((x) => x.subject?.id === s.id && daysUntil(x.date) >= 0).length;
    const pending = isTempId(s.id);

    return h(
        "article",
        {
            class: ["card interactive subject-card", pending && "is-pending"],
            style: { "--c": s.color, cursor: pending ? "default" : "pointer" },
            tabindex: pending ? null : "0",
            onClick: (e) => {
                if (pending || e.target.closest("button")) return;
                navigate(`/homework?subject=${s.id}`);
            },
            onKeydown: (e) => {
                if (e.key === "Enter" && e.target === e.currentTarget) navigate(`/homework?subject=${s.id}`);
            },
        },
        h(
            "div",
            { class: "subject-top" },
            h("div", { class: "subject-badge" }, initials(s.name)),
            h(
                "div",
                { class: "card-actions" },
                h("button", { class: "icon-btn", "aria-label": "Edit subject", onClick: () => openSubjectForm(s) }, icon("edit")),
                h("button", { class: "icon-btn danger", "aria-label": "Delete subject", onClick: () => deleteSubject(s) }, icon("trash")),
            ),
        ),
        h("h3", null, s.name),
        h(
            "div",
            { class: "subject-stats" },
            h("span", null, h("b", null, hw), " open homework"),
            h("span", null, h("b", null, upcoming), upcoming === 1 ? " exam" : " exams"),
        ),
    );
}

function mountView(root) {
    const grid = h("div", { class: "subject-grid" });
    const body = h("div");

    root.append(
        pageHeader({
            title: "Subjects",
            description: "Everything else in Studly is organised by subject.",
            iconName: "subjects",
            actions: button("New subject", { variant: "primary", iconName: "plus", onClick: () => openSubjectForm() }),
        }),
        body,
    );

    const render = () => {
        if (store.status("subjects") === "loading") return mount(body, skeletonList(3));
        const subjects = [...store.get("subjects")].sort((a, b) => a.name.localeCompare(b.name));

        if (!subjects.length) {
            grid.__keys = null;
            return mount(
                body,
                emptyState({
                    iconName: "subjects",
                    title: "No subjects yet",
                    text: "Add the subjects you take this year — like Maths, Biology or History. Each one gets its own colour.",
                    action: button("Add your first subject", { variant: "primary", iconName: "plus", onClick: () => openSubjectForm() }),
                }),
            );
        }

        if (!grid.isConnected) mount(body, grid);
        keyedList(grid, subjects, (s) => `subject-${s.id}`, subjectCard);
        grid.append(
            h("button", { class: "add-card", onClick: () => openSubjectForm() }, icon("plus"), "New subject"),
        );
    };

    render();
    return store.subscribe(["subjects", "homework", "exams"], render);
}

export default {
    id: "subjects",
    path: "/subjects",
    label: "Subjects",
    icon: "subjects",
    load: loadSubjects,
    count: () => store.get("subjects").length || null,
    mount: mountView,
    commands: [{ label: "New subject", icon: "plus", run: () => openSubjectForm() }],
};
