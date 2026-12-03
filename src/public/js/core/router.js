/**
 * Minimal hash router: "#/exams", "#/homework?subject=3".
 * Hash routing works with plain express.static — no server fallback needed.
 */

const listeners = new Set();

export function currentRoute() {
    const raw = location.hash.replace(/^#/, "") || "/";
    const [path, query = ""] = raw.split("?");
    return { path: path || "/", params: Object.fromEntries(new URLSearchParams(query)) };
}

export function navigate(to) {
    const target = to.startsWith("#") ? to : `#${to}`;
    if (location.hash === target) listeners.forEach((fn) => fn(currentRoute()));
    else location.hash = target;
}

export function onRouteChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

window.addEventListener("hashchange", () => listeners.forEach((fn) => fn(currentRoute())));
