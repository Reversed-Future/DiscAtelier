import test from 'node:test';
import assert from 'node:assert/strict';
import { invoke, wasReported } from '../apps/desktop/src/invoke.ts';

test('command errors keep their identity and timing without request arguments or repeated polling noise', async t => {
  const events = [];
  const failure = { code: 'network', message: '模拟请求失败' };
  let response;
  globalThis.isTauri = true;
  globalThis.window = { __TAURI_INTERNALS__: { async invoke(name, args) {
    if (name === 'log_write') { events.push(args); return; }
    if (response === undefined) throw failure;
    return response;
  } } };
  t.after(() => { delete globalThis.window; delete globalThis.isTauri; });
  for (const cmd of ['library_backup', 'update_check', 'assistant_send', 'subtitle_download', 'video_search']) {
    await assert.rejects(invoke(cmd, { password: 'private-value' }), e => e === failure);
    assert.ok(wasReported(failure));
    const [start, end] = events.slice(-2);
    assert.equal(start.scope, cmd);
    assert.equal(end.scope, cmd);
    assert.equal(end.level, 'error');
    assert.match(end.message, /ms · network · 模拟请求失败/);
    assert.ok(end.message.includes(start.message.slice(2)));
  }
  await assert.rejects(invoke('optical_list'));
  await assert.rejects(invoke('optical_list'));
  assert.equal(events.filter(event => event.scope === 'optical_list').length, 1);
  response = [{ error: '模拟设备错误', name: 'private-value' }];
  assert.equal(await invoke('optical_list'), response);
  assert.equal(events.at(-2).message, '已恢复');
  assert.equal(events.at(-1).level, 'warn');
  response = [{ error: null }];
  await invoke('optical_list');
  assert.equal(events.at(-1).message, '光驱读取已恢复');
  for (const cmd of ['subtitle_translate', 'subtitle_text_translation']) {
    response = cmd === 'subtitle_translate' ? ['private-value'] : 'private-value';
    await invoke(cmd, cmd === 'subtitle_translate' ? { lines: ['private-value'] } : { text: 'private-value' });
    assert.equal(events.at(-1).scope, cmd);
    assert.match(events.at(-1).message, /^完成 · \d+ ms$/);
  }
  const count = events.length;
  await invoke('logs_info');
  assert.equal(events.length, count);
  assert.ok(!JSON.stringify(events).includes('private-value'));
});
