import { LoadingIndicator } from '../ui/LoadingIndicator';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { type ModelHandle, type ModelState } from '../../../../packages/atelier-model-runtime';
import { convertFileSrc } from '@tauri-apps/api/core';
import { mountWorkerModel } from './render-client';
import { measureAsync } from './timing';
import { errorMessage } from '../library/gateway';
import { Select } from '../ui/Select';

type ModelSource = { assetId: string; preparedToken?: never } | { assetId?: never; preparedToken: string };
type ModelViewProps = ModelSource & {
  fallback: ReactNode; interactive?: boolean; enabled?: boolean; visible?: boolean;
  onReady?(handle: ModelHandle | null): void; onBusy?(busy: boolean): void;
}
export function ModelView(props: ModelViewProps) {
  const url = props.preparedToken !== undefined ? convertFileSrc(props.preparedToken, 'prepared-model') : convertFileSrc(props.assetId, 'collection-model');
  return <ModelSession key={url} {...props} url={url}/>;
}
function ModelSession({ url, fallback, interactive = false, enabled = true, visible = true, onReady, onBusy }: ModelViewProps & { url: string }) {
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<ModelHandle | null>(null);
  const callbacks = useRef({ onReady, onBusy }); callbacks.current = { onReady, onBusy };
  const interaction = useRef(interactive); interaction.current = interactive;
  const [state, setState] = useState<ModelState | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const previousInteraction = useRef(interactive);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setLoaded(false); setError(''); setState(null);
    async function start() {
      try {
        const mounted = await measureAsync('display_worker', () => mountWorkerModel(host.current!, url, {
          interactive: interaction.current, signal: controller.signal,
          onChange: next => { if (!controller.signal.aborted) { setState(next); callbacks.current.onBusy?.(next.busy); } },
          onError: cause => { if (!controller.signal.aborted) setError(errorMessage(cause)); },
          onFailure: cause => {
            if (controller.signal.aborted) return;
            handle.current = null; setLoaded(false); setState(null); setError(errorMessage(cause));
            callbacks.current.onReady?.(null); callbacks.current.onBusy?.(false);
          },
        }));
        if (controller.signal.aborted) { mounted.dispose(); return; }
        handle.current = mounted; mounted.setInteractive(interaction.current); callbacks.current.onReady?.(mounted); setLoaded(true);
        host.current?.querySelector('canvas')?.addEventListener('webglcontextlost', event => {
          event.preventDefault();
          mounted.dispose(); handle.current = null;
          callbacks.current.onReady?.(null); callbacks.current.onBusy?.(false);
          setLoaded(false); setError('模型显示中断，重新打开可重试。');
        }, { once: true, signal: controller.signal });
      } catch (cause) { if (!controller.signal.aborted) setError(errorMessage(cause)); }
    }
    void start();
    return () => {
      controller.abort(); handle.current = null;
      setLoaded(false); setState(null);
      callbacks.current.onReady?.(null); callbacks.current.onBusy?.(false);
    };
  }, [url, retry, enabled]);
  useEffect(() => {
    handle.current?.setInteractive(interactive);
    if (previousInteraction.current !== interactive && interactive && error) setRetry(value => value + 1);
    previousInteraction.current = interactive;
  }, [interactive, error]);
  const displayed = enabled && loaded && visible;
  return <div className={`model-view${interactive ? ' interactive' : ''}`} data-loaded={enabled && loaded} data-visible={displayed} data-model-state={state?.stateId} aria-busy={enabled && !loaded && !error}>
    <div className="model-fallback" aria-hidden={displayed}>{fallback}</div>
    <div className="model-host" ref={host} aria-hidden={!interactive || !displayed} inert={!interactive || !displayed}/>
    <LoadingIndicator active={interactive && enabled && !loaded && !error} label="正在加载模型"/>
    {interactive && displayed && <div className="model-controls">
      {state?.source && <>
        <button type="button" className="text-button" onClick={() => void handle.current?.reset()}>重置视角</button>
        {state.source.clips.length > 0 && <>
          <Select label="模型动画" value={state.source.selected} options={[{id:'',label:'选择动画'}, ...state.source.clips]} onChange={value => { if (value) void handle.current?.act(value); }}/>
          {state.source.selected && <>
            <button type="button" className="text-button" onClick={() => void handle.current?.act('pause')}>{state.source.playing ? '暂停' : '播放'}</button>
            <button type="button" className="text-button" onClick={() => void handle.current?.act('stop')}>停止动画</button>
          </>}
        </>}
      </>}
      {state?.assembly?.actions.filter(action => ['decode', 'uncover'].includes(action.id) && !action.disabled).map(action => <button type="button" className="text-button" key={action.id} disabled={state.busy} onClick={() => void handle.current?.act(action.id).catch(() => {})}>{action.label}</button>)}
      {state?.returns.map(option => <button type="button" className="text-button" key={option.target} disabled={state.busy} onClick={() => void handle.current?.putBack(option.target).catch(() => {})}>{option.label}</button>)}
      {state?.held && <button type="button" className="text-button" disabled={state.busy} onClick={() => void handle.current?.exitInspection().catch(() => {})}>返回</button>}
      {(state?.step || state?.returns.length) ? <button type="button" className="text-button" disabled={state?.busy} onClick={() => void handle.current?.reset().catch(() => {})}>全部收起</button> : null}
    </div>}
    {interactive && error && <p className="model-error" role="alert">{error}</p>}
  </div>;
}
