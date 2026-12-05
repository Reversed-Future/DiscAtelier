import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { Icon } from '../ui/Icon';

interface ChipProps { artist: string; onChoose(): void; onClear(): void }

function Chip({ artist, onChoose, onClear }: ChipProps) {
  const present = useIsPresent();
  const reduced = useReducedMotion();
  return <motion.div className="artist-chip-slot" inert={!present}
    initial={{ width: 0, opacity: 0 }} animate={{ width: 'auto', opacity: 1 }} exit={{ width: 0, opacity: 0 }}
    transition={{ duration: reduced ? 0 : .17, ease: [0.23, 1, 0.32, 1] }}>
    <div className="artist-filter-chip">
      <button type="button" title={artist} aria-label={'更换歌手：' + artist}
        popoverTarget="tools-popover" popoverTargetAction="show" onClick={onChoose}>{artist}</button>
      <button type="button" aria-label="清除歌手筛选" onClick={onClear}><Icon name="close"/></button>
    </div>
  </motion.div>;
}

export function ArtistFilterChip({ artist, onChoose, onClear }: Omit<ChipProps, 'artist'> & { artist?: string }) {
  return <AnimatePresence initial={false}>{artist && <Chip key="artist" artist={artist} onChoose={onChoose} onClear={onClear}/>}</AnimatePresence>;
}
