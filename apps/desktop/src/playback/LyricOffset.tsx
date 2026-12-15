import { useState } from 'react';
import { Icon } from '../ui/Icon';

const stepMs = 100;
const limitMs = 30000;
// LyricContent is keyed by page. Keep corrections across tab changes without
// writing file paths or disc identifiers to persistent storage.
const offsets = new Map<string, number>();

export function useLyricOffset(key: string) {
  const [offsetMs, setOffsetMs] = useState(() => offsets.get(key) ?? 0);
  function adjust(delta: number) {
    const value = delta === 0 ? 0 : Math.max(-limitMs, Math.min(limitMs, (offsets.get(key) ?? 0) + delta));
    if (value) offsets.set(key, value);
    else offsets.delete(key);
    setOffsetMs(value);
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
