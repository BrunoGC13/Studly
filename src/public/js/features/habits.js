import { api } from "../core/api.js";
import { auth } from "../core/auth.js";
import { storage } from "../core/storage.js";
import { store, optimisticCreate, optimisticUpdate, optimisticRemove, isTempId } from "../core/store.js";
import { h, keyedList, animateOut, mount } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { openModal } from "../ui/modal.js";
import { toast } from "../ui/toast.js";
import { pageHeader, emptyState, button, field, skeletonList } from "../ui/components.js";
import { daysUntil, relativeDay, today } from "../util/date.js";

/* Habits API: create / edit / remove / get-by-id. There is no list
   endpoint, so habit IDs are remembered locally and fetched on demand.
   habit.controller is not mounted in v1handler yet — we probe once and show
   a notice instead of failing requests when it's missing. */

const key = () => `habits.${auth.user?.id ?? "anon"}`;
let availability = null; // null = unknown, true / false after probe
let loaded = false;

function persistIds() {
    storage.set(key(), store.get("habits").filter((x) => !isTempId(x.id)).map((x) => x.id));
}

async function probe() {
    if (availability !== null) return availability;
    try {
        await api.habits.get(0);
        availability = true;
    } catch (err) {
        availability = !err.isMissingRoute;
    }
    return availability;
}

async function loadHabits() {
    if (loaded) return;
    store.setStatus("habits", "loading");
    if (!(await probe())) {
        store.setStatus("habits", "unavailable");
        return;
    }
    const ids = storage.get(key(), []);
    const results = await Promise.allSettled(ids.map((id) => api.habits.get(id)));
    const habits = results.filter((r) => r.status === "fulfilled" && r.value).map((r) => r.value);
    loaded = true;
    store.set("habits", habits);
    persistIds(); // drop IDs that no longer exist
    store.setStatus("habits", "ready");
}

export function resetHabits() {
    availability = null;
    loaded = false;
}

function createHabit(name) {
    return optimisticCreate("habits", { name, count: 0, lastupdated: today() }, () => api.habits.create({ name, date: today() }), {
        errorPrefix: "Couldn't create habit",
        onSuccess: persistIds,
    });
}

function checkIn(habit) {
    return optimisticUpdate(
        "habits",
        habit.id,
        { lastupdated: today() },
        () => api.habits.update({ id: habit.id, name: habit.name, date: today() }),
        { errorPrefix: "Couldn't check in" },
    );
}

function renameHabit(habit, name) {
    return optimisticUpdate(
        "habits",
        habit.id,
        { name },
        () => api.habits.update({ id: habit.id, name, date: today() }),
        { errorPrefix: "Couldn't rename habit" },
    );
}

async function deleteHabit(habit, el) {
    await animateOut(el);
    try {
        await optimisticRemove("habits", habit.id, () => api.habits.remove(habit.id), { errorPrefix: "Couldn't delete habit" });
        persistIds();
        toast.success(`Deleted "${habit.name}"`);
    } catch {
        /* rolled back */
    }
}

function openHabitForm(habit) {
    if (availability === false) return toast.info("Habits aren't enabled on the server yet.");
    const input = h("input", { class: "input", name: "name", placeholder: "e.g. Read 20 minutes", value: habit?.name || "", autofocus: true, autocomplete: "off" });
    openModal({
        title: habit ? "Rename habit" : "New habit",
        submitLabel: habit ? "Save" : "Create habit",
        body: field("Name", input),
        onSubmit: () => {
            const name = input.value.trim();
            if (!name) throw new Error("Give your habit a name.");
            (habit ? renameHabit(habit, name) : createHabit(name)).catch(() => {});
        },
    });
}

/* ---------- View ---------- */

function habitCard(habit) {
    const done = daysUntil(habit.lastupdated) === 0;
    const pending = isTempId(habit.id);
    return h(
        "article",
        { class: ["card habit-card", pending && "is-pending"] },
        h(
            "button",
            {
                class: ["habit-check", done && "done"],
                "aria-label": done ? "Checked in today" : "Check in for today",
                title: done ? "Done for today" : "Check in",
                disabled: pending || done,
                onClick: () => checkIn(habit).catch(() => {}),
            },
            icon("check"),
        ),
        h(
            "div",
            { class: "row-main" },
            h("span", { class: "row-title" }, habit.name),
            h("span", { class: "row-meta" }, done ? "Done today" : habit.lastupdated ? `Last: ${relativeDay(habit.lastupdated).toLowerCase()}` : "Not started"),
        ),
        h(
            "div",
            { class: "card-actions" },
            h("button", { class: "icon-btn", "aria-label": "Rename", onClick: () => openHabitForm(habit) }, icon("edit")),
            h("button", { class: "icon-btn danger", "aria-label": "Delete", onClick: (e) => deleteHabit(habit, e.currentTarget.closest(".card")) }, icon("trash")),
        ),
    );
}

function mountView(root) {
    const grid = h("div", { class: "habit-grid" });
    const body = h("div");

    root.append(
        pageHeader({
            title: "Habits",
            description: "Small things, every day. Check in to keep momentum.",
            iconName: "habit",
            actions: button("New habit", { variant: "primary", iconName: "plus", onClick: () => openHabitForm() }),
        }),
        body,
    );

    const render = () => {
        const status = store.status("habits");
        if (status === "loading" || status === "idle") return mount(body, skeletonList(2));
        if (status === "unavailable") {
            return mount(
                body,
                h(
                    "div",
                    { class: "banner warning" },
                    icon("info"),
                    h("div", null, h("strong", null, "Habits are coming soon. "), "The habits API isn't enabled on this server yet — this page will start working as soon as it is."),
                ),
            );
        }
        const habits = store.get("habits");
        if (!habits.length) {
            grid.__keys = null;
            return mount(
                body,
                emptyState({
                    iconName: "habit",
                    title: "Build a study habit",
                    text: "Track small daily routines like reviewing flashcards or reading.",
                    action: button("Create a habit", { variant: "primary", iconName: "plus", onClick: () => openHabitForm() }),
                }),
            );
        }
        if (!grid.isConnected) mount(body, grid);
        keyedList(grid, habits, (x) => `habit-${x.id}`, habitCard);
    };

    render();
    const unsub = store.subscribe("habits", render);
    loadHabits(); // lazy: only when the page is opened
    return unsub;
}

export default {
    id: "habits",
    path: "/habits",
    label: "Habits",
    icon: "habit",
    load: null, // loaded lazily by the view to save requests
    count: () => null,
    mount: mountView,
    commands: [{ label: "New habit", icon: "plus", run: () => openHabitForm() }],
};
