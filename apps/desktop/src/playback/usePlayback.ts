import { useEffect, useMemo, useRef, useState } from 'react';
import { useSubtitleSession } from './useSubtitleSession';
import { mayAdvance, type NextVideo } from './videoSequence';
import { useEpisodePreferences, type Continuation } from './useEpisodePreferences';
import { useCdPlayback } from './useCdPlayback';
import { usePlaybackConfirmation } from './usePlaybackConfirmation';
import { choosePlayback, type PlaybackTarget } from './playbackSelection';
import { optical } from '../optical/gateway';
import { desktopAvailable, errorMessage } from '../library/gateway';
import { isActive, playback, type Control, type HistoryStart, type Snapshot, type PlaybackGuard } from './gateway';
import { isAudioFile } from './mixedQueue';
import { useSleepTimer } from './useSleepTimer';
import { useMusicQueue } from './useMusicQueue';
import { automaticIndex } from './musicQueue';
import { useSystemMedia } from './useSystemMedia';
import { useDiscRotation } from './useDiscRotation';

const VOLUME_KEY = 'discatelier.playback.volume';
const clampVolume = (value: number) => Math.min(100, Math.max(0, Math.round(value)));
function rememberedVolume() {
  try {
    const raw = localStorage.getItem(VOLUME_KEY);
    if (raw === null) return 100;
    const value = Number(raw);
    return Number.isFinite(value) ? clampVolume(value) : 100;
  } catch { return 100; }
}
function rememberVolume(value: number) {
  try { localStorage.setItem(VOLUME_KEY, String(clampVolume(value))); } catch { /* storage may be unavailable */ }
}

export function usePlayback(notify?: (message: string) => void) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const cd = useCdPlayback(snapshot);
  const [continuation, setContinuation] = useState<Continuation>();
  const continuing = continuation && continuation.session === snapshot?.sessionId ? continuation : undefined;
  const subtitleMemory = useSubtitleSession(isActive(snapshot?.phase) || snapshot?.phase === 'ended' ? snapshot?.sessionId : undefined,
    continuing?.subtitles);
  useEpisodePreferences(snapshot, continuing);
  const display = useMemo(() => snapshot && cd.title && cd.title !== snapshot.title
    ? { ...snapshot, title: cd.title } : snapshot, [snapshot, cd.title]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [stopAcceptedFor, setStopAcceptedFor] = useState<string | null>(null);
  const sleep = useSleepTimer(snapshot, setStopAcceptedFor, setError);
  const confirmation = usePlaybackConfirmation();
  const advanced = useRef('');
  const [checkingNextCd, setCheckingNextCd] = useState(false);
  const revision = useRef(0), pending = useRef(false), alive = useRef(true);
  const switchingFrom = useRef<string | undefined>(undefined);
  const preferredVolume = useRef(rememberedVolume());
  const volumeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingVolume = useRef<{ sessionId: string; value: number } | null>(null);
  const volumeSaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const snapshotRef = useRef<Snapshot | null>(snapshot);
  snapshotRef.current = snapshot;
  useEffect(() => () => {
    if (volumeTimer.current) clearTimeout(volumeTimer.current);
    if (volumeSaveTimer.current) clearTimeout(volumeSaveTimer.current);
    void playback.rememberVolume(preferredVolume.current).catch(() => {});
  }, []);
  useEffect(() => {
    void playback.volume().then(value => {
      const next = clampVolume(value);
      preferredVolume.current = next;
      const current = snapshotRef.current;
      if (current && current.volume !== next) {
        void playback.control(current.sessionId, { action: 'volume', volume: next })
          .then(() => playback.snapshot())
          .then(updated => { if (alive.current && updated) setSnapshot(updated); })
          .catch(() => {});
      }
    }).catch(() => {});
  }, []);
  useEffect(() => {
    const current = snapshot;
    if (!current?.sessionId || current.volume === preferredVolume.current) return;
    // New media sessions start at the backend default. Re-apply the user's
    // last volume so switching songs or discs does not jump back to 100%.
    let live = true;
    void playback.control(current.sessionId, { action: 'volume', volume: preferredVolume.current })
      .then(() => playback.snapshot())
      .then(value => { if (live && alive.current && value?.sessionId === current.sessionId) setSnapshot(value); })
      .catch(() => {});
    return () => { live = false; };
  }, [snapshot?.sessionId]);
  useEffect(() => {
    alive.current = true;
    if (!desktopAvailable()) return;
    let stopped = false, timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const version = revision.current;
      let delay = 1000;
      if (pending.current && !switchingFrom.current) {
        timer = setTimeout(poll, snapshotRef.current?.phase === 'ended' ? 90 : 400);
        return;
      }
      try {
        const value = await playback.snapshot();
        // While the second decoder warms up, continue following the old
        // clock. Never publish its late polls after the atomic source switch.
        if (!stopped && version === revision.current &&
          (!pending.current || (switchingFrom.current && value?.sessionId === switchingFrom.current))) setSnapshot(value);
        if (isActive(value?.phase)) delay = value?.phase === 'buffering' && value.paused ? 80 : 400;
        if (value && (value.source.mediaToken === 'local-video' || value.source.playlist.endsWith('.mpls')
          || value.source.playlist === 'dvd-menu' || value.source.playlist === 'bd-menu') &&
          (value.phase === 'loading' || value.phase === 'stopping' ||
            (value.phase === 'ended' && snapshotRef.current?.phase !== 'ended') ||
            (value.phase === 'playing' && value.durationSeconds &&
              (value.positionSeconds < 1 || value.durationSeconds - value.positionSeconds <= 2)))) delay = 90;
        if (!stopped && version === revision.current && !pending.current && value?.phase === 'ended' && value.source.playlist.startsWith('cd-track:') && advanced.current !== value.sessionId) {
          advanced.current = value.sessionId;
          setCheckingNextCd(true);
          try {
            const drives = sleep.planRef.current.mode === 'track' ? [] : await optical.list();
            if (stopped) return;
            const medium = drives.find(d => d.mountPoint === value.source.mountPoint && d.medium?.token === value.source.mediaToken)?.medium;
            const index = medium?.playlists.indexOf(value.source.playlist) ?? -1;
            const plan = sleep.planRef.current;
            const nextIndex = automaticIndex(index, medium?.playlists.length ?? 0, plan.mode === 'album' ? 'once' : cd.modeRef.current);
            if (version === revision.current && !pending.current && (plan.mode === 'track'
              || (plan.mode === 'album' && (!medium || index < 0 || index + 1 >= medium.playlists.length))
              || (plan.mode === 'countdown' && Date.now() >= plan.deadline))) {
              sleep.complete(value.sessionId);
            } else if (version === revision.current && !pending.current && medium && nextIndex >= 0) {
              await execute(async () => {
                revision.current++;
                const next = await playback.start(value.source.mountPoint, value.source.mediaToken, medium.playlists[nextIndex], 0, null, null, { sessionId: value.sessionId });
                if (!stopped) setSnapshot(next);
              });
            }
          } finally {
            if (!stopped) setCheckingNextCd(false);
          }
        }
      } catch (cause) { if (!stopped) setError(errorMessage(cause)); }
      if (!stopped) timer = setTimeout(poll, delay);
    }
    void poll();
    return () => { stopped = true; alive.current = false; clearTimeout(timer); };
  }, []);
  function scheduleVolumeSave(value: number) {
    if (volumeSaveTimer.current) clearTimeout(volumeSaveTimer.current);
    volumeSaveTimer.current = setTimeout(() => {
      volumeSaveTimer.current = undefined;
      void playback.rememberVolume(clampVolume(value)).catch(() => {});
    }, 250);
  }
  async function execute(action: () => Promise<void | boolean>) {
    if (pending.current) return false;
    pending.current = true; setBusy(true); setError('');
    try { return (await action()) !== false; }
    catch (cause) { if (alive.current) setError(errorMessage(cause)); return false; }
    finally { pending.current = false; if (alive.current) setBusy(false); }
  }
  const control = (command: Control) => execute(async () => {
    if (!snapshot) return;
    revision.current++;
    await playback.control(snapshot.sessionId, command);
    // The native worker acknowledges Stop before its last paused/playing snapshot changes.
    if (command.action === 'stop' && alive.current) {
      if (sleep.plan.mode !== 'off') void sleep.choose('off');
      setStopAcceptedFor(snapshot.sessionId);
    }
    if (command.action === 'volume') {
      preferredVolume.current = clampVolume(command.volume);
      rememberVolume(command.volume);
      scheduleVolumeSave(command.volume);
    }
    const value = await playback.snapshot();
    if (alive.current) setSnapshot(value);
  });
  const setVolume = (value: number) => {
    const next = clampVolume(value);
    preferredVolume.current = next;
    rememberVolume(next);
    scheduleVolumeSave(next);
    setSnapshot(current => current && current.volume !== next ? { ...current, volume: next } : current);
    const sessionId = snapshotRef.current?.sessionId;
    if (!sessionId) return;
    pendingVolume.current = { sessionId, value: next };
    if (volumeTimer.current) return;
    const flush = async () => {
      volumeTimer.current = undefined;
      const pending = pendingVolume.current;
      pendingVolume.current = null;
      if (pending) {
        try { await playback.control(pending.sessionId, { action: 'volume', volume: pending.value }); }
        catch { /* next poll will report the actual volume */ }
      }
      if (pendingVolume.current && !volumeTimer.current) volumeTimer.current = setTimeout(flush, 40);
    };
    volumeTimer.current = setTimeout(flush, 40);
  };
  function select(target: PlaybackTarget, launch: (guard: PlaybackGuard, current: Snapshot | null) => Promise<Snapshot>, transportSession?: string, handoff?: string, autoFrom?: Snapshot) {
    const trigger = document.activeElement;
    return execute(async () => {
      revision.current++;
      const current = await playback.snapshot();
      if (autoFrom && !mayAdvance(autoFrom, current)) return false;
      const playing = current && current.sessionId === snapshot?.sessionId && cd.title
        ? { ...current, title: cd.title } : current;
      const choice = await choosePlayback(playing, target, isActive(current?.phase), title => confirmation.ask(title, trigger), handoff ?? transportSession);
      if (choice === 'cancel' || !alive.current) return false;
      if (current && choice === 'resume') {
        if (current.paused) await playback.control(current.sessionId, { action: 'pause', paused: false });
        const resumed = current.paused ? await playback.snapshot() : current;
        if (!alive.current || resumed?.sessionId !== current.sessionId) return false;
        setSnapshot(resumed);
        if (!transportSession) { musicQueue.setOpen(false); setOpen(true); }
        return;
      }
      switchingFrom.current = handoff;
      let value: Snapshot;
      try {
        value = await launch({ sessionId: current?.sessionId ?? null, switchAudio: !!handoff }, current);
      } finally {
        switchingFrom.current = undefined;
        revision.current++;
      }
      if (alive.current) {
        const previous = autoFrom ?? current;
        const sameVideo = transportSession && previous && previous.source.mountPoint === value.source.mountPoint
          && previous.source.mediaToken === value.source.mediaToken && value.source.mediaToken === 'local-video';
        setContinuation(previous && (autoFrom || sameVideo)
          ? { session: value.sessionId, previous, subtitles: subtitleMemory } : undefined);
        setSnapshot(value);
        if (!transportSession) {
          musicQueue.setOpen(false);
          setOpen(true);
        }
      }
    });
  }
  const musicQueue = useMusicQueue({ snapshot, busy, notify, sleep,
    start: (row, source, session, bookmark, handoff, fallback) => {
      const local = source === 'local';
      return select({
        mountPoint: local ? row.copyId! : row.editionId,
        playlist: local ? 'local:' + row.path : 'netease-song:' + row.songId,
        historySessionId: bookmark?.sessionId,
      }, async (guard, current) => {
        const seconds = handoff ? current?.positionSeconds : bookmark?.seconds;
        if (local) {
          try { return await playback.startLocal(row.copyId!, row.path!, guard, seconds); }
          catch (cause) {
            if (!fallback || handoff || (cause as { code?: string })?.code !== 'local-file-missing') throw cause;
          }
        }
        return playback.netease(row.editionId, row.songId!, guard, seconds);
      }, session, handoff);
    },
  });
  const switching = checkingNextCd || busy || musicQueue.busy;
  const systemMedia = useSystemMedia(display, switching, control, musicQueue);
  const discRotor = useDiscRotation(isActive(snapshot?.phase) && !snapshot?.paused);
  return {
    advanceVideo: (from: Snapshot, next: NextVideo) => {
      if (next.kind === 'local') {
        return select({ mountPoint: next.copyId, playlist: 'local:' + next.path },
          guard => playback.startLocal(next.copyId, next.path, guard, 0), from.sessionId, undefined, from);
      }
      const { mountPoint, mediaToken } = from.source;
      return select({ mountPoint, mediaToken, playlist: next.playlist, titleNumber: next.title },
        guard => playback.start(mountPoint, mediaToken, next.playlist, 0, next.title, null, guard),
        from.sessionId, undefined, from);
    },
    discRotor, sleep, subtitleMemory, confirmation, switching, snapshot: display, cd, busy: busy || musicQueue.busy, error: musicQueue.error || error || systemMedia.error, open, systemMedia,
    stopAccepted: snapshot != null && stopAcceptedFor === snapshot.sessionId,
    show: () => { musicQueue.setOpen(false); setOpen(true); systemMedia.refresh(); },
    hide: () => { setOpen(false); systemMedia.refresh(); }, active: isActive(snapshot?.phase), musicQueue,
    startNetease: musicQueue.start,
    start: (mount: string, token: string, playlist: string, resumeSeconds = 0, resumeTitle: number | null = null, resumeDuration: number | null = null, transportSession?: string, historySessionId?: string) =>
      select({ mountPoint: mount, mediaToken: token, playlist, historySessionId, titleNumber: resumeTitle },
        guard => playback.start(mount, token, playlist, resumeSeconds, resumeTitle, resumeDuration, guard), transportSession),
    startLocal: (copyId: string, path: string, transportSession?: string, bookmark?: HistoryStart) =>
      isAudioFile(path) ? musicQueue.startLocal(copyId, path, transportSession, bookmark) :
      select({ mountPoint: copyId, historySessionId: bookmark?.sessionId, playlist: `local:${path}` }, guard => playback.startLocal(copyId, path, guard, bookmark?.seconds), transportSession),
    control, setVolume,
  };
}
export type PlaybackController = ReturnType<typeof usePlayback>;
