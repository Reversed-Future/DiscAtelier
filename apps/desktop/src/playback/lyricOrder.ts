// Source order in a local LRC. Rendering order is always pronunciation, original, translation.
const orders = {
  auto: '自动识别', single: '单语 · 不合并',
  ot: '原文 · 译文', to: '译文 · 原文',
  or: '原文 · 音译', ro: '音译 · 原文',
  ort: '原文 · 音译 · 译文', otr: '原文 · 译文 · 音译',
  rot: '音译 · 原文 · 译文', rto: '音译 · 译文 · 原文',
  tor: '译文 · 原文 · 音译', tro: '译文 · 音译 · 原文',
};
export type LyricOrder = keyof typeof orders;
export const lyricOrderOptions = Object.entries(orders).map(([id, label]) => ({ id, label }));
export function lyricOrder(value: string | null): LyricOrder {
  return value && Object.hasOwn(orders, value) ? value as LyricOrder : 'auto';
}
