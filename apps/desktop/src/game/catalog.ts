import { withCast } from './characterOrder.ts';
import { supplement, staffText, type GameDetails, type WorkDetails } from './supplement.ts';
import type { EditionDraft, MediumDraft } from '../library/types';
import type { EditionContent } from '../metadata/gateway';

export interface GameMetadata {
  madbPackage?: string;
  igdbGame?: string;
  details?: GameDetails;
  characterCards?: { id: number; image?: string; role?: string; translated?: string; voices?: string[] }[];
  platform: string; language: string; region: string; released: string; publisher: string; rating: string;
  localizedTitle: string; characters: string; staff: string; screenshots: string[];
  coverUrl: string; nextmoeWork: string; nextmoeRelease: string; vndbWork: string; vndbRelease: string;
}
export function emptyGame(): GameMetadata {
  return { platform: '', language: '', region: '', released: '', publisher: '', rating: '', localizedTitle: '',
    characters: '', staff: '', screenshots: [], coverUrl: '', nextmoeWork: '', nextmoeRelease: '', vndbWork: '', vndbRelease: '' };
}

// Provider contracts stay separate from the editable, offline snapshot.
interface Reference { source: string; external_id: string }
export interface WorkSummary {
  id: string; medium: string; display_name: string; localized?: Record<string, { value: string }>;
  companies?: { attribution_role: string; display_name: string }[]; release_date?: string;
  cover?: { url: string } | null;
}
export interface Work extends WorkSummary, WorkDetails {
  refs?: Reference[]; intros?: { lang: string; value: string }[];
  credits?: { role_name: string; credits: { display_name: string }[] }[];
  screenshots?: { url: string; sexual: string | null }[];
  releases?: { id: string; release_kind: string; date: string | null; title: string | null;
    platforms: string[]; languages: string[]; min_age: number | null; refs?: Reference[] }[];
}
export interface VnRelease {
  id: string; title: string; alttitle: string | null; catalog: string | null; gtin: string | null;
  media: { medium: string; qty: number | null }[]; platforms: string[]; released: string;
  languages: { lang: string }[]; minage: number | null; producers: { publisher: boolean; name: string }[];
  images?: {url: string; type: string; sexual: number; violence: number}[];
  vns: { id: string; rtype: string }[]; patch: boolean;
}
export interface Physical {
  cover?: string; label: string; platform: string; language: string; rating: string; released: string; publisher: string;
  barcode: string; catalog: string; media: MediumDraft[]; vndbRelease: string; nextmoeRelease: string;
}
const platforms: Record<string, string> = { win: 'PC · Windows', lin: 'Linux', mac: 'macOS', swi: 'Nintendo Switch',
  sw2: 'Nintendo Switch 2', ps1: 'PS1', ps2: 'PS2', ps3: 'PS3', ps4: 'PS4', ps5: 'PS5', psv: 'PS Vita', psp: 'PSP', xb3: 'Xbox 360' };
export const languages: Record<string, string> = { ja: '日语', en: '英语', ko: '韩语', 'zh-Hans': '简体中文', 'zh-Hant': '繁体中文' };
const mediaTypes: Record<string, [string, string]> = {
  blr: ['bd', ''], dvd: ['dvd', ''], cd: ['cd', ''], mrt: ['cartridge', ''], cas: ['cassette', ''],
  flp: ['other', '软盘'], gdr: ['other', 'GD-ROM'], mem: ['other', '记忆卡'], nod: ['other', 'Nintendo Optical Disc'], umd: ['other', 'UMD'],
};
const describe = (keys: string[], names: Record<string, string>) => keys.map(k => Object.hasOwn(names, k) ? names[k] : k).join(' / ');
const rating = (age: number | null) => age == null ? '' : age === 0 ? '全年龄' : age + '+';
export const localized = (w: WorkSummary) => w.localized?.['zh-Hans']?.value || '';
export function company(w: WorkSummary, role: string) {
  return (w.companies ?? []).filter(c => c.attribution_role === role).map(c => c.display_name).join(' / ');
}
export function vndbWork(w: Work) {
  const ids = new Set(w.refs?.filter(ref => ref.source === 'vndb' && /^v[1-9]\d*$/.test(ref.external_id)).map(ref => ref.external_id));
  return ids.size === 1 ? [...ids][0] : '';
}
export function physicalEditions(work: Work, releases: VnRelease[]): Physical[] {
  const vn = vndbWork(work);
  const items: Physical[] = [];
  const seen = new Set<string>();
  for (const r of releases) {
    if (!vn || r.patch || !r.vns.some(v => v.id === vn && v.rtype === 'complete') || seen.has(r.id)) continue;
    const media = r.media.flatMap(m => {
      if (!Object.hasOwn(mediaTypes, m.medium)) return [];
      const [carrierId, label] = mediaTypes[m.medium];
      return Array.from({length: Math.min(99, Math.max(1, m.qty ?? 1))}, () => ({carrierId, label}));
    });
    if (!media.length || media.length > 99) continue;
    seen.add(r.id);
    const cover = r.images?.find(i => i.type === 'pkgfront' && i.sexual === 0 && i.violence === 0 && i.url.startsWith('https://t.vndb.org/'))?.url;
    items.push({ cover, label: r.alttitle || r.title, platform: describe(r.platforms, platforms),
      language: describe(r.languages.map(l => l.lang), languages), rating: rating(r.minage), released: r.released,
      publisher: r.producers.filter(p => p.publisher).map(p => p.name).join(' / '),
      barcode: r.gtin || '', catalog: r.catalog || '', media, vndbRelease: r.id, nextmoeRelease: '' });
  }
  for (const r of work.releases ?? []) {
    if (r.release_kind !== 'physical') continue;
    const ref = r.refs?.find(f => f.source === 'vndb' && /^r[1-9]\d*$/.test(f.external_id))?.external_id;
    const existing = ref && items.find(i => i.vndbRelease === ref);
    if (existing) { existing.nextmoeRelease = r.id; continue; }
    items.push({ label: r.title || '实体版', platform: describe(r.platforms ?? [], platforms),
      language: describe(r.languages ?? [], languages), rating: rating(r.min_age), released: r.date || '',
      publisher: '', barcode: '', catalog: '', media: [{carrierId:'other', label:''}], vndbRelease: ref || '', nextmoeRelease: r.id });
  }
  return items.sort((a,b) => a.released.localeCompare(b.released));
}
export function importGame(work: Work, release: Physical | null, edition: EditionDraft, content: EditionContent) {
  const intros = work.intros || [];
  const intro = [work.olang, 'zh-Hans', 'zh-Hant', 'ja', 'en']
    .map(lang => intros.find(i => lang && i.lang === lang && i.value?.trim())?.value).find(Boolean)
    ?? intros.find(i => i.value?.trim())?.value;
  const {details, screenshots} = supplement(work);
  const game: GameMetadata = {
    ...emptyGame(), localizedTitle: localized(work), publisher: release?.publisher || company(work, 'publisher'),
    released: release?.released || '', rating: release?.rating || '', language: release?.language || '', platform: release?.platform || '',
    characters: (work.characters ?? []).filter(c => c.spoiler === 'none').map(c => c.display_name).join('\n'),
    staff: staffText(work), screenshots, details,
    coverUrl: release?.cover || (work.cover?.url.startsWith('https://image.kungal.iloveren.link/') ? work.cover.url : ''),
    nextmoeWork: work.id, nextmoeRelease: release?.nextmoeRelease || '', vndbWork: vndbWork(work), vndbRelease: release?.vndbRelease || '',
  };
  const current = content.game;
  const sameWork = !!work.id && current?.nextmoeWork === work.id;
  const sameEdition = sameWork && (!release ||
    (!!release.vndbRelease && release.vndbRelease === current.vndbRelease) ||
    (!!release.nextmoeRelease && release.nextmoeRelease === current.nextmoeRelease));
  if (sameWork) {
    // Without a local edit baseline, fill missing text and refresh read-only data.
    const previous = current.details?.intros ?? [];
    details.intros = [...previous,...details.intros.filter(row=>!previous.some(old=>old.lang===row.lang))];
    const refreshed = withCast(current,details);
    game.characters = refreshed.characters;
    game.characterCards = refreshed.characterCards;
    game.details = refreshed.details;
    game.localizedTitle = current.localizedTitle || game.localizedTitle;
    game.staff = current.staff || game.staff;
    if (sameEdition) {
      for (const field of ['platform','language','region','released','publisher','rating','coverUrl','vndbRelease','nextmoeRelease'] as const)
        game[field] = current[field] || game[field];
    }
  }
  return {
    sameEdition,
    edition: { ...edition, title: (sameWork && edition.title) || work.display_name,
      creator: (sameWork && edition.creator) || company(work, 'developer') || company(work, 'circle'),
      ...(release && !sameEdition && {editionLabel: release.label, barcode: release.barcode, catalogNumber: release.catalog, media: release.media}) },
    content: { ...content, notes: (sameWork && content.notes) || intro || '', game, detailsLoaded: true },
  };
}
