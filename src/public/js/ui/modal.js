/**
 * Modal dialogs. Forms close immediately on submit (optimistic UI) unless the
 * submit handler returns `false` or throws (validation error → stays open).
 */

import { h } from "./dom.js";
import { icon } from "./icons.js";

const stack = [];

function overlays() {
    return document.getElementById("overlays");
}

export function closeTopModal() {
    stack[stack.length - 1]?.close();
}

export function hasOpenModal() {
    return stack.length > 0;
}

/**
 * @param {object} opts
 * @param {string} opts.title
 * @param {Node|Node[]} opts.body
 * @param {string} [opts.submitLabel]
 * @param {(form: HTMLFormElement) => any} [opts.onSubmit]
 * @param {"primary"|"danger"} [opts.tone]
 * @param {Node} [opts.footerStart] node rendered at the left of the footer
 * @param {string} [opts.className]
 * @param {boolean} [opts.bare] render body only (no header/footer/form)
 */
export function openModal(opts) {
    const previousFocus = document.activeElement;
    const errorBox = h("div", { class: "form-error", role: "alert" });

    let closed = false;
    const close = () => {
        if (closed) return;
        closed = true;
        backdrop.classList.add("closing");
        document.removeEventListener("keydown", onKey, true);
        stack.splice(stack.indexOf(handle), 1);
        setTimeout(() => backdrop.remove(), 160);
        previousFocus?.focus?.({ preventScroll: true });
        opts.onClose?.();
    };

    const showError = (msg) => {
        errorBox.textContent = msg;
        errorBox.classList.add("visible");
    };

    const submitBtn = opts.onSubmit
        ? h("button", { type: "submit", class: `btn ${opts.tone === "danger" ? "btn-danger" : "btn-primary"}` }, opts.submitLabel || "Save")
        : null;

    let content;
    if (opts.bare) {
        content = h("div", { class: `modal ${opts.className || ""}`, role: "dialog", "aria-modal": "true" }, opts.body);
    } else {
        const form = h(
            "form",
            {
                class: `modal ${opts.className || ""}`,
                role: "dialog",
                "aria-modal": "true",
                "aria-label": opts.title,
                novalidate: true,
                onSubmit: async (e) => {
                    e.preventDefault();
                    errorBox.classList.remove("visible");
                    if (!opts.onSubmit) return close();
                    try {
                        const result = await opts.onSubmit(form, { close, showError });
                        if (result !== false) close();
                    } catch (err) {
                        showError(err.message || String(err));
                    }
                },
            },
            h(
                "div",
                { class: "modal-header" },
                h("h2", null, opts.title),
                h("button", { type: "button", class: "icon-btn", "aria-label": "Close", onClick: close }, icon("x")),
            ),
            h("div", { class: "modal-body" }, opts.body, errorBox),
            h(
                "div",
                { class: "modal-footer" },
                opts.footerStart || null,
                h("span", { class: "spacer" }),
                h("button", { type: "button", class: "btn btn-ghost", onClick: close }, opts.cancelLabel || "Cancel"),
                submitBtn,
            ),
        );
        content = form;
    }

    const backdrop = h(
        "div",
        {
            class: "modal-backdrop",
            onMousedown: (e) => {
                if (e.target === backdrop) close();
            },
        },
        content,
    );

    const onKey = (e) => {
        if (e.key === "Escape" && stack[stack.length - 1] === handle) {
            e.stopPropagation();
            close();
        }
    };

    document.addEventListener("keydown", onKey, true);
    overlays().append(backdrop);

    const handle = { close, el: content, showError };
    stack.push(handle);

    requestAnimationFrame(() => {
        const target = content.querySelector("[autofocus]") || content.querySelector("input, select, textarea, button[type=submit]");
        target?.focus();
    });

    return handle;
}

export function confirmDialog({ title, message, confirmLabel = "Delete", tone = "danger" }) {
    return new Promise((resolve) => {
        let confirmed = false;
        openModal({
            title,
            body: h("p", { class: "muted" }, message),
            submitLabel: confirmLabel,
            tone,
            onSubmit: () => {
                confirmed = true;
            },
            onClose: () => resolve(confirmed),
        });
    });
}
