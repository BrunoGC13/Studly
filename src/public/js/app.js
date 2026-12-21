/**
 * Studly frontend entry point.
 *
 *   core/      api client, auth/session, store (optimistic state), router
 *   ui/        DOM helpers, icons, toasts, modals, palette, shared components
 *   features/  one module per backend resource (data + forms + view)
 *   views/     auth screen + dashboard
 */

import { auth } from "./core/auth.js";
import { storage } from "./core/storage.js";
import { store, resetStore } from "./core/store.js";
import { currentRoute, navigate, onRouteChange } from "./core/router.js";
import { h, mount } from "./ui/dom.js";
import { icon } from "./ui/icons.js";
import { toast } from "./ui/toast.js";
import { closeTopModal } from "./ui/modal.js";
import { registerPalette, openPalette } from "./ui/palette.js";
import { initials } from "./ui/components.js";
import { features, navGroups, findFeature } from "./features/index.js";
import { resetHabits } from "./features/habits.js";
import { renderAuth } from "./views/auth.js";

const root = document.getElementById("root");
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

let teardownView = null;
let shell = null;

/* Links from emails (e.g. "#/friends?request=4") open the login screen first;
   the page they pointed to is opened right after logging in. */
const AFTER_LOGIN = "studly.afterLogin";

function rememberRoute() {
    const hash = location.hash;
    if (hash && hash !== "#/" && !hash.startsWith("#/verify")) sessionStorage.setItem(AFTER_LOGIN, hash);
}

function takeRememberedRoute() {
    const hash = sessionStorage.getItem(AFTER_LOGIN);
    sessionStorage.removeItem(AFTER_LOGIN);
    return hash && hash.startsWith("#/") ? hash : "#/";
}

/* ---------- Theme ---------- */

function currentTheme() {
    return document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
}

function toggleTheme() {
    const next = currentTheme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    storage.set("theme", next);
    shell?.refreshThemeButton();
}

/* ---------- Data ---------- */

async function loadAll() {
    // Subjects first: homework & exams render subject names/colours.
    // Each loader requests once; everything after is optimistic.
    await Promise.all(features.filter((f) => f.load).map((f) => f.load()));
}

/* ---------- Shell ---------- */

function buildShell() {
    const user = auth.user;
    const navLinks = new Map();
    const counts = new Map();

    const navItem = (f) => {
        const count = h("span", { class: "count" });
        counts.set(f.id, count);
        const link = h(
            "a",
            { class: "nav-item", href: `#${f.path}`, onClick: () => closeNav() },
            icon(f.icon),
            f.label,
            count,
        );
        navLinks.set(f.path, link);
        return link;
    };

    const subjectNav = h("nav", { class: "nav nav-subjects", "aria-label": "Subjects" });

    const themeBtn = h("button", { class: "icon-btn", "aria-label": "Toggle theme", title: "Toggle theme", onClick: toggleTheme });
    const refreshThemeButton = () => mount(themeBtn, icon(currentTheme() === "dark" ? "sun" : "moon"));
    refreshThemeButton();

    const sidebar = h(
        "aside",
        { class: "sidebar" },
        h(
            "div",
            { class: "sidebar-head" },
            h("a", { class: "brand", href: "#/" }, h("span", { class: "brand-mark" }, "S"), "Studly"),
            themeBtn,
        ),
        h(
            "button",
            { class: "search-trigger", onClick: () => openPalette() },
            icon("search"),
            "Search & commands",
            h("span", { class: "kbd" }, isMac ? "⌘K" : "Ctrl K"),
        ),
        navGroups.map((g) => [
            g.label && h("div", { class: "nav-section" }, g.label),
            h("nav", { class: "nav" }, g.items.map(navItem)),
        ]),
        h("div", { class: "nav-section" }, "Your subjects"),
        subjectNav,
        h(
            "div",
            { class: "sidebar-foot" },
            h(
                "div",
                { class: "user-chip" },
                h("span", { class: "avatar" }, initials(user?.name)),
                h("span", { class: "name" }, user?.name || "Student"),
                h("button", { class: "icon-btn", "aria-label": "Log out", title: "Log out", onClick: () => auth.logout() }, icon("logout")),
            ),
        ),
    );

    const crumbs = h("div", { class: "crumbs" });
    const quickBtn = h("button", { class: "btn btn-ghost", onClick: () => openPalette() }, icon("plus"), "New");
    const viewScroll = h("div", { class: "view-scroll" });

    const shellEl = h(
        "div",
        { class: "shell" },
        sidebar,
        h("div", { class: "scrim", onClick: () => closeNav() }),
        h(
            "div",
            { class: "main" },
            h(
                "header",
                { class: "topbar" },
                h("button", { class: "icon-btn menu-btn", "aria-label": "Open menu", onClick: () => shellEl.classList.add("nav-open") }, icon("menu")),
                crumbs,
                h("span", { class: "spacer" }),
                quickBtn,
            ),
            viewScroll,
        ),
    );

    function closeNav() {
        shellEl.classList.remove("nav-open");
    }

    function refreshNav() {
        for (const f of features) {
            const n = f.count?.();
            counts.get(f.id).textContent = n ? String(n) : "";
        }
        const subjects = [...store.get("subjects")].sort((a, b) => a.name.localeCompare(b.name));
        const { path, params } = currentRoute();
        mount(
            subjectNav,
            subjects.length
                ? subjects.map((s) =>
                      h(
                          "a",
                          {
                              class: ["nav-item", path === "/homework" && Number(params.subject) === s.id && "active"],
                              href: `#/homework?subject=${s.id}`,
                              onClick: () => closeNav(),
                          },
                          h("span", { class: "dot", style: { "--c": s.color } }),
                          h("span", { style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, s.name),
                      ),
                  )
                : h("a", { class: "nav-item", href: "#/subjects", style: { color: "var(--text-3)" } }, icon("plus"), "Add a subject"),
        );
    }

    function setActive(feature, params) {
        navLinks.forEach((el, p) => el.classList.toggle("active", p === feature.path && !(p === "/homework" && params.subject)));
        mount(crumbs, icon(feature.icon), feature.label);
        document.title = feature.path === "/" ? "Studly" : `${feature.label} · Studly`;
        refreshNav();
    }

    const unsubscribe = store.subscribe("*", refreshNav);
    refreshNav();

    return { el: shellEl, viewScroll, setActive, refreshThemeButton, closeNav, destroy: unsubscribe };
}

/* ---------- Routing ---------- */

function renderRoute({ path, params }) {
    if (!shell) return;
    const feature = findFeature(path);

    teardownView?.();
    teardownView = null;
    closeTopModal();

    const view = h("div", { class: "view" });
    mount(shell.viewScroll, view);
    shell.viewScroll.scrollTop = 0;
    shell.setActive(feature, params);
    shell.closeNav();

    teardownView = feature.mount(view, params) || null;
}

function paletteCommands() {
    const nav = features.map((f) => ({ group: "Go to", label: f.label, icon: f.icon, run: () => navigate(f.path), keywords: "go open" }));
    const create = features.flatMap((f) => (f.commands || []).map((c) => ({ ...c, group: "Create" })));
    const subjects = store.get("subjects").map((s) => ({
        group: "Subjects",
        label: s.name,
        icon: "subjects",
        keywords: "subject homework",
        run: () => navigate(`/homework?subject=${s.id}`),
    }));
    const general = [
        { group: "General", label: currentTheme() === "dark" ? "Switch to light mode" : "Switch to dark mode", icon: currentTheme() === "dark" ? "sun" : "moon", run: toggleTheme, keywords: "theme dark light" },
        { group: "General", label: "Log out", icon: "logout", run: () => auth.logout(), keywords: "sign out" },
    ];
    return [...create, ...nav, ...subjects, ...general];
}

/* ---------- Boot ---------- */

function startApp() {
    shell = buildShell();
    mount(root, shell.el);
    resetStore();
    ["subjects", "homework", "exams"].forEach((c) => store.setStatus(c, "loading"));
    renderRoute(currentRoute());
    loadAll();
}

function startAuth(opts = {}) {
    if (opts.remember) rememberRoute();
    teardownView?.();
    teardownView = null;
    shell?.destroy();
    shell = null;
    closeTopModal();
    resetStore();
    resetHabits();
    document.title = "Studly — Log in";
    renderAuth(root, opts);
}

function boot() {
    const { path, params } = currentRoute();

    // Support "#/verify?token=..." links in case the mail template points here.
    if (path === "/verify" && params.token) {
        history.replaceState(null, "", "#/");
        return startAuth({ verifyToken: params.token });
    }

    if (auth.isAuthenticated()) startApp();
    else startAuth({ remember: true });
}

auth.onChange((reason) => {
    if (reason === "login") {
        history.replaceState(null, "", takeRememberedRoute());
        startApp();
    } else {
        startAuth({ notice: reason === "expired" ? "Your session expired. Please log in again." : null, remember: reason === "expired" });
        if (reason === "logout") toast.info("You've been logged out.");
    }
});

onRouteChange((route) => {
    if (shell) renderRoute(route);
});

registerPalette(paletteCommands);
boot();
