import test from 'node:test';
import assert from 'node:assert/strict';
import { lyricOrder } from '../apps/desktop/src/playback/lyricOrder.ts';
import { localLyricLines } from '../apps/desktop/src/playback/localLyricLines.ts';
import { lyricLines } from '../apps/desktop/src/playback/lyrics.ts';

const parts = { o: '風が吹く', r: 'Kaze ga fuku', t: '微风吹过' };
const group = (order, time = '00:01') => [...order].map(key => '[' + time + ']' + parts[key]).join('\n');
const first = { seconds: 1, text: parts.o, translation: parts.t, romanization: parts.r };

test('local lyrics match equal timestamps even when the translation is in a separate stanza', () => {
  const lrc = '[00:01.00][00:05.10]明日は\n[00:01.000]明天\n[00:05.1]明天';
  const { lines } = localLyricLines(lrc);
  assert.deepEqual(lines.map(line => [line.seconds, line.text, line.translation]), [[1, '明日は', '明天'], [5.1, '明日は', '明天']]);
  assert.equal(localLyricLines(group('to')).lines[0].text, parts.o);
  assert.equal(localLyricLines('[00:01]Good morning\n[00:01]早安').lines[0].translation, '早安');
});

test('recognize three scripts in every order and support manual order for ambiguous lyrics', () => {
  for (const order of ['ort', 'otr', 'rto', 'rot', 'tor', 'tro']) {
    assert.deepEqual(localLyricLines(group(order)).lines, [first]);
    assert.deepEqual(localLyricLines(group(order), order).lines, [first]);
  }
  for (const order of ['ot', 'to', 'or', 'ro']) {
    assert.deepEqual(localLyricLines(group(order), order).lines, [{
      ...first, translation: order.includes('t') ? parts.t : '', romanization: order.includes('r') ? parts.r : '',
    }]);
  }
  assert.equal(localLyricLines(group('ort'), 'single').lines.length, 3);
  assert.equal(lyricOrder('__proto__'), 'auto');
  assert.equal(lyricOrder(null), 'auto');
});

test('occasional pairs and same-script duets stay separate, duplicate text is not repeated', () => {
  for (const text of ['[00:01]朝だ\n[00:01]夜だ', '[00:01]甲\n[00:01]乙', '[00:01]a\n[00:01]b']) {
    assert.equal(localLyricLines(text).lines.length, 2);
  }
  assert.equal(localLyricLines(group('ot') + '\n[00:02]乙').lines.length, 3);
  assert.equal(localLyricLines('[00:01]甲\n[00:01]甲').lines.length, 1);
  assert.equal(localLyricLines(group('ort') + '\n[00:01]第四行').lines.length, 4);
  assert.deepEqual(localLyricLines('未打轴\n第二行'), { lines: [], plain: ['未打轴', '第二行'] });
});

test('an 80% layered song can omit individual tracks without shifting later cues', () => {
  const lrc = [group('ort'), group('ot', '00:02'), group('or', '00:03'), group('ort', '00:04'), '[00:05]尾声', '[00:06]'].join('\n');
  const { lines } = localLyricLines(lrc);
  assert.equal(lines.length, 6);
  assert.deepEqual(lines[1], { ...first, seconds: 2, romanization: '' });
  assert.deepEqual(lines[2], { ...first, seconds: 3, translation: '' });
  assert.deepEqual(lines[3], { ...first, seconds: 4 });
  assert.equal(lines[4].text, '尾声');
  assert.equal(lines[5].text, '');
});

test('nearby times remain separate even when a negative offset clamps both to zero', () => {
  const lrc = '[offset:-1200]\n[00:01.000]朝だ\n[00:01.001]早安';
  const { lines } = localLyricLines(lrc, 'ot');
  assert.deepEqual(lines.map(l => [l.seconds, l.text]), [[0, '朝だ'], [0, '早安']]);
});

test('NetEase joins auxiliary tracks independently, preferring exact times without reusing cues', () => {
  const { lines } = lyricLines({
    original: '[00:00.990]前\n[00:01]風が吹く\n[00:02]終わり\n[00:03]雨',
    translation: '[00:01]微风吹过\n[00:02.020]结束\n[00:03]雨',
    romanization: '[00:01.009]Kaze ga fuku\n[00:02.019]Owari',
  });
  assert.equal(lines[0].translation, '');
  assert.deepEqual(lines[1], first);
  assert.equal(lines[2].translation, '');
  assert.equal(lines[2].romanization, 'Owari');
  assert.equal(lines[3].translation, '');
});
