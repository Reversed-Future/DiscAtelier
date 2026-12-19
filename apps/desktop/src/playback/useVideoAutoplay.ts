import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { loadBlurayPlaylists } from '../optical/blurayPlaylists';
import { optical } from '../optical/gateway';
import { useFadePresence } from '../ui/useFadePresence';
import { playback, type Snapshot } from './gateway';
import type { PlaybackController } from './usePlayback';
import type { usePlayerEpisodes } from './usePlayerEpisodes';
import { useAutoplayNoticeSetting, useAutoplaySetting } from './useAutoplaySetting';
import { mayAdvance, nextBluray, nextDvd, nextLocal, remaining, waitingForVideoClock, type NextVideo } from './videoSequence';

async function discSuccessor(s: Snapshot) {
  const { mountPoint, mediaToken, playlist } = s.source;
  if (playlist === 'dvd-menu') {
    if (!s.dvdTitle) return null;
    return nextDvd(s.dvdTitle, await optical.dvdTitleCount(mountPoint, mediaToken));
  }
  let name: string | null = playlist;
  if (playlist === 'bd-menu') {
    if (!s.dvdTitle || !s.durationSeconds) return null;
    name = await optical.blurayTitlePlaylist(mountPoint, mediaToken, s.dvdTitle, s.durationSeconds);
  }
  if (!name?.endsWith('.mpls')) return null;
  return nextBluray(await loadBlurayPlaylists(mountPoint, mediaToken), name);
}

function useDiscSuccessor(movie: Snapshot | null, enabled: boolean) {
  const [result, setResult] = useState<{ key: string; next: NextVideo | null }>();
  const key = enabled && movie && movie.source.mediaToken !== 'local-video'
    ? JSON.stringify([movie.sessionId, movie.dvdTitle, movie.source.playlist === 'bd-menu' ? movie.durationSeconds : null]) : '';
  useEffect(() => {
    if (!key || !movie) return;
    let live = true;
    void discSuccessor(movie).then(next => {
      if (live) setResult({ key, next });
    }).catch(() => { if (live) setResult({ key, next: null }); });
    return () => { live = false; };
  }, [key]);
  return result?.key === key ? result.next : null;
}

export function useVideoAutoplay(player: PlaybackController, episodes: ReturnType<typeof usePlayerEpisodes>, blocked: boolean) {
  const s = player.snapshot;
  const [enabled, setEnabled] = useAutoplaySetting();
  const [noticeEnabled] = useAutoplayNoticeSetting();
  const [cancelled, setCancelled] = useState('');
  const last = useRef<Snapshot | null>(null);
  const attempted = useRef('');
  const [failed, setFailed] = useState('');
  const previous = last.current;
  const film = s && !s.dvdMenu && s.phase !== 'stopping' && s.phase !== 'ended' ? s
    : s && previous?.sessionId === s.sessionId ? previous : null;
  const key = film ? JSON.stringify([film.sessionId, film.dvdTitle]) : '';
  const disc = useDiscSuccessor(film, enabled);
  const next = film?.source.mediaToken === 'local-video'
    ? nextLocal(film, episodes.items, episodes.currentIndex) : disc;
  const eligible = enabled && !blocked && !!next && !!film && cancelled !== key && !player.stopAccepted && failed !== key;
  const ready = eligible && mayAdvance(film, s);
  const timeLeft = eligible && s && s.phase === 'playing' && !s.paused && !s.dvdMenu && !s.seeking
    ? remaining(s) : Infinity;
  const tail = timeLeft <= 5 ? Math.max(1, Math.ceil(timeLeft)) : 0;
  // Hold the last readable controls until the new decoder has a clock. A
  // native title change takes precedence over our own end-of-title request.
  const transition = useRef<Snapshot | null>(null);
  const waiting = transition.current && s && !blocked && waitingForVideoClock(s);
  const switching = ready || (eligible && s?.phase === 'stopping') || !!waiting;
  const notice = useFadePresence<HTMLDivElement>(noticeEnabled && (!!tail || switching));
  const held = waiting ? transition.current : switching ? film : null;
  const holding = useRef('');
  // VLC reports its clock in coarse steps. Arm once for the last fraction
  // of a second, before the decoder clears its output on EOF.
  const arm = tail && s && remaining(s) <= 0.65 * s.rate ? key : '';
  useLayoutEffect(() => {
    if (switching) return;
    if (arm && s && !holding.current) {
      const timer = setTimeout(() => {
        holding.current = arm;
        void playback.transition('hold').catch(() => {});
      }, Math.max(0, remaining(s) / s.rate * 1000 - 265));
      return () => clearTimeout(timer);
    }
    if (!arm && holding.current) {
      const fade = s?.phase === 'playing' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
      void playback.transition(fade ? 'fade' : 'clear').catch(() => {});
      holding.current = '';
    }
  }, [switching, arm, s?.rate]);
  useEffect(() => () => { void playback.transition('clear').catch(() => {}); }, []);
  useLayoutEffect(() => {
    if (!s || s.phase === 'failed' || s.phase === 'stopped' || s.phase === 'interrupted') {
      transition.current = last.current = null;
    } else if (s.dvdMenu && !ready && s.phase !== 'loading') {
      last.current = null;
    } else if (!s.dvdMenu && (s.phase === 'playing' || s.phase === 'paused')) {
      last.current = s;
      if (!waiting) transition.current = null;
      attempted.current = '';
    }
  }, [s, ready]);
  useEffect(() => {
    if (!ready || !next || !film || player.busy || attempted.current === key) return;
    attempted.current = key;
    transition.current = film;
    void player.advanceVideo(film, next).then(ok => {
      if (!ok) {
        transition.current = null;
        setFailed(key);
      }
    });
  }, [ready, player.busy, key, next, film]);
  return {
    enabled, switching, held, tail, fraction: tail ? timeLeft / 5 : 0, label: next?.label ?? '',
    notice,
    toggle: () => { setCancelled(''); setEnabled(!enabled); },
    cancel: () => setCancelled(key),
  };
}
