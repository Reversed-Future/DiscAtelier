CREATE TABLE edition_tags (
    edition_id TEXT NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    tag TEXT NOT NULL,
    PRIMARY KEY (edition_id, tag),
    UNIQUE (edition_id, position)
);
