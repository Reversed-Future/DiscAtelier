import type { LibraryCopy } from '../../library/types';
import { invoke } from '../../invoke';

import type { Archive, Entry } from './records';

export const getArchive = (copyId: string) => invoke<Archive>('library_archive', { copyId });
export const saveArchive = (item: LibraryCopy, revision: number, entry: Entry, remove: boolean) =>
  invoke<Archive>('library_archive_save', { change: { copyId: item.id, editionRevision: item.editionRevision, revision, entry, remove } });

export const getArchiveNames = () => invoke<string[]>('library_archive_names');
