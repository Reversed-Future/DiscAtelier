import type { EditionDraft } from '../library/types';
import type { EditionContent } from '../metadata/gateway';
import { emptyGame } from './catalog.ts';

export interface OfflinePackage {
  id: string; title: string; platform: string; version: string; released: string;
  publisher: string; language: string; rating: string; barcodes: string[]; products: string[];
  carrier: string; label: string; quantity: number;
}
export interface OfflineResults {
  items: OfflinePackage[]; platforms: string[]; more: boolean; version: string; notice: string;
}

// Matches the generated full-text index. The displayed and stored codes stay verbatim.
export const searchTerm = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\s-]/gu, '');

function matchingCode(values: string[], term: string) {
  return values.find(v => searchTerm(v) === term) || (values.length === 1 ? values[0] : '');
}

export function importPackage(row: OfflinePackage, term: string, edition: EditionDraft, content: EditionContent, editing = false) {
  const current = content.game ?? emptyGame();
  const same = current.madbPackage === row.id;
  const linked = !!(current.nextmoeWork || current.vndbWork);
  const supplement = editing || same || linked;
  const pick = (existing: string, incoming: string) => {
    if (supplement) return existing || incoming;
    return current.madbPackage ? incoming : incoming || existing;
  };
  const barcode = pick(edition.barcode, matchingCode(row.barcodes, term));
  const catalog = pick(edition.catalogNumber, matchingCode(row.products, term));
  // Multiple identifiers may describe bundled media. Don't pick one arbitrarily.
  const unresolved = [!barcode && row.barcodes.length > 1 && '条码', !catalog && row.products.length > 1 && '品番']
    .filter(Boolean).join('和');
  const game = { ...current, madbPackage: row.id, platform: pick(current.platform,row.platform),
    released: pick(current.released,row.released), publisher: pick(current.publisher,row.publisher),
    language: pick(current.language,row.language), rating: pick(current.rating,row.rating) };
  return {
    edition: { ...edition, title: (current.igdbGame && edition.title) || pick(edition.title,row.title), editionLabel: pick(edition.editionLabel,row.version),
      barcode, catalogNumber: catalog,
      media: supplement ? edition.media : Array.from({length:row.quantity}, () => ({carrierId:row.carrier,label:row.label})) },
    content: { ...content, game, detailsLoaded:true },
    warning: unresolved ? '该版本有多个' + unresolved + '，请按包装核对填写。' : '',
  };
}