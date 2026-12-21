-- AI chat about a saved summary or quiz. Safe to run more than once.

BEGIN;

CREATE TABLE IF NOT EXISTS study_chat_messages (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner        integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_type  varchar(10) NOT NULL CHECK (target_type IN ('summary', 'quiz')),
    -- summaries.id or quizzes.id; removed by the services with the item.
    target_id    integer NOT NULL,
    role         varchar(10) NOT NULL CHECK (role IN ('user', 'assistant')),
    content      text NOT NULL,
    -- Cleared by the student: not shown any more, but still counted for today's limit.
    hidden       boolean NOT NULL DEFAULT false,
    createdat    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE study_chat_messages ADD COLUMN IF NOT EXISTS hidden boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS study_chat_target_idx ON study_chat_messages (owner, target_type, target_id, id);
-- For the daily message limit.
CREATE INDEX IF NOT EXISTS study_chat_daily_idx ON study_chat_messages (owner, createdat) WHERE role = 'user';

COMMIT;
