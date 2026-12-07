import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { DisclosureBody } from '../ui/DisclosureBody';
import { LoadingIndicator } from '../ui/LoadingIndicator';
import { errorMessage } from '../library/gateway';

type Report = { device: string; loadMs: number; firstMs: number; warmMs: number; seconds: number };
const seconds = (ms: number) => (ms / 1000).toFixed(2) + ' 秒';

export function WhisperBenchmark({ model, disabled, onRunning }: {
  model: string; disabled: boolean; onRunning(value: boolean): void;
}) {
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const active = useRef(false), canceled = useRef(false);
  useEffect(() => () => {
    if (active.current) {
      canceled.current = true;
      void invoke('subtitle_benchmark_cancel').catch(() => {});
    }
  }, []);
  async function test() {
    if (active.current || disabled) return;
    active.current = true; canceled.current = false;
    setRunning(true); setError(''); onRunning(true);
    try {
      const result = await invoke<Report>('subtitle_benchmark', { id: model });
      if (!canceled.current) setReport(result);
    } catch (cause) {
      if (!canceled.current) setError(errorMessage(cause));
    } finally {
      active.current = false; setRunning(false); setCanceling(false); onRunning(false);
    }
  }
  function cancel() {
    if (!active.current || canceled.current) return;
    canceled.current = true; setCanceling(true);
    void invoke('subtitle_benchmark_cancel').catch(cause => {
      canceled.current = false; setCanceling(false); setError(errorMessage(cause));
    });
  }
  return <div className="speech-benchmark">
    <div className="setting-row"><span>听译性能测试</span>
      <span className="speech-test-actions">
      <LoadingIndicator active={running} label="正在测试听译性能"/>
      <button className="text-button" disabled={running ? canceling : disabled}
        onClick={running ? cancel : test}>{running ? '停止测试' : report ? '重新测试' : '开始测试'}</button>
      </span>
    </div>
    <p className="setting-hint">用 12 秒本地测试语音测量识别速度，优先使用 Vulkan，不含联网翻译。</p>
    <DisclosureBody id="speech-test-result" open={!!report || !!error}>
      <div aria-live="polite">
        {report && <>
          <div className="setting-row"><span>{report.device}</span><strong>{(report.seconds * 1000 / Math.max(1, report.warmMs)).toFixed(1)} 倍实时</strong></div>
          <p className="setting-hint">模型加载 {seconds(report.loadMs)}　首次出字 {seconds(report.firstMs)}　连续识别 {seconds(report.warmMs)}</p>
          <p className="setting-hint">{report.warmMs >= report.seconds * 1000 ? '识别速度跟不上正常播放，建议选择较小的模型。' : '本次识别快于正常播放。实际速度会受到对白密度和插帧负载影响。'}</p>
        </>}
        {error && <p role="alert">{error}</p>}
      </div>
    </DisclosureBody>
  </div>;
}
