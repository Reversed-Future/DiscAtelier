import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type WheelEvent as ReactWheelEvent } from 'react';
import { Modal } from '../ui/Modal';
import {
  correctDiscFace,
  defaultDiscAdjust,
  discFaceDataUrl,
  previewDiscFace,
  type DiscAdjust,
  type DiscEllipse,
} from './discFaceProcessing';
import { detectDiscEllipse } from './discFaceDetection';
import './disc-face-editor.css';

export function DiscFaceEditor({ image, onCancel, onSave }: {
  image: string;
  onCancel(): void;
  onSave(dataUrl: string): Promise<void>;
}) {
  const [source, setSource] = useState<HTMLImageElement | null>(null);
  const [ellipse, setEllipse] = useState<DiscEllipse | null>(null);
  const [adjust, setAdjust] = useState<DiscAdjust>(defaultDiscAdjust);
  const [detected, setDetected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const preview = useRef<HTMLCanvasElement>(null);
  const corrected = useRef<ReturnType<typeof correctDiscFace> | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const element = new Image();
    element.onload = () => {
      if (!active) return;
      const found = detectDiscEllipse(element);
      setSource(element);
      setEllipse({ cx: found.cx, cy: found.cy, rx: found.rx, ry: found.ry, angle: found.angle, rotate: 0 });
      setDetected(found.detected);
      setLoading(false);
    };
    element.onerror = () => {
      if (active) { setLoading(false); setError('照片读取失败，请重新拍摄。'); }
    };
    element.src = image;
    return () => { active = false; };
  }, [image]);

  function draw() {
    if (!source || !ellipse || !preview.current) return;
    const result = previewDiscFace(corrected.current!, adjust);
    preview.current.width = result.width;
    preview.current.height = result.height;
    const context = preview.current.getContext('2d');
    context?.clearRect(0, 0, result.width, result.height);
    context?.drawImage(result, 0, 0);
  }

  useEffect(() => {
    if (!source || !ellipse) return;
    corrected.current = correctDiscFace(source, ellipse, 760);
    draw();
  }, [source, ellipse]);

  useEffect(() => {
    if (corrected.current) draw();
  }, [adjust]);

  function resetDetection() {
    if (!source) return;
    const found = detectDiscEllipse(source);
    setEllipse({ cx: found.cx, cy: found.cy, rx: found.rx, ry: found.ry, angle: found.angle, rotate: 0 });
    setDetected(found.detected);
  }

  function changeGeometry(key: keyof DiscEllipse, value: number) {
    if (!source || !ellipse) return;
    const min = Math.min(source.naturalWidth, source.naturalHeight);
    setEllipse(current => {
      if (!current) return current;
      const next = { ...current };
      if (key === 'cx') next.cx = source.naturalWidth * value / 100;
      else if (key === 'cy') next.cy = source.naturalHeight * value / 100;
      else if (key === 'rx') next.rx = min * value / 100;
      else if (key === 'ry') next.ry = min * value / 100;
      else if (key === 'angle') next.angle = value * Math.PI / 180;
      else if (key === 'rotate') next.rotate = value;
      return next;
    });
  }

  function changeAdjust(key: keyof DiscAdjust, value: number) {
    setAdjust(current => ({ ...current, [key]: value }));
  }

  function pointOnSource(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (!source || !ellipse || !preview.current) return null;
    const rect = preview.current.getBoundingClientRect();
    const size = preview.current.width;
    const u = (event.clientX - rect.left) / rect.width * size - size / 2;
    const v = (event.clientY - rect.top) / rect.height * size - size / 2;
    const pad = 0.985;
    const rotated = ellipse.angle + (ellipse.rotate || 0) * Math.PI / 180;
    const cos = Math.cos(-rotated);
    const sin = Math.sin(-rotated);
    const x = u * (2 * ellipse.rx * pad) / size;
    const y = v * (2 * ellipse.ry * pad) / size;
    return {
      x: ellipse.cx + x * cos - y * sin,
      y: ellipse.cy + x * sin + y * cos,
    };
  }

  function moveCenter(event: ReactMouseEvent<HTMLCanvasElement>) {
    const point = pointOnSource(event);
    if (!point) return;
    setEllipse(current => current ? { ...current, cx: point.x, cy: point.y } : current);
  }

  function resizeWithWheel(event: ReactWheelEvent<HTMLCanvasElement>) {
    if (!ellipse) return;
    event.preventDefault();
    const factor = Math.max(0.9, Math.min(1.1, 1 - event.deltaY * 0.001));
    setEllipse(current => current ? {
      ...current,
      rx: Math.max(8, current.rx * factor),
      ry: Math.max(8, current.ry * factor),
    } : current);
  }

  async function save() {
    if (!source || !ellipse || saving) return;
    setSaving(true);
    setError('');
    try {
      await onSave(discFaceDataUrl(source, ellipse, adjust, 1200));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存碟面失败，请重试。');
    } finally {
      setSaving(false);
    }
  }

  const minSide = source ? Math.min(source.naturalWidth, source.naturalHeight) : 1;
  const width = source?.naturalWidth || 1;
  const height = source?.naturalHeight || 1;
  const values = ellipse ? {
    cx: ellipse.cx / width * 100,
    cy: ellipse.cy / height * 100,
    rx: ellipse.rx / minSide * 100,
    ry: ellipse.ry / minSide * 100,
    angle: ellipse.angle * 180 / Math.PI,
    rotate: ellipse.rotate || 0,
  } : { cx: 50, cy: 50, rx: 43, ry: 43, angle: 0, rotate: 0 };

  return <Modal title="调整碟面" onClose={onCancel} wide busy={saving} className="disc-face-editor-modal">
    <div className="disc-face-editor">
      <div className="disc-face-editor-controls">
        <div className="disc-face-editor-heading">
          <div>
            <h3>在电脑上微调</h3>
            <p>移动圆环和旋转，让圆边贴住碟沿；点击照片上的碟心可直接定位，滚轮缩放半径。</p>
          </div>
          <button type="button" className="text-button" onClick={resetDetection} disabled={!source || loading}>重新识别</button>
        </div>

        <div className="disc-face-editor-sliders">
          <label>中心 X <input type="range" min="0" max="100" step="0.1" value={values.cx} onChange={event => changeGeometry('cx', Number(event.target.value))}/><output>{values.cx.toFixed(1)}</output></label>
          <label>中心 Y <input type="range" min="0" max="100" step="0.1" value={values.cy} onChange={event => changeGeometry('cy', Number(event.target.value))}/><output>{values.cy.toFixed(1)}</output></label>
          <label>横向半径 <input type="range" min="18" max="60" step="0.1" value={values.rx} onChange={event => changeGeometry('rx', Number(event.target.value))}/><output>{values.rx.toFixed(1)}</output></label>
          <label>纵向半径 <input type="range" min="18" max="60" step="0.1" value={values.ry} onChange={event => changeGeometry('ry', Number(event.target.value))}/><output>{values.ry.toFixed(1)}</output></label>
          <label>画面旋转 <input type="range" min="-180" max="180" step="1" value={values.rotate} onChange={event => changeGeometry('rotate', Number(event.target.value))}/><output>{Math.round(values.rotate)}°</output></label>
        </div>

        <div className="disc-face-editor-subhead"><h3>色彩</h3><button type="button" className="text-button" onClick={() => setAdjust(defaultDiscAdjust())}>恢复自动</button></div>
        <div className="disc-face-editor-sliders">
          <label>曝光 <input type="range" min="-50" max="50" step="1" value={adjust.exposure} onChange={event => changeAdjust('exposure', Number(event.target.value))}/><output>{adjust.exposure}</output></label>
          <label>对比 <input type="range" min="-50" max="50" step="1" value={adjust.contrast} onChange={event => changeAdjust('contrast', Number(event.target.value))}/><output>{adjust.contrast}</output></label>
          <label>饱和 <input type="range" min="-50" max="50" step="1" value={adjust.saturation} onChange={event => changeAdjust('saturation', Number(event.target.value))}/><output>{adjust.saturation}</output></label>
          <label>材质清晰 <input type="range" min="0" max="100" step="1" value={adjust.clarity} onChange={event => changeAdjust('clarity', Number(event.target.value))}/><output>{adjust.clarity}</output></label>
        </div>
      </div>

      <div className="disc-face-editor-preview">
        <div className="disc-face-editor-stage">
          <canvas ref={preview} aria-label="碟面预览" onClick={moveCenter} onWheel={resizeWithWheel}/>
          {loading && <div className="disc-face-editor-loading">正在识别碟沿…</div>}
          {!loading && !source && <div className="disc-face-editor-loading">照片读取失败</div>}
          <span className="disc-face-editor-status" data-detected={detected}>
            {detected ? '已识别碟沿' : '未稳定识别，请手动调整'}
          </span>
        </div>
        <div className="disc-face-editor-actions">
          <button type="button" className="text-button" onClick={onCancel} disabled={saving}>取消</button>
          <button type="button" className="solid-button" onClick={() => void save()} disabled={!source || !ellipse || loading || saving}>
            {saving ? '保存中…' : '保存到播放器'}
          </button>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </div>
  </Modal>;
}
