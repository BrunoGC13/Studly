-- Optional image gallery per prototype (screenshots, photos of sketches…).
-- Kept apart from the prototype's files so they can be shown inline.
-- Safe to run more than once.

BEGIN;

CREATE TABLE IF NOT EXISTS project_prototype_images (
    id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    prototype_id  integer NOT NULL REFERENCES project_prototypes(id) ON DELETE CASCADE,
    name          varchar(255) NOT NULL,
    -- Detected from the file's bytes, never taken from the upload.
    mimetype      varchar(50) NOT NULL
                  CHECK (mimetype IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif')),
    data          bytea NOT NULL,
    caption       varchar(300),
    -- Gallery order; the lowest is the cover image.
    position      integer NOT NULL DEFAULT 0,
    uploaded_by   integer REFERENCES users(id) ON DELETE SET NULL,
    createdat     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_prototype_images_proto_idx ON project_prototype_images (prototype_id, position, id);

COMMIT;
