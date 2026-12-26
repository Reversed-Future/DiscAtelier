import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { Modal } from '../ui/Modal';
import { exportImage } from '../library/imageExport';
import { errorMessage, library } from '../library/gateway';
import type { DiscEdit, EditedDiscFace } from '../library/types';
import { DiscGuides, DiscRotation } from './DiscRotation';
import { type DiscInput, printPoints } from './discInput';
import {
  fitEllipse,
  sourceFrame,
  type Point,
  type SourceFrame,
} from './discConcentric';
import { defaultDiscAdjust, type DiscAdjust } from './discFaceProcessing';
import { useDraftChanges } from '../ui/useEditorGuard';
import { sameDraft } from '../ui/draftChanges';
import { DiscPreview, imageLayer, paintPrint } from './discPreview';
import { DiscPreviewQueue } from './discPreviewQueue';
import { DiscPointPhoto } from './discPointPhoto';
import { sourceColorReader } from './discPointColor';
import { nudgePoint, refinePoint } from './discPointPicking';
import { showDiscPointLoupe, snapRadius } from './discPointLoupe';
import { MAX_EDGE_TRIM_MM } from './discPrintEdge';
import '../ui/paneSwitch.css';
import './disc-face-editor.css';

type Slot = { group: 'outer' | 'inner'; index: number };
type Cursor = Pick<MouseEvent, 'clientX' | 'clientY' | 'shiftKey'>;
const POINTS_PER_GROUP = 8;
const EMPTY = (): (Point | null)[] => Array.from({ length: POINTS_PER_GROUP }, () => null);

export function DiscFaceEditor({ input, label, onCancel, onSave, persist }: {
  input: DiscInput;
  label?: string;
  onCancel(): void;
  onSave(face: EditedDiscFace): void;
  persist?(face: EditedDiscFace): Promise<void>;
}) {
  const { image, assetId, edit, legacy } = input;
  const [source, setSource] = useState<HTMLImageElement | null>(null);
  const [frame, setFrame] = useState<Omit<SourceFrame, 'data'> | null>(null);
  const [outer, setOuter] = useState<(Point | null)[]>(EMPTY);
  const [inner, setInner] = useState<(Point | null)[]>(EMPTY);
  const [selected, setSelected] = useState<Slot | null>(null);
  const cursor = useRef<Cursor | null>(null);
  const [active, setActive] = useState<'outer' | 'inner'>('outer');
  const [view, setView] = useState<'points' | 'corrected'>('points');
  const [adjust, setAdjust] = useState<DiscAdjust>(() => edit?.adjust ?? (legacy ? { ...defaultDiscAdjust(), clarity: 0 } : defaultDiscAdjust()));
  const [auto, setAuto] = useState(edit?.auto ?? !legacy);
  const [rotation, setRotation] = useState(edit?.rotation ?? 0);
  const [edgeTrimMm, setEdgeTrimMm] = useState(edit?.trim ?? 0);
  const initialPoints = useRef({ outer, inner });
  const adjustmentsChanged = useDraftChanges({ adjust, auto, rotation, edgeTrimMm });
  const hasChanges = () => adjustmentsChanged() || !sameDraft(initialPoints.current, { outer, inner });
  const [quality, setQuality] = useState<{ residual: number; steepPerspective: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const preview = useRef<HTMLCanvasElement>(null);
  const loupe = useRef<HTMLCanvasElement>(null);
  const colorBadge = useRef<HTMLSpanElement>(null);
  const readColor = useRef<ReturnType<typeof sourceColorReader> | null>(null);
  const corrected = useRef<HTMLCanvasElement | null>(null);
  const renderer = useRef<DiscPreview | null>(null);
  const queue = useRef<DiscPreviewQueue | null>(null);
  const photo = useRef<DiscPointPhoto | null>(null);
  const redraw = useRef(() => {});
  const [draft, setDraft] = useState(false);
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
      const pixels = sourceFrame(element);
      readColor.current = sourceColorReader(element);
      const worker = new DiscPreview(pixels);
      renderer.current = worker;
      photo.current = new DiscPointPhoto(element, worker, () => redraw.current());
      queue.current = new DiscPreviewQueue(worker, result => {
        corrected.current = imageLayer(result.image);
        if (result.quality) setQuality(previous => previous ?? result.quality!);
        redraw.current();
      }, cause => {
        setError(cause.message);
        setView('points');
      });
      setSource(element);
      setFrame({ width: pixels.width, height: pixels.height, gray: pixels.gray });
      setSelected(null);
      const points = edit ?? (legacy ? printPoints(pixels.width, pixels.height) : null);
      initialPoints.current = { outer: points?.outer ?? EMPTY(), inner: points?.inner ?? EMPTY() };
      setOuter(initialPoints.current.outer);
      setInner(initialPoints.current.inner);
      setActive('outer');
      setView(points ? 'corrected' : 'points');
      setQuality(null);
      corrected.current = null;
      setLoading(false);
    };
    element.onerror = () => {
      if (open) { setLoading(false); setError('照片读取失败，请重新拍摄。'); }
    };
    if (assetId) {
      void library.cover(assetId).then(url => { if (open) element.src = url; }, cause => {
        if (open) { setLoading(false); setError(errorMessage(cause)); }
      });
    } else if (image) element.src = image;
    return () => {
      open = false;
      photo.current?.dispose();
      queue.current?.cancel();
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [image, assetId, edit, legacy]);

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
    const dx = (point.x + 0.5 - source.naturalWidth / 2) * viewport.current.scale;
    const dy = (point.y + 0.5 - source.naturalHeight / 2) * viewport.current.scale;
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
    if (!adjust.exposure && !adjust.contrast && !adjust.saturation) return 'none';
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
    const at = sourceOf(size / 2, size / 2)!;
    photo.current?.draw(context, scale, { x: at.x * scale, y: at.y * scale }, adjust.clarity);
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
    for (const [group, points, color] of [['outer', pointsOuter, '#f2f0e9'], ['inner', pointsInner, '#ff7b61']] as const) {
      for (const [index, point] of points.entries()) {
        if (!point) continue;
        const at = screenOf(point);
        context.beginPath();
        if (selected?.group === group && selected.index === index) {
          context.arc(at.x, at.y, 8, 0, Math.PI * 2);
          context.lineWidth = 3;
          context.strokeStyle = '#000a';
          context.stroke();
          context.lineWidth = 1.5;
          context.strokeStyle = color;
          context.stroke();
          context.beginPath();
        }
        context.arc(at.x, at.y, 3.2, 0, Math.PI * 2);
        context.fillStyle = color;
        context.fill();
      }
    }
  }

  useLayoutEffect(() => {
    if (source) fitView();
  }, [source]);

  useLayoutEffect(() => {
    redraw.current = () => {
      if (view === 'points') drawSource(outer, inner);
      else if (preview.current && corrected.current) paintPrint(preview.current, corrected.current, rotation);
    };
  }, [source, view, outer, inner, rotation, adjust, selected]);

  const sourceAdjust = view === 'points' ? adjust : null;
  useLayoutEffect(() => {
    const frameId = requestAnimationFrame(() => redraw.current());
    return () => cancelAnimationFrame(frameId);
  }, [source, view, outer, inner, rotation, sourceAdjust, selected]);

  useLayoutEffect(() => {
    const current = queue.current;
    if (!current || view !== 'corrected' || !complete) return;
    current.update({ outer: outerPoints, inner: innerPoints, adjust, auto, trim: edgeTrimMm }, draft);
    return () => current.cancel();
  }, [view, outer, inner, source, adjust, auto, edgeTrimMm, draft]);

  useEffect(() => {
    if (!draft) return;
    const timer = window.setTimeout(() => setDraft(false), 110);
    return () => window.clearTimeout(timer);
  }, [draft, adjust]);

  useEffect(() => {
    const stage = preview.current?.parentElement;
    if (!stage) return;
    const listener = (event: WheelEvent) => wheelHandler.current(event);
    stage.addEventListener('wheel', listener, { passive: false });
    return () => stage.removeEventListener('wheel', listener);
  }, []);

  function pointOnSource(event: Cursor, rect: DOMRect) {
    if (!source || !preview.current || !frame || !loupe.current) return null;
    if (event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom) return null;
    const size = preview.current.width;
    const at = sourceOf((event.clientX - rect.left) / rect.width * size, (event.clientY - rect.top) / rect.height * size);
    if (!at || at.x < 0 || at.y < 0 || at.x >= frame.width || at.y >= frame.height) return null;
    // Canvas image coordinates start at the corner, whereas the fitter
    // and interpolation use pixel centres as integer sample locations.
    const point = {
      x: Math.max(0, Math.min(frame.width - 1, at.x - 0.5)),
      y: Math.max(0, Math.min(frame.height - 1, at.y - 0.5)),
    };
    const scale = viewport.current.scale * rect.width / size;
    const target = event.shiftKey ? refinePoint(frame, point, snapRadius(scale, loupe.current.clientWidth)) : point;
    return { point, target, scale };
  }

  function hideLoupe() {
    cursor.current = null;
    if (loupe.current) delete loupe.current.dataset.visible;
  }

  function inspectPoint(point: Point, target: Point, scale: number, pointer: Point) {
    if (!loupe.current || !colorBadge.current || !source || !readColor.current) return;
    showDiscPointLoupe(loupe.current, colorBadge.current, readColor.current(target),
      source, point, target, pointer, scale, rotation, colorFilter());
  }

  function inspectSelected(point: Point) {
    const canvas = preview.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = rect.width / canvas.width;
    const at = screenOf(point);
    if (at.x < 0 || at.y < 0 || at.x > canvas.width || at.y > canvas.height) return hideLoupe();
    cursor.current = null;
    inspectPoint(point, point, viewport.current.scale * ratio,
      { x: rect.left + at.x * ratio, y: rect.top + at.y * ratio });
  }

  function updateLoupe(event: Cursor) {
    const canvas = preview.current;
    if (!canvas || !loupe.current || !source || loading || view !== 'points' || drag.current) return hideLoupe();
    const hit = pointOnSource(event, canvas.getBoundingClientRect());
    if (!hit) return hideLoupe();
    const { clientX, clientY, shiftKey } = event;
    cursor.current = { clientX, clientY, shiftKey };
    inspectPoint(hit.point, hit.target, hit.scale, { x: clientX, y: clientY });
  }

  const refreshSnap = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Shift' && !event.repeat && cursor.current) {
      updateLoupe({ ...cursor.current, shiftKey: event.shiftKey });
    }
  });
  useEffect(() => {
    if (view !== 'points') {
      hideLoupe();
      return;
    }
    const listener = (event: KeyboardEvent) => refreshSnap(event);
    window.addEventListener('keydown', listener);
    window.addEventListener('keyup', listener);
    window.addEventListener('blur', hideLoupe);
    return () => {
      window.removeEventListener('keydown', listener);
      window.removeEventListener('keyup', listener);
      window.removeEventListener('blur', hideLoupe);
    };
  }, [view]);

  wheelHandler.current = (event: WheelEvent) => {
    if (view === 'corrected' || !source || !preview.current) return;
    event.preventDefault();
    if (drag.current || !event.deltaY) return;
    const canvas = preview.current;
    const rect = canvas.getBoundingClientRect();
    const px = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * canvas.width;
    const py = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) * canvas.height;
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 32 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? rect.height : 1;
    const base = baseScale();
    const previous = viewport.current;
    const scale = Math.max(base, Math.min(base * 32, previous.scale * Math.exp(-event.deltaY * unit * 0.0016)));
    const ratio = scale / previous.scale;
    if (scale === base) fitView();
    else viewport.current = {
      scale,
      offsetX: px + (previous.offsetX - px) * ratio,
      offsetY: py + (previous.offsetY - py) * ratio,
    };
    drawSource(outer, inner);
    updateLoupe(event);
  };

  function startPan(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (event.button !== 2 || view === 'corrected') return;
    event.preventDefault();
    hideLoupe();
    drag.current = { x: event.clientX, y: event.clientY, offsetX: viewport.current.offsetX, offsetY: viewport.current.offsetY };
  }

  function movePointer(event: ReactMouseEvent<HTMLCanvasElement>) {
    const current = drag.current;
    if (!current) return updateLoupe(event);
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    viewport.current = {
      ...viewport.current,
      offsetX: current.offsetX + (event.clientX - current.x) * canvas.width / rect.width,
      offsetY: current.offsetY + (event.clientY - current.y) * canvas.height / rect.height,
    };
    drawSource(outer, inner);
  }

  function resetView() {
    hideLoupe();
    fitView();
    if (view === 'points') drawSource(outer, inner);
  }

  function focusPoint(point: Point, slot: Slot) {
    if (!source || !preview.current) return;
    corrected.current = null;
    setQuality(null);
    setView('points');
    setActive(slot.group);
    setSelected(slot);
    const scale = Math.max(viewport.current.scale, baseScale() * 12);
    const angle = rotation * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const dx = (point.x + 0.5 - source.naturalWidth / 2) * scale;
    const dy = (point.y + 0.5 - source.naturalHeight / 2) * scale;
    const centerX = preview.current.width / 2 - (dx * cos - dy * sin);
    const centerY = preview.current.height / 2 - (dx * sin + dy * cos);
    viewport.current = { scale, offsetX: centerX - source.naturalWidth * scale / 2, offsetY: centerY - source.naturalHeight * scale / 2 };
  }

  function movePoint(event: ReactKeyboardEvent, slot: Slot | null) {
    if (!slot || !frame || saving || event.altKey || event.ctrlKey || event.metaKey) return;
    const { group, index } = slot;
    const point = (group === 'outer' ? outer : inner)[index];
    if (!point) return;
    const next = nudgePoint(point, event.key, rotation, frame);
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    if (view === 'corrected' || selected?.group !== group || selected.index !== index) focusPoint(point, slot);
    inspectSelected(next);
    const set = group === 'outer' ? setOuter : setInner;
    set(points => points.map((old, i) => i === index ? next : old));
    corrected.current = null;
    setQuality(null);
    setError('');
  }

  function clearPoint(group: 'outer' | 'inner', index: number) {
    const set = group === 'outer' ? setOuter : setInner;
    set(points => points.map((point, at) => at === index ? null : point));
    setSelected(null);
    corrected.current = null;
    setQuality(null);
    setView('points');
    setActive(group);
    setError('');
  }

  function addPoint(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (view === 'corrected') return;
    const point = pointOnSource(event, event.currentTarget.getBoundingClientRect())?.target;
    if (!point) return;
    const targetGroup = outer.some(item => !item) ? 'outer' : inner.some(item => !item) ? 'inner' : null;
    if (!targetGroup) return;
    const target = targetGroup === 'outer' ? outer : inner;
    const index = target.findIndex(item => !item);
    event.currentTarget.focus({ preventScroll: true });
    setSelected({ group: targetGroup, index });
    const next = target.map((item, at) => at === index ? point : item);
    const nextOuter = targetGroup === 'outer' ? next : outer;
    const nextInner = targetGroup === 'inner' ? next : inner;
    if (targetGroup === 'outer') setOuter(next); else setInner(next);
    setActive(targetGroup);
    const outerCount = nextOuter.filter(Boolean).length;
    const innerCount = nextInner.filter(Boolean).length;
    if (outerCount === POINTS_PER_GROUP && innerCount === POINTS_PER_GROUP) {
      setError('');
      setView('corrected');
    } else if (outerCount === POINTS_PER_GROUP) setActive('inner');
  }

  function resetOuter() {
    setSelected(null);
    setOuter(EMPTY());
    setActive('outer');
    setView('points');
    corrected.current = null;
    setQuality(null);
    setError('');
  }

  function resetInner() {
    setSelected(null);
    setInner(EMPTY());
    setActive('inner');
    setView('points');
    corrected.current = null;
    setQuality(null);
    setError('');
  }

  function applyAdjust(next: DiscAdjust, angle: number) {
    setAuto(true);
    setAdjust(next);
    setRotation(angle);
    setDraft(false);
  }

  function changeAdjust(key: keyof DiscAdjust, value: number) {
    setDraft(view === 'corrected');
    setAdjust({ ...adjust, [key]: value });
  }

  function settings(): DiscEdit {
    return { outer: outerPoints, inner: innerPoints, adjust, trim: edgeTrimMm, auto, rotation };
  }

  async function printPng() {
    if (!renderer.current) throw new Error('碟面照片尚未就绪。');
    return renderer.current.exportPng(settings(), rotation);
  }

  async function exportPng() {
    if (!source || !complete || exporting) return;
    setExporting(true);
    setError('');
    try {
      const dataUrl = await printPng();
      await exportImage('disc', label || '碟面', { dataUrl });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '导出碟面失败，请重试。');
    } finally {
      setExporting(false);
    }
  }

  async function save(close: (afterClose: () => void) => Promise<void>) {
    if (!source || !complete || saving) return;
    setSaving(true);
    setError('');
    try {
      const dataUrl = await printPng();
      const face: EditedDiscFace = { action: 'edited', dataUrl, original: source.src, edit: settings() };
      await persist?.(face);
      await close(() => onSave(face));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  const stepLabel = active === 'outer' ? `外圈 ${outerPoints.length} / ${POINTS_PER_GROUP}` : `内圈 ${innerPoints.length} / ${POINTS_PER_GROUP}`;
  const guidance = view === 'corrected' ? (quality?.steepPerspective ? 'steep' : 'preview') : active;

  function coordinate(group: 'outer' | 'inner', index: number) {
    const point = (group === 'outer' ? outer : inner)[index];
    const number = String(index + 1).padStart(2, '0');
    const label = (group === 'outer' ? '外圈' : '内圈') + number;
    if (!point) return <span className="disc-face-coordinate is-empty"><b>{number}</b><em>—</em></span>;
    const chosen = view === 'points' && selected?.group === group && selected.index === index;
    const coordinates = `${point.x.toFixed(2)}, ${point.y.toFixed(2)}`;
    return <span className="disc-face-coordinate" data-group={group} data-selected={chosen || undefined}>
      <button type="button" className="disc-face-coordinate-focus"
        onClick={() => { focusPoint(point, { group, index }); inspectSelected(point); }}
        onBlur={() => { if (!cursor.current) hideLoupe(); }}
        onKeyDown={event => movePoint(event, { group, index })} aria-current={chosen || undefined}
        title={`${coordinates} · 方向键微调 0.1 px`} aria-label={`定位到${label}，${coordinates}`}>
        <b>{number}</b>
        <em>{coordinates}</em>
      </button>
      <button type="button" className="disc-face-coordinate-remove" onClick={() => clearPoint(group, index)} title="清除这个点" aria-label={`清除${label}`}>×</button>
    </span>;
  }

  const preparing = view === 'corrected' && !quality;
  return <Modal hasChanges={hasChanges} title={label ? `调整碟面 · ${label}` : '调整碟面'} onClose={onCancel} wide busy={saving} loading={saving || preparing} className="disc-face-editor-modal">{close =>
    <div className="disc-face-editor">
      <div className="disc-face-editor-controls">
        <div className="disc-face-editor-heading">
          <div className="disc-face-guidance pane-stack persistent-pages" role="status" aria-atomic="true">
            <div inert={guidance !== 'outer'}>
              <h3>点选印刷内外边缘</h3>
              <p>沿印刷外缘点 8 个点，均匀覆盖整圈。<br/>滚轮缩放，右键拖动平移。</p>
            </div>
            <div inert={guidance !== 'inner'}>
              <h3>点选印刷内外边缘</h3>
              <p>沿印刷内缘均匀点 8 个点。<br/>避开透明环内的中心孔。</p>
            </div>
            <div inert={guidance !== 'preview'}>
              <h3>检查矫正效果</h3>
              <p>检查碟面边缘和中心孔是否对齐。<br/>如需调整，点击下方坐标可返回点选。</p>
            </div>
            <div className="disc-face-angle-notice" inert={guidance !== 'steep'}>
              <h3>拍摄角度较斜</h3>
              <p>已针对斜拍优化，矫正后仍可能失真。<br/>若预览效果不理想，建议正对碟面重拍。</p>
            </div>
          </div>
          <span className="disc-face-editor-counter" data-step={view}>{complete ? (view === 'corrected' ? '矫正预览' : '已完成') : stepLabel}</span>
        </div>

        <div className="disc-face-editor-point-actions">
          <button type="button" className="text-button" onClick={resetOuter} disabled={saving || !outerPoints.length}>重选外圈</button>
          <button type="button" className="text-button" onClick={resetInner} disabled={saving || !innerPoints.length}>重选内圈</button>
          <button type="button" className="text-button" onClick={resetView} disabled={saving || loading}>重置视图</button>
        </div>

        <div className="disc-face-editor-subhead">
          <h3>色彩与旋转</h3>
          <div className="disc-face-adjust-actions">
            <button type="button" className="text-button" onClick={() => applyAdjust(defaultDiscAdjust(), rotation)}>自动调色</button>
            <button type="button" className="text-button" onClick={() => { setEdgeTrimMm(0); applyAdjust(defaultDiscAdjust(), 0); }}>重置</button>
          </div>
        </div>
        <div className="disc-face-editor-sliders" onPointerUp={() => setDraft(false)} onPointerCancel={() => setDraft(false)}>
          <label>曝光 <input type="range" min="-50" max="50" step="1" value={adjust.exposure} onChange={event => changeAdjust('exposure', Number(event.target.value))}/><output>{adjust.exposure}</output></label>
          <label>对比 <input type="range" min="-50" max="50" step="1" value={adjust.contrast} onChange={event => changeAdjust('contrast', Number(event.target.value))}/><output>{adjust.contrast}</output></label>
          <label>饱和 <input type="range" min="-50" max="50" step="1" value={adjust.saturation} onChange={event => changeAdjust('saturation', Number(event.target.value))}/><output>{adjust.saturation}</output></label>
          <label>材质清晰 <input type="range" min="0" max="100" step="1" value={adjust.clarity} onChange={event => changeAdjust('clarity', Number(event.target.value))}/><output>{adjust.clarity}</output></label>
          <DiscRotation value={rotation} change={setRotation}/>
        </div>

        <div className="disc-face-editor-subhead">
          <h3>点位坐标</h3>
          <span className="disc-face-editor-residual" aria-hidden={!quality}>
            {quality && `同心残差 ${quality.residual.toFixed(5)}`}
          </span>
        </div>
        <div className="disc-face-coordinates" aria-label="8+8 点位坐标">
          {(['outer', 'inner'] as const).map(group => <div className="disc-face-coordinate-group" key={group}>
            <span className="disc-face-coordinate-label">{group === 'outer' ? '外圈' : '内圈'}</span>
            <div className="disc-face-coordinate-grid">
              {Array.from({ length: POINTS_PER_GROUP }, (_, index) => <span key={index}>{coordinate(group, index)}</span>)}
            </div>
          </div>)}
        </div>
      </div>

      <div className="disc-face-editor-preview">
        <div className="disc-face-editor-stage" data-step={view}>
          <canvas ref={preview} width="760" height="760" aria-label="碟面点选与预览" tabIndex={0}
            onKeyDown={event => movePoint(event, selected)}
            onBlur={hideLoupe}
            onClick={addPoint}
            onContextMenu={event => event.preventDefault()}
            onMouseDown={startPan}
            onMouseEnter={updateLoupe}
            onMouseMove={movePointer}
            onMouseUp={event => { drag.current = null; updateLoupe(event); }}
            onMouseLeave={() => { drag.current = null; hideLoupe(); }}/>
          <DiscGuides ready={view === 'corrected' && !!quality}/>
          <canvas ref={loupe} className="disc-point-loupe" width="320" height="320" aria-hidden="true"/>
          <span ref={colorBadge} className="disc-point-color" aria-label="落点原图色号"/>
          <span className="disc-picking-tips" aria-hidden={view !== 'points'}>按住 Shift 吸附边缘 · 方向键微调 0.1 px</span>
          {loading && <div className="disc-face-editor-loading">正在读取照片…</div>}
          {!loading && !source && <div className="disc-face-editor-loading">照片读取失败</div>}
          <span className="disc-face-editor-status" data-detected={view === 'corrected'}>
            {preparing ? '正在矫正…' : view === 'corrected' ? '已生成矫正预览' : active === 'outer' ? '点选印刷外缘' : '点选印刷内缘'}
          </span>
        </div>

        <div className="disc-face-editor-actions">
          <div className="disc-face-editor-sliders disc-edge-trim" inert={view !== 'corrected'}>
            <label title="向内取样，去除印刷外缘的反光或杂边">外缘收边
              <input type="range" min="0" max={MAX_EDGE_TRIM_MM} step="0.1" value={edgeTrimMm}
                aria-label="外缘收边" aria-valuetext={edgeTrimMm.toFixed(1) + ' 毫米'}
                onChange={event => setEdgeTrimMm(Number(event.target.value))}/>
              <output>{edgeTrimMm.toFixed(1)} mm</output>
            </label>
          </div>
          {complete && view === 'points' && <button type="button" className="text-button" onClick={() => {
            setError('');
            setView('corrected');
          }}>查看矫正</button>}
          <button type="button" className="text-button" onClick={() => void exportPng()} disabled={!source || !complete || saving || exporting}>{exporting ? '导出中…' : '导出 PNG'}</button>
          <button type="button" className="text-button" onClick={() => void close()} disabled={saving}>取消</button>
          <button type="button" className="solid-button" onClick={() => void save(close)} disabled={!source || !complete || saving}>
            {saving ? '保存中…' : persist ? '保存碟面' : '应用碟面'}
          </button>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </div>}
  </Modal>;
}
