/**
 * Tiny DOM helpers — no framework, no build step.
 *
 *   h("button", { class: "btn", onClick: fn }, "Save")
 */

export function h(tag, props, ...children) {
    const el = document.createElement(tag);

    if (props) {
        for (const [key, value] of Object.entries(props)) {
            if (value === undefined || value === null || value === false) continue;

            if (key === "class" || key === "className") {
                el.className = Array.isArray(value) ? value.filter(Boolean).join(" ") : value;
            } else if (key === "style" && typeof value === "object") {
                for (const [prop, v] of Object.entries(value)) {
                    if (v === undefined || v === null) continue;
                    if (prop.startsWith("--")) el.style.setProperty(prop, v);
                    else el.style[prop] = v;
                }
            } else if (key === "dataset") {
                Object.assign(el.dataset, value);
            } else if (key.startsWith("on") && typeof value === "function") {
                el.addEventListener(key.slice(2).toLowerCase(), value);
            } else if (key === "html") {
                el.innerHTML = value;
            } else if (key in el && typeof value !== "string") {
                el[key] = value;
            } else if (value === true) {
                el.setAttribute(key, "");
            } else {
                el.setAttribute(key, value);
            }
        }
    }

    append(el, children);
    return el;
}

export function append(parent, children) {
    for (const child of children.flat(Infinity)) {
        if (child === null || child === undefined || child === false || child === true) continue;
        parent.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return parent;
}

export function clear(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
    return el;
}

/** Replace the contents of `el` with `children`. */
export function mount(el, ...children) {
    clear(el);
    return append(el, children);
}

/**
 * Keyed list rendering. Only items whose key wasn't rendered last time get the
 * enter animation, so re-renders after optimistic updates don't "flash".
 */
export function keyedList(container, items, getKey, render) {
    const seen = container.__keys || new Set();
    const firstRender = !container.__keys;
    const next = new Set();
    let newIndex = 0;

    const nodes = items.map((item) => {
        const key = String(getKey(item));
        next.add(key);
        const node = render(item);
        node.dataset.key = key;
        if (!seen.has(key)) {
            node.classList.add("anim-enter");
            node.style.setProperty("--i", firstRender ? newIndex++ : 0);
        }
        return node;
    });

    container.__keys = next;
    mount(container, nodes);
}

/** Animate an element out, then resolve. Never waits longer than ~200ms. */
export function animateOut(el) {
    return new Promise((resolve) => {
        if (!el || !el.isConnected || matchMedia("(prefers-reduced-motion: reduce)").matches) return resolve();
        el.classList.add("anim-leave");
        setTimeout(resolve, 170);
    });
}

export function $(selector, root = document) {
    return root.querySelector(selector);
}

export function debounce(fn, ms = 150) {
    let t;
    return (...args) => {
        clearTimeout(t);
        t = setTimeout(() => fn(...args), ms);
    };
}
