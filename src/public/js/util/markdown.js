import { highlightCode, languageOf, LANGUAGE_NAMES } from "./highlight.js";

/**
 * Small, safe Markdown renderer for AI output.
 *
 * Everything is HTML-escaped first, so model output can never inject markup.
 * Supports headings, paragraphs, bold/italic/strike, inline + fenced code,
 * (nested) lists, blockquotes, rules, simple tables, links and LaTeX math:
 *   \( inline \)   \[ display \]   $$ display $$
 * Math is rendered with KaTeX once it has loaded (see loadKatex), and shown
 * as plain TeX until then.
 */

const KATEX_VERSION = "0.16.11";
const KATEX_BASE = `https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist/`;
let katexPromise = null;

/** Lazily loads KaTeX. Resolves with the katex object, or null if it failed. */
export function loadKatex() {
    if (window.katex) return Promise.resolve(window.katex);
    if (katexPromise) return katexPromise;

    katexPromise = new Promise((resolve) => {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = `${KATEX_BASE}katex.min.css`;
        link.crossOrigin = "anonymous";
        document.head.append(link);

        const script = document.createElement("script");
        script.src = `${KATEX_BASE}katex.min.js`;
        script.crossOrigin = "anonymous";
        script.onload = () => resolve(window.katex || null);
        script.onerror = () => {
            katexPromise = null; // allow a retry later
            resolve(null);
        };
        document.head.append(script);
    });
    return katexPromise;
}

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

// Private-use characters mark stashed fragments; they survive escaping and
// none of the inline Markdown patterns can match them.
const MATH = ["", ""];
const CODE = ["", ""];
const FENCE = ["", ""];

function createContext() {
    return { math: [], code: [], fences: [] };
}

function stash(list, marks, value) {
    list.push(value);
    return `${marks[0]}${list.length - 1}${marks[1]}`;
}

/** Pulls code and math out of the source so Markdown rules can't touch them. */
function extract(src, ctx) {
    return String(src ?? "")
        .replace(/\r\n?/g, "\n")
        .replace(/```([^\n]*)\n([\s\S]*?)```/g, (_, info, body) => `\n${stash(ctx.fences, FENCE, { lang: info.trim().split(/\s+/)[0], body: body.replace(/\n$/, "") })}\n`)
        .replace(/`([^`\n]+)`/g, (_, c) => stash(ctx.code, CODE, c))
        .replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => stash(ctx.math, MATH, { tex, display: true }))
        .replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => stash(ctx.math, MATH, { tex, display: true }))
        .replace(/\\\(([\s\S]+?)\\\)/g, (_, tex) => stash(ctx.math, MATH, { tex, display: false }));
}

/** Fenced code block, coloured when its language is known (```ts, ```python…). */
function renderFence({ lang, body }) {
    const id = languageOf(lang);
    if (!id) return `<pre><code>${escapeHtml(body)}</code></pre>`;
    return `<pre class="hl" data-lang="${escapeHtml(LANGUAGE_NAMES[id] || id)}"><code class="language-${id}">${highlightCode(body, id)}</code></pre>`;
}

function renderMath({ tex, display }, katex) {
    if (katex) {
        try {
            return katex.renderToString(tex.trim(), { displayMode: display, throwOnError: false, output: "htmlAndMathml" });
        } catch {
            /* fall through to plain TeX */
        }
    }
    const code = `<code class="md-tex">${escapeHtml(tex.trim())}</code>`;
    return display ? `<span class="md-tex-block">${code}</span>` : code;
}

function restore(html, ctx, katex) {
    return html
        .replace(/(\d+)/g, (_, i) => `<code>${escapeHtml(ctx.code[i])}</code>`)
        .replace(/(\d+)/g, (_, i) => renderMath(ctx.math[i], katex));
}

function inline(text, ctx, katex) {
    let s = escapeHtml(text);
    s = s
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/__(.+?)__/g, "<strong>$1</strong>")
        .replace(/~~(.+?)~~/g, "<del>$1</del>")
        .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, "$1<em>$2</em>")
        .replace(/(^|[^_\w])_(?!\s)([^_\n]+?)_(?!\w)/g, "$1<em>$2</em>")
        .replace(
            /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,
            (_, label, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`,
        );
    return restore(s, ctx, katex);
}

const RE = {
    heading: /^(#{1,6})\s+(.*?)\s*#*$/,
    hr: /^\s*([-*_])(\s*\1){2,}\s*$/,
    quote: /^\s*>\s?(.*)$/,
    item: /^(\s*)([-*+]|\d+[.)])\s+(.*)$/,
    fence: /^(\d+)$/,
    mathBlock: /^(\d+)$/,
    tableSep: /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/,
};

const splitRow = (line) =>
    line
        .trim()
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((c) => c.trim());

function renderList(lines, start, ctx, katex) {
    // Builds a (possibly nested) list starting at `start`. Returns [html, nextIndex].
    const first = lines[start].match(RE.item);
    const indent = first[1].length;
    const ordered = /\d/.test(first[2]);
    const items = [];
    let i = start;

    while (i < lines.length) {
        const line = lines[i];
        if (!line.trim()) {
            // A blank line ends the list unless the next line continues it.
            const next = lines[i + 1]?.match(RE.item);
            if (next && (next[1].length > indent || (next[1].length === indent && /\d/.test(next[2]) === ordered))) {
                i++;
                continue;
            }
            break;
        }
        const m = line.match(RE.item);
        if (m && m[1].length === indent && /\d/.test(m[2]) !== ordered) {
            break; // switching between bullets and numbers starts a new list
        } else if (m && m[1].length === indent) {
            items.push({ text: m[3], children: "" });
            i++;
        } else if (m && m[1].length > indent && items.length) {
            const [html, next] = renderList(lines, i, ctx, katex);
            items[items.length - 1].children += html;
            i = next;
        } else if (!m && /^\s+/.test(line) && items.length) {
            items[items.length - 1].text += ` ${line.trim()}`; // continuation line
            i++;
        } else {
            break;
        }
    }

    const tag = ordered ? "ol" : "ul";
    const body = items.map((it) => `<li>${inline(it.text, ctx, katex)}${it.children}</li>`).join("");
    return [`<${tag}>${body}</${tag}>`, i];
}

function renderBlocks(src, ctx, katex) {
    const lines = src.split("\n");
    const out = [];
    let para = [];

    const flush = () => {
        if (para.length) out.push(`<p>${inline(para.join(" "), ctx, katex)}</p>`);
        para = [];
    };

    for (let i = 0; i < lines.length; ) {
        const line = lines[i];
        const trimmed = line.trim();
        let m;

        if (!trimmed) {
            flush();
            i++;
        } else if ((m = trimmed.match(RE.fence))) {
            flush();
            out.push(renderFence(ctx.fences[m[1]]));
            i++;
        } else if ((m = trimmed.match(RE.mathBlock)) && ctx.math[m[1]].display) {
            flush();
            out.push(`<div class="md-math">${renderMath(ctx.math[m[1]], katex)}</div>`);
            i++;
        } else if ((m = trimmed.match(RE.heading))) {
            flush();
            const level = Math.min(m[1].length + 1, 5); // the page owns <h1>
            out.push(`<h${level}>${inline(m[2], ctx, katex)}</h${level}>`);
            i++;
        } else if (RE.hr.test(trimmed)) {
            flush();
            out.push("<hr>");
            i++;
        } else if (RE.quote.test(line)) {
            flush();
            const quoted = [];
            while (i < lines.length && RE.quote.test(lines[i])) quoted.push(lines[i++].match(RE.quote)[1]);
            out.push(`<blockquote>${renderBlocks(quoted.join("\n"), ctx, katex)}</blockquote>`);
        } else if (RE.item.test(line)) {
            flush();
            const [html, next] = renderList(lines, i, ctx, katex);
            out.push(html);
            i = next;
        } else if (trimmed.includes("|") && RE.tableSep.test(lines[i + 1] || "")) {
            flush();
            const head = splitRow(line);
            i += 2;
            const rows = [];
            while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(splitRow(lines[i++]));
            const cell = (tag) => (c) => `<${tag}>${inline(c, ctx, katex)}</${tag}>`;
            out.push(
                `<div class="md-table"><table><thead><tr>${head.map(cell("th")).join("")}</tr></thead>` +
                    `<tbody>${rows.map((r) => `<tr>${r.map(cell("td")).join("")}</tr>`).join("")}</tbody></table></div>`,
            );
        } else {
            para.push(trimmed);
            i++;
        }
    }
    flush();
    return out.join("\n");
}

/** Markdown → safe HTML string. */
export function renderMarkdown(src, katex = window.katex || null) {
    const ctx = createContext();
    return renderBlocks(extract(src, ctx), ctx, katex);
}

/** Inline-only rendering (quiz questions and answers). */
export function renderInline(src, katex = window.katex || null) {
    const ctx = createContext();
    return inline(extract(src, ctx).replace(/\n+/g, " "), ctx, katex);
}

/** True when the text contains LaTeX that KaTeX would improve. */
export function hasMath(src) {
    return /\\\(|\\\[|\$\$/.test(String(src ?? ""));
}
