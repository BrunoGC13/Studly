/**
 * Non-blocking notifications with optional action (e.g. "Undo").
 */

import { h } from "./dom.js";
import { icon } from "./icons.js";

const MAX = 4;

function container() {
    return document.getElementById("toasts");
}

function show(message, { type = "info", action, duration = 3800 } = {}) {
    const root = container();
    if (!root) return;

    while (root.children.length >= MAX) root.firstElementChild.remove();

    let timer;
    const dismiss = () => {
        clearTimeout(timer);
        el.classList.add("leaving");
        setTimeout(() => el.remove(), 180);
    };

    const iconName = type === "success" ? "check" : type === "error" ? "alert" : "info";

    const el = h(
        "div",
        { class: `toast ${type}`, role: type === "error" ? "alert" : "status" },
        h("span", { class: "toast-icon" }, icon(iconName)),
        h("span", { class: "toast-msg" }, message),
        action &&
            h(
                "button",
                {
                    class: "toast-action",
                    onClick: () => {
                        dismiss();
                        action.onClick();
                    },
                },
                action.label,
            ),
    );

    root.append(el);
    const start = () => (timer = setTimeout(dismiss, action ? Math.max(duration, 5500) : duration));
    el.addEventListener("mouseenter", () => clearTimeout(timer));
    el.addEventListener("mouseleave", start);
    start();
    return dismiss;
}

export const toast = {
    show,
    success: (msg, opts) => show(msg, { ...opts, type: "success" }),
    error: (msg, opts) => show(msg, { ...opts, type: "error", duration: 5000 }),
    info: (msg, opts) => show(msg, { ...opts, type: "info" }),
};
