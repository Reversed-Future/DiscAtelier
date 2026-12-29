import { useState } from 'react';
import type { EditionDraft } from '../library/types';
import { useStaticArtwork } from '../library/useStaticArtwork';
import { useShelfCover } from '../library/useShelfCover';
import { portraitCover } from '../library/coverShape';

interface Props {
  edition: EditionDraft;
  assetId?: string | null;
  distance?: number;
  inspecting?: boolean;
}

export function Cover({ edition, assetId, distance, inspecting }: Props) {
  const preview = useShelfCover(distance === undefined ? null : assetId, distance ?? 0);
  // The detached inspection portal follows the selection. Only request the
  // original once it opens, keeping the decoded sleeve until the original is ready.
  const original = useStaticArtwork('cover', preview === null || inspecting ? assetId : null);
  const source = original.url || preview;
  const [waitingOnMount] = useState(!source);
  if (source || original.loading || preview === undefined) return <div className="cover-art"
    data-portrait={portraitCover(edition)} data-loaded={!!source} data-reveal={waitingOnMount} aria-hidden={!source}>
    {source && <img src={source} alt={`${edition.title} 封面`} draggable={false} decoding="async"/>}
  </div>;
  return <div className="cover-art empty-cover" data-portrait={portraitCover(edition)}>
    <span>{edition.media.map(medium => medium.carrierId.toUpperCase()).join(' · ')}</span>
    <strong>{edition.title}</strong>
    <small>{edition.creator || edition.editionLabel}</small>
  </div>;
}
