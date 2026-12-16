import { useEffect, useRef, useState } from 'react';
import { invoke } from '../invoke';
import type { SleepTimer } from './useSleepTimer';
import { netease } from '../integrations/gateway';
import { errorMessage } from '../library/gateway';
import { isActive, type HistoryStart, type Snapshot } from './gateway';
import { emptyHistory, historyKey, parseHistory, rememberAlbum, type QueueAlbum, type RepeatMode } from './musicQueue';
import { automaticNext, adjacent, enqueue, refreshQueue, playingSource, type MusicRequest, type MusicRow, type AudioSource, type Placement } from './mixedQueue';
import { loadMusic, type LoadedMusic } from './loadMusic';

// Local file bindings stay in memory. Only cloud metadata goes to historyKey.
type DockAlbum = QueueAlbum | { editionId: string; title: string; rows: MusicRow[] };

interface Engine {
  sleep: SleepTimer;
  notify?(message: string): void;
  snapshot: Snapshot | null; busy: boolean;
  start(row: MusicRow, source: AudioSource, session?: string, bookmark?: HistoryStart, handoff?: string, fallback?: boolean): Promise<boolean>;
}
export function useMusicQueue(engine: Engine) {
  const [history, setHistory] = useState(() => {
    try {
      const saved = localStorage.getItem(historyKey);
      const history = parseHistory(saved);
      if (!saved && localStorage.getItem('discatelier.local-repeat') === 'one') history.mode = 'one';
      return history;
    } catch { return emptyHistory(); }
  });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [switching, setSwitching] = useState<AudioSource>();
  const [error, setError] = useState('');
  const [albums, setAlbums] = useState<DockAlbum[]>(history.albums);
  const [album, setAlbum] = useState<LoadedMusic>();
  const [{ entries }, setQueue] = useState<{ entries: MusicRow[]; custom: boolean }>({ entries: [], custom: false });
  const pending = useRef(false), handled = useRef('');
  const live = useRef(true), generation = useRef(0);
  const snapshot = engine.snapshot;
  // A preloaded track can start natively between polls. Render its cached row
  // immediately while refreshing the album, preserving the disc and queue.
  const adopted = album && playingSource(album.selected, snapshot?.source) ? album.selected : undefined;
  const activeTrack = adopted ?? album?.rows.find(row => playingSource(row, snapshot?.source));
  const source = activeTrack && playingSource(activeTrack, snapshot?.source);
  const currentKey = useRef(activeTrack?.key); currentKey.current = activeTrack?.key;
  const latest = useRef(engine); latest.current = engine;
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { try { localStorage.setItem(historyKey, JSON.stringify(history)); } catch { /* session only */ } }, [history]);

  function adopt(value: LoadedMusic, online: boolean) {
    setAlbum(value);
    const { selected, rows, cloud } = value;
    setAlbums(prev => rememberAlbum(prev, { editionId: selected.editionId, title: selected.album, rows }));
    if (cloud && online) setHistory(prev => ({ ...prev, albums: rememberAlbum(prev.albums, cloud) }));
    setQueue(prev => refreshQueue(prev, rows, selected));
  }

  async function play(request: MusicRequest, preferred?: AudioSource, session?: string, bookmark?: HistoryStart) {
    if (pending.current || latest.current.busy) return false;
    pending.current = true; setBusy(true); setError('');
    generation.current++;
    if (session && preferred && preferred !== source) setSwitching(preferred);
    try {
      const value = await loadMusic(request);
      if (!live.current) return false;
      const { selected, cloud, revision } = value;
      const current = latest.current.snapshot;
      const same = !bookmark && isActive(current?.phase) && playingSource(selected, current?.source);
      const target = preferred ?? (same || (selected.path ? 'local' : 'netease'));
      if (target === 'local' ? !selected.path : !cloud) throw new Error('此音源已不可用。');
      const handoff = same && target !== same ? current?.sessionId : undefined;
      if (cloud && (target === 'netease' || !preferred)) {
        await netease.rememberQueue(selected.editionId, revision, cloud.tracks.map(t => t.id));
      }
      if (!live.current) return false;
      const success = await latest.current.start(selected, target, session, bookmark, handoff, !preferred && !!cloud);
      if (success && live.current) adopt(value, target === 'netease');
      return success;
    } catch (cause) {
      if (live.current) { setError(errorMessage(cause)); if (!session) setOpen(true); }
      return false;
    } finally { pending.current = false; if (live.current) { setBusy(false); setSwitching(undefined); } }
  }

  // Adopt sessions launched by native tools, and refresh bindings in place.
  useEffect(() => {
    if (!snapshot) return;
    const { mountPoint, playlist, mediaToken } = snapshot.source;
    const request: MusicRequest | null = mediaToken === 'local-audio' ? { copyId: mountPoint, path: playlist.slice('local:'.length) }
      : playlist.startsWith('netease-song:') ? { editionId: mountPoint, songId: Number(playlist.slice('netease-song:'.length)) } : null;
    if (!request) return;
    const queued = activeTrack ?? entries.find(row => playingSource(row, snapshot.source));
    if (queued) { request.copyId = queued.copyId; request.key = queued.key; }
    function refresh() {
      if (!request || pending.current) return;
      const version = ++generation.current;
      void loadMusic(request).then(value => {
        if (live.current && generation.current === version) adopt(value, !!request.songId);
      }).catch(cause => { if (live.current && generation.current === version) setError(errorMessage(cause)); });
    }
    if (!adopted && !busy) refresh();
    window.addEventListener('local-files-changed', refresh);
    return () => { generation.current++; window.removeEventListener('local-files-changed', refresh); };
  }, [snapshot?.sessionId, busy, activeTrack?.key]);

  const intent = useRef(0);
  const planned = activeTrack && automaticNext(entries, activeTrack, history.mode, engine.sleep.plan.mode);
  const sessionId = snapshot?.sessionId;
  const canPrepare = isActive(snapshot?.phase) && !!activeTrack;
  useEffect(() => {
    if (!sessionId || !canPrepare) return;
    let live = true;
    const next = planned ? {
      editionId: planned.editionId, copyId: planned.copyId, songId: planned.songId,
      path: planned.key === activeTrack?.key && source === 'netease' ? undefined : planned.path,
    } : null;
    void invoke<void>('music_prepare_next', { sessionId, next, intent: ++intent.current }).catch(() => {
      if (live) latest.current.notify?.('预读未完成，将在曲末重试。');
    });
    return () => { live = false; };
  }, [sessionId, canPrepare, activeTrack?.key, planned?.key, planned?.songId, planned?.path, source]);

  function step(direction: number, automatic = false) {
    if (!activeTrack || !snapshot) return;
    const next = automatic ? planned : adjacent(entries, activeTrack.key, direction);
    if (next) void play(next, next.key === activeTrack.key ? source : undefined, snapshot.sessionId);
  }
  useEffect(() => {
    if (snapshot?.phase !== 'ended' || !activeTrack || busy || engine.busy || handled.current === snapshot.sessionId) return;
    handled.current = snapshot.sessionId;
    const plan = engine.sleep.planRef.current;
    if (plan.mode === 'track' || (plan.mode === 'album' && !planned) ||
        (plan.mode === 'countdown' && Date.now() >= plan.deadline)) {
      engine.sleep.complete(snapshot.sessionId);
      return;
    }
    step(1, true);
  }, [snapshot, activeTrack, busy, engine.busy]);

  function reorder(rows: MusicRow[]) {
    setQueue({ entries: rows, custom: true });
  }
  function add(row: MusicRow, placement: Placement) {
    if (currentKey.current === row.key) return;
    const key = currentKey.current;
    setQueue(prev => ({ entries: enqueue(prev.entries, row, key, placement), custom: true }));
    latest.current.notify?.(placement === 'next' ? '下一首播放 · ' + row.title : '已添加到队列末尾 · ' + row.title);
  }
  async function addRecent(editionId: string, songId: number, where: Placement) {
    try {
      const result = await loadMusic({ editionId, songId });
      if (live.current) add(result.selected, where);
    } catch (cause) { if (live.current) setError(errorMessage(cause)); }
  }
  const current = source === 'netease' ? album?.cloud ?? undefined : undefined;
  return { albums, current, songId: current?.lastSongId ?? null, mode: history.mode, busy, error, open, setOpen,
    entries, activeTrack, source, switching, album, step, add, addRecent, reorder,
    playRecent: (editionId: string, songId: number) => void play({ editionId, songId }),
    start: (editionId: string, songId: number, session?: string, bookmark?: HistoryStart, copyId?: string) =>
      play({ editionId, songId, copyId }, 'netease', session, bookmark),
    startLocal: (copyId: string, path: string, session?: string, bookmark?: HistoryStart) =>
      play({ copyId, path }, 'local', session, bookmark),
    play: (row: MusicRow) => void play(row),
    switchSource: (target: AudioSource) => {
      if (activeTrack && snapshot && target !== source) void play(activeTrack, target, snapshot.sessionId);
    },
    setMode: (mode: RepeatMode) => setHistory(value => ({ ...value, mode })) };
}
export type MusicQueueController = ReturnType<typeof useMusicQueue>;
