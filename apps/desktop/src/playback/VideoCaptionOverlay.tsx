import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { errorMessage } from '../library/gateway';
import type { Snapshot } from './gateway';
import type { CaptionCue } from './captionTiming';
import { defaultAppearance, type CaptionAppearance } from './captionAppearance';
import { blockAt, captionPosition } from './subtitleWindow';
import { useProgressiveCaption } from './ProgressiveCaption';

// Serialize paints and teardown across player mounts. Replace superseded paints
// while a native update is in flight so seeking never builds up a word queue.
type Paint = { lines: string[]; appearance: CaptionAppearance; onError?: (error: string) => void };
let next: Paint | undefined;
let painting = false;
async function paint(frame: Paint) {
  next = frame;
  if (painting) return;
  painting = true;
  try {
    while (next) {
      const { lines, appearance, onError }: Paint = next;
      next = undefined;
      try { await invoke('subtitle_overlay', { lines, appearance }); }
      catch (error) { onError?.(errorMessage(error)); }
    }
  } finally { painting = false; }
}

export function VideoCaptionOverlay({ snapshot, pages, appearance, error, notice, onError, eligible }: {
  snapshot: Snapshot; pages: Map<number, CaptionCue[]>; appearance: CaptionAppearance; error: string;
  notice: string; eligible: boolean; onError(message: string): void;
}) {
  const position = snapshot.positionSeconds ?? 0;
  const rate = snapshot.rate ?? 1;
  const running = snapshot.phase === 'playing' && !snapshot.paused;
  const [clock, setClock] = useState({ sample: position, position });
  // Follow the media clock, including pauses during RIFE preroll. A repeated
  // position is not a new time anchor, even when the snapshot was republished.
  useEffect(() => {
    if (!running) return;
    const anchor = performance.now();
    const id = setInterval(() => {
      const elapsed = performance.now() - anchor;
      setClock({sample: position, position: captionPosition(position, elapsed, rate, true)});
      if (elapsed >= 350) clearInterval(id);
    }, 40);
    return () => clearInterval(id);
  }, [position, rate, running, snapshot.sessionId]);
  const displayed = running && clock.sample === position ? clock.position : position;
  const block = blockAt(displayed);
  const rows = pages.get(block);
  const cue = rows?.find(r => r.start <= displayed && displayed < r.end);
  const [source, translation] = useProgressiveCaption(displayed, cue);
  const status = error || (eligible && !rows ? '正在识别对白…' : '');
  return <CaptionLines {...{ source, translation, status, appearance, onError }} notice={cue ? '' : notice}/>;
}
export function CaptionLines({source,translation='',status='',notice='',appearance,onError}: {
  source:string; translation?:string; status?:string; notice?:string; appearance:CaptionAppearance; onError(message:string):void;
}) {
  useEffect(() => () => { void paint({ lines: [], appearance: defaultAppearance }); }, []);
  useEffect(() => {
    void paint({ lines: [source, translation, status, notice].filter(Boolean), appearance, onError });
  }, [source, translation, status, notice, appearance, onError]);
  return <div className="video-caption-band" aria-label="AI 字幕"><span>{source}</span><strong>{translation}</strong><small>{status} {notice}</small></div>;
}
