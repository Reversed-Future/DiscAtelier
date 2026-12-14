-- Disc faces are stored per physical CD, using the zero-based media position.
-- Older rows represented a single face for the whole edition; migrate them to
-- the first media slot so existing libraries keep working.
CREATE TABLE edition_discs_v2 (
  edition_id TEXT NOT NULL REFERENCES editions(id),
  disc_index INTEGER NOT NULL,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  PRIMARY KEY (edition_id, disc_index)
);
INSERT INTO edition_discs_v2(edition_id, disc_index, asset_id)
  SELECT edition_id, 0, asset_id FROM edition_discs;
DROP TABLE edition_discs;
ALTER TABLE edition_discs_v2 RENAME TO edition_discs;
CREATE INDEX edition_disc_asset ON edition_discs(asset_id);
