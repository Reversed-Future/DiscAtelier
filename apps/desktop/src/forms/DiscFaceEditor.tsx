import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { Modal } from '../ui/Modal';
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

const REQUIRED_POINTS = 8;

export function DiscFaceEditor({ image, onCancel, onSave }: {
  image: string;
  onCancel(): void;
  onSave(dataUrl: string): Promise<void>;
}) {
  const [source, setSource] = useState<HTMLImageElement | null>(null);
  const [frame, setFrame] = useState<SourceFrame | null>(null);
  const [outer, setOuter] = useState<Point[]>([]);
  const [inner, setInner] = useState<Point[]>([]);
  const [step, setStep] = useState<'outer' | 'inner' | 'corrected'>('outer');
  const [adjust, setAdjust] = useState<DiscAdjust>(defaultDiscAdjust);
  const [rotation, setRotation] = useState(0);
  const [residual, setResidual] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const preview = useRef<HTMLCanvasElement>(null);
  const corrected = useRef<HTMLCanvasElement | null>(null);
  const view = useRef({ scale: 1, offsetX: 0, offsetY: 0 });
  const drag = useRef<{ x: number; y: number; offsetX: number; offsetY: number } | null>(null);
  const wheelHandler = useRef<(event: WheelEvent) => void>(() => undefined);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const element = new Image();
    element.onload = () => {
      if (!active) return;
      setSource(element);
      setFrame(sourceFrame(element));
      setOuter([]);
      setInner([]);
      setStep('outer');
      setLoading(false);
    };
    element.onerror = () => {
      if (active) { setLoading(false); setError('照片读取失败，请重新拍摄。'); }
    };
    element.src = image;
    return () => { active = false; };
  }, [image]);

  function baseScale() {
    if (!source || !preview.current) return 1;
    return Math.min(preview.current.width / source.naturalWidth, preview.current.height / source.naturalHeight);
  }

  function fitView() {
    if (!source || !preview.current) return;
    const scale = baseScale();
    view.current = {
      scale,
      offsetX: (preview.current.width - source.naturalWidth * scale) / 2,
      offsetY: (preview.current.height - source.naturalHeight * scale) / 2,
    };
  }

  function drawSource(pointsOuter: Point[], pointsInner: Point[]) {
    const canvas = preview.current;
    if (!source || !canvas) return;
    const size = canvas.width;
    const { scale, offsetX, offsetY } = view.current;
    const context = canvas.getContext('2d')!;
    context.clearRect(0, 0, size, size);
    context.fillStyle = '#080808';
    context.fillRect(0, 0, size, size);
    context.drawImage(source, offsetX, offsetY, source.naturalWidth * scale, source.naturalHeight * scale);
    const outerEllipse = fitEllipse(pointsOuter);
    const innerEllipse = fitEllipse(pointsInner);
    for (const [ellipse, color] of [[outerEllipse, '#f2f0e9'], [innerEllipse, '#ff7b61']] as const) {
      if (!ellipse) continue;
      context.save();
      context.translate(offsetX + ellipse.cx * scale, offsetY + ellipse.cy * scale);
      context.rotate(ellipse.angle);
      context.strokeStyle = color;
      context.lineWidth = 1;
      context.setLineDash([4, 4]);
      context.beginPath();
      context.ellipse(0, 0, ellipse.rx * scale, ellipse.ry * scale, 0, 0, Math.PI * 2);
      context.stroke();
      context.restore();
    }
    for (const [points, color] of [[pointsOuter, '#f2f0e9'], [pointsInner, '#ff7b61']] as const) {
      for (const point of points) {
        context.beginPath();
        context.arc(offsetX + point.x * scale, offsetY + point.y * scale, 3, 0, Math.PI * 2);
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
    if (step === 'corrected' && corrected.current) drawCorrected(corrected.current);
    else drawSource(outer, inner);
  }, [step, outer, inner, source]);

  function recomputeColor(next = adjust, nextRotation = rotation) {
    if (!source || outer.length < REQUIRED_POINTS || inner.length < REQUIRED_POINTS) return;
    const result = correctWithConcentricCircles(source, outer, inner, next, 760, nextRotation);
    if (!result) return;
    corrected.current = result.canvas;
    setResidual(result.residual);
    drawCorrected(result.canvas);
  }

  function pointOnSource(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (!source || !preview.current || !frame) return null;
    const rect = preview.current.getBoundingClientRect();
    const size = preview.current.width;
    const x = (event.clientX - rect.left) / rect.width * size;
    const y = (event.clientY - rect.top) / rect.height * size;
    const sourceX = (x - view.current.offsetX) / view.current.scale;
    const sourceY = (y - view.current.offsetY) / view.current.scale;
    if (sourceX < 0 || sourceY < 0 || sourceX >= source.naturalWidth || sourceY >= source.naturalHeight) return null;
    return refinePoint(frame, { x: sourceX, y: sourceY });
  }

  wheelHandler.current = (event: WheelEvent) => {
    if (step === 'corrected' || !source || !preview.current) return;
    event.preventDefault();
    const canvas = preview.current;
    const rect = canvas.getBoundingClientRect();
    const size = canvas.width;
    const px = (event.clientX - rect.left) / rect.width * size;
    const py = (event.clientY - rect.top) / rect.height * size;
    const current = view.current;
    const base = baseScale();
    const nextScale = Math.max(base, Math.min(base * 6, current.scale * Math.exp(-event.deltaY * 0.0016)));
    const sourceX = (px - current.offsetX) / current.scale;
    const sourceY = (py - current.offsetY) / current.scale;
    view.current = {
      scale: nextScale,
      offsetX: px - sourceX * nextScale,
      offsetY: py - sourceY * nextScale,
    };
    drawSource(outer, inner);
  };

  function startPan(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (event.button !== 2 || step === 'corrected') return;
    event.preventDefault();
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      offsetX: view.current.offsetX,
      offsetY: view.current.offsetY,
    };
  }

  function movePan(event: ReactMouseEvent<HTMLCanvasElement>) {
    const current = drag.current;
    if (!current) return;
    view.current = {
      ...view.current,
      offsetX: current.offsetX + event.clientX - current.x,
      offsetY: current.offsetY + event.clientY - current.y,
    };
    drawSource(outer, inner);
  }

  function endPan() {
    drag.current = null;
  }

  function resetView() {
    fitView();
    drawSource(outer, inner);
  }

  function addPoint(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (step === 'corrected') return;
    const point = pointOnSource(event);
    if (!point) return;
    if (step === 'outer') {
      const next = [...outer, point].slice(0, REQUIRED_POINTS);
      setOuter(next);
      if (next.length === REQUIRED_POINTS) setStep('inner');
    } else {
      const next = [...inner, point].slice(0, REQUIRED_POINTS);
      setInner(next);
      if (next.length === REQUIRED_POINTS) {
        const currentOuter = outer;
        const result = source ? correctWithConcentricCircles(source, currentOuter, next, adjust, 760, rotation) : null;
        if (result) {
          corrected.current = result.canvas;
          setResidual(result.residual);
          setStep('corrected');
        }
      }
    }
  }

  function undoPoint() {
    if (step === 'outer') setOuter(points => points.slice(0, -1));
    else if (step === 'inner') setInner(points => points.slice(0, -1));
    else {
      setStep('inner');
      setInner(points => points.slice(0, -1));
    }
  }

  function resetOuter() {
    setOuter([]);
    setInner([]);
    setStep('outer');
    corrected.current = null;
    setResidual(null);
    setError('');
  }

  function resetInner() {
    setInner([]);
    setStep('inner');
    corrected.current = null;
    setResidual(null);
    setError('');
  }

  function changeAdjust(key: keyof DiscAdjust, value: number) {
    const next = { ...adjust, [key]: value };
    setAdjust(next);
    if (step === 'corrected') {
      const result = source ? correctWithConcentricCircles(source, outer, inner, next, 760, rotation) : null;
      if (result) {
        corrected.current = result.canvas;
        setResidual(result.residual);
        drawCorrected(result.canvas);
      }
    }
  }

  function changeRotation(value: number) {
    setRotation(value);
    if (step === 'corrected' && source && outer.length >= REQUIRED_POINTS && inner.length >= REQUIRED_POINTS) {
      const result = correctWithConcentricCircles(source, outer, inner, adjust, 760, value);
      if (result) {
        corrected.current = result.canvas;
        setResidual(result.residual);
        drawCorrected(result.canvas);
      }
    }
  }

  async function save() {
    if (!source || outer.length < REQUIRED_POINTS || inner.length < REQUIRED_POINTS || saving) return;
    setSaving(true);
    setError('');
    try {
      const dataUrl = concentricDataUrl(source, outer, inner, adjust, 1200, rotation);
      if (!dataUrl) throw new Error('矫正失败，请重新点选内外圆边缘。');
      await onSave(dataUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存碟面失败，请重试。');
    } finally {
      setSaving(false);
    }
  }

  const stepLabel = step === 'outer' ? `外圆 ${outer.length} / ${REQUIRED_POINTS}` : step === 'inner' ? `内圆 ${inner.length} / ${REQUIRED_POINTS}` : '矫正预览';
  const instruction = step === 'outer'
    ? '先沿光碟最外缘点 8 个点，尽量均匀覆盖整圈。滚轮放大，右键拖动平移。'
    : step === 'inner'
      ? '再沿中心留白的内缘（约 22mm 圆）点 8 个点，同样均匀分布。滚轮放大，右键拖动平移。'
      : '检查圆边是否贴合；可以返回点选继续修正，或直接调整色彩。';

  return <Modal title="调整碟面" onClose={onCancel} wide busy={saving} className="disc-face-editor-modal">
    <div className="disc-face-editor">
      <div className="disc-face-editor-controls">
        <div className="disc-face-editor-heading">
          <div>
            <h3>点选内外圆边缘</h3>
            <p>{instruction}</p>
          </div>
          <span className="disc-face-editor-counter" data-step={step}>{stepLabel}</span>
        </div>

        <div className="disc-face-editor-point-actions">
          <button type="button" className="text-button" onClick={undoPoint} disabled={saving || (step === 'outer' && !outer.length) || (step === 'inner' && !inner.length)}>撤销一点</button>
          <button type="button" className="text-button" onClick={resetOuter} disabled={saving || !outer.length}>重选外圆</button>
          <button type="button" className="text-button" onClick={resetInner} disabled={saving || !inner.length}>重选内圆</button>
          <button type="button" className="text-button" onClick={resetView} disabled={saving || loading}>重置视图</button>
          {step === 'corrected' && <button type="button" className="text-button" onClick={() => setStep('outer')} disabled={saving}>返回点选</button>}
        </div>

        <div className="disc-face-editor-subhead"><h3>色彩</h3><button type="button" className="text-button" onClick={() => { const next = defaultDiscAdjust(); setAdjust(next); recomputeColor(next); }}>恢复自动</button></div>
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
        <div className="disc-face-editor-stage" data-step={step}>
          <canvas ref={preview} width="760" height="760" aria-label="碟面点选与预览"
            onClick={addPoint}
            onContextMenu={event => event.preventDefault()}
            onMouseDown={startPan}
            onMouseMove={movePan}
            onMouseUp={endPan}
            onMouseLeave={endPan}/>
          {loading && <div className="disc-face-editor-loading">正在读取照片…</div>}
          {!loading && !source && <div className="disc-face-editor-loading">照片读取失败</div>}
          <span className="disc-face-editor-status" data-detected={step === 'corrected'}>
            {step === 'outer' ? '点选外圆边缘' : step === 'inner' ? '点选内圆边缘' : '已生成矫正预览'}
          </span>
        </div>
        <div className="disc-face-editor-actions">
          <button type="button" className="text-button" onClick={onCancel} disabled={saving}>取消</button>
          <button type="button" className="solid-button" onClick={() => void save()} disabled={!source || outer.length < REQUIRED_POINTS || inner.length < REQUIRED_POINTS || saving}>
            {saving ? '保存中…' : '保存到播放器'}
          </button>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </div>
  </Modal>;
}
