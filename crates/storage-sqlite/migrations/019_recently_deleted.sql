CREATE TABLE recently_deleted (
    deletion_id TEXT PRIMARY KEY NOT NULL,
    copy_id TEXT NOT NULL UNIQUE REFERENCES copies(id) ON DELETE CASCADE,
    deleted_at INTEGER NOT NULL CHECK (deleted_at >= 0)
);
CREATE INDEX recently_deleted_age ON recently_deleted(deleted_at);

CREATE VIEW active_copies AS
SELECT c.* FROM copies c
WHERE NOT EXISTS (SELECT 1 FROM recently_deleted d WHERE d.copy_id = c.id);

-- A reimport gets its own editable edition while the old one is in the bin.
-- Restoring the old copy must preserve both versions and their source metadata.
CREATE TABLE saved_edition_sources (
    edition_id TEXT PRIMARY KEY NOT NULL REFERENCES editions(id),
    provider_id TEXT NOT NULL,
    external_id TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);
INSERT INTO saved_edition_sources SELECT edition_id,provider_id,external_id,fetched_at FROM edition_sources;
DROP TABLE edition_sources;
ALTER TABLE saved_edition_sources RENAME TO edition_sources;
CREATE INDEX edition_source_lookup ON edition_sources(provider_id,external_id);
