import { projectDistorted, type Extrinsic, type Pixel } from "./anchors";
import type { PictureLook } from "./control";
import { projectOverlay, type OverlayDraw } from "./picture";
import type { SceneSample } from "./scene";
import type { CalibrationCache } from "./session";
import { applyContrast } from "./tone";
import type { TimedMarkers } from "./overlay";

export type TimedLook = { readonly date: number; readonly look: PictureLook };

export type TimedScene = { readonly date: number; readonly samples: readonly SceneSample[] };

const CREAM: Rgb = [236, 234, 228];
const AXIS = { x: [255, 90, 90], y: [61, 220, 132], z: [106, 183, 255] } as const;
const BODY: readonly Rgb[] = [
  [106, 183, 255],
  [61, 220, 132],
  [255, 90, 90],
  [210, 139, 255],
  [242, 227, 138],
  [126, 224, 214],
];

type Rgb = readonly [number, number, number];

const scratch = new Uint8ClampedArray(1);

export function takeNeedsBake(
  fallback: PictureLook | null,
  looks: readonly TimedLook[],
  markers: readonly TimedMarkers[],
  scenes: readonly TimedScene[],
  extrinsic: Extrinsic | null,
): boolean {
  const list = looks.map((item) => item.look);
  if (fallback) list.push(fallback);
  for (const look of list) {
    if (look.contrast !== 1) return true;
    if (look.opacity <= 0) continue;
    if (look.debug && look.stream) return true;
    const drawn = extrinsic !== null || markers.length > 0 || scenes.length > 0;
    if (drawn && (look.origin || look.bodies || look.markers || look.stream)) return true;
  }
  return false;
}

export function paintTakeFrame(
  rgb: Uint8Array,
  width: number,
  height: number,
  when: number,
  cache: CalibrationCache | null,
  extrinsic: Extrinsic | null,
  looks: readonly TimedLook[],
  markers: readonly TimedMarkers[],
  scenes: readonly TimedScene[],
  fallback: PictureLook | null,
): void {
  const look = datedNearest(looks, when)?.look ?? fallback;
  if (!look) return;
  applyContrast(rgb, look.contrast, 3);
  if (look.opacity <= 0) return;
  const overlay = projectOverlay(
    width,
    height,
    cache,
    extrinsic,
    datedNearest(markers, when)?.markers ?? [],
    datedNearest(scenes, when)?.samples ?? [],
    look,
    projectDistorted,
  );
  paintOverlayRgb(rgb, width, height, overlay, look.opacity);
}

export function datedNearest<T extends { readonly date: number }>(samples: readonly T[], date: number): T | null {
  if (samples.length === 0) return null;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const sample = samples[mid];
    if (sample && sample.date < date) lo = mid + 1;
    else hi = mid;
  }
  const next = samples[lo];
  const prev = samples[lo - 1];
  if (!next) return prev ?? null;
  if (!prev) return next;
  return date - prev.date <= next.date - date ? prev : next;
}

function paintOverlayRgb(rgb: Uint8Array, width: number, height: number, overlay: OverlayDraw, opacity: number): void {
  const line = 2.5;
  for (const pixel of overlay.dots) fillCircle(rgb, width, height, pixel.u, pixel.v, 3, CREAM, opacity);
  for (let index = 0; index < overlay.bodies.length; index += 1) {
    const body = overlay.bodies[index];
    if (!body || body.dots.length === 0) continue;
    const color = BODY[index % BODY.length] ?? BODY[0]!;
    let u = 0;
    let v = 0;
    for (const dot of body.dots) {
      u += dot.u;
      v += dot.v;
    }
    u /= body.dots.length;
    v /= body.dots.length;
    for (const dot of body.dots) {
      strokeLine(rgb, width, height, u, v, dot.u, dot.v, color, opacity, 1.25);
      fillCircle(rgb, width, height, dot.u, dot.v, 4, color, opacity);
    }
  }
  for (const fin of overlay.sent.fins) {
    fillPolygon(rgb, width, height, fin.ribbon, AXIS[fin.name], opacity * 0.3);
    strokePath(rgb, width, height, fin.ribbon, [255, 255, 255], opacity, 1, true);
    for (const rib of fin.ribs) strokeLine(rgb, width, height, rib.origin.u, rib.origin.v, rib.tip.u, rib.tip.v, AXIS[fin.name], opacity, 1.25);
  }
  for (const points of overlay.sent.lines) strokePath(rgb, width, height, points, [230, 230, 230], opacity, line, false);
  for (const pixel of overlay.sent.dots) fillCircle(rgb, width, height, pixel.u, pixel.v, 3, CREAM, opacity);
  for (const triad of overlay.sent.triads) {
    for (const arrow of triad.arrows) strokeArrow(rgb, width, height, triad.origin, arrow.tip, AXIS[arrow.name], opacity, line);
  }
  const axes = overlay.axes;
  if (!axes) return;
  for (const arrow of axes.arrows) strokeArrow(rgb, width, height, axes.origin, arrow.tip, AXIS[arrow.name], opacity, line);
  fillCircle(rgb, width, height, axes.origin.u, axes.origin.v, 20.5, [26, 28, 32], opacity);
  fillCircle(rgb, width, height, axes.origin.u, axes.origin.v, 18, [255, 31, 31], opacity);
}

function strokeArrow(
  rgb: Uint8Array,
  width: number,
  height: number,
  from: Pixel,
  to: Pixel,
  color: Rgb,
  alpha: number,
  line: number,
): void {
  const angle = Math.atan2(to.v - from.v, to.u - from.u);
  const head = line * 6;
  strokeLine(rgb, width, height, from.u, from.v, to.u, to.v, color, alpha, line / 2);
  strokeLine(rgb, width, height, to.u, to.v, to.u - head * Math.cos(angle - 0.45), to.v - head * Math.sin(angle - 0.45), color, alpha, line / 2);
  strokeLine(rgb, width, height, to.u, to.v, to.u - head * Math.cos(angle + 0.45), to.v - head * Math.sin(angle + 0.45), color, alpha, line / 2);
}

function strokePath(
  rgb: Uint8Array,
  width: number,
  height: number,
  points: readonly Pixel[],
  color: Rgb,
  alpha: number,
  radius: number,
  close: boolean,
): void {
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    if (from && to) strokeLine(rgb, width, height, from.u, from.v, to.u, to.v, color, alpha, radius);
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (close && first && last) strokeLine(rgb, width, height, last.u, last.v, first.u, first.v, color, alpha, radius);
}

function strokeLine(
  rgb: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: Rgb,
  alpha: number,
  radius: number,
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    fillCircle(rgb, width, height, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, radius, color, alpha);
  }
}

function fillCircle(
  rgb: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  color: Rgb,
  alpha: number,
): void {
  if (!(alpha > 0) || !(radius > 0)) return;
  const r2 = radius * radius;
  const x0 = Math.max(0, Math.floor(cx - radius));
  const x1 = Math.min(width - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const y1 = Math.min(height - 1, Math.ceil(cy + radius));
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      if ((x - cx) * (x - cx) + (y - cy) * (y - cy) > r2) continue;
      blend(rgb, (y * width + x) * 3, color, alpha);
    }
  }
}

function fillPolygon(rgb: Uint8Array, width: number, height: number, points: readonly Pixel[], color: Rgb, alpha: number): void {
  if (points.length < 3 || !(alpha > 0)) return;
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  for (const point of points) {
    minX = Math.min(minX, Math.floor(point.u));
    minY = Math.min(minY, Math.floor(point.v));
    maxX = Math.max(maxX, Math.ceil(point.u));
    maxY = Math.max(maxY, Math.ceil(point.v));
  }
  minX = Math.max(0, minX);
  minY = Math.max(0, minY);
  maxX = Math.min(width - 1, maxX);
  maxY = Math.min(height - 1, maxY);
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      if (!covers(points, x + 0.5, y + 0.5)) continue;
      blend(rgb, (y * width + x) * 3, color, alpha);
    }
  }
}

function covers(points: readonly Pixel[], x: number, y: number): boolean {
  let inside = false;
  for (let index = 0, prev = points.length - 1; index < points.length; prev = index, index += 1) {
    const a = points[index];
    const b = points[prev];
    if (!a || !b) continue;
    const cross = a.v > y !== b.v > y && x < ((b.u - a.u) * (y - a.v)) / (b.v - a.v) + a.u;
    if (cross) inside = !inside;
  }
  return inside;
}

function blend(rgb: Uint8Array, index: number, color: Rgb, alpha: number): void {
  const keep = 1 - alpha;
  rgb[index] = mix(rgb[index] ?? 0, color[0], keep, alpha);
  rgb[index + 1] = mix(rgb[index + 1] ?? 0, color[1], keep, alpha);
  rgb[index + 2] = mix(rgb[index + 2] ?? 0, color[2], keep, alpha);
}

function mix(base: number, over: number, keep: number, alpha: number): number {
  scratch[0] = base * keep + over * alpha;
  return scratch[0]!;
}
