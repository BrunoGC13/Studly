import { api } from "../core/api.js";
import { auth } from "../core/auth.js";
import { storage } from "../core/storage.js";
import { h, mount } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { field } from "../ui/components.js";

const FEATURES = [
    ["homework", "Homework that ticks off in one click"],
    ["exam", "Exam countdowns with topics to study"],
    ["subjects", "Colour-coded subjects for everything"],
    ["worksheet", "Your worksheets, always at hand"],
];

function submitButton(label) {
    return h("button", { type: "submit", class: "btn btn-primary btn-lg btn-block" }, label);
}

function setLoading(btn, loading, label) {
    btn.disabled = loading;
    mount(btn, loading ? [h("span", { class: "spinner" }), label] : label);
}

function friendly(message) {
    if (/email authorization/i.test(message)) return "Please verify your email first — check your inbox for the link we sent.";
    if (/no user found/i.test(message)) return "We couldn't find an account with that username.";
    if (/invalid credentials/i.test(message)) return "That password doesn't look right.";
    if (/already exists/i.test(message)) return "That username is taken. Try another one.";
    return message;
}

function loginForm(onSwitch) {
    const name = h("input", { class: "input", name: "name", autocomplete: "username", placeholder: "yourname", required: true, minlength: 4, autofocus: true, value: storage.get("username", "") || "" });
    const password = h("input", { class: "input", name: "password", type: "password", autocomplete: "current-password", placeholder: "••••••••", required: true, minlength: 6 });
    const error = h("div", { class: "form-error", role: "alert" });
    const btn = submitButton("Log in");

    return h(
        "form",
        {
            novalidate: true,
            onSubmit: async (e) => {
                e.preventDefault();
                error.classList.remove("visible");
                const creds = { name: name.value.trim(), password: password.value };
                if (creds.name.length < 4) return showError(error, "Usernames have at least 4 characters.", name);
                if (creds.password.length < 6) return showError(error, "Passwords have at least 6 characters.", password);

                setLoading(btn, true, "Logging in…");
                try {
                    const data = await api.user.login(creds);
                    auth.login(data.token, creds.name);
                } catch (err) {
                    setLoading(btn, false, "Log in");
                    showError(error, friendly(err.message));
                }
            },
        },
        field("Username", name),
        field("Password", password),
        error,
        btn,
        h(
            "p",
            { class: "hint", style: { marginTop: "16px", textAlign: "center", fontSize: "13px" } },
            "New to Studly? ",
            h("a", { href: "#", style: { color: "var(--accent-text)", fontWeight: 500 }, onClick: (e) => (e.preventDefault(), onSwitch("register")) }, "Create an account"),
        ),
    );
}

function registerForm(onSwitch, onDone) {
    const name = h("input", { class: "input", name: "name", autocomplete: "username", placeholder: "Pick a username", required: true, minlength: 4, autofocus: true });
    const email = h("input", { class: "input", name: "email", type: "email", autocomplete: "email", placeholder: "you@school.edu", required: true });
    const password = h("input", { class: "input", name: "password", type: "password", autocomplete: "new-password", placeholder: "At least 6 characters", required: true, minlength: 6 });
    const error = h("div", { class: "form-error", role: "alert" });
    const btn = submitButton("Create account");

    return h(
        "form",
        {
            novalidate: true,
            onSubmit: async (e) => {
                e.preventDefault();
                error.classList.remove("visible");
                const data = { name: name.value.trim(), email: email.value.trim().toLowerCase(), password: password.value };
                if (data.name.length < 4) return showError(error, "Your username needs at least 4 characters.", name);
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return showError(error, "Please enter a valid email address.", email);
                if (data.password.length < 6) return showError(error, "Your password needs at least 6 characters.", password);

                setLoading(btn, true, "Creating account…");
                try {
                    await api.user.register(data);
                    storage.set("username", data.name);
                    onDone(data.email);
                } catch (err) {
                    setLoading(btn, false, "Create account");
                    showError(error, friendly(err.message));
                }
            },
        },
        field("Username", name, "At least 4 characters. You'll use this to log in."),
        field("Email", email),
        field("Password", password),
        error,
        btn,
        h(
            "p",
            { class: "hint", style: { marginTop: "16px", textAlign: "center", fontSize: "13px" } },
            "Already have an account? ",
            h("a", { href: "#", style: { color: "var(--accent-text)", fontWeight: 500 }, onClick: (e) => (e.preventDefault(), onSwitch("login")) }, "Log in"),
        ),
    );
}

function showError(box, msg, input) {
    box.textContent = msg;
    box.classList.add("visible");
    if (input) {
        input.setAttribute("aria-invalid", "true");
        input.focus();
        input.addEventListener("input", () => input.removeAttribute("aria-invalid"), { once: true });
    }
}

function successPanel({ iconName = "mail", title, text, onBack }) {
    return h(
        "div",
        { class: "auth-success" },
        h("div", { class: "big-icon" }, icon(iconName)),
        h("h2", null, title),
        h("p", { class: "auth-sub", style: { margin: "8px 0 24px" } }, text),
        h("button", { class: "btn btn-secondary btn-lg btn-block", onClick: onBack }, "Back to log in"),
    );
}

/**
 * Renders the full-screen auth experience.
 * @param {HTMLElement} root
 * @param {{ mode?: "login"|"register", verifyToken?: string, notice?: string }} opts
 */
export function renderAuth(root, { mode = "login", verifyToken, notice } = {}) {
    const card = h("div", { class: "auth-card" });

    const show = (m) => {
        mode = m;
        const tabs = h(
            "div",
            { class: "segmented", role: "tablist" },
            h("button", { type: "button", role: "tab", "aria-selected": String(m === "login"), onClick: () => show("login") }, "Log in"),
            h("button", { type: "button", role: "tab", "aria-selected": String(m === "register"), onClick: () => show("register") }, "Sign up"),
        );
        mount(
            card,
            h("h2", null, m === "login" ? "Welcome back" : "Create your account"),
            h("p", { class: "auth-sub" }, m === "login" ? "Log in to pick up where you left off." : "It takes less than a minute. Free forever."),
            notice && h("div", { class: "banner", style: { marginBottom: "20px" } }, icon("info"), notice),
            tabs,
            m === "login"
                ? loginForm(show)
                : registerForm(show, (addr) =>
                      mount(
                          card,
                          successPanel({
                              title: "Check your inbox",
                              text: `We sent a verification link to ${addr}. Click it, then come back here to log in.`,
                              onBack: () => show("login"),
                          }),
                      ),
                  ),
        );
        notice = null;
        requestAnimationFrame(() => card.querySelector("[autofocus]")?.focus());
    };

    mount(
        root,
        h(
            "div",
            { class: "auth" },
            h(
                "aside",
                { class: "auth-aside" },
                h("div", { class: "brand" }, h("span", { class: "brand-mark" }, "S"), "Studly"),
                h(
                    "div",
                    { class: "tagline" },
                    h("h1", null, "School, ", h("span", null, "sorted."), ""),
                    h("p", null, "Homework, exams, subjects and worksheets — calmly organised in one place, so you can focus on actually learning."),
                ),
                h(
                    "div",
                    { class: "auth-features" },
                    FEATURES.map(([ic, text], i) =>
                        h("div", { class: "auth-feature anim-enter", style: { "--i": i + 2 } }, h("span", { class: "icon" }, icon(ic)), text),
                    ),
                ),
            ),
            h("main", { class: "auth-main" }, card),
        ),
    );

    if (verifyToken) {
        mount(card, h("div", { class: "auth-success" }, h("div", { class: "spinner", style: { width: "28px", height: "28px" } }), h("p", { class: "auth-sub", style: { marginTop: "16px" } }, "Verifying your email…")));
        api.user
            .verify(verifyToken)
            .then(() =>
                mount(card, successPanel({ iconName: "check", title: "Email verified", text: "Your account is ready. Log in to get started.", onBack: () => show("login") })),
            )
            .catch((err) =>
                mount(card, successPanel({ iconName: "alert", title: "Verification failed", text: err.message, onBack: () => show("login") })),
            );
    } else {
        show(mode);
    }
}
