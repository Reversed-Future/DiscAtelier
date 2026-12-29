import type { LibraryCopy } from '../library/types';
import { Cover } from '../collection/Cover';
import { ModelPreview } from '../models/ModelPreview';
import { useVideoMetadata } from './useVideoMetadata';
import type { VideoMetadata } from './gateway';
import { VideoPartCards } from './VideoPartCards';
export function VideoCollectionCover({item,metadata,distance = 4}: {item:LibraryCopy;distance?:number;metadata?:VideoMetadata|null}) {
  const loaded = useVideoMetadata(item.editionId,item.editionRevision,metadata === undefined && item.edition.categoryId === 'video');
  const value = metadata === undefined ? loaded.value : metadata;
  if (value?.parts?.length === 2) return <VideoPartCards item={item} metadata={value}/>;
  const cover = <Cover edition={item.edition} assetId={item.coverAssetId} distance={distance}/>;
  return item.modelAssetId ? <ModelPreview assetId={item.modelAssetId} authored={!item.coverAssetId} fallback={cover}/> : cover;
}
