'use strict';
// App-defined JSON-lines protocol over private process pipes. No HTTP listener.
const { createInterface } = require('node:readline');
const concert = require('./concert.cjs');
const send = (value) => process.stdout.write(JSON.stringify(value) + '\n');
// Upstream diagnostics must never enter the protocol or persist cookies.
for (const name of ['log', 'info', 'warn', 'error', 'debug']) console[name] = () => {};
let api;
async function lyrics(id) {
  try {
    const response = await api.lyric_new({ id });
    const body = response.body;
    if (body?.code === 200 && (body.lrc?.lyric || body.yrc?.lyric)) return response;
  } catch { /* Older services may only support line lyrics. */ }
  return api.lyric({ id });
}
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
let active = false;
input.on('close', () => process.exit(0));
input.on('line', async line => {
  let id = '';
  let operation = '';
  try {
    if (line.length > concert.encodedLength + 256 || active) throw new Error('protocol');
    const request = JSON.parse(line);
    operation = request.operation;
    if (line.length > 8192 && operation !== 'concertMatch') throw new Error('protocol');
    id = request.id;
    if (typeof id !== 'string' || id.length > 100 || !id) throw new Error('protocol');
    const args = request.arguments;
    if (args?.cookie !== undefined && (typeof args.cookie !== 'string' || args.cookie.length > 4096 || !/^MUSIC_U=[^;\s\x00-\x1f\x7f]+$/.test(args.cookie))) throw new Error('cookie');
    if (request.operation === 'search') {
      if (!args || typeof args.query !== 'string' || !args.query.trim() || Buffer.byteLength(args.query) > 500) throw new Error('arguments');
      if (args.offset !== undefined && (!Number.isInteger(args.offset) || args.offset < 0 || args.offset > 4294967295)) throw new Error('offset');
    } else if (operation === 'concertPhrase') {
      if (!concert.validPhrase(args?.query)) throw new Error('arguments');
    } else if (operation === 'concertMatch') {
      if (typeof args?.pcm !== 'string' || args.pcm.length !== concert.encodedLength) throw new Error('arguments');
    } else if (operation === 'concertPlaylist' || request.operation === 'album' || request.operation === 'songUrl' || request.operation === 'songDetail' || request.operation === 'lyrics') {
      if (!args || !Number.isSafeInteger(args.id) || args.id <= 0) throw new Error('arguments');
    } else if (request.operation === 'authCheck') {
      if (typeof args?.key !== 'string' || !args.key || args.key.length > 1024 || /[\s\x00-\x1f]/.test(args.key)) throw new Error('key');
    } else if (!['warmup', 'authStart', 'authStatus', 'authLogout'].includes(request.operation)) throw new Error('operation');
    active = true;
    try { api ||= require('@neteasecloudmusicapienhanced/api'); }
    catch { throw Object.assign(new Error('Component load failed'), { code: 'NETEASE_COMPONENT_LOAD' }); }
    const response = request.operation === 'warmup' ? { body: { ready: true } }
      : operation === 'concertPhrase' ? { body: await concert.phrase(api, args.query) }
      : operation === 'concertMatch' ? { body: await concert.match(api, args.pcm) }
      : operation === 'concertPlaylist' ? { body: await concert.playlist(api, args.id) }
      : request.operation === 'authStart' ? { body: await require('./auth.cjs').start(api) }
      : request.operation === 'authCheck' ? { body: await require('./auth.cjs').check(api, args.key) }
      : request.operation === 'authStatus' ? { body: await require('./auth.cjs').status(api, args?.cookie, true) }
      : request.operation === 'authLogout' ? { body: await require('./auth.cjs').logout(api, args?.cookie) }
      : request.operation === 'search'
      ? await api.search({ keywords: args.query, type: 10, limit: 20, offset: args.offset ?? 0 })
      : request.operation === 'album' ? await api.album({ id: args.id })
      : request.operation === 'songDetail' ? await api.song_detail({ ids: String(args.id) })
      : request.operation === 'lyrics' ? await lyrics(args.id)
      : await require('./playback.cjs')(api, args.id, args.cookie);
    // Never forward upstream cookies, headers or errors containing request config.
    const reply = JSON.stringify({ id, body: response.body });
    if (Buffer.byteLength(reply) > 2 * 1024 * 1024) throw new Error('size');
    process.stdout.write(reply + '\n');
  } catch (error) {
    const message = error?.code === 'NETEASE_PLAYBACK_INIT'
      ? '网易云播放初始化失败，请检查网络后重试。'
      : error?.code === 'NETEASE_PLAYBACK_REQUEST'
        ? `网易云播放请求失败${Number.isInteger(error.status) ? `（HTTP ${error.status}）` : ''}，请稍后重试。`
        : '内置网易云查询失败，请稍后重试。';
    // Internal protocol codes let Rust display a safe, specific failure.
    const errorCode = ['NETEASE_PLAYBACK_INIT', 'NETEASE_PLAYBACK_REQUEST', 'NETEASE_COMPONENT_LOAD', 'NETEASE_AUTH', 'NETEASE_AUTH_EXPIRED'].includes(error?.code) ? error.code
      : ['authStart', 'authCheck', 'authStatus', 'authLogout'].includes(operation) ? 'NETEASE_AUTH' : 'NETEASE_QUERY';
    const errorReason = ['key_response', 'key_signature', 'key_missing', 'cache_write', 'timeout', 'key_request'].includes(error?.reason) ? error.reason : undefined;
    const errorStatus = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : undefined;
    send({ id, error: message, errorCode, errorReason, errorStatus });
  } finally { active = false; }
});
