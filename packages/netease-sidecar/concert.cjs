'use strict';

const duration = 3;
const samples = duration * 8000;
exports.encodedLength = samples * 2 / 3 * 4;

function song(row) {
  if (!Number.isSafeInteger(row?.id) || row.id <= 0 || typeof row.name !== 'string' || !row.name.trim()) {
    throw new Error('invalid song');
  }
  return { id: row.id, title: row.name.trim().slice(0, 250) };
}

exports.match = async (api, pcm) => {
  const bytes = Buffer.from(pcm, 'base64');
  if (bytes.length !== samples * 2) throw new Error('invalid window');
  const { GenerateFP } = require('./node_modules/@neteasecloudmusicapienhanced/api/public/audio_match_demo/afp.js');
  const wave = Float32Array.from({ length: samples }, (_, i) => bytes.readInt16LE(2 * i) / 32768);
  const audioFP = await GenerateFP(wave);
  if (!audioFP) return [];
  // PCM stays in the local process. Only send the fingerprint.
  const { body } = await api.audio_match({ duration, audioFP });
  if (body?.code !== 200 || !body.data) throw new Error('match failed');
  return (body.data.result ?? []).slice(0, 5).map(hit => song(hit.song));
};

exports.playlist = async (api, id) => {
  const { body } = await api.playlist_track_all({ id, limit: 501 });
  if (body?.code !== 200 || !Array.isArray(body.songs) || body.songs.length > 500) throw new Error('playlist failed');
  return body.songs.map(song);
};

// A cover can match a different artist. Keep only the work title and ID.
exports.validPhrase = q => typeof q === 'string' && /^[ぁ-んァ-ヶ一-龯々ー]{6,14}$/u.test(q);
exports.phrase = async (api, query) => {
  if (!exports.validPhrase(query)) throw new Error('invalid phrase');
  const {body} = await api.search({keywords:query, type:1006, limit:10, offset:0});
  if (body?.code !== 200 || !body.result) throw new Error('search failed');
  const first = body.result.songs?.[0];
  return first ? [song(first)] : [];
};
