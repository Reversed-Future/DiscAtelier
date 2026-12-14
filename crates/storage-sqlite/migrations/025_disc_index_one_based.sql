-- Media positions are one-based in the media table. Normalise the legacy
-- single-face row migrated by 024 as CD 1.
UPDATE edition_discs SET disc_index = 1 WHERE disc_index = 0;
