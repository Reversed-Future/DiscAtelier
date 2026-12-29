import type { VideoMetadata } from '../video/gateway';
import { VideoPartCards } from '../video/VideoPartCards';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ModelHandle } from '../../../../packages/atelier-model-runtime';
import type { LibraryCopy } from '../library/types';
import { ModelView } from '../models/ModelView';
import { ModelPreview } from '../models/ModelPreview';
import { Cover } from './Cover';
import { ARTWORK_MOTION_DURATION, ARTWORK_MOTION_EASING, createArtworkMotion } from './artwork-motion';

export function useCollectionArtwork(item: LibraryCopy | undefined, active: boolean, inspecting: boolean, metadata: VideoMetadata | null, partId: string, instantFlip: boolean, covered = false) {
  const [container] = useState(() => { const node = document.createElement('div'); node.className = 'shared-artwork'; return node; });
  const [shelf, shelfRef] = useState<HTMLDivElement | null>(null);
  const [inspection, inspectionRef] = useState<HTMLDivElement | null>(null);
  const [phase, setPhase] = useState('shelf');
  const [busy, setBusy] = useState(false);
  const handle = useRef<ModelHandle | null>(null);
  const motion = useRef(createArtworkMotion());
  const revision = useRef(0);
  const ready = useCallback((value: ModelHandle | null) => { handle.current = value; }, []);
  useLayoutEffect(() => {
    const version = ++revision.current;
    if (!active || !item) { motion.current.cancel(); container.remove(); return; }
    // Keep the portal mounted while the item is current, even outside detail.
    // It lives detached from the document, so its cover stays decoded and the
    // next open can append it without a blank frame.
    if (!inspecting) {
      motion.current.cancel();
      container.remove();
      setPhase('shelf');
      return;
    }
    if (!inspection) return;
    const from = container.isConnected
      ? container.getBoundingClientRect()
      : shelf?.isConnected
        ? shelf.getBoundingClientRect()
        : inspection.getBoundingClientRect();
    motion.current.cancel();
    inspection.appendChild(container);
    handle.current?.setInteractive(false);
    container.dataset.item = item.id;
    container.dataset.category = item.edition.categoryId;
    setPhase('opening');
    void motion.current.move(container, from, container.getBoundingClientRect()).then(() => {
      if (revision.current === version) setPhase('inspection');
    });
  }, [active, item?.id, inspection, inspecting, shelf, container]);
  useEffect(() => () => { motion.current.cancel(); container.remove(); }, [container]);

  const prepareClose = async () => {
    ++revision.current;
    if (phase !== 'opening') await handle.current?.reset();
    setPhase('returning');
    const current = container.getBoundingClientRect();
    const dialog = inspection?.closest('dialog');
    // List mode has no shelf slot. Fade the shared cover out before closing;
    // removing it immediately looked abrupt.
    const destination = shelf?.isConnected ? shelf.getBoundingClientRect() : null;
    if (!destination) {
      motion.current.cancel();
      dialog?.setAttribute('data-departing', 'true');
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
        container.remove();
        return;
      }
      const animation = container.animate(
        [{ opacity: 1 }, { opacity: 0 }],
        { duration: ARTWORK_MOTION_DURATION, easing: ARTWORK_MOTION_EASING, fill: 'forwards' },
      );
      await animation.finished.catch(() => {});
      container.remove();
      // `fill: forwards` leaves opacity 0 on the detached node. Cancel it
      // before the next open or the reopened cover is invisible until close.
      animation.cancel();
      container.style.opacity = '';
      return;
    }
    // Keep the object in the modal top layer until it reaches its shelf slot.
    dialog?.setAttribute('data-departing', 'true');
    await motion.current.move(container, current, destination, true);
  };
  // Browsing uses persistent sleeve images. Only inspection needs the moving
  // portal, so changing selection cannot replace a visible decoded cover.
  const cover = item && <Cover edition={item.edition} assetId={item.coverAssetId} distance={0}
    inspecting={inspecting && (phase === 'inspection' || phase === 'returning')}/>;
  const portal = active && item ? createPortal(
    metadata?.parts?.length === 2 ? <VideoPartCards item={item} metadata={metadata} activeId={partId} instant={instantFlip}/> : item.modelAssetId
      ? <ModelView assetId={item.modelAssetId} enabled={inspecting} visible={inspecting && phase === 'inspection'} interactive={!covered && inspecting && phase === 'inspection'} onReady={ready} onBusy={setBusy} fallback={
        <ModelPreview assetId={item.modelAssetId} authored={!item.coverAssetId} fallback={cover}/>}/>
      : <div className="physical-case" data-category={item.edition.categoryId}>{cover}</div>,
    container,
  ) : null;
  return { portal, shelfRef, inspectionRef, prepareClose, busy };
}
