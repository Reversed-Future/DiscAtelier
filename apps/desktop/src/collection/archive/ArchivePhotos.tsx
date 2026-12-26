import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MobileReceive } from '../../mobile/MobileReceive';
import { errorMessage } from '../../library/gateway';
import { useStaticArtwork } from '../../library/useStaticArtwork';
import { downloadActions } from '../../library/imageExport';
import { setContextActions } from '../../ui/contextActions';
import { Icon } from '../../ui/Icon';
import { Modal } from '../../ui/Modal';
import { presentPhoto, type Photo } from './records';
import type { DisplayEdit } from './maskGeometry';
import { DisplayEditor } from './DisplayEditor';

const limit = 12;
async function original(file: File) {
  if (!['image/png','image/jpeg','image/webp'].includes(file.type) || !file.size || file.size > 15 * 1024 * 1024)
    throw Error('请选择 15 MiB 以内的 PNG、JPEG 或 WebP 照片。');
  return new Promise<string>((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(Error('无法读取照片。'));
    reader.readAsDataURL(file);
  });
}

export function PhotoImage({ photo, title }: { photo: Photo; title: string }) {
  const saved = useStaticArtwork('cover', photo.assetId);
  const src = photo.dataUrl || saved.url;
  return src ? <img alt="附件照片" src={src} draggable={false}
    onContextMenu={e => setContextActions(e, downloadActions('attachment', title, photo))}/> : <small>{saved.failed ? '读取失败' : '…'}</small>;
}

export function PhotoView({ photo, close }: { photo: Photo; close(): void }) {
  const saved = useStaticArtwork('cover', photo.assetId);
  const src = photo.dataUrl || saved.url;
  const [zoom, setZoom] = useState(false);
  return createPortal(<Modal title="附件照片" onClose={close} className="archive-viewer" loading={saved.loading} wide>
    <div className="archive-photo-stage" data-zoom={zoom}>
      {src ? <button type="button" onContextMenu={e => setContextActions(e, downloadActions('attachment', '原图', photo))}
          onClick={() => setZoom(!zoom)} aria-label={zoom ? '适应窗口' : '原始大小'}><img src={src} alt="附件照片"/></button>
        : saved.failed && <p role="alert">无法读取这张照片。</p>}
    </div>
  </Modal>,document.body);
}

export function PhotoInput({ photos, display, edit, change, onReading, disabled }: {
  photos: Photo[]; display?:Photo; edit?:DisplayEdit; change(next: Photo[], display?:Photo, edit?:DisplayEdit): void; onReading(busy: boolean): void; disabled: boolean;
}) {
  const [adjust,setAdjust]=useState<number>();
  const [mobile,setMobile] = useState(false);
  const [view,setView] = useState<Photo>();
  const [error,setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const locked = useRef(false);
  const strip = useRef<HTMLDivElement>(null);
  const lastCount = useRef(photos.length);
  useEffect(() => {
    if (photos.length > lastCount.current) strip.current?.lastElementChild?.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    lastCount.current = photos.length;
  }, [photos.length]);
  const remaining = limit - photos.length;
  function add(images: string[]) {
    if (images.length > remaining) { setError('每件附件最多保留 12 张照片。'); return; }
    setError('');
    change([...photos, ...images.map(dataUrl => ({ assetId:null, dataUrl }))],display,edit);
    if (!photos.length && images.length) setAdjust(0);
  }
  async function read(files: File[]) {
    if (!files.length || locked.current || disabled) return;
    if (files.length > remaining) { setError('每件附件最多保留 12 张照片。'); return; }
    locked.current = true; onReading(true);
    try { add(await Promise.all(files.map(original))); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { locked.current = false; onReading(false); }
  }
  useEffect(() => {
    const dialog = file.current?.closest('dialog');
    function paste(event: ClipboardEvent) {
      if (mobile || view || adjust!==undefined) return;
      const files = [...(event.clipboardData?.files ?? [])].filter(f => f.type.startsWith('image/'));
      if (files.length) { event.preventDefault(); void read(files); }
    }
    dialog?.addEventListener('paste',paste);
    return () => dialog?.removeEventListener('paste',paste);
  });
  return <section className="archive-input" onDragOver={e => e.preventDefault()} onDrop={e => {e.preventDefault(); void read([...e.dataTransfer.files]);}}>
    <div className="archive-bar" title="可拖入或粘贴照片">
      <strong>照片{photos.length > 0 && <small> · {photos.length} / {limit}</small>}</strong>
      <div><button type="button" className="text-button" disabled={!remaining || disabled} onClick={() => file.current?.click()}>选择照片</button>
        <button type="button" className="text-button" disabled={!remaining || disabled} onClick={() => setMobile(true)}>手机拍摄</button></div>
    </div>
    <input type="file" hidden ref={file} multiple accept="image/png,image/jpeg,image/webp" onChange={e => {void read([...(e.target.files ?? [])]); e.target.value='';}}/>
    <div className="archive-strip" ref={strip}>{photos.map((p,i) => <div key={i}>
      <button type="button" onClick={() => setView(p)} aria-label={'查看附件照片'+(i+1)}><PhotoImage photo={p} title={'原图 ' + (i+1)}/></button>
      <button type="button" aria-label={'移除照片'+(i+1)} disabled={disabled} onClick={() => change(photos.filter((_,j)=>j!==i),i===0?undefined:display,i===0?undefined:edit)}><Icon name="close"/></button>
      <button type="button" className="archive-pick" disabled={disabled} onClick={()=>setAdjust(i)}>{i?'设为展示图':'调整展示图'}</button>
    </div>)}</div>
    {display && <div className="archive-current"><PhotoImage photo={display} title="展示图"/><span>展示图</span>
      <button type="button" className="text-button" onClick={()=>change(photos)}>恢复原图</button></div>}
    {!mobile && adjust!==undefined && photos[adjust] && <DisplayEditor photo={photos[adjust]} edit={adjust===0?edit:undefined} close={()=>setAdjust(undefined)}
      apply={(image,recipe)=>{
        const next=presentPhoto(photos,adjust,image);
        change(next.photos,next.display,recipe);setAdjust(undefined);
      }}/>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {view && <PhotoView photo={view} close={() => setView(undefined)}/>}
    {mobile && createPortal(<MobileReceive mode="screenshots" maxImages={Math.min(6,remaining)} onClose={()=>setMobile(false)}
      onReceive={payload=>{ if(payload.kind==='screenshots') add(payload.images); }}/>,document.body)}
  </section>;
}
