import type { EditionDraft } from '../library/types';
import type { ReleaseTrack } from '../metadata/gateway';
import { videoDiscPages } from '../video/physicalContents.ts';
import type { OpticalBinding, OpticalDrive, OpticalMedium } from '../optical/gateway';
import type { PlaybackRecord } from './gateway';
import { discResume } from './discResume.ts';

export interface DiscBinding {
  mediaToken: string;
  discKey: string | null;
  bookmark: PlaybackRecord | null;
}
export interface InsertedDisc { drive: OpticalDrive; binding: OpticalBinding | null }
export interface PlaybackDisc {
  key: string; label: string; kind: OpticalMedium['kind']; bookmark: PlaybackRecord | null;
}
const kinds: Record<string, OpticalMedium['kind']> = { bd: 'bluray', dvd: 'dvdVideo', cd: 'audioCd' };

export function playbackDiscs(edition: EditionDraft, tracks: ReleaseTrack[], bindings: DiscBinding[]): PlaybackDisc[] {
  return videoDiscPages(tracks, edition).flatMap(page => {
    if (!page.number) return [];
    const kind = kinds[edition.media[page.number - 1].carrierId];
    if (!kind) return [];
    const records = bindings.flatMap(b => b.discKey === page.key && b.bookmark ? [b.bookmark] : []);
    records.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return [{ key: page.key, label: `Disc ${page.number} · ${page.name}`, kind, bookmark: records[0] ?? null }];
  });
}

export function latestDisc(discs: PlaybackDisc[]) {
  return discs.reduce<PlaybackDisc | undefined>((latest, disc) => {
    if (!latest || (disc.bookmark && (!latest.bookmark || Date.parse(disc.bookmark.updatedAt) > Date.parse(latest.bookmark.updatedAt)))) return disc;
    return latest;
  }, undefined);
}

export function finishedRecord(row: PlaybackRecord) {
  return row.completed || (row.durationSeconds !== null && row.durationSeconds > 0 && row.positionSeconds >= row.durationSeconds - 1);
}

export function contentLabel(row: PlaybackRecord) {
  if (row.title && row.title !== row.source.label) return row.title;
  if (row.dvdTitle !== null) return `标题 ${row.dvdTitle}`;
  if (row.source.playlist.startsWith('cd-track:')) return `曲目 ${row.source.playlist.slice('cd-track:'.length)}`;
  return row.source.playlist;
}

export function initialRoute(medium: OpticalMedium) {
  if (medium.kind === 'bluray') return 'bd-menu';
  if (medium.kind === 'dvdVideo') return 'dvd-menu';
  return medium.kind === 'audioCd' ? medium.playlists[0] : undefined;
}

type DiscAction =
  | { type: 'play'; mount: string; token: string; playlist: string; seconds: number; title: number | null }
  | { type: 'wait'; choices: InsertedDisc[]; inserted: string }
  | { type: 'unavailable' };

export function resolveDisc(copyId: string, disc: PlaybackDisc, bindings: DiscBinding[], inserted: InsertedDisc[]): DiscAction {
  const bound = bindings.filter(b => b.discKey === disc.key);
  const record = disc.bookmark;
  const current = inserted.find(({ drive, binding }) => drive.medium?.kind === disc.kind
    && binding?.copyId === copyId && binding.discKey === disc.key
    && bound.some(link => link.mediaToken === drive.medium?.token)
    && (!record || drive.medium.token === record.source.mediaToken));
  if (current?.drive.medium) {
    const { drive } = current;
    const medium = current.drive.medium;
    const route = record?.source.playlist ?? initialRoute(medium);
    const point = record && discResume(record, [drive]);
    if (!route || (record && !point)) return { type: 'unavailable' };
    return { type: 'play', mount: drive.mountPoint, token: medium.token, playlist: route,
      seconds: record && !finishedRecord(record) && point ? point.seconds : 0, title: record?.dvdTitle ?? null };
  }
  const choices = bound.length ? [] : inserted.filter(({ drive, binding }) => drive.medium?.kind === disc.kind
    && !!initialRoute(drive.medium) && (!binding || (binding.copyId === copyId && binding.discKey === null)));
  const names = inserted.map(({ drive, binding }) => binding?.discLabel || drive.medium?.discTitle || drive.medium?.label).filter(Boolean);
  return { type: 'wait', choices, inserted: names.join('、') };
}
