import { invoke } from '../invoke';
import type { CopyDraft, EditionDraft, EditionSource, LibraryCopy } from '../library/types';
export interface ImportPreview { token: string; edition: EditionDraft; source: EditionSource; existing: LibraryCopy | null; cover: string | null; coverError?: string | null }
export interface ImportCopyRequest {
  physical?: import('../library/types').PhysicalDraft;
  neteaseAlbumId?: number | null;
  requestId: string; token: string; edition: EditionDraft; copy: CopyDraft; cover: string | null; model: string | null; modelToken?: string | null;
  existingEditionId: string | null; expectedRevision: number | null;
}
export interface MetadataSearch { mode: string; query: string; page: number }
export type ReleaseSource = 'Discogs' | 'MusicBrainz';
export interface SearchResult { id: number | string; title: string; thumb: string; cover_image: string; country: string; year: string; catno: string; format: string[]; type: string }
export interface MetadataResults { results: SearchResult[]; pagination: { page: number; pages: number; items: number } }
export interface ReleaseCredit { name: string; anv: string; role: string; tracks: string }
export interface ReleaseCompany { name: string; entity_type_name: string; catno: string }
export interface ReleaseTrack { heading_kind?: 'disc' | 'section'; disc_number?: number | null; title: string; position: string; duration: string; type_: string; sub_tracks?: ReleaseTrack[]; extraartists?: ReleaseCredit[] }
export interface EditionContent { game?: import('../game/catalog').GameMetadata; genres: string[]; styles: string[]; tracks: ReleaseTrack[]; credits: ReleaseCredit[]; companies: ReleaseCompany[]; notes: string; detailsLoaded: boolean }
export interface MetadataRelease {
  extraartists: ReleaseCredit[]; companies: ReleaseCompany[]; notes: string;
  genres: string[]; styles: string[];
  id: number | string; title: string; country: string; released: string;
  artists: { name: string; anv: string; join: string }[];
  formats: { name: string; qty: string; descriptions: string[]; text: string }[];
  labels: { name: string; catno: string }[];
  identifiers: { type: string; value: string; description: string }[];
  tracklist: ReleaseTrack[];
  images: { type: string; uri: string; uri150: string }[];
}
export const discogs = {
  updateEdition: (request: import('../library/types').UpdateEdition, token: string, content: EditionContent, metadata: import('../video/gateway').VideoMetadata | null, musicLinks: import('../integrations/gateway').MusicLinkSelection | null = null) => invoke<string>('discogs_update_edition', { request, token, content, metadata, musicLinks }),
  completeContent: (editionId: string, id: number) => invoke<EditionContent>('discogs_complete_content', { editionId, id }),
  prepareImport: (id: number, categoryId: string, refreshCover = false) => invoke<ImportPreview>('discogs_prepare_import', { id, categoryId, refreshCover }),
  retryCover: (id: number) => invoke<string | null>('discogs_retry_cover', { id }),
  importCopy: (request: ImportCopyRequest, content: EditionContent | null = null) => invoke<string>('discogs_import', { request, content }),
  openRelease: (id: number) => invoke<void>('discogs_open_release', { id }),
  openTokenPage: () => invoke<void>('discogs_open_token_page'),
  configured: () => invoke<boolean>('discogs_configured'),
  saveToken: (token: string) => invoke<void>('discogs_save_token', { token }),
  forgetToken: () => invoke<void>('discogs_forget_token'),
  search: (request: MetadataSearch, lookupId?: string) => invoke<MetadataResults>('discogs_search', { request, lookupId }),
  release: (id: number, lookupId?: string) => invoke<MetadataRelease>('discogs_release', { id, lookupId }),
};
