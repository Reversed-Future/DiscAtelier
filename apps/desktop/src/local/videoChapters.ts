import { video } from '../video/gateway';
import { mergeEpisodes } from '../video/mergedEpisodes';
import { videoWorks } from '../video/sources';
import { chapterOptions } from './collectionEpisodes';
import type { TrackTitle } from './match';

/** Read saved video chapter metadata as options for a manual local association. */
export async function loadVideoChapters(editionId: string): Promise<TrackTitle[]> {
  const metadata = await video.metadata(editionId);
  return chapterOptions(mergeEpisodes(videoWorks(metadata), metadata?.chapterLinks));
}
