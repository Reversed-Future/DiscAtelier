type ShelfWheelEvent = WheelEvent & {
  readonly wheelDeltaX?: number;
  readonly wheelDeltaY?: number;
  readonly momentum?: boolean;
};

const coversPerMouseNotch = 3;

// WebView2 exposes native wheel ticks in units of 120, scaled to CSS pixels
// and truncated to an integer. Scroll distance also depends on Windows settings.
function wholeTicks(event: ShelfWheelEvent, delta: number, horizontal: boolean) {
  const ticks = horizontal ? event.wheelDeltaX : event.wheelDeltaY;
  if (!ticks || Math.sign(ticks) === Math.sign(delta)) return 0;
  const units = Math.abs(ticks) * window.devicePixelRatio;
  const count = Math.round(units / 120);
  if (Math.abs(units - count * 120) < window.devicePixelRatio && count) return count;
  return ticks % 120 === 0 ? Math.abs(ticks) / 120 : 0;
}

export function createShelfWheelReader() {
  let previous = -Infinity, lastStep = -Infinity, distance = 0, direction = 0;
  let continuous = false;
  return (event: ShelfWheelEvent) => {
    const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
    const delta = horizontal ? event.deltaX : event.deltaY;
    if (!delta) return 0;
    const now = event.timeStamp;
    const sign = Math.sign(delta);
    if (now - previous > 150) continuous = false;
    if (now - previous > 150 || sign !== direction) {
      distance = 0;
      lastStep = -Infinity;
    }
    previous = now;
    direction = sign;
    const count = wholeTicks(event, delta, horizontal);
    if (!event.momentum && !(event.deltaX && event.deltaY) && !continuous) {
      if (count) return sign * count * coversPerMouseNotch;
      if (event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return sign * coversPerMouseNotch;
    }
    continuous = true;
    if (now - lastStep < 160) return 0;
    distance += Math.abs(delta);
    if (distance < 48) return 0;
    distance = 0;
    lastStep = now;
    return sign;
  };
}
