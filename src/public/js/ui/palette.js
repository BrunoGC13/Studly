/**
 * ⌘K / Ctrl+K command palette — jump anywhere or create anything.
 */

import { h, mount } from "./dom.js";
import { icon } from "./icons.js";
import { openModal, hasOpenModal } from "./modal.js";

let getCommands = () => [];
let open = null;

export function registerPalette(provider) {
    getCommands = provider;
    document.addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
            e.preventDefault();
            if (open) open.close();
            else if (!hasOpenModal()) openPalette();
        }
    });
}

function score(text, query) {
    const t = text.toLowerCase();
    const q = query.toLowerCase().trim();
    if (!q) return 1;
    if (t.startsWith(q)) return 3;
    if (t.includes(q)) return 2;
    // loose subsequence match ("nh" → "New homework")
    let i = 0;
    for (const ch of t) if (ch === q[i]) i++;
    return i === q.length ? 1 : 0;
}

export function openPalette() {
    const commands = getCommands();
    let selected = 0;
    let results = commands;

    const input = h("input", { placeholder: "Search or jump to…", "aria-label": "Command", autocomplete: "off", spellcheck: "false" });
    const list = h("div", { class: "palette-list", role: "listbox" });

    const run = (cmd) => {
        open?.close();
        setTimeout(() => cmd.run(), 0);
    };

    const render = () => {
        const groups = new Map();
        const searching = Boolean(input.value.trim());
        results.forEach((cmd, i) => {
            const group = searching ? "Results" : cmd.group;
            if (!groups.has(group)) groups.set(group, []);
            groups.get(group).push([cmd, i]);
        });
        if (!results.length) return mount(list, h("div", { class: "palette-empty" }, "No results"));
        mount(
            list,
            [...groups].map(([group, items]) => [
                h("div", { class: "palette-group" }, group),
                items.map(([cmd, i]) =>
                    h(
                        "button",
                        {
                            class: "palette-item",
                            role: "option",
                            "aria-selected": String(i === selected),
                            onMousemove: () => {
                                if (selected !== i) {
                                    selected = i;
                                    updateSelection();
                                }
                            },
                            onClick: () => run(cmd),
                        },
                        icon(cmd.icon || "arrowRight"),
                        cmd.label,
                        cmd.hint && h("span", { class: "kbd" }, cmd.hint),
                    ),
                ),
            ]),
        );
    };

    const updateSelection = () => {
        const items = list.querySelectorAll(".palette-item");
        items.forEach((el, i) => el.setAttribute("aria-selected", String(i === selected)));
        items[selected]?.scrollIntoView({ block: "nearest" });
    };

    input.addEventListener("input", () => {
        results = commands
            .map((c) => [c, score(`${c.label} ${c.keywords || ""}`, input.value)])
            .filter(([, s]) => s > 0)
            .sort((a, b) => b[1] - a[1])
            .map(([c]) => c);
        selected = 0;
        render();
    });

    input.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") {
            e.preventDefault();
            selected = Math.min(selected + 1, results.length - 1);
            updateSelection();
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            selected = Math.max(selected - 1, 0);
            updateSelection();
        } else if (e.key === "Enter") {
            e.preventDefault();
            if (results[selected]) run(results[selected]);
        }
    });

    render();
    open = openModal({
        bare: true,
        className: "palette",
        body: [h("div", { class: "palette-input" }, icon("search"), input, h("span", { class: "kbd" }, "esc")), list],
        onClose: () => (open = null),
    });
    input.focus();
}
