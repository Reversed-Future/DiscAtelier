import { useEffect, useRef, useState } from 'react';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';
import { Select } from '../ui/Select';
import SquishSwitch from '../ui/SquishSwitch';

type Output = { gapless: boolean; exclusive: boolean; device: string; replayGain: 'no' | 'track' | 'album' };
type Device = { name: string; description: string };
const gain = [{ id: 'no', label: '关闭' }, { id: 'track', label: '按曲目' }, { id: 'album', label: '按专辑' }];
const defaults: Output = { device: 'auto', gapless: false, exclusive: false, replayGain: 'no' };

export function MusicOutputSettings({ onBusy }: { onBusy(value: boolean): void }) {
  const [output, setOutput] = useState(defaults);
  const [devices, setDevices] = useState<Device[]>([]);
  const [error, setError] = useState('');
  const [deviceError, setDeviceError] = useState('');
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const revision = useRef(0);
  const disabled = loading || saving;
  function change(patch: Partial<Output>) {
    setOutput(value => ({ ...value, ...patch }));
    setSaved(false); setError('');
  }
  async function refresh() {
    const turn = ++revision.current;
    setScanning(true);
    try {
      const list = await invoke<Device[]>('music_devices');
      if (turn === revision.current) { setDevices(list); setDeviceError(''); }
    } catch (cause) { if (turn === revision.current) setDeviceError(errorMessage(cause)); }
    finally { if (turn === revision.current) setScanning(false); }
  }
  useEffect(() => {
    let active = true;
    void invoke<Output>('music_output_get').then(value => { if (active) setOutput(value); })
      .catch(cause => { if (active) setError(errorMessage(cause)); })
      .finally(() => { if (active) setLoading(false); });
    void refresh();
    return () => { active = false; revision.current++; };
  }, []);
  const options = [{ id: 'auto', label: '跟随系统默认设备' }, ...devices.map(d => ({ id: d.name, label: d.description }))];
  if (!options.some(o => o.id === output.device)) options.push({ id: output.device, label: scanning ? '正在查找设备…' : '已选设备离线' });
  function toggle(key: 'exclusive' | 'gapless', label: string) {
    return <div className="setting-row"><span>{label}</span>
      <SquishSwitch checked={output[key]} disabled={disabled} onChange={next => change({ [key]: next })}
        ariaLabel={label} width={36} height={20} radius={0} trackColor="#27272a" trackOnColor="#f5f5f5" colorDuration={220}/>
    </div>;
  }
  return <form className="music-output" onSubmit={async event => {
    event.preventDefault();
    if (disabled) return;
    setSaving(true); onBusy(true); setError('');
    try { await invoke('music_output_save', { output }); setSaved(true); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setSaving(false); onBusy(false); }
  }}>
    <p className="setting-intro">本地音乐和网易云优先使用 VLC，支持设备选择和响度均衡。仅开启无缝播放或 WASAPI 独占时使用内置 MPV。停止并重新播放后生效。</p>
    <div className="setting-row"><span>输出设备</span>
      <button className="text-button" type="button" disabled={scanning || saving} onClick={refresh}>{scanning ? '正在查找…' : '刷新设备'}</button>
      <Select label="输出设备" value={output.device} options={options} onChange={device => change({ device })} disabled={disabled}/>
    </div>
    {deviceError && <p className="form-error" role="alert">{deviceError}</p>}
    {toggle('exclusive', 'WASAPI 独占输出')}
    <p className="setting-hint">播放时其他应用可能无法使用该设备。如果设备已被占用或不支持当前格式，请关闭独占。</p>
    {toggle('gapless', '无缝播放 · Gapless')}
    <p className="setting-hint">提前读取下一首，连续播放现场录音和整张专辑。网络缓冲或音源自带的静音仍可能造成间隔。</p>
    <div className="setting-row"><span>响度均衡 · ReplayGain</span>
      <Select label="响度均衡" value={output.replayGain} options={gain} fitContent disabled={disabled}
        onChange={id => change({ replayGain: id as Output['replayGain'] })}/>
    </div>
    <p className="setting-hint">按曲目可均衡不同歌曲的音量，按专辑可保留曲目间的强弱对比。没有 ReplayGain 标签的音源保持原音量。</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    <footer className="settings-actions"><button className="solid-button" disabled={disabled}>{saved ? '已保存' : saving ? '保存中' : '保存'}</button></footer>
  </form>;
}
