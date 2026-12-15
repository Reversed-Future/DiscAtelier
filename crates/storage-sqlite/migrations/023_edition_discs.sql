-- Optional disc-face artwork for a physical edition. Kept separate from the
-- cover asset so the shelf/cover presentation remains unchanged.
CREATE TABLE edition_discs (
  edition_id TEXT PRIMARY KEY REFERENCES editions(id),
  asset_id TEXT NOT NULL REFERENCES assets(id)
);
CREATE INDEX edition_disc_asset ON edition_discs(asset_id);
