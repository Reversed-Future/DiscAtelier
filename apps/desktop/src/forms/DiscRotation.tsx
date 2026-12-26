import { useState } from 'react';

export function DiscRotation({ value, change }: { value: number; change(angle: number): void }) {
  const nudge = (direction: number) => change(Math.max(-180, Math.min(180, (Math.round(value * 10) + direction) / 10)));
  const degrees = value.toFixed(1) + '°';
  return <div className="disc-rotation">
    <span>旋转角度</span>
    <input type="range" aria-label="旋转角度" min="-180" max="180" step="0.1"
      aria-valuetext={degrees} value={value} onChange={event => change(event.target.valueAsNumber)}/>
    <div>
      <button type="button" aria-label="逆时针旋转 0.1°" title="逆时针旋转 0.1°" disabled={value <= -180} onClick={() => nudge(-1)}>−</button>
      <output>{degrees}</output>
      <button type="button" aria-label="顺时针旋转 0.1°" title="顺时针旋转 0.1°" disabled={value >= 180} onClick={() => nudge(1)}>+</button>
    </div>
  </div>;
}

// The guide is stationary and never touches the canvas used for the PNG.
export function DiscGuides({ ready }: { ready: boolean }) {
  const [enabled, setEnabled] = useState(true);
  return <>
    <span aria-hidden="true" className="disc-guides" data-visible={ready && enabled}/>
    <button type="button" className="disc-guide-toggle" inert={!ready} aria-pressed={enabled}
      title={enabled ? '隐藏辅助线' : '显示辅助线'} aria-label="十字辅助线" onClick={() => setEnabled(!enabled)}>
      <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" aria-hidden="true">
        <circle cx="10" cy="10" r="6.5"/><path d="M1 10h18M10 1v18" stroke-dasharray="2 1.2"/>
      </svg>
    </button>
  </>;
}
