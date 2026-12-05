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

export function useCollectionDiscPlayback(item: LibraryCopy, tracks: ReleaseTrack[] | undefined, player: PlaybackController, available: boolean, interactive: boolean) {
  const enabled = available && interactive;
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
  }, [enabled, item.id, item.editionRevision, cancel]);
  const token = player.snapshot?.source.mediaToken;
  const playingBoundDisc = player.active && bindings.some(binding => binding.mediaToken === token);
  useEffect(() => {
    if (!available) return;
    const version = ++readVersion.current;
    let live = true;
    setError('');
    collectionDisc.bookmarks(item.id).then(result => {
      if (live && version === readVersion.current) { setBindings(result); setReady(true); }
    }).catch(cause => { if (live && version === readVersion.current) setError(errorMessage(cause)); });
    return () => { live = false; };
  }, [item.id, item.editionRevision, playingBoundDisc, available, retry]);

  async function begin(target: PlaybackDisc, claim?: InsertedDisc) {
    if (!enabled || latest.current.busy) return;
    const current = latest.current.snapshot;
    if (latest.current.active && current && bindings.some(b => b.discKey === target.key && b.mediaToken === current.source.mediaToken)) {
      const { mountPoint, mediaToken, playlist } = current.source;
      await latest.current.start(mountPoint, mediaToken, playlist);
      return;
    }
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
            if (latest.current.busy) throw Error('播放器正忙，请稍后再试。');
            setWaiting(null);
            await latest.current.start(action.mount, action.token, action.playlist, action.seconds, action.title, disc.bookmark?.durationSeconds ?? null);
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
  return { discs, preferred: latestDisc(discs), waiting, error, ready, disabled: !ready || !enabled || player.busy,
    begin, cancel, reload: () => setRetry(n => n + 1) };
}

export type CollectionDiscPlayback = ReturnType<typeof useCollectionDiscPlayback>;
