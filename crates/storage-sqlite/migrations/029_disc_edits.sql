-- Old discs keep their rendered print. Editing a photo stores the source separately.
ALTER TABLE edition_discs ADD COLUMN source_asset_id TEXT REFERENCES assets(id);
ALTER TABLE edition_discs ADD COLUMN edit_json TEXT CHECK ((edit_json IS NULL) = (source_asset_id IS NULL));
CREATE INDEX edition_disc_source ON edition_discs(source_asset_id);
