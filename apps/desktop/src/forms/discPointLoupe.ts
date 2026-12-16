import type { Point } from './discConcentric';

const MAGNIFICATION = 4;

export function snapRadius(displayScale: number, lensSize: number) {
  // Keep the proposed point inside the lens even at maximum zoom.
  return Math.min(6, lensSize * 0.4 / (displayScale * MAGNIFICATION));
}

/** Sample the original photo, without the fitted ellipses or previous markers. */
export function showDiscPointLoupe(
  lens: HTMLCanvasElement, badge: HTMLElement, hex: string,
  source: HTMLImageElement, point: Point, target: Point, pointer: Point,
  displayScale: number, rotation: number, filter: string,
) {
  const stage = lens.parentElement!;
  const bounds = stage.getBoundingClientRect();
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  const size = lens.clientWidth;
  const x = pointer.x - bounds.left - stage.clientLeft;
  const y = pointer.y - bounds.top - stage.clientTop;
  const gap = 22;
  // Keep the current side until it runs out of room, so the lens won't
  // oscillate when the pointer hovers near the switching boundary.
  const left = x + gap + size > width - 8 || (lens.dataset.side === 'left' && x >= size + gap + 8);
  lens.dataset.side = left ? 'left' : 'right';
  const tx = Math.max(8, Math.min(width - size - 8, left ? x - gap - size : x + gap));
  // Reserve the bottom hint row when the pointer approaches the edge.
  const ty = Math.max(8, Math.min(height - size - badge.offsetHeight - 44, y - size * 0.8));
  lens.style.transform = `translate(${tx}px, ${ty}px)`;
  badge.style.transform = `translate(${tx + size / 2}px, ${ty + size + 8}px) translateX(-50%)`;
  if (badge.textContent !== hex) {
    badge.textContent = hex;
    badge.style.setProperty('--sample', hex);
  }

  const ctx = lens.getContext('2d')!;
  const center = lens.width / 2;
  const zoom = displayScale * MAGNIFICATION * lens.width / size;
  const radius = Math.ceil(center * Math.SQRT2 / zoom);
  ctx.clearRect(0, 0, lens.width, lens.height);
  ctx.save();
  ctx.translate(center, center);
  ctx.rotate(rotation * Math.PI / 180);
  ctx.scale(zoom, zoom);
  ctx.filter = filter;
  ctx.drawImage(source, point.x + 0.5 - radius, point.y + 0.5 - radius, radius * 2, radius * 2,
    -radius, -radius, radius * 2, radius * 2);
  ctx.restore();

  // Leave the actual edge visible between the four arms of the reticle.
  ctx.save();
  ctx.translate(center, center);
  ctx.scale(lens.width / size, lens.width / size);
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    ctx.moveTo(3, 0);
    ctx.lineTo(17, 0);
    ctx.rotate(Math.PI / 2);
  }
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(0,0,0,.75)';
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#fff';
  ctx.stroke();
  ctx.rotate(rotation * Math.PI / 180);
  const scale = displayScale * MAGNIFICATION;
  ctx.beginPath();
  ctx.arc((target.x - point.x) * scale, (target.y - point.y) * scale, 2, 0, 2 * Math.PI);
  ctx.strokeStyle = 'rgba(0,0,0,.8)';
  ctx.stroke();
  ctx.fillStyle = '#ff7b61';
  ctx.fill();
  ctx.restore();
  lens.dataset.visible = 'true';
}
