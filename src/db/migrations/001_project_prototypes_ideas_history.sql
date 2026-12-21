-- Prototypes (versions), ideas board with plans, comments and an activity
-- history for projects. Safe to run more than once.

BEGIN;

/* ---------- Prototypes ---------- */

CREATE TABLE IF NOT EXISTS project_prototypes (
    id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id  integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    -- 1, 2, 3… per project; shown as "v3".
    version     integer NOT NULL,
    title       varchar(120) NOT NULL,
    -- What changed / what this prototype is about (markdown).
    notes       varchar(10000),
    status      varchar(20) NOT NULL DEFAULT 'draft'
                CHECK (status IN ('draft', 'testing', 'approved', 'discarded')),
    -- Optional demo / build / design link.
    link        varchar(2000) CHECK (link IS NULL OR link ~* '^https?://'),
    created_by  integer REFERENCES users(id) ON DELETE SET NULL,
    createdat   timestamptz NOT NULL DEFAULT now(),
    updatedat   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (project_id, version)
);

CREATE TABLE IF NOT EXISTS project_prototype_files (
    id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    prototype_id  integer NOT NULL REFERENCES project_prototypes(id) ON DELETE CASCADE,
    name          varchar(255) NOT NULL,
    mimetype      varchar(255) NOT NULL DEFAULT 'application/octet-stream',
    data          bytea NOT NULL,
    uploaded_by   integer REFERENCES users(id) ON DELETE SET NULL,
    createdat     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_prototype_files_proto_idx ON project_prototype_files (prototype_id);

/* ---------- Ideas ---------- */

CREATE TABLE IF NOT EXISTS project_ideas (
    id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id           integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title                varchar(160) NOT NULL,
    description          varchar(5000),
    status               varchar(20) NOT NULL DEFAULT 'open'
                         CHECK (status IN ('open', 'approved', 'in_progress', 'done', 'rejected')),
    -- Plan, written once an idea is approved (markdown).
    implementation_plan  varchar(10000),
    test_plan            varchar(10000),
    -- Who approved / rejected it and why.
    decided_by           integer REFERENCES users(id) ON DELETE SET NULL,
    decided_at           timestamptz,
    decision_note        varchar(1000),
    created_by           integer REFERENCES users(id) ON DELETE SET NULL,
    createdat            timestamptz NOT NULL DEFAULT now(),
    updatedat            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_ideas_project_idx ON project_ideas (project_id);

CREATE TABLE IF NOT EXISTS project_idea_votes (
    idea_id    integer NOT NULL REFERENCES project_ideas(id) ON DELETE CASCADE,
    user_id    integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    createdat  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (idea_id, user_id)
);

-- Checklist of the plan: implementation steps and tests.
CREATE TABLE IF NOT EXISTS project_idea_tasks (
    id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    idea_id     integer NOT NULL REFERENCES project_ideas(id) ON DELETE CASCADE,
    kind        varchar(10) NOT NULL CHECK (kind IN ('implement', 'test')),
    text        varchar(300) NOT NULL,
    done        boolean NOT NULL DEFAULT false,
    done_by     integer REFERENCES users(id) ON DELETE SET NULL,
    done_at     timestamptz,
    created_by  integer REFERENCES users(id) ON DELETE SET NULL,
    createdat   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_idea_tasks_idea_idx ON project_idea_tasks (idea_id);

-- Which prototypes implement / try out which ideas.
CREATE TABLE IF NOT EXISTS project_idea_prototypes (
    idea_id       integer NOT NULL REFERENCES project_ideas(id) ON DELETE CASCADE,
    prototype_id  integer NOT NULL REFERENCES project_prototypes(id) ON DELETE CASCADE,
    linked_by     integer REFERENCES users(id) ON DELETE SET NULL,
    createdat     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (idea_id, prototype_id)
);
CREATE INDEX IF NOT EXISTS project_idea_prototypes_proto_idx ON project_idea_prototypes (prototype_id);

/* ---------- Comments on ideas and prototypes ---------- */

CREATE TABLE IF NOT EXISTS project_comments (
    id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id   integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    target_type  varchar(20) NOT NULL CHECK (target_type IN ('idea', 'prototype')),
    target_id    integer NOT NULL,
    body         varchar(4000) NOT NULL,
    author       integer REFERENCES users(id) ON DELETE SET NULL,
    createdat    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_comments_target_idx ON project_comments (project_id, target_type, target_id);

/* ---------- Activity history ---------- */

CREATE TABLE IF NOT EXISTS project_activity (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id    integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    actor         integer REFERENCES users(id) ON DELETE SET NULL,
    -- Kept so the entry still says who it was if the account is deleted.
    actor_name    varchar(100),
    -- e.g. "prototype.created", "idea.approved", "file.uploaded".
    action        varchar(40) NOT NULL,
    target_type   varchar(20),
    target_id     integer,
    -- Name of the thing at the time ("v3 · Login screen"), for search.
    target_label  varchar(200),
    -- Free text summary, searchable ("status draft → testing").
    summary       varchar(500),
    createdat     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_activity_project_idx ON project_activity (project_id, id DESC);

COMMIT;
