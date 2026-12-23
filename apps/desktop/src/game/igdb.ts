import type { EditionDraft } from '../library/types';
import type { EditionContent } from '../metadata/gateway';
import { emptyGame } from './catalog.ts';
import { importPackage, searchTerm, type OfflinePackage } from './offline.ts';

interface Named { name: string }
export interface IgdbGame extends Named {
  id: number;
  cover: { image_id: string } | null;
  first_release_date: number | null;
  summary: string | null;
  platforms: Named[];
  alternative_names: Named[];
  involved_companies: { company: Named | null; developer: boolean; publisher: boolean }[];
}

export function coverUrl(game: IgdbGame, small = false) {
  const id = game.cover?.image_id;
  if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) return '';
  return 'https://images.igdb.com/igdb/image/upload/t_cover_' + (small ? 'small' : 'big') + '_2x/' + id + '.jpg';
}

export function companies(game: IgdbGame, role: 'developer' | 'publisher') {
  return [...new Set(game.involved_companies.filter(c => c[role]).map(c => c.company?.name).filter(Boolean))].join(' / ');
}

export function packageNames(game: IgdbGame) {
  return [...new Set([game.name, ...game.alternative_names.map(n => n.name)].map(s => s.trim()).filter(Boolean))];
}

export function importIgdb(game: IgdbGame, edition: EditionDraft, content: EditionContent, editing: boolean,
  physical?: { row: OfflinePackage; term: string }) {
  const previous = content.game ?? emptyGame();
  const same = previous.igdbGame === String(game.id);
  const keep = editing || same || !!(previous.nextmoeWork || previous.vndbWork);
  const switching = !keep && !!previous.igdbGame;
  // A different work in an unsaved draft must not inherit the last package's codes.
  if (switching && previous.madbPackage) {
    edition = { ...edition, editionLabel:'', barcode:'', catalogNumber:'' };
    content = { ...content, game:{ ...previous, madbPackage:'', platform:'', publisher:'', released:'', language:'', rating:'' } };
  }
  const draft = physical ? importPackage(physical.row, physical.term, edition, content, editing)
    : { edition, content, warning: '' };
  const metadata = draft.content.game ?? previous;
  const packageTitle = physical?.row.title ?? '';
  const packageLabel = searchTerm(packageTitle) === searchTerm(game.name) ? '' : packageTitle;
  const preferLocal = keep || !!metadata.madbPackage;
  const image = coverUrl(game);
  const singlePlatform = game.platforms.length === 1 ? game.platforms[0].name : '';
  return {
    edition: { ...draft.edition, title: (keep && edition.title) || game.name,
      editionLabel: draft.edition.editionLabel || packageLabel,
      creator: (keep && edition.creator) || companies(game,'developer') || (switching ? '' : edition.creator) },
    content: { ...draft.content, detailsLoaded:true,
      notes: (keep && content.notes) || game.summary || (switching ? '' : content.notes),
      game: { ...metadata, igdbGame: String(game.id),
        publisher: (preferLocal && metadata.publisher) || companies(game,'publisher') || (switching ? '' : metadata.publisher),
        platform: (preferLocal && metadata.platform) || singlePlatform || (previous.igdbGame ? '' : metadata.platform),
        coverUrl: image || ((!previous.igdbGame || same) && preferLocal ? metadata.coverUrl : '') } },
    warning: draft.warning,
  };
}
