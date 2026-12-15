import type { LyricOrder } from './lyricOrder.ts';
import { lyricScript, readingScore } from './lyricPronunciation.ts';

// Do not infer Cantonese just from traditional spelling.
const cantonese = /[嘅喺咗唔佢冇嚟啲哋嗰咩乜嘢咁噉俾攞瞓睇攰揾搵畀]|[我你就都真只]係|[鍾钟]意|[點点]解|而家|返屋企|多謝晒/u;

function infer(parts: string[]) {
  const scripts = parts.map(lyricScript);
  const order = (original: number, reading = -1) =>
    parts.map((_, i) => i === original ? 'o' : i === reading ? 'r' : 't').join('');
  if (scripts.includes('latin')) {
    let best = 0, result = '';
    for (const [r, script] of scripts.entries()) {
      if (script !== 'latin') continue;
      for (const [i, source] of scripts.entries()) {
        if (!source || source === 'latin') continue;
        const score = readingScore(parts[i], parts[r]);
        if (score > best) { best = score; result = order(i, r); }
        else if (score === best) result = '';
      }
    }
    if (best) return result;
  }
  if (parts.length !== 2 || scripts.includes('')) return '';
  if (scripts.every(s => s === 'han')) {
    const marked = parts.map(p => cantonese.test(p));
    return marked[0] !== marked[1] ? order(marked.indexOf(true)) : '';
  }
  if (scripts[0] === scripts[1]) return '';
  const source = scripts.findIndex(s => s === 'kana' || s === 'hangul');
  return order(source < 0 ? 0 : source);
}

function majority(orders: string[]) {
  const counts = new Map<string, number>();
  for (const order of orders) {
    if (!order) continue;
    const count = (counts.get(order) || 0) + 1;
    if (count > orders.length / 2) return order;
    counts.set(order, count);
  }
  return '';
}

// Only a consistent file layout can combine simultaneous lines. For files
// with occasional missing layers, use the order of the remaining two roles.
export function lyricRoles(groups: string[][], preference: LyricOrder): (parts: string[]) => string {
  if (preference === 'single') return () => '';
  if (preference !== 'auto') return parts => {
    if (parts.length === preference.length) return preference;
    if (parts.length !== 2 || preference.length !== 3) return '';
    return preference.replace(infer(parts).includes('r') ? 't' : 'r', '');
  };
  const cues = groups.filter(parts => parts.length);
  const pairs = cues.filter(parts => parts.length === 2);
  const triples = cues.filter(parts => parts.length === 3);
  if (pairs.length + triples.length < cues.length * .8) return () => '';
  const evidence = new Map([...pairs, ...triples].map(parts => [parts, infer(parts)]));
  const triple = majority(triples.map(parts => evidence.get(parts)!));
  const pair = majority(pairs.map(parts => evidence.get(parts)!));
  return parts => {
    const observed = evidence.get(parts);
    if (observed === undefined) return '';
    if (parts.length === 3) return triple && (observed || triple);
    if (triple && observed && (triple.replace('t', '') === observed || triple.replace('r', '') === observed)) return observed;
    // A verified reading must not be shown as a translation just because
    // most other lines in this song have translations.
    return pair && (observed || pair);
  };
}
