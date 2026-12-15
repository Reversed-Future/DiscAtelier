import korean from '@romanize/korean';
import { toJyutping } from 'unicode-jyutping';
import { toPinyin } from 'unicode-pinyin';
import { toHiragana, toRomaji } from 'wanakana';

const han = /\p{Script=Han}/u;
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const hangul = /\p{Script=Hangul}/u;
export function lyricScript(text: string) {
  if (kana.test(text)) return 'kana';
  if (hangul.test(text)) return 'hangul';
  if (han.test(text)) return 'han';
  if (/\p{Script=Latin}/u.test(text)) return 'latin';
  return '';
}

// Only normalize the comparison strings. Keep accents, spacing and tones in the UI.
function letters(text: string) {
  return text.normalize('NFD').toLowerCase().replace(/[^a-z]/g, '');
}

function hanReading(source: string, reading: string) {
  const text = source.replace(/[^\p{Script=Han}]/gu, '');
  const compact = letters(reading).replaceAll('v', 'u');
  const tokens = reading.split(/[\s\d\p{P}]+/u).map(s => letters(s).replaceAll('v', 'u')).filter(Boolean);
  // Unihan gives a customary reading, so tolerate an occasional polyphone
  // only when individual syllable boundaries are available.
  function score(expected: string) {
    if (letters(expected) === compact) return 1;
    const syllables = expected.split(' ');
    if (tokens.length < 4 || tokens.length !== syllables.length) return 0;
    const matches = syllables.filter((s, i) => letters(s) === tokens[i]).length;
    return matches >= tokens.length * .8 ? matches / tokens.length : 0;
  }
  const cantonese = /[0789]/.test(reading) ? 0 : score(toJyutping(text, { tone: 'none' }));
  const mandarin = /[6789]/.test(reading) ? 0 : score(toPinyin(text, { tone: 'none' }));
  return Math.max(cantonese, mandarin);
}

function japaneseReading(source: string, reading: string) {
  const romaji = letters(reading);
  if (/[a-z]/i.test(toHiragana(romaji))) return false;
  const text = source.normalize('NFKC').replace(/[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/gu, '');
  const chunks = text.split(/\p{Script=Han}+/u);
  // Compare known kana in order, leaving room for the unknown kanji readings.
  // Do not turn a variable number of kanji into a backtracking regexp.
  const normalize = (s: string) => s.replace(/wo/g, 'o').replace(/ha/g, 'wa').replace(/he/g, 'e')
    .replace(/ou|oo/g, 'o').replace(/uu/g, 'u').replace(/ee/g, 'e').replace(/aa/g, 'a').replace(/ii/g, 'i');
  const phonemes = normalize(romaji);
  let at = 0, matched = 0;
  for (const [i, chunk] of chunks.entries()) {
    const expected = normalize(letters(toRomaji(chunk)));
    const start = i === chunks.length - 1 ? phonemes.length - expected.length : phonemes.indexOf(expected, at);
    if (start < at || (!i && start !== 0) || !phonemes.startsWith(expected, start)) return false;
    matched += expected.length;
    at = start + expected.length + 1;
  }
  return chunks.length === 1 || (matched >= 2 && phonemes.length <= matched + (text.match(/\p{Script=Han}/gu)?.length ?? 0) * 9);
}

function koreanReading(source: string, reading: string) {
  const text = source.replace(/[^\p{Script=Hangul}\s]/gu, '');
  const actual = letters(reading);
  // Match syllable-final ㅎ elision (좋아해) without losing the initial ㅎ in 해.
  // Also accept palatalized spellings such as 같이 (gachi) and 굳이 (guji).
  const spoken = text.normalize('NFD').replace(/\u11c0\u110b\u1175/g, '\u110e\u1175')
    .replace(/\u11ae\u110b\u1175/g, '\u110c\u1175')
    .replace(/\u11c2(?=\u110b)/g, '').normalize('NFC');
  const matches = (value: string) => letters(korean.romanize(value)) === actual;
  return matches(text) || (text !== spoken && matches(spoken));
}

export function readingScore(source: string, reading: string): number {
  if (source.length > 256 || reading.length > 1024 || !letters(reading)) return 0;
  switch (lyricScript(source)) {
    case 'han': return hanReading(source, reading);
    case 'kana': return japaneseReading(source, reading) ? 1 : 0;
    case 'hangul': return koreanReading(source, reading) ? 1 : 0;
    default: return 0;
  }
}
