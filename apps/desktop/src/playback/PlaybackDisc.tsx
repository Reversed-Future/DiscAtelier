import { useLayoutEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { LibraryCopy } from '../library/types';
import { useStaticArtwork } from '../library/useStaticArtwork';
import { discArtwork } from './discArtwork';
import './discMaterial.css';

export function PlaybackDisc({ copy, pending = false, discKey, spinning }: {
  copy?: LibraryCopy | null; pending?: boolean; discKey?: string | null; spinning: boolean;
}) {
  const reduced = useReducedMotion();
  const faceId = pending ? null : discArtwork(copy, discKey);
  const face = useStaticArtwork('cover', faceId);
  const cover = useStaticArtwork('cover', !pending && (!faceId || face.failed) ? copy?.coverAssetId : null);
  const [image, setImage] = useState<{ id: string; url: string; face: boolean }>();
  const loading = pending || face.loading || cover.loading;
  const url = face.url || cover.url;
  const id = face.url ? 'face-' + faceId : 'cover-' + copy?.coverAssetId;
  useLayoutEffect(() => {
    if (!loading) setImage({ id, url, face: !!face.url });
  }, [loading, id, url, face.url]);

  return <div className={`audio-disc${image?.url ? ' has-artwork' : ''}${image?.face ? ' has-disc-artwork' : ''}${!image ? ' is-loading' : ''}${spinning ? ' is-spinning' : ''}`} aria-hidden="true">
    <div className="audio-disc-spin">
      {image && <AnimatePresence initial={false}>
        <motion.div key={image.id} className={`audio-disc-layer${image.face ? ' printed' : ''}`}
          initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : .28, ease: 'easeInOut' }}>
          {image.url && <img className="audio-disc-artwork" src={image.url} alt="" draggable={false}/>}
          {!image.face && <span/>}
        </motion.div>
      </AnimatePresence>}
    </div>
    <i className="audio-disc-material"/>
  </div>;
}
