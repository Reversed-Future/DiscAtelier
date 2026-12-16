import { netease } from '../integrations/gateway';
import { library } from '../library/gateway';
import { invoke } from '../invoke';
import type { LocalBinding } from '../local/localQueue';
import { collectionQueue } from './collectionQueue';
import { mixedAlbum, playable, type MusicRequest } from './mixedQueue';

export async function loadMusic(request: MusicRequest) {
  const [page, files] = await Promise.all([
    library.list({ categoryId: 'music', status: null, query: '' }),
    invoke<LocalBinding[]>('local_files_get'),
  ]);
  const copies = page.copies.filter(copy => request.copyId ? copy.id === request.copyId : copy.editionId === request.editionId);
  // A history entry can identify only the edition. Do not mix files from
  // different physical copies when the exact copy isn't known.
  const copy = copies.length === 1 ? copies[0] : undefined;
  const editionId = copy?.editionId ?? request.editionId ?? '';
  const copyId = copy?.id ?? request.copyId;
  const data = editionId ? await netease.queueContext(editionId) : {
    media: [], title: '本地音乐', revision: 0, albums: [], links: [], bindings: [], tracks: [],
  };
  const rows = mixedAlbum(editionId, copyId, data, files, request.path);
  const selected = rows.find(row => request.key ? row.key === request.key :
    request.path ? row.path === request.path : !!request.songId && row.songId === request.songId);
  if (!selected || !playable(selected)) throw new Error('曲目关联已改变，请重新选择曲目。');
  const cloud = selected.songId ? collectionQueue(editionId, selected.songId, data.albums, data.links,
    data.tracks, data.bindings, data.media) : null;
  if (cloud) cloud.title = data.title;
  return { rows, selected, copy, cloud, revision: data.revision };
}
export type LoadedMusic = Awaited<ReturnType<typeof loadMusic>>;
