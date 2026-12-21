export interface GitHubRepo {
    owner: string,
    repo: string
}

export type GitHubState = "open" | "closed" | "all";

export interface GitHubUser {
    login: string,
    avatar_url: string,
    html_url: string
}

/** null when GitHub's search API (its own, smaller rate limit) didn't answer. */
export interface GitHubCounts {
    issues: { open: number | null, closed: number | null },
    pulls: { open: number | null, closed: number | null }
}

export interface GitHubRepoInfo {
    owner: string,
    name: string,
    full_name: string,
    description: string | null,
    html_url: string,
    homepage: string | null,
    private: boolean,
    fork: boolean,
    archived: boolean,
    default_branch: string,
    language: string | null,
    topics: string[],
    license: string | null,
    stars: number,
    forks: number,
    watchers: number,
    pushed_at: string | null,
    branches: string[],
    counts: GitHubCounts
}

export interface GitHubEntry {
    path: string,
    type: "dir" | "file" | "submodule",
    size: number | null
}

export interface GitHubTree {
    sha: string | null,
    /** Set for very large repos: not every entry is included. */
    truncated: boolean,
    entries: GitHubEntry[]
}

export type GitHubContents =
    | { kind: "dir", path: string, entries: GitHubEntry[] }
    | {
        kind: "file",
        path: string,
        name: string,
        size: number,
        sha: string,
        html_url: string,
        download_url: string | null,
        binary: boolean,
        too_large: boolean,
        /** UTF-8 text; null for binary or too large files. */
        content: string | null
    };

export interface GitHubLabel {
    name: string,
    color: string,
    description: string | null
}

export interface GitHubIssue {
    number: number,
    title: string,
    state: "open" | "closed",
    /** "completed", "not_planned", "reopened"… (issues only) */
    state_reason: string | null,
    is_pull_request: boolean,
    draft: boolean,
    merged_at: string | null,
    user: GitHubUser | null,
    labels: GitHubLabel[],
    comments: number,
    created_at: string,
    updated_at: string,
    closed_at: string | null,
    html_url: string
}

export interface GitHubList {
    items: GitHubIssue[],
    page: number,
    /** Page to ask for next; null when there is nothing more. */
    next_page: number | null
}

export interface GitHubComment {
    id: number,
    user: GitHubUser | null,
    body: string,
    created_at: string,
    html_url: string
}

export interface GitHubPullFile {
    filename: string,
    previous_filename: string | null,
    status: string,
    additions: number,
    deletions: number,
    /** Unified diff; null for binary files or when it is too long. */
    patch: string | null,
    patch_truncated: boolean
}

export interface GitHubIssueDetails extends GitHubIssue {
    body: string,
    comment_list: GitHubComment[],
    pull: {
        merged: boolean,
        merged_by: GitHubUser | null,
        head: string,
        base: string,
        commits: number,
        additions: number,
        deletions: number,
        changed_files: number,
        files: GitHubPullFile[]
    } | null
}
