import { useState } from 'react';
import { Icon } from '../ui/Icon';

const stepMs = 100;
const limitMs = 30000;
const offsets = new Map<string, number>();
function readOffset(key: string) {
  if (offsets.has(key)) return offsets.get(key)!;
  if (key.startsWith('session:')) return 0;
  try {
    const value = Number(localStorage.getItem(key));
    return Number.isSafeInteger(value) && Math.abs(value) <= limitMs ? value : 0;
  } catch { return 0; }
}

export function useLyricOffset(key: string) {
  const [saved, setSaved] = useState(() => ({key, value: readOffset(key)}));
  const offsetMs = key === saved.key ? saved.value : readOffset(key);
  function adjust(delta: number) {
    const value = delta === 0 ? 0 : Math.max(-limitMs, Math.min(limitMs, readOffset(key) + delta));
    offsets.set(key, value);
    if (!key.startsWith('session:')) {
      try {
        if (value) localStorage.setItem(key, String(value));
        else localStorage.removeItem(key);
        offsets.delete(key);
      } catch { /* Retain the adjustment for this session. */ }
    }
    setSaved({key,value});
  }
  return { offsetMs, adjust };
}

export function LyricOffset({ offsetMs, adjust }: ReturnType<typeof useLyricOffset>) {
  const direction = offsetMs < 0 ? '提前 ' : offsetMs > 0 ? '延后 ' : '';
  const step = (stepMs / 1000).toFixed(1);
  const value = `${direction}${(Math.abs(offsetMs) / 1000).toFixed(1)} 秒`;
  return <div className="lyric-offset" role="group" aria-label={`歌词时间，${value}`}>
    <button type="button" className="player-icon-button" aria-label="提前歌词" title={`提前歌词 ${step} 秒（当前${value}）`}
      disabled={offsetMs <= -limitMs} onClick={() => adjust(-stepMs)}><Icon name="lyricArrow"/></button>
    <button type="button" className="player-icon-button lyric-delay" aria-label="延后歌词" title={`延后歌词 ${step} 秒（当前${value}）`}
      disabled={offsetMs >= limitMs} onClick={() => adjust(stepMs)}><Icon name="lyricArrow"/></button>
    <button type="button" className="player-icon-button lyric-reset" aria-label="重置歌词时间" title={`重置歌词时间（当前${value}）`}
      disabled={!offsetMs} onClick={() => adjust(0)}><Icon name="lyricReset"/></button>
  </div>;
}
