import { useEffect, useMemo } from 'react';
import { invoke } from '../invoke';
import type { FileCue } from './subtitleFile';

export type SubtitleMode = 'native' | 'styled' | 'file' | 'listen';
export type LiveJob = { id: string; bilingual: boolean; notice: string };

// Owned by the playback session, not the player route. Never persist file contents.
export class SubtitleSession {
  localAI = false;
  smart = false;
  mode: SubtitleMode = 'native';
  file?: { name: string; cues: FileCue[] };
  language = '';
  override?: boolean;
  frame?: { source: string; translation?: string; position: number; track: number | null; title: number | null };
  leaving = false;
  private parked?: { job: LiveJob; track: number | null };
  private timer?: ReturnType<typeof setTimeout>;

  park(job: LiveJob, track: number | null) {
    this.release();
    this.parked = { job, track };
    this.timer = setTimeout(this.release, 120000);
  }

  take(track: number | null) {
    if (this.parked?.track !== track) { this.release(); return; }
    clearTimeout(this.timer);
    const { job } = this.parked;
    this.parked = undefined;
    return job;
  }

  release = () => {
    clearTimeout(this.timer);
    if (this.parked) void invoke('subtitle_stop', { id: this.parked.job.id }).catch(() => {});
    this.parked = undefined;
  };
}

export function useSubtitleSession(session: string | undefined, previous?: SubtitleSession) {
  const memory = useMemo(() => {
    const fresh = new SubtitleSession();
    if (previous && previous.mode !== 'file') {
      fresh.localAI = previous.localAI;
      fresh.mode = previous.mode;
      fresh.language = previous.language;
      fresh.override = previous.override;
    }
    return fresh;
  }, [session]);
  useEffect(() => {
    const changed = () => {
      memory.release();
      if (memory.mode === 'listen' && memory.override) memory.override = undefined;
      if (memory.frame) memory.frame.translation = undefined;
    };
    window.addEventListener('discatelier-subtitles-saved', changed);
    window.addEventListener('discatelier-integrations-saved', memory.release);
    return () => {
      window.removeEventListener('discatelier-subtitles-saved', changed);
      window.removeEventListener('discatelier-integrations-saved', memory.release);
      memory.release();
    };
  }, [memory]);
  return memory;
}
