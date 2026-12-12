import { useEffect, useState } from 'react';
import type { LibraryCopy } from '../library/types';
import { errorMessage, library } from '../library/gateway';
import type { ReleaseTrack } from '../metadata/gateway';
import { Modal } from '../ui/Modal';
import { Icon } from '../ui/Icon';
import { AnimatePresence } from 'motion/react';
import { DisclosureSection } from '../ui/DisclosureBody';
import { finishedRecord } from './collectionDiscs';
import { time } from './gateway';
import './cdDiscSwitch.css';
import { CollectionDiscAction } from './CollectionDiscAction';
import { useCollectionDiscPlayback } from './useCollectionDiscPlayback';
import type { PlaybackController } from './usePlayback';

export interface CdDiscOrigin { copy: LibraryCopy; discKey: string | null }

// Keep the requested collection alive when ejecting the playing disc clears drive presence.
export function CdDiscSwitch({ origin, player, onClose }: {
  origin: CdDiscOrigin; player: PlaybackController; onClose(): void;
}) {
  const [tracks, setTracks] = useState<ReleaseTrack[]>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError('');
    void library.content(origin.copy.editionId).then(content => { if (live) setTracks(content?.tracks ?? []); })
      .catch(cause => { if (live) setError(errorMessage(cause)); });
    return () => { live = false; };
  }, [origin.copy.editionId, attempt]);
  const state = useCollectionDiscPlayback(origin.copy, tracks, player, !!tracks, true);
  const discs = state.discs.filter(disc => disc.kind === 'audioCd');
  const selected = state.waiting?.key ?? origin.discKey ?? '';
  return <Modal className="cd-disc-switch" title="切换碟片" onClose={onClose} beforeClose={async () => state.cancel()} loading={!error && !state.error && !state.ready}>
    {close => {
      const begin: typeof state.begin = async (disc, claim) => {
        const played = await state.begin(disc, claim);
        if (played) await close();
        return played;
      };
      return <>
        <div className="cd-switch-list" role="group" aria-label="目标 CD">
          {discs.map(disc => {
            const current = disc.key === origin.discKey;
            const progress = disc.bookmark && !finishedRecord(disc.bookmark) ? time(disc.bookmark.positionSeconds) : '';
            return <button type="button" key={disc.key} aria-label={disc.label} aria-pressed={selected === disc.key}
              disabled={state.disabled} onClick={() => {
                if (selected === disc.key) return;
                state.cancel();
                if (!current) void begin(disc);
              }}>
              <Icon name="disc"/><strong>{disc.label}</strong>
              <small>{current ? '当前碟片' : progress ? `续播 ${progress}` : ''}</small>
            </button>;
          })}
        </div>
        <AnimatePresence initial={false}>{state.waiting && <DisclosureSection key="wait">
          <CollectionDiscAction disc={discs.find(disc => disc.key === selected)} state={{ ...state, begin }}/>
        </DisclosureSection>}</AnimatePresence>
        {(error || state.error || player.error) && <p role="alert" className="form-error">{error || state.error || player.error}
          {(!tracks || !state.ready) && <button className="text-button" onClick={() => error ? setAttempt(n => n + 1) : state.reload()}>重试</button>}
        </p>}
      </>;
    }}
  </Modal>;
}
