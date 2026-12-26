import { invoke } from '../invoke';
import type { ImportPreview, MetadataRelease, MetadataResults, MetadataSearch } from './gateway';

export { releaseId } from './releaseQuery';

export const musicbrainz = {
  search: (request: MetadataSearch, lookupId: string) => invoke<MetadataResults>('musicbrainz_search', { request, lookupId }),
  release: (id: string, lookupId: string) => invoke<MetadataRelease>('musicbrainz_release', { id, lookupId }),
  prepareImport: (id: string, refreshCover: boolean) => invoke<ImportPreview>('musicbrainz_prepare_import', { id, refreshCover }),
  artwork: (id: string, size: 250 | 500) => invoke<string | null>('musicbrainz_cover', { id, size }),
  retryCover: (id: string) => invoke<string | null>('musicbrainz_cover', { id }),
  openRelease: (id: string) => invoke<void>('musicbrainz_open_release', { id }),
};
