import { AppError } from "../util/app.error";
import logger from "../util/logger";
import {
    GitHubContents,
    GitHubCounts,
    GitHubIssue,
    GitHubIssueDetails,
    GitHubList,
    GitHubRepo,
    GitHubRepoInfo,
    GitHubState,
    GitHubTree
} from "../types/github.types";

/**
 * Read-only GitHub client for the project repo views.
 *
 * Without GITHUB_TOKEN only public repos work and GitHub allows 60 requests
 * an hour for the whole server, so responses are cached for a short while.
 * With a token (fine-grained, read-only "Contents", "Issues", "Pull requests"
 * and "Metadata") private repos it can see work too, and the limit is 5000/h.
 */

const API = "https://api.github.com";
const TIMEOUT_MS = 10_000;
const PER_PAGE = 30;
/** Text files above this are not sent back; GitHub's contents API stops at 1 MB anyway. */
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_PATCH_CHARS = 20_000;

/* ---------- Cache ---------- */

const CACHE_MAX = 500;
const cache = new Map<string, { expires: number, value: unknown }>();

async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.value as T;

    const value = await load();
    if (cache.size >= CACHE_MAX) {
        // Map keeps insertion order: drop the oldest entry.
        cache.delete(cache.keys().next().value!);
    }
    cache.set(key, { expires: Date.now() + ttlMs, value });
    return value;
}

/* ---------- Requests ---------- */

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;

/**
 * "https://github.com/owner/repo", with or without www, ".git", a trailing
 * slash or a deeper path (/tree/main/src…). Returns null for anything else.
 */
function parseRepoLink(link: string | null | undefined): GitHubRepo | null {
    if (!link) return null;

    let url: URL;
    try {
        url = new URL(link.trim());
    } catch {
        return null;
    }

    if (!/^(www\.)?github\.com$/i.test(url.hostname)) return null;

    const [owner, rawRepo] = url.pathname.split("/").filter(Boolean);
    const repo = rawRepo?.replace(/\.git$/i, "");
    if (!owner || !repo || !NAME.test(owner) || !NAME.test(repo)) return null;

    return { owner, repo };
}

function headers(): Record<string, string> {
    const h: Record<string, string> = {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Studly"
    };
    if (process.env.GITHUB_TOKEN) h.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    return h;
}

/** Each path segment is encoded, so "../" or "?" in a file name stay part of the name. */
function encodePath(path: string): string {
    return path.split("/").filter(Boolean).map(encodeURIComponent).join("/");
}

function repoPath({ owner, repo }: GitHubRepo): string {
    return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

async function request<T>(path: string, { notFound = "Not found on GitHub." } = {}): Promise<{ data: T, hasNext: boolean }> {
    let res: Response;
    try {
        res = await fetch(API + path, { headers: headers(), signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
        logger.warn({ err, path }, "GitHub request failed");
        throw new AppError("Couldn't reach GitHub, please try again.", 502);
    }

    if (res.ok) {
        const hasNext = /rel="next"/.test(res.headers.get("link") ?? "");
        return { data: (await res.json()) as T, hasNext };
    }

    const body = await res.json().catch(() => null) as { message?: string } | null;

    if ((res.status === 403 || res.status === 429) && (res.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(body?.message ?? ""))) {
        const reset = Number(res.headers.get("x-ratelimit-reset"));
        const minutes = reset ? Math.max(1, Math.ceil((reset * 1000 - Date.now()) / 60_000)) : null;
        throw new AppError(
            `GitHub's rate limit was reached${minutes ? `, try again in ${minutes} min` : ", try again later"}.`,
            429
        );
    }
    if (res.status === 404 || res.status === 401 || res.status === 403) {
        throw new AppError(notFound, 404);
    }
    if (res.status === 409) {
        // "Git Repository is empty."
        throw new AppError("This repository is empty.", 409);
    }

    logger.warn({ status: res.status, path, message: body?.message }, "GitHub error");
    throw new AppError("GitHub answered with an error, please try again.", 502);
}

const REPO_NOT_FOUND = "Repository not found on GitHub. Check the link — private repos only work if the server has a GitHub token with access.";

/* ---------- Mapping ---------- */

type RawUser = { login: string, avatar_url: string, html_url: string } | null;

const toUser = (u: RawUser) => (u ? { login: u.login, avatar_url: u.avatar_url, html_url: u.html_url } : null);

function toIssue(raw: any): GitHubIssue {
    return {
        number: raw.number,
        title: raw.title,
        state: raw.state,
        state_reason: raw.state_reason ?? null,
        is_pull_request: Boolean(raw.pull_request || raw.head),
        draft: Boolean(raw.draft),
        merged_at: raw.merged_at ?? raw.pull_request?.merged_at ?? null,
        user: toUser(raw.user),
        labels: (raw.labels ?? []).map((l: any) => ({ name: l.name, color: l.color, description: l.description ?? null })),
        comments: raw.comments ?? 0,
        created_at: raw.created_at,
        updated_at: raw.updated_at,
        closed_at: raw.closed_at ?? null,
        html_url: raw.html_url
    };
}

/* ---------- Public API ---------- */

async function count(repo: GitHubRepo, query: string): Promise<number | null> {
    try {
        const q = encodeURIComponent(`repo:${repo.owner}/${repo.repo} ${query}`);
        const { data } = await request<{ total_count: number }>(`/search/issues?q=${q}&per_page=1`);
        return data.total_count;
    } catch {
        // The search API has its own, smaller limit: the counts are optional.
        return null;
    }
}

async function getCounts(repo: GitHubRepo): Promise<GitHubCounts> {
    return cached(`counts:${repo.owner}/${repo.repo}`, 5 * 60_000, async () => {
        const [openIssues, closedIssues, openPulls, closedPulls] = await Promise.all([
            count(repo, "is:issue is:open"),
            count(repo, "is:issue is:closed"),
            count(repo, "is:pr is:open"),
            count(repo, "is:pr is:closed")
        ]);
        return {
            issues: { open: openIssues, closed: closedIssues },
            pulls: { open: openPulls, closed: closedPulls }
        };
    });
}

/** Repo details, branches and the open/closed counts of issues and PRs. */
async function getRepo(repo: GitHubRepo): Promise<GitHubRepoInfo> {
    return cached(`repo:${repo.owner}/${repo.repo}`, 2 * 60_000, async () => {
        const base = repoPath(repo);
        // The repo first, so a wrong link doesn't also spend the search limit.
        const { data: raw } = await request<any>(base, { notFound: REPO_NOT_FOUND });
        const [branches, counts] = await Promise.all([
            request<{ name: string }[]>(`${base}/branches?per_page=100`, { notFound: REPO_NOT_FOUND }),
            getCounts(repo)
        ]);

        return {
            owner: raw.owner?.login ?? repo.owner,
            name: raw.name,
            full_name: raw.full_name,
            description: raw.description ?? null,
            html_url: raw.html_url,
            homepage: raw.homepage || null,
            private: Boolean(raw.private),
            fork: Boolean(raw.fork),
            archived: Boolean(raw.archived),
            default_branch: raw.default_branch,
            language: raw.language ?? null,
            topics: raw.topics ?? [],
            license: raw.license?.spdx_id && raw.license.spdx_id !== "NOASSERTION" ? raw.license.spdx_id : raw.license?.name ?? null,
            stars: raw.stargazers_count ?? 0,
            forks: raw.forks_count ?? 0,
            watchers: raw.subscribers_count ?? 0,
            pushed_at: raw.pushed_at ?? null,
            branches: branches.data.map((b) => b.name),
            counts
        };
    });
}

/**
 * Every file and folder of the branch in one request, so the browser can
 * move through folders without asking again. `truncated` is set for very
 * large repos; the client then loads folders one by one with getContents.
 */
async function getTree(repo: GitHubRepo, ref: string): Promise<GitHubTree> {
    return cached(`tree:${repo.owner}/${repo.repo}@${ref}`, 2 * 60_000, async () => {
        try {
            const { data } = await request<any>(
                `${repoPath(repo)}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
                { notFound: "Branch not found on GitHub." }
            );
            return {
                sha: data.sha,
                truncated: Boolean(data.truncated),
                entries: (data.tree ?? []).map((e: any) => ({
                    path: e.path,
                    // "commit" entries are git submodules.
                    type: e.type === "tree" ? "dir" : e.type === "commit" ? "submodule" : "file",
                    size: e.size ?? null
                }))
            };
        } catch (err) {
            if (err instanceof AppError && err.statusCode === 409) return { sha: null, truncated: false, entries: [] };
            throw err;
        }
    });
}

function looksBinary(buffer: Buffer): boolean {
    // A NUL byte in the first 8 KB is how git itself guesses "binary".
    return buffer.subarray(0, 8000).includes(0);
}

/** A folder listing, or a file with its text (when it is text and not too large). */
async function getContents(repo: GitHubRepo, path: string, ref: string): Promise<GitHubContents> {
    return cached(`contents:${repo.owner}/${repo.repo}@${ref}:${path}`, 2 * 60_000, async () => {
        const encoded = encodePath(path);
        const { data } = await request<any>(
            `${repoPath(repo)}/contents/${encoded}?ref=${encodeURIComponent(ref)}`,
            { notFound: "File not found on GitHub." }
        );

        if (Array.isArray(data)) {
            return {
                kind: "dir",
                path,
                entries: data.map((e: any) => ({
                    path: e.path,
                    type: e.type === "dir" ? "dir" : e.type === "submodule" ? "submodule" : "file",
                    size: e.type === "file" ? e.size : null
                }))
            };
        }

        const base = {
            kind: "file" as const,
            path: data.path,
            name: data.name,
            size: data.size,
            sha: data.sha,
            html_url: data.html_url,
            download_url: data.download_url ?? null
        };

        if (data.type !== "file" || data.encoding !== "base64" || !data.content || data.size > MAX_TEXT_BYTES) {
            return { ...base, binary: false, too_large: data.size > MAX_TEXT_BYTES, content: null };
        }

        const buffer = Buffer.from(data.content, "base64");
        if (looksBinary(buffer)) return { ...base, binary: true, too_large: false, content: null };

        return { ...base, binary: false, too_large: false, content: buffer.toString("utf8") };
    });
}

/** GitHub pages read at most for one page of issues. */
const MAX_ISSUE_PAGES = 3;

/**
 * Issues only. GitHub's issues endpoint also returns PRs, which are left out,
 * so more GitHub pages are read until a page is filled. `page` is the GitHub
 * page to start at; `next_page` is where the next call continues.
 */
async function listIssues(repo: GitHubRepo, state: GitHubState, page: number): Promise<GitHubList> {
    return cached(`issues:${repo.owner}/${repo.repo}:${state}:${page}`, 60_000, async () => {
        const items: GitHubIssue[] = [];
        let current = page;
        let hasNext = true;

        for (let read = 0; read < MAX_ISSUE_PAGES && hasNext && items.length < PER_PAGE; read++, current++) {
            const result = await request<any[]>(
                `${repoPath(repo)}/issues?state=${state}&sort=created&direction=desc&per_page=100&page=${current}`,
                { notFound: REPO_NOT_FOUND }
            );
            items.push(...result.data.filter((raw) => !raw.pull_request).map(toIssue));
            hasNext = result.hasNext;
        }

        return { items, page, next_page: hasNext ? current : null };
    });
}

async function listPulls(repo: GitHubRepo, state: GitHubState, page: number): Promise<GitHubList> {
    return cached(`pulls:${repo.owner}/${repo.repo}:${state}:${page}`, 60_000, async () => {
        const { data, hasNext } = await request<any[]>(
            `${repoPath(repo)}/pulls?state=${state}&sort=created&direction=desc&per_page=${PER_PAGE}&page=${page}`,
            { notFound: REPO_NOT_FOUND }
        );
        return { items: data.map(toIssue), page, next_page: hasNext ? page + 1 : null };
    });
}

/** One issue or PR with its comments; PRs also get branches, stats and changed files. */
async function getIssue(repo: GitHubRepo, number: number): Promise<GitHubIssueDetails> {
    return cached(`issue:${repo.owner}/${repo.repo}#${number}`, 60_000, async () => {
        const base = `${repoPath(repo)}/issues/${number}`;
        const [{ data: raw }, { data: comments }] = await Promise.all([
            request<any>(base, { notFound: `#${number} not found on GitHub.` }),
            request<any[]>(`${base}/comments?per_page=100`, { notFound: `#${number} not found on GitHub.` })
        ]);

        const details: GitHubIssueDetails = {
            ...toIssue(raw),
            body: raw.body ?? "",
            comment_list: comments.map((c) => ({
                id: c.id,
                user: toUser(c.user),
                body: c.body ?? "",
                created_at: c.created_at,
                html_url: c.html_url
            })),
            pull: null
        };

        if (!raw.pull_request) return details;

        const pullBase = `${repoPath(repo)}/pulls/${number}`;
        const [{ data: pull }, { data: files }] = await Promise.all([
            request<any>(pullBase, { notFound: `#${number} not found on GitHub.` }),
            request<any[]>(`${pullBase}/files?per_page=100`, { notFound: `#${number} not found on GitHub.` })
        ]);

        details.draft = Boolean(pull.draft);
        details.merged_at = pull.merged_at ?? null;
        details.pull = {
            merged: Boolean(pull.merged),
            merged_by: toUser(pull.merged_by),
            head: pull.head?.label ?? pull.head?.ref ?? "",
            base: pull.base?.ref ?? "",
            commits: pull.commits ?? 0,
            additions: pull.additions ?? 0,
            deletions: pull.deletions ?? 0,
            changed_files: pull.changed_files ?? 0,
            files: files.map((f) => ({
                filename: f.filename,
                previous_filename: f.previous_filename ?? null,
                status: f.status,
                additions: f.additions,
                deletions: f.deletions,
                patch: typeof f.patch === "string" && f.patch.length <= MAX_PATCH_CHARS ? f.patch : null,
                patch_truncated: typeof f.patch === "string" && f.patch.length > MAX_PATCH_CHARS
            }))
        };

        return details;
    });
}

export = {
    parseRepoLink,
    getRepo,
    getTree,
    getContents,
    listIssues,
    listPulls,
    getIssue
};
