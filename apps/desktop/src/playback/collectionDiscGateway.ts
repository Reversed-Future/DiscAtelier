import { invoke } from '../invoke';
import type { DiscBinding, InsertedDisc } from './collectionDiscs';

export const collectionDisc = {
  bookmarks: (copyId: string) => invoke<DiscBinding[]>('disc_playback_bookmarks', { copyId }),
  drives: () => invoke<InsertedDisc[]>('disc_playback_drives'),
  assign: (copyId: string, discKey: string, mountPoint: string, token: string, playlist: string, cdMatch?: { revision: number; linked: boolean }) =>
    invoke<void>('disc_playback_assign', { copyId, discKey, mountPoint, token, playlist, cdMatch }),
};
