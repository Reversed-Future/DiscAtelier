import type { Placement } from './mixedQueue';

export type Enqueue = (where: Placement) => void;
export const queueActions = (add?: Enqueue) => add ? [
  { label: '下一首播放', run: () => add('next') },
  { label: '添加到队列末尾', run: () => add('end') },
] : [];
