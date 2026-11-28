import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LibraryCopy } from '../library/types';
import type { ReleaseTrack } from '../metadata/gateway';
import { errorMessage } from '../library/gateway';
import { collectionDisc } from './collectionDiscGateway';
import { initialRoute, latestDisc, playbackDiscs, resolveDisc, type DiscBinding, type InsertedDisc, type PlaybackDisc } from './collectionDiscs';
import type { PlaybackController } from './usePlayback';

interface Waiting { key: string; label: string; choices: InsertedDisc[]; inserted: string; scanning: boolean }
const emptyTracks: ReleaseTrack[] = [];

function nextScan(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, 1500);
    signal.addEventListener('abort', done, { once: true });
    if (signal.aborted) done();
  });
}

export function useCollectionDiscPlayback(item: LibraryCopy, tracks: ReleaseTrack[] | undefined, player: PlaybackController, enabled: boolean) {
  const [bindings, setBindings] = useState<DiscBinding[]>([]);
  const [ready, setReady] = useState(false);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const readVersion = useRef(0);
  const request = useRef<AbortController | null>(null);
  const latest = useRef(player);
  useLayoutEffect(() => { latest.current = player; });
  const discs = useMemo(() => playbackDiscs(item.edition, tracks ?? emptyTracks, bindings), [item.edition, tracks, bindings]);
  const cancel = useCallback(() => {
    request.current?.abort(); request.current = null;
    setWaiting(null);
  }, []);
  useLayoutEffect(() => {
    cancel();
    return () => { request.current?.abort(); };
  }, [enabled, item.id, item.editionRevision, player.active, cancel]);
  useEffect(() => {
    if (!enabled) return;
    const version = ++readVersion.current;
    let live = true;
    setReady(false); setError('');
    collectionDisc.bookmarks(item.id).then(result => {
      if (live && version === readVersion.current) { setBindings(result); setReady(true); }
    }).catch(cause => { if (live && version === readVersion.current) setError(errorMessage(cause)); });
    return () => { live = false; };
  }, [item.id, item.editionRevision, player.active, player.open, enabled, retry]);

  async function begin(target: PlaybackDisc, claim?: InsertedDisc) {
    if (!enabled || latest.current.busy || latest.current.active) return;
    cancel();
    const pending = new AbortController();
    const signal = pending.signal;
    request.current = pending;
    ++readVersion.current;
    setError('');
    setWaiting({ key: target.key, label: target.label, choices: [], inserted: '', scanning: true });
    try {
      if (claim?.drive.medium) {
        const medium = claim.drive.medium;
        const route = initialRoute(medium);
        if (!route) throw Error('光盘没有可播放的内容。');
        await collectionDisc.assign(item.id, target.key, claim.drive.mountPoint, medium.token, route);
      }
      let lastInventory: string | undefined;
      while (!signal.aborted) {
        const inserted = await collectionDisc.drives();
        if (signal.aborted) return;
        const inventory = JSON.stringify(inserted);
        if (inventory !== lastInventory) {
          const fresh = await collectionDisc.bookmarks(item.id);
          if (signal.aborted) return;
          setBindings(fresh);
          const disc = playbackDiscs(item.edition, tracks ?? emptyTracks, fresh).find(d => d.key === target.key);
          if (!disc) throw Error('这张碟片的资料已更改，请重新选择。');
          const action = resolveDisc(item.id, disc, fresh, inserted);
          if (action.type === 'unavailable') throw Error('光盘里找不到上次播放的内容，请在光驱中选择播放列表。');
          if (action.type === 'play') {
            if (latest.current.active || latest.current.busy) throw Error('播放器正忙，请稍后再试。');
            setWaiting(null);
            const ok = await latest.current.start(action.mount, action.token, action.playlist, action.seconds, action.title, true, disc.bookmark?.durationSeconds ?? null);
            if (!ok && !signal.aborted) setError(latest.current.error || '无法开始播放，请检查光盘后重试。');
            return;
          }
          setWaiting({ key: target.key, label: target.label, choices: action.choices, inserted: action.inserted, scanning: false });
          lastInventory = inventory;
        }
        await nextScan(signal);
      }
    } catch (cause) {
      if (!signal.aborted) setError(errorMessage(cause));
    } finally {
      if (request.current === pending) { request.current = null; setWaiting(null); }
    }
  }
  return { discs, preferred: latestDisc(discs), waiting, error, ready, disabled: !ready || !enabled || player.active || player.busy,
    begin, cancel, reload: () => setRetry(n => n + 1) };
}

export type CollectionDiscPlayback = ReturnType<typeof useCollectionDiscPlayback>;
