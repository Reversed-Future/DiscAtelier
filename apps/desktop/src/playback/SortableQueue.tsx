import { useLayoutEffect, useRef } from 'react';
import { Reorder, useDragControls, useReducedMotion } from 'motion/react';
import type { MusicQueueController } from './useMusicQueue';
import type { MusicRow } from './mixedQueue';
import { QueueTrackButton } from './QueueTrackButton';
import './mixedQueue.css';

function Entry({ queue, row, index }: { queue: MusicQueueController; row: MusicRow; index: number }) {
  const handle = useRef<HTMLButtonElement>(null);
  const controls = useDragControls();
  const reduced = useReducedMotion();
  const current = queue.activeTrack?.key === row.key;
  const source = current ? queue.source : row.path ? 'local' : 'netease';
  return <Reorder.Item value={row} title={row.album + ' · ' + row.title} dragListener={false} dragControls={controls} dragMomentum={false}
    onDrag={event => {
      const list = handle.current?.closest('.mixed-queue');
      if (!list || !('clientY' in event)) return;
      const { top, bottom } = list.getBoundingClientRect();
      if (event.clientY < top + 24) list.scrollTop -= 10;
      if (event.clientY > bottom - 24) list.scrollTop += 10;
    }}
    transition={{ duration: reduced ? 0 : .16, ease: [.23, 1, .32, 1] }} whileDrag={{ backgroundColor: '#252525' }}>
    <button ref={handle} type="button" className="queue-grip" aria-label={'调整顺序 ' + row.title} title="拖动排序，或按 ↑ ↓ 移动"
      onPointerDown={event => { if (event.button === 0) controls.start(event); }}
      onKeyDown={event => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault(); event.stopPropagation();
        const target = index + (event.key === 'ArrowUp' ? -1 : 1);
        if (!queue.entries[target]) return;
        const rows = queue.entries.slice();
        rows.splice(index, 1); rows.splice(target, 0, row);
        queue.reorder(rows);
        const grip = event.currentTarget;
        requestAnimationFrame(() => grip.scrollIntoView({ block: 'nearest' }));
      }}><svg viewBox="0 0 12 18" width="12" height="18" fill="currentColor" aria-hidden="true">
        {[4, 9, 14].flatMap(y => [3, 9].map(x => <circle key={y * 10 + x} cx={x} cy={y} r="1.15"/>))}
      </svg></button>
    <QueueTrackButton dock number={index + 1} title={row.title} current={current} duration={row.duration} source={source}
      onPlay={() => queue.play(row)} enqueue={current ? undefined : where => queue.add(row, where)}/>
  </Reorder.Item>;
}

export function SortableQueue({ queue, visible }: { queue: MusicQueueController; visible: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (!queue.open || !visible) return;
    const active = list.current?.querySelector<HTMLElement>('[aria-current="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [queue.open, visible, queue.activeTrack?.key]);
  return <Reorder.Group ref={list} className="mixed-queue music-queue-scroll" aria-label="当前队列" axis="y" layoutScroll
    values={queue.entries} onReorder={queue.reorder}>
    {queue.entries.map((row, index) => <Entry key={row.key} row={row} index={index} queue={queue}/>)}
  </Reorder.Group>;
}
