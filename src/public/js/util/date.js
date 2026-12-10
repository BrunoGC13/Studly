/**
 * Date helpers. The API speaks `YYYY-MM-DD`; Postgres DATE columns come back
 * as ISO timestamps at the server's local midnight, so we normalise them.
 */

const DAY = 86_400_000;

/** Parse API date values into a local Date at 00:00. */
export function parseDate(value) {
    if (!value) return null;
    if (value instanceof Date) return startOfDay(value);

    const str = String(value);
    const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
    if (plain) return new Date(+plain[1], +plain[2] - 1, +plain[3]);

    const d = new Date(str);
    if (Number.isNaN(d.getTime())) return null;

    // A DATE serialised at the server's midnight lands within ±12h of UTC
    // midnight; shifting by 12h and reading the UTC day recovers it reliably
    // regardless of server or browser timezone.
    const shifted = new Date(d.getTime() + DAY / 2);
    return new Date(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
}

export function startOfDay(d = new Date()) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d, n) {
    const x = new Date(d);
    x.setDate(x.getDate() + n);
    return x;
}

/** Local Date → "YYYY-MM-DD" */
export function toISODate(d) {
    const date = d instanceof Date ? d : parseDate(d);
    if (!date) return "";
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

export function today() {
    return toISODate(new Date());
}

/** Whole days from today until `value` (negative = past). */
export function daysUntil(value) {
    const d = parseDate(value);
    if (!d) return Infinity;
    return Math.round((d - startOfDay()) / DAY);
}

const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const weekdayShort = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const short = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const long = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });

export function formatShort(value) {
    const d = parseDate(value);
    return d ? short.format(d) : "";
}

export function formatLong(value) {
    const d = parseDate(value);
    return d ? long.format(d) : "";
}

export function formatWeekday(d, { abbreviated = false } = {}) {
    return (abbreviated ? weekdayShort : weekday).format(d);
}

/** "Today", "Tomorrow", "Friday", "in 12 days", "3 days ago"… */
export function relativeDay(value) {
    const n = daysUntil(value);
    if (n === Infinity) return "";
    if (n === 0) return "Today";
    if (n === 1) return "Tomorrow";
    if (n === -1) return "Yesterday";
    if (n > 1 && n < 7) return formatWeekday(parseDate(value));
    if (n < 0) return `${-n} days ago`;
    return formatShort(value);
}

/**
 * relativeDay() for timestamps (created/uploaded at…). parseDate() is made for
 * DATE values and shifts by 12h, which would turn this afternoon into
 * "Tomorrow"; here the timestamp's own local day is used.
 */
export function relativeDayAt(value) {
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime()) ? "" : relativeDay(toISODate(startOfDay(d)));
}

export function greeting(d = new Date()) {
    const h = d.getHours();
    if (h < 5) return "Burning the midnight oil";
    if (h < 12) return "Good morning";
    if (h < 18) return "Good afternoon";
    return "Good evening";
}
