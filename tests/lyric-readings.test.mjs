import test from 'node:test';
import assert from 'node:assert/strict';
import { localLyricLines } from '../apps/desktop/src/playback/localLyricLines.ts';

function lrc(...groups) {
  return groups.flatMap((group, i) => group.map(text => '[00:0' + (i + 1) + ']' + text)).join('\n');
}

function checkBothOrders(text, romanization) {
  for (const pair of [[text, romanization], [romanization, text]]) {
    assert.deepEqual(localLyricLines(lrc(pair)).lines, [{ seconds: 1, text, romanization, translation: '' }]);
  }
}

test('Cantonese lyrics, Jyutping and Mandarin translations match in all six orders', () => {
  const text = '我鍾意你', romanization = 'ngo5 zung1 ji3 nei5', translation = '我喜欢你';
  const parts = [text, romanization, translation];
  for (const order of ['012', '021', '102', '120', '201', '210']) {
    const cue = [...order].map(i => parts[i]);
    assert.deepEqual(localLyricLines(lrc(cue)).lines, [{ seconds: 1, text, romanization, translation }]);
  }
  checkBothOrders('我钟意你', 'ngo5zung1ji3nei5');
  checkBothOrders('我哋一齊去', 'Ngo5 dei6 jat1 cai4 heoi3');
  checkBothOrders('你喺邊度', 'nei hai bin dou');
  checkBothOrders('返屋企', 'faan1 uk1 kei2');
  checkBothOrders('香港', 'hoeng1 gong2');
});

test('Cantonese wording supports reversed translations, spelling alone cannot identify a source', () => {
  const { lines } = localLyricLines(lrc(['我不知道', '我唔知'], ['你在哪里', '你喺邊度'], ['早安', '早晨']));
  assert.deepEqual(lines.map(l => l.text), ['我唔知', '你喺邊度', '早晨']);
  assert.equal(localLyricLines(lrc(['我愛你', '我爱你'])).lines.length, 2);
  assert.equal(localLyricLines(lrc(['我唔知', '佢冇講'])).lines.length, 2);
  assert.equal(localLyricLines(lrc(['我愛你', 'ngo5 oi3 nei5', '我爱你'])).lines.length, 3);
});

test('Mandarin supports tone marks, numbers, unmarked pinyin and umlauts', () => {
  checkBothOrders('你好，世界', 'Nǐ hǎo, shì jiè');
  checkBothOrders('我喜欢你', 'wo3 xi3 huan1 ni3');
  checkBothOrders('女孩子', 'nv hai zi');
  checkBothOrders('你好', 'nihao');
  const { lines } = localLyricLines(lrc(['Good morning', '早安', 'zǎo ān']));
  assert.equal(lines[0].text, '早安');
  assert.equal(lines[0].translation, 'Good morning');
  assert.equal(lines[0].romanization, 'zǎo ān');
});

test('Japanese tests kana anchors across kanji, particles and long vowels', () => {
  checkBothOrders('風が吹く', 'Kaze ga fuku');
  checkBothOrders('君の名は', 'kimi no na wa');
  checkBothOrders('ありがとう', 'Arigatō');
  checkBothOrders('アイス', 'aisu');
  const { lines } = localLyricLines(lrc(['風が吹く', 'The wind blows', 'Kaze ga fuku']));
  assert.equal(lines[0].translation, 'The wind blows');
  assert.equal(lines[0].romanization, 'Kaze ga fuku');
});

test('Korean matches connected readings and keeps unrelated English as a translation', () => {
  checkBothOrders('안녕하세요', 'annyeong haseyo');
  checkBothOrders('사랑해', 'saranghae');
  checkBothOrders('같이', 'gachi');
  checkBothOrders('좋아해', 'joahae');
  const { lines } = localLyricLines(lrc(['我爱你', 'saranghae', '사랑해']));
  assert.deepEqual(lines, [{ seconds: 1, text: '사랑해', translation: '我爱你', romanization: 'saranghae' }]);
});

test('English and unrelated Latin text are not hidden under the pronunciation toggle', () => {
  for (const [original, other] of [['風が吹く', 'The wind blows'], ['안녕', 'Hello'], ['你好', 'Hello'],
    ['我鍾意你', 'Track 1'], ['你好', 'ni7 hao9'], ['你喺邊度', 'ngo5 zung1 ji3 nei5']]) {
    const { lines } = localLyricLines(lrc([original, other]));
    assert.equal(lines[0].romanization, '');
    assert.equal(lines[0].translation, other);
  }
  const { lines } = localLyricLines(lrc(['風が吹く', '微风吹过', 'The wind blows']));
  assert.equal(lines.length, 3);
});

test('missing layers, neutral cues, opt-out and manual overrides preserve the supplied text', () => {
  const song = lrc(['我鍾意你', 'ngo5 zung1 ji3 nei5', '我喜欢你'],
    ['我唔知', 'ngo5 m4 zi1'], ['你喺邊度', '你在哪里'], ['早安']);
  const file = song + '\n[00:05]我哋\n[00:05]我们';
  const { lines } = localLyricLines(file);
  assert.equal(lines.length, 5);
  assert.equal(lines[1].romanization, 'ngo5 m4 zi1');
  assert.equal(lines[2].translation, '你在哪里');
  assert.equal(lines[3].text, '早安');
  assert.equal(localLyricLines(file, 'single').lines.length, 10);
  assert.equal(localLyricLines(file, 'ort').lines[1].romanization, 'ngo5 m4 zi1');
  assert.equal(localLyricLines(lrc(['你好', 'ni hao']), 'ot').lines[0].translation, 'ni hao');
  assert.equal(localLyricLines(lrc(['我唔知', '我不知道'], ['你在哪里', '你喺邊度'])).lines.length, 4);
});
