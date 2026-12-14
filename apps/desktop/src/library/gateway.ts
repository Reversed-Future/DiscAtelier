import { invoke, isTauri, wasReported } from '../invoke';
import type { LibraryGateway } from './types';
import { logEvent } from '../logging';

/** All storage access crosses this port; UI cannot issue SQL or filesystem calls. */
export const library: LibraryGateway = {
  manageTag: (original, replacement) => invoke('library_manage_tag', { original, replacement }),
  availableTags: () => invoke('library_available_tags'),
  move: (copyId,beforeId) => invoke('library_move', {copyId,beforeId}),
  content: editionId => invoke('library_content', { editionId }),
  saveContent: (editionId, content) => invoke('library_content_save', { editionId, content }),
  backups: () => invoke('library_backups'),
  prepareRestore: path => invoke('library_prepare_restore', { path }),
  restore: token => invoke('library_restore', { token }),
  list: ({ tags, tagMatchMode, artist, ...query }) => invoke('library_list', { query, tags, tagMatchMode, artist }),
  create: request => invoke('library_create', { request }),
  updatePurchases: (requestId, purchases) => invoke('library_update_purchases', { requestId, purchases }),
  update: request => invoke('library_update', { request }),
  recentlyDeleted: () => invoke('library_recently_deleted'),
  restoreDeleted: deletionId => invoke('library_restore_deleted', { deletionId }),
  purgeDeleted: deletionIds => invoke('library_purge_deleted', { deletionIds }),
  delete: request => invoke('library_delete', { request }),
  updateEdition: (request, content, musicLinks = null) => invoke('library_update_edition', { request, content: content ?? null, musicLinks }),
  model: (assetId, preview) => invoke('library_model', { assetId, preview }),
  cover: assetId => invoke('library_cover', { assetId }),
  disc: assetId => invoke('library_disc', { assetId }),
  setDisc: (editionId, discIndex, dataUrl) => invoke('library_set_disc', { editionId, discIndex, dataUrl }),
  removeDisc: (editionId, discIndex) => invoke('library_remove_disc', { editionId, discIndex }),
  backup: () => invoke('library_backup'),
};
export const desktopAvailable = isTauri;
export function errorMessage(error: unknown): string {
  let message = '操作未完成，请重试。';
  if (typeof error === 'string') message = error;
  else if (typeof error === 'object' && error !== null) {
    const value = error as { message?: unknown; error?: unknown };
    if (typeof value.message === 'string' && value.message) message = value.message;
    // Tauri and a few native bridges wrap the AppError one level deeper.
    else if (value.error !== undefined && value.error !== error) message = errorMessage(value.error);
  }
  if (!wasReported(error)) logEvent('warn', 'ui', message);
  return message;
}
