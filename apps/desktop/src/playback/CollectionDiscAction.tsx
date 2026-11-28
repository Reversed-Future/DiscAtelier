import { LoadingIndicator } from '../ui/LoadingIndicator';
import { useLayoutEffect, useRef } from 'react';
import { AnimatePresence } from 'motion/react';
import { DisclosureSection } from '../ui/DisclosureBody';
import { Icon } from '../ui/Icon';
import { time } from './gateway';
import { contentLabel, finishedRecord, type PlaybackDisc } from './collectionDiscs';
import type { CollectionDiscPlayback } from './useCollectionDiscPlayback';
import './collectionDiscAction.css';

export function CollectionDiscAction({ disc, state }: { disc?: PlaybackDisc; state: CollectionDiscPlayback }) {
  const wait = state.waiting;
  const play = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<'play' | 'cancel' | null>(null);
  useLayoutEffect(() => {
    if (focusNext.current === 'cancel' && wait) cancel.current?.focus({ preventScroll: true });
    if (focusNext.current === 'play' && !wait) play.current?.focus({ preventScroll: true });
    focusNext.current = null;
  }, [!!wait]);

  if (!disc) return null;
  const { bookmark } = disc;
  const finished = bookmark && finishedRecord(bookmark);
  const verb = !bookmark ? '播放光盘' : finished ? '重新播放' : '继续播放';
  const position = bookmark && (finished ? (disc.kind === 'audioCd' ? '已听完' : '已看完') : time(bookmark.positionSeconds));
  const context = [state.discs.length > 1 && disc.label, bookmark && contentLabel(bookmark), position].filter(Boolean).join(' · ');
  return <div className={`collection-disc-action header-action${wait ? ' disc-swap' : ''}`}>
    <AnimatePresence initial={false}>
      {!wait && state.ready && <DisclosureSection key="play">
        <div className="disc-play-line">
          <button ref={play} type="button" className="disc-play-action" disabled={state.disabled}
            aria-label={`${verb} · ${disc.label}`} onClick={event => {
              if (event.detail === 0) focusNext.current = 'cancel';
              void state.begin(disc);
            }}><Icon name="play"/>{verb}</button>
          {context && <span className="disc-play-context" title={context}>{context}</span>}
        </div>
      </DisclosureSection>}
      {wait && <DisclosureSection key="prompt">
        <div className="disc-swap-line">
          <strong role="status"><span className="loading-anchor"><LoadingIndicator active={wait.scanning}/>{wait.scanning ? '正在读取光驱…' : wait.choices.length ? `为 ${wait.label} 关联光盘` : `请放入「${wait.label}」`}</span></strong>
          <button ref={cancel} className="disc-wait-cancel" type="button" onClick={event => {
            if (event.detail === 0) focusNext.current = 'play';
            state.cancel();
          }}>{wait.choices.length ? '取消' : '取消等待'}</button>
        </div>
      </DisclosureSection>}
      {wait?.choices.map(entry => {
        const { drive } = entry;
        const name = drive.medium?.discTitle || drive.medium?.label || '未命名光盘';
        return <DisclosureSection key={`${drive.mountPoint}/${drive.medium?.token}`}>
          <div className="disc-drive-row">
            <div className="disc-drive-name"><span>{drive.mountPoint}</span>{name}</div>
            <button type="button" className="disc-bind-action" aria-label={`关联 ${drive.mountPoint} ${name} 并播放`}
              onClick={() => void state.begin(disc, entry)}>关联并播放</button>
          </div>
        </DisclosureSection>;
      })}
      {wait && !wait.scanning && !wait.choices.length && wait.inserted && <DisclosureSection key="inserted">
        <small className="disc-inserted">当前光盘 · {wait.inserted}</small>
      </DisclosureSection>}
    </AnimatePresence>
    {state.error && <div role="alert" className="form-error">{state.error} {!state.ready && <button type="button" className="text-button" onClick={state.reload}>重试</button>}</div>}
  </div>;
}
