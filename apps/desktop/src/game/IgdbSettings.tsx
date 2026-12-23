import { useEffect, useState } from 'react';
import { invoke } from '../invoke';
import { errorMessage } from '../library/gateway';

export function IgdbSettings({onBusy,onReady}: { onBusy(value:boolean):void; onReady?():void }) {
  const [configured,setConfigured] = useState(false);
  const [clientId,setId] = useState('');
  const [clientSecret,setSecret] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  useEffect(()=>{
    if (onReady) return;
    let live = true;
    void invoke<boolean>('igdb_configured').then(ok=>{if(live) setConfigured(ok);})
      .catch(e=>{if(live) setError(errorMessage(e));});
    return ()=>{live=false;};
  },[onReady]);

  async function save(forget: boolean) {
    if (busy) return;
    setBusy(true); onBusy(true); setNotice(''); setError('');
    try {
      await invoke('igdb_configure',{clientId:forget?'':clientId.trim(),clientSecret:forget?'':clientSecret.trim(),forget});
      setId(''); setSecret(''); setConfigured(!forget);
      setNotice(forget?'凭据已移除':'Twitch 凭据已验证并保存');
      if (!forget) onReady?.();
    } catch (cause) { setError(errorMessage(cause)); }
    finally {setBusy(false); onBusy(false);}
  }
  return <section className="igdb-settings">
    <p className="setting-hint">IGDB 提供游戏资料和封面。请填写个人 Twitch 应用凭据，保存在 Windows 凭据管理器。离线查找实体版本无需配置。</p>
    <form onSubmit={e=>{e.preventDefault();e.stopPropagation();void save(false);}}>
      <label>Client ID<input autoComplete="off" value={clientId} maxLength={256} disabled={busy}
        placeholder={configured?'已配置':'Twitch Client ID'} onChange={e=>setId(e.target.value)}/></label>
      <label>Client Secret<input type="password" autoComplete="new-password" value={clientSecret} maxLength={256} disabled={busy}
        placeholder={configured?'已配置':'Twitch Client Secret'} onChange={e=>setSecret(e.target.value)}/></label>
      <footer className="settings-actions">
        <button type="button" className="text-button" onClick={()=>void invoke('igdb_instructions').catch(e=>setError(errorMessage(e)))}>获取凭据 ↗</button>
        {configured && <button type="button" className="text-button" disabled={busy} onClick={()=>void save(true)}>移除</button>}
        <button type="submit" className="solid-button" disabled={busy || !clientId.trim() || !clientSecret.trim()}>{busy?'处理中…':'验证并保存'}</button>
      </footer>
    </form>
    {error && <p className="form-error" role="alert">{error}</p>}
    {notice && <p className="form-note" role="status">{notice}</p>}
  </section>;
}
