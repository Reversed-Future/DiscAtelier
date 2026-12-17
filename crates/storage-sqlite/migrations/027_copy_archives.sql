-- Physical condition belongs to a copy. Only the checklist is shared.
CREATE TABLE IF NOT EXISTS archive_versions (
    edition_id TEXT PRIMARY KEY REFERENCES editions(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS accessory_templates (
    edition_id TEXT NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
    id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
    expected INTEGER NOT NULL CHECK(expected BETWEEN 1 AND 9999),
    PRIMARY KEY (edition_id,id)
);
CREATE TABLE IF NOT EXISTS archive_entries (
    copy_id TEXT NOT NULL REFERENCES copies(id) ON DELETE CASCADE,
    id TEXT NOT NULL, disc_index INTEGER, details TEXT NOT NULL,
    PRIMARY KEY(copy_id,id), UNIQUE(copy_id,disc_index)
);
CREATE TABLE IF NOT EXISTS archive_photos (
    copy_id TEXT NOT NULL, entry_id TEXT NOT NULL, position INTEGER NOT NULL,
    role TEXT NOT NULL, asset_id TEXT NOT NULL REFERENCES assets(id),
    PRIMARY KEY(copy_id,entry_id,position),
    FOREIGN KEY(copy_id,entry_id) REFERENCES archive_entries(copy_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS archive_photo_asset ON archive_photos(asset_id);
