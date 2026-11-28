CREATE TABLE local_media (
    copy_id TEXT NOT NULL REFERENCES copies(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    label TEXT NOT NULL,
    episode INTEGER,
    track INTEGER,
    disc TEXT,
    file_size INTEGER,
    fingerprint TEXT,
    pending INTEGER NOT NULL DEFAULT 0 CHECK(pending IN (0,1)),
    PRIMARY KEY(copy_id,path),
    CHECK((file_size IS NULL) = (fingerprint IS NULL))
);
CREATE INDEX local_media_path ON local_media(path);
