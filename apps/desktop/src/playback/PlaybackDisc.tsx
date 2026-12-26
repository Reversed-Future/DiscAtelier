import { useLayoutEffect, useRef, useState, type Ref } from 'react';
import type { LibraryCopy } from '../library/types';
import { useStaticArtwork } from '../library/useStaticArtwork';
import { reduced } from '../ui/motion';
import { downloadActions } from '../library/imageExport';
import { setContextActions } from '../ui/contextActions';
import { discArtwork } from './discArtwork';
import './discMaterial.css';

type Artwork = { id: string; url: string; face: boolean };

// On A → B → C, retarget A as well as B. All weights then follow the same
// curve and still add up to one, even when switching back mid-fade.
function useDiscLayers(loading: boolean, id: string, url: string, face: boolean) {
  const host = useRef<HTMLDivElement>(null);
  const [layers, setLayers] = useState<Artwork[]>([]);
  useLayoutEffect(() => {
    if (loading) return;
    const next = { id, url, face };
    const instant = reduced();
    setLayers(prev => {
      if (instant) return [next];
      if (prev[0]?.id === id) return prev;
      return [next, ...prev.filter(layer => layer.id !== id)];
    });
  }, [loading, id, url, face]);

  useLayoutEffect(() => {
    if (!host.current || !layers.length) return;
    const nodes = [...host.current.querySelectorAll<HTMLElement>('.audio-disc-layer')];
    const animations = nodes.map((node, index) => {
      const from = node.style.opacity || '0';
      const to = index === 0 ? '1' : '0';
      node.style.opacity = to;
      if (nodes.length === 1) return;
      return node.animate([{ opacity: from }, { opacity: to }], {
        duration: 220, easing: 'cubic-bezier(.25,.1,.25,1)',
      });
    });
    const incoming = animations[0];
    if (!incoming) return;
    incoming.onfinish = () => setLayers(prev => prev === layers ? [layers[0]] : prev);
    return () => {
      incoming.onfinish = null;
      nodes.forEach((node, i) => {
        node.style.opacity = getComputedStyle(node).opacity;
        animations[i]?.cancel();
      });
    };
  }, [layers]);
  return { host, layers };
}

export function PlaybackDisc({ copy, pending = false, discKey, rotor }: {
  copy?: LibraryCopy | null; pending?: boolean; discKey?: string | null; rotor: Ref<HTMLDivElement>;
}) {
  const faceId = pending ? null : discArtwork(copy, discKey);
  const face = useStaticArtwork('cover', faceId);
  const cover = useStaticArtwork('cover', !pending && (!faceId || face.failed) ? copy?.coverAssetId : null);
  const id = face.url ? 'face-' + faceId : 'cover-' + copy?.coverAssetId;
  const { host, layers } = useDiscLayers(pending || face.loading || cover.loading, id, face.url || cover.url, !!face.url);
  const image = layers[0];

  return <div ref={host} onContextMenu={e => {
    if (image?.face && faceId && image.id === id && copy) {
      const number = copy.discAssets?.find(row => row.assetId === faceId)?.discIndex;
      const title = [number && 'Disc ' + number, copy.edition.title].filter(Boolean).join(' · ');
      setContextActions(e, downloadActions('disc', title, { assetId: faceId }));
    }
  }} className={`audio-disc${image?.url ? ' has-artwork' : ''}${image?.face ? ' has-disc-artwork' : ''}${!image ? ' is-loading' : ''}`} aria-hidden="true">
    <div className="audio-disc-spin" ref={rotor}>
      {layers.map(layer => <div key={layer.id} className={`audio-disc-layer${layer.face ? ' printed' : ''}${!layer.url ? ' blank' : ''}`}>
        {layer.url && <img className="audio-disc-artwork" src={layer.url} alt="" draggable={false}/>}
        {!layer.face && <span/>}
      </div>)}
    </div>
    <i className="audio-disc-material"/>
  </div>;
}
