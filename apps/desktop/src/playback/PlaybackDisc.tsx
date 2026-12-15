import { useLayoutEffect, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { SwitchPane } from '../ui/SwitchPane';
import type { LibraryCopy } from '../library/types';
import { useStaticArtwork } from '../library/useStaticArtwork';
import { discArtwork } from './discArtwork';
import './discMaterial.css';

export function PlaybackDisc({ copy, discKey, spinning }: {
  copy?: LibraryCopy | null; discKey?: string | null; spinning: boolean;
}) {
  const faceId = discArtwork(copy, discKey);
  const face = useStaticArtwork('cover', faceId);
  const cover = useStaticArtwork('cover', !faceId || face.failed ? copy?.coverAssetId : null);
  const [image, setImage] = useState({ id: '', url: '', face: false });
  const loading = face.loading || cover.loading;
  const url = face.url || cover.url;
  const id = face.url ? 'face-' + faceId : 'cover-' + copy?.coverAssetId;
  useLayoutEffect(() => {
    if (!loading) setImage({ id, url, face: !!face.url });
  }, [loading, id, url, face.url]);

  return <div className={`audio-disc${image.url ? ' has-artwork' : ''}${image.face ? ' has-disc-artwork' : ''}${loading && !image.url ? ' is-loading' : ''}${spinning ? ' is-spinning' : ''}`} aria-hidden="true">
    <div className="audio-disc-spin">
      <AnimatePresence initial={false}>
        <SwitchPane key={image.id} className={`audio-disc-layer${image.face ? ' printed' : ''}`}>
          {image.url && <img className="audio-disc-artwork" src={image.url} alt="" draggable={false}/>}
          {!image.face && <span/>}
        </SwitchPane>
      </AnimatePresence>
    </div>
    <i className="audio-disc-material"/>
  </div>;
}
