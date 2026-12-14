import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { Modal } from '../ui/Modal';
import { invoke } from '../invoke';
import {
  correctWithConcentricCircles,
  concentricDataUrl,
  fitEllipse,
  refinePoint,
  sourceFrame,
  type Point,
  type SourceFrame,
} from './discConcentric';
import { defaultDiscAdjust, type DiscAdjust } from './discFaceProcessing';
import './disc-face-editor.css';

const POINTS_PER_GROUP = 8;
const EMPTY = (): (Point | null)[] => Array.from({ length: POINTS_PER_GROUP }, () => null);

export function DiscFaceEditor({ image, label, onCancel, onSave }: {
  image: string;
  label?: string;
  onCancel(): void;
  onSave(dataUrl: string): Promise<void>;
}) {
  const [source, setSource] = useState<HTMLImageElement | null>(null);
  const [frame, setFrame] = useState<SourceFrame | null>(null);
  const [outer, setOuter] = useState<(Point | null)[]>(EMPTY);
  const [inner, setInner] = useState<(Point | null)[]>(EMPTY);
  const [active, setActive] = useState<'outer' | 'inner'>('outer');
  const [view, setView] = useState<'points' | 'corrected'>('points');
  const [adjust, setAdjust] = useState<DiscAdjust>(defaultDiscAdjust);
  const [rotation, setRotation] = useState(0);
  const [residual, setResidual] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const preview = useRef<HTMLCanvasElement>(null);
  const corrected = useRef<HTMLCanvasElement | null>(null);
  const viewport = useRef({ scale: 1, offsetX: 0, offsetY: 0 });
  const drag = useRef<{ x: number; y: number; offsetX: number; offsetY: number } | null>(null);
  const wheelHandler = useRef<(event: WheelEvent) => void>(() => undefined);

  const outerPoints = outer.filter((point): point is Point => !!point);
  const innerPoints = inner.filter((point): point is Point => !!point);
  const complete = outerPoints.length === POINTS_PER_GROUP && innerPoints.length === POINTS_PER_GROUP;

  useEffect(() => {
    let open = true;
    setLoading(true);
    setError('');
    const element = new Image();
    element.onload = () => {
      if (!open) return;
      setSource(element);
      setFrame(sourceFrame(element));
      setOuter(EMPTY());
      setInner(EMPTY());
      setActive('outer');
      setView('points');
      setResidual(null);
      corrected.current = null;
      setLoading(false);
    };
    element.onerror = () => {
      if (open) { setLoading(false); setError('照片读取失败，请重新拍摄。'); }
    };
    element.src = image;
    return () => { open = false; };
  }, [image]);

  function baseScale() {
    if (!source || !preview.current) return 1;
    return Math.min(preview.current.width / source.naturalWidth, preview.current.height / source.naturalHeight);
  }

  function fitView() {
    if (!source || !preview.current) return;
    const scale = baseScale();
    viewport.current = {
      scale,
      offsetX: (preview.current.width - source.naturalWidth * scale) / 2,
      offsetY: (preview.current.height - source.naturalHeight * scale) / 2,
    };
  }

  function centerOfView() {
    const canvas = preview.current;
    if (!canvas || !source) return { x: 0, y: 0 };
    return {
      x: viewport.current.offsetX + source.naturalWidth * viewport.current.scale / 2,
      y: viewport.current.offsetY + source.naturalHeight * viewport.current.scale / 2,
    };
  }

  function screenOf(point: Point) {
    if (!source) return { x: 0, y: 0 };
    const center = centerOfView();
    const angle = rotation * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const dx = (point.x - source.naturalWidth / 2) * viewport.current.scale;
    const dy = (point.y - source.naturalHeight / 2) * viewport.current.scale;
    return { x: center.x + dx * cos - dy * sin, y: center.y + dx * sin + dy * cos };
  }

  function sourceOf(screenX: number, screenY: number) {
    if (!source) return null;
    const center = centerOfView();
    const angle = rotation * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const dx = (screenX - center.x) / viewport.current.scale;
    const dy = (screenY - center.y) / viewport.current.scale;
    return {
      x: source.naturalWidth / 2 + dx * cos + dy * sin,
      y: source.naturalHeight / 2 - dx * sin + dy * cos,
    };
  }

  function colorFilter() {
    return `brightness(${Math.max(0.1, 1 + adjust.exposure / 100)}) contrast(${Math.max(0.1, 1 + adjust.contrast / 100)}) saturate(${Math.max(0, 1 + adjust.saturation / 100)})`;
  }

  function drawSource(pointsOuter: (Point | null)[], pointsInner: (Point | null)[]) {
    const canvas = preview.current;
    if (!source || !canvas) return;
    const size = canvas.width;
    const context = canvas.getContext('2d')!;
    const { scale } = viewport.current;
    const center = centerOfView();
    const angle = rotation * Math.PI / 180;
    context.clearRect(0, 0, size, size);
    context.fillStyle = '#080808';
    context.fillRect(0, 0, size, size);
    context.save();
    context.filter = colorFilter();
    context.translate(center.x, center.y);
    context.rotate(angle);
    context.drawImage(source, -source.naturalWidth * scale / 2, -source.naturalHeight * scale / 2, source.naturalWidth * scale, source.naturalHeight * scale);
    context.restore();
    const ellipseLine = (points: (Point | null)[], color: string) => {
      const ellipse = fitEllipse(points.filter((point): point is Point => !!point));
      if (!ellipse) return;
      const at = screenOf({ x: ellipse.cx, y: ellipse.cy });
      context.save();
      context.translate(at.x, at.y);
      context.rotate(ellipse.angle + angle);
      context.strokeStyle = color;
      context.lineWidth = 2.4;
      context.beginPath();
      context.ellipse(0, 0, ellipse.rx * scale, ellipse.ry * scale, 0, 0, Math.PI * 2);
      context.stroke();
      context.restore();
    };
    ellipseLine(pointsOuter, '#f2f0e9');
    ellipseLine(pointsInner, '#ff7b61');
    for (const [points, color] of [[pointsOuter, '#f2f0e9'], [pointsInner, '#ff7b61']] as const) {
      for (const point of points) {
        if (!point) continue;
        const at = screenOf(point);
        context.beginPath();
        context.arc(at.x, at.y, 3.2, 0, Math.PI * 2);
        context.fillStyle = color;
        context.fill();
      }
    }
  }

  function drawCorrected(canvas: HTMLCanvasElement) {
    const target = preview.current;
    if (!target) return;
    const context = target.getContext('2d')!;
    context.clearRect(0, 0, target.width, target.height);
    context.drawImage(canvas, 0, 0, target.width, target.height);
  }

  function computeCorrection(nextOuter = outer, nextInner = inner, nextAdjust = adjust, nextRotation = rotation) {
    if (!source) return false;
    const outerFilled = nextOuter.filter((point): point is Point => !!point);
    const innerFilled = nextInner.filter((point): point is Point => !!point);
    if (outerFilled.length !== POINTS_PER_GROUP || innerFilled.length !== POINTS_PER_GROUP) return false;
    const result = correctWithConcentricCircles(source, outerFilled, innerFilled, nextAdjust, 760, nextRotation);
    if (!result) {
      setError('内外圆拟合失败，请重新点选更均匀的边缘点。');
      return false;
    }
    corrected.current = result.canvas;
    setResidual(result.residual);
    setError('');
    setView('corrected');
    return true;
  }

  useEffect(() => {
    if (!source) return;
    fitView();
  }, [source]);

  useEffect(() => {
    const canvas = preview.current;
    if (!canvas) return;
    const listener = (event: WheelEvent) => wheelHandler.current(event);
    canvas.addEventListener('wheel', listener, { passive: false });
    return () => canvas.removeEventListener('wheel', listener);
  }, []);

  useEffect(() => {
    if (view === 'corrected' && corrected.current) drawCorrected(corrected.current);
    else drawSource(outer, inner);
  }, [view, outer, inner, source, adjust, rotation]);

  function pointOnSource(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (!source || !preview.current || !frame) return null;
    const rect = preview.current.getBoundingClientRect();
    const size = preview.current.width;
    const at = sourceOf((event.clientX - rect.left) / rect.width * size, (event.clientY - rect.top) / rect.height * size);
    if (!at || at.x < 0 || at.y < 0 || at.x >= source.naturalWidth || at.y >= source.naturalHeight) return null;
    return refinePoint(frame, at);
  }

  wheelHandler.current = (event: WheelEvent) => {
    if (view === 'corrected' || !source || !preview.current) return;
    event.preventDefault();
    const canvas = preview.current;
    const rect = canvas.getBoundingClientRect();
    const size = canvas.width;
    const px = (event.clientX - rect.left) / rect.width * size;
    const py = (event.clientY - rect.top) / rect.height * size;
    const before = sourceOf(px, py);
    const base = baseScale();
    const nextScale = Math.max(base, Math.min(base * 8, viewport.current.scale * Math.exp(-event.deltaY * 0.0016)));
    if (!before) return;
    const angle = rotation * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const centerX = px - ((before.x - source.naturalWidth / 2) * cos - (before.y - source.naturalHeight / 2) * sin) * nextScale;
    const centerY = py - ((before.x - source.naturalWidth / 2) * sin + (before.y - source.naturalHeight / 2) * cos) * nextScale;
    viewport.current = {
      scale: nextScale,
      offsetX: centerX - source.naturalWidth * nextScale / 2,
      offsetY: centerY - source.naturalHeight * nextScale / 2,
    };
    drawSource(outer, inner);
  };

  function startPan(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (event.button !== 2 || view === 'corrected') return;
    event.preventDefault();
    drag.current = { x: event.clientX, y: event.clientY, offsetX: viewport.current.offsetX, offsetY: viewport.current.offsetY };
  }

  function movePan(event: ReactMouseEvent<HTMLCanvasElement>) {
    const current = drag.current;
    if (!current) return;
    viewport.current = { ...viewport.current, offsetX: current.offsetX + event.clientX - current.x, offsetY: current.offsetY + event.clientY - current.y };
    drawSource(outer, inner);
  }

  function endPan() { drag.current = null; }

  function resetView() {
    fitView();
    drawSource(outer, inner);
  }

  function focusPoint(point: Point, group: 'outer' | 'inner') {
    if (!source || !preview.current) return;
    setView('points');
    setActive(group);
    const scale = baseScale() * 4;
    const angle = rotation * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const dx = (point.x - source.naturalWidth / 2) * scale;
    const dy = (point.y - source.naturalHeight / 2) * scale;
    const centerX = preview.current.width / 2 - (dx * cos - dy * sin);
    const centerY = preview.current.height / 2 - (dx * sin + dy * cos);
    viewport.current = { scale, offsetX: centerX - source.naturalWidth * scale / 2, offsetY: centerY - source.naturalHeight * scale / 2 };
    drawSource(outer, inner);
  }

  function clearPoint(group: 'outer' | 'inner', index: number) {
    const set = group === 'outer' ? setOuter : setInner;
    set(points => points.map((point, at) => at === index ? null : point));
    corrected.current = null;
    setResidual(null);
    setView('points');
    setActive(group);
    setError('');
  }

  function addPoint(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (view === 'corrected') return;
    const point = pointOnSource(event);
    if (!point) return;
    const targetGroup = outer.some(item => !item) ? 'outer' : inner.some(item => !item) ? 'inner' : null;
    if (!targetGroup) return;
    const target = targetGroup === 'outer' ? outer : inner;
    const index = target.findIndex(item => !item);
    const next = target.map((item, at) => at === index ? point : item);
    const nextOuter = targetGroup === 'outer' ? next : outer;
    const nextInner = targetGroup === 'inner' ? next : inner;
    if (targetGroup === 'outer') setOuter(next); else setInner(next);
    setActive(targetGroup);
    const outerCount = nextOuter.filter(Boolean).length;
    const innerCount = nextInner.filter(Boolean).length;
    if (outerCount === POINTS_PER_GROUP && innerCount === POINTS_PER_GROUP) computeCorrection(nextOuter, nextInner);
    else if (outerCount === POINTS_PER_GROUP) setActive('inner');
  }

  function resetOuter() {
    setOuter(EMPTY());
    setActive('outer');
    setView('points');
    corrected.current = null;
    setResidual(null);
    setError('');
  }

  function resetInner() {
    setInner(EMPTY());
    setActive('inner');
    setView('points');
    corrected.current = null;
    setResidual(null);
    setError('');
  }

  function changeAdjust(key: keyof DiscAdjust, value: number) {
    const next = { ...adjust, [key]: value };
    setAdjust(next);
    if (view === 'corrected') computeCorrection(outer, inner, next, rotation);
    else drawSource(outer, inner);
  }

  function changeRotation(value: number) {
    setRotation(value);
    if (view === 'corrected') computeCorrection(outer, inner, adjust, value);
    else drawSource(outer, inner);
  }

  async function exportPng() {
    if (!source || !complete || exporting) return;
    setExporting(true);
    setError('');
    try {
      const dataUrl = concentricDataUrl(source, outerPoints, innerPoints, adjust, 1200, rotation);
      if (!dataUrl) throw new Error('矫正失败，无法导出。');
      await invoke<boolean>('library_export_image', { dataUrl, title: label || '碟面' });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '导出碟面失败，请重试。');
    } finally {
      setExporting(false);
    }
  }

  async function save() {
    if (!source || !complete || saving) return;
    setSaving(true);
    setError('');
    try {
      const dataUrl = concentricDataUrl(source, outerPoints, innerPoints, adjust, 1200, rotation);
      if (!dataUrl) throw new Error('矫正失败，请重新点选内外圆边缘。');
      await onSave(dataUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存碟面失败，请重试。');
    } finally {
      setSaving(false);
    }
  }

  const stepLabel = active === 'outer' ? `外圈 ${outerPoints.length} / ${POINTS_PER_GROUP}` : `内圈 ${innerPoints.length} / ${POINTS_PER_GROUP}`;
  const instruction = active === 'outer'
    ? '沿印刷外缘点 8 个点，均匀覆盖整圈。滚轮放大，右键拖动平移。'
    : '沿印刷内缘（12mm 圆）点 8 个点。不要点 15mm 中心孔。';

  function coordinate(group: 'outer' | 'inner', index: number) {
    const point = (group === 'outer' ? outer : inner)[index];
    if (!point) return <span className="disc-face-coordinate is-empty"><b>{group === 'outer' ? '外' : '内'}{index + 1}</b><em>—</em></span>;
    return <span className="disc-face-coordinate" data-group={group}>
      <button type="button" className="disc-face-coordinate-focus" onClick={() => focusPoint(point, group)} title="定位并放大这个点">
        <b>{group === 'outer' ? '外' : '内'}{index + 1}</b>
        <em>{point.x.toFixed(1)}, {point.y.toFixed(1)}</em>
      </button>
      <button type="button" className="disc-face-coordinate-remove" onClick={() => clearPoint(group, index)} title="清除这个点">×</button>
    </span>;
  }

  return <Modal title={label ? `调整碟面 · ${label}` : '调整碟面'} onClose={onCancel} wide busy={saving} className="disc-face-editor-modal">
    <div className="disc-face-editor">
      <div className="disc-face-editor-controls">
        <div className="disc-face-editor-heading">
          <div>
            <h3>点选印刷内外边缘</h3>
            <p>{instruction}</p>
          </div>
          <span className="disc-face-editor-counter" data-step={view}>{complete ? (view === 'corrected' ? '矫正预览' : '已完成') : stepLabel}</span>
        </div>

        <div className="disc-face-editor-point-actions">
          <button type="button" className="text-button" onClick={resetOuter} disabled={saving || !outerPoints.length}>重选外圈</button>
          <button type="button" className="text-button" onClick={resetInner} disabled={saving || !innerPoints.length}>重选内圈</button>
          <button type="button" className="text-button" onClick={resetView} disabled={saving || loading}>重置视图</button>
        </div>

        <div className="disc-face-editor-subhead"><h3>色彩</h3><button type="button" className="text-button" onClick={() => { const next = defaultDiscAdjust(); setAdjust(next); if (view === 'corrected') computeCorrection(outer, inner, next, rotation); else drawSource(outer, inner); }}>恢复自动</button></div>
        <div className="disc-face-editor-sliders">
          <label>曝光 <input type="range" min="-50" max="50" step="1" value={adjust.exposure} onChange={event => changeAdjust('exposure', Number(event.target.value))}/><output>{adjust.exposure}</output></label>
          <label>对比 <input type="range" min="-50" max="50" step="1" value={adjust.contrast} onChange={event => changeAdjust('contrast', Number(event.target.value))}/><output>{adjust.contrast}</output></label>
          <label>饱和 <input type="range" min="-50" max="50" step="1" value={adjust.saturation} onChange={event => changeAdjust('saturation', Number(event.target.value))}/><output>{adjust.saturation}</output></label>
          <label>材质清晰 <input type="range" min="0" max="100" step="1" value={adjust.clarity} onChange={event => changeAdjust('clarity', Number(event.target.value))}/><output>{adjust.clarity}</output></label>
        </div>

        <div className="disc-face-editor-subhead">
          <h3>画面旋转</h3>
          <span className="disc-face-editor-rotation-value">{rotation}°</span>
        </div>
        <div className="disc-face-editor-sliders">
          <label>角度 <input type="range" min="-180" max="180" step="1" value={rotation} onChange={event => changeRotation(Number(event.target.value))}/><output>{rotation}°</output></label>
        </div>

        {residual !== null && <p className="disc-face-editor-residual">同心残差 {residual.toFixed(5)}</p>}
      </div>

      <div className="disc-face-editor-preview">
        <div className="disc-face-editor-stage" data-step={view}>
          <canvas ref={preview} width="760" height="760" aria-label="碟面点选与预览"
            onClick={addPoint}
            onContextMenu={event => event.preventDefault()}
            onMouseDown={startPan}
            onMouseMove={movePan}
            onMouseUp={endPan}
            onMouseLeave={endPan}/>
          {loading && <div className="disc-face-editor-loading">正在读取照片…</div>}
          {!loading && !source && <div className="disc-face-editor-loading">照片读取失败</div>}
          <span className="disc-face-editor-status" data-detected={view === 'corrected'}>
            {view === 'corrected' ? '已生成矫正预览' : active === 'outer' ? '点选印刷外缘' : '点选印刷内缘'}
          </span>
        </div>

        <div className="disc-face-coordinates" aria-label="8+8 点位坐标">
          <div className="disc-face-coordinate-group"><span className="disc-face-coordinate-label">外圈</span><div className="disc-face-coordinate-grid">{Array.from({ length: POINTS_PER_GROUP }, (_, index) => <span key={index}>{coordinate('outer', index)}</span>)}</div></div>
          <div className="disc-face-coordinate-group"><span className="disc-face-coordinate-label">内圈</span><div className="disc-face-coordinate-grid">{Array.from({ length: POINTS_PER_GROUP }, (_, index) => <span key={index}>{coordinate('inner', index)}</span>)}</div></div>
        </div>

        <div className="disc-face-editor-actions">
          {complete && view === 'points' && <button type="button" className="text-button" onClick={() => { setView('corrected'); if (corrected.current) drawCorrected(corrected.current); }}>查看矫正</button>}
          <button type="button" className="text-button" onClick={() => void exportPng()} disabled={!source || !complete || saving || exporting}>{exporting ? '导出中…' : '导出 PNG'}</button>
          <button type="button" className="text-button" onClick={onCancel} disabled={saving}>取消</button>
          <button type="button" className="solid-button" onClick={() => void save()} disabled={!source || !complete || saving}>
            {saving ? '保存中…' : '保存到播放器'}
          </button>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </div>
  </Modal>;
}
