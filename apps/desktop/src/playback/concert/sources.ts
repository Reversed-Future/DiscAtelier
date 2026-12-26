import { invoke } from '../../invoke';
import { library } from '../../library/gateway';
import { optical } from '../../optical/gateway';
import { loadBlurayPlaylists } from '../../optical/blurayPlaylists';
import { videoDiscPages } from '../../video/physicalContents';
import type { Snapshot } from '../gateway';
import type { Cue } from './timeline';

export async function nativeChapters(s:Snapshot, signal:AbortSignal):Promise<Cue[]> {
  const { mountPoint, mediaToken, playlist } = s.source;
  if (mediaToken === 'local-video') {
    for (let retry=0; retry<6 && !signal.aborted; retry++) {
      const values = await invoke<[number,string][] | null>('concert_chapters', { session:s.sessionId });
      if (values) return values.length === 1 && !values[0][1].trim() ? [] :
        values.map(([time,name], i) => ({start:time/1000, unnamed:!name.trim(), title:name.trim() || '第 '+(i+1)+' 章'}));
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    return [];
  }
  // A BD menu can select a different performance than the longest playlist.
  const marks = playlist === 'dvd-menu' && s.dvdTitle
    ? await optical.dvdChapters(mountPoint, mediaToken, s.dvdTitle)
    : playlist.endsWith('.mpls')
      ? (await loadBlurayPlaylists(mountPoint,mediaToken)).find(row=>row.playlist === playlist)?.chapters
      : undefined;
  return marks && marks.length>1 ? marks.map(row => ({start:row.startSeconds, title:'第 '+row.index+' 章', unnamed:true})) : [];
}

export async function physicalSet(s:Snapshot) {
  const {mediaToken, mountPoint} = s.source;
  const binding = mediaToken === 'local-video' ? {copyId:mountPoint,discKey:null}
    : (await optical.presence()).find(row => row.mediaToken === mediaToken);
  if (!binding) return [];
  const copy = (await library.list({categoryId:'video',query:'',status:null})).copies.find(row=>row.id === binding.copyId);
  if (!copy) return [];
  const content = await library.content(copy.editionId);
  if (!content?.tracks.length) return [];
  return videoDiscPages(content.tracks,copy.edition)
    .filter(page => (!binding.discKey || page.key === binding.discKey) && page.tracks.length > 0)
    .map(page=>({name:page.name,rows:page.tracks.map(row=>({title:row.title,start:null})).filter(row=>row.title.trim())}));
}
