import { projectDistorted, rigidBodyName, type Extrinsic, type Marker, type Pixel, type Vec3 } from "./anchors";
import type { PictureLook } from "./control";
import { glyphInk, projectOverlay, TICK_FILL, type OverlayDraw, type OverlayTag } from "./picture";
import type { SceneSample } from "./scene";
import type { CalibrationCache } from "./session";
import { applyContrast } from "./tone";
import type { TimedMarkers } from "./overlay";

export type TimedLook = { readonly date: number; readonly look: PictureLook };

export type TimedScene = { readonly date: number; readonly samples: readonly SceneSample[] };

const CREAM: Rgb = [236, 234, 228];
const INK: Rgb = [26, 28, 32];
const HUB: Rgb = [255, 31, 31];
const GRID_RGB = {
  positive: [78, 86, 96],
  negative: [52, 58, 64],
  neutral: [70, 77, 85],
} as const satisfies Record<"positive" | "negative" | "neutral", Rgb>;
const TICK_RGB: Rgb = [255, 59, 48];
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
    if (look.fixture && extrinsic !== null) return true;
    if ((look.gridCartesian || look.gridCylinder) && extrinsic !== null) return true;
    const drawn = extrinsic !== null || markers.length > 0 || scenes.length > 0;
    if (drawn && (look.origin || look.bodies || look.axes || look.markers || look.stream)) return true;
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
  glyphPx = 1,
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
    markersAt(markers, when),
    scenesAt(scenes, when),
    look,
    projectDistorted,
  );
  paintOverlayRgb(rgb, width, height, overlay, look.opacity, look.markerPx, glyphPx);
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

type Quat = readonly [number, number, number, number];

type Span<T> = { readonly prev: T; readonly next: T; readonly t: number };

// shortcut: unlabeled points and clouds whose length changes still step, match them by id if a cloud reorders.
export function markersAt(samples: readonly TimedMarkers[], date: number): readonly Marker[] {
  const span = spanAt(samples, date);
  if (!span) return [];
  if (span.t === 0) return span.prev.markers;
  return blendKeyed(span.prev.markers, span.next.markers, span.t, (marker) => marker.id, (left, right) => {
    if (!rigidBodyName(left.id)) return null;
    return { id: left.id, position: lerp3(left.position, right.position, span.t) };
  });
}

export function scenesAt(samples: readonly TimedScene[], date: number): readonly SceneSample[] {
  const span = spanAt(samples, date);
  if (!span) return [];
  if (span.t === 0) return span.prev.samples;
  return blendKeyed(span.prev.samples, span.next.samples, span.t, (sample) => sample.stream, (left, right) => blendSample(left, right, span.t));
}

function spanAt<T extends { readonly date: number }>(samples: readonly T[], date: number): Span<T> | null {
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (!first || !last) return null;
  if (date <= first.date) return { prev: first, next: first, t: 0 };
  if (date >= last.date) return { prev: last, next: last, t: 0 };
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const sample = samples[mid];
    if (sample && sample.date <= date) lo = mid;
    else hi = mid;
  }
  const prev = samples[lo];
  const next = samples[hi];
  if (!prev || !next || !(next.date > prev.date)) return prev ? { prev, next: prev, t: 0 } : null;
  return { prev, next, t: (date - prev.date) / (next.date - prev.date) };
}

function blendKeyed<T>(
  prev: readonly T[],
  next: readonly T[],
  t: number,
  key: (item: T) => string,
  mix: (left: T, right: T) => T | null,
): T[] {
  const right = new Map(next.map((item) => [key(item), item]));
  const paired = new Set<string>();
  const out: T[] = [];
  for (const item of prev) {
    const other = right.get(key(item));
    const mixed = other ? mix(item, other) : null;
    if (mixed) {
      paired.add(key(item));
      out.push(mixed);
      continue;
    }
    if (t <= 0.5) out.push(item);
  }
  if (t <= 0.5) return out;
  for (const item of next) {
    if (!paired.has(key(item))) out.push(item);
  }
  return out;
}

function blendSample(left: SceneSample, right: SceneSample, t: number): SceneSample | null {
  if (left.kind !== right.kind || left.frame !== right.frame) return null;
  if (left.kind === "pose" && right.kind === "pose") {
    return { ...left, position: lerp3(left.position, right.position, t), rotation: slerp(left.rotation, right.rotation, t) };
  }
  if (left.kind === "point_cloud" && right.kind === "point_cloud" && left.positions.length === right.positions.length) {
    return { ...left, positions: left.positions.map((position, index) => lerp3(position, right.positions[index] ?? position, t)) };
  }
  if (
    left.kind === "posture" &&
    right.kind === "posture" &&
    left.positions.length === right.positions.length &&
    left.rotations.length === right.rotations.length
  ) {
    return {
      ...left,
      positions: left.positions.map((position, index) => lerp3(position, right.positions[index] ?? position, t)),
      rotations: left.rotations.map((rotation, index) => slerp(rotation, right.rotations[index] ?? rotation, t)),
    };
  }
  return null;
}

function lerp3(left: Vec3, right: Vec3, t: number): Vec3 {
  return [left[0] + (right[0] - left[0]) * t, left[1] + (right[1] - left[1]) * t, left[2] + (right[2] - left[2]) * t];
}

function slerp(left: Quat, right: Quat, t: number): Quat {
  let dot = left[0] * right[0] + left[1] * right[1] + left[2] * right[2] + left[3] * right[3];
  let x = right[0];
  let y = right[1];
  let z = right[2];
  let w = right[3];
  if (dot < 0) {
    dot = -dot;
    x = -x;
    y = -y;
    z = -z;
    w = -w;
  }
  if (dot > 0.9995) {
    const blended: Quat = [left[0] + (x - left[0]) * t, left[1] + (y - left[1]) * t, left[2] + (z - left[2]) * t, left[3] + (w - left[3]) * t];
    const length = Math.hypot(blended[0], blended[1], blended[2], blended[3]);
    return length > 0 ? [blended[0] / length, blended[1] / length, blended[2] / length, blended[3] / length] : left;
  }
  const theta = Math.acos(Math.min(1, dot));
  const scale = Math.sin(theta);
  const ahead = Math.sin((1 - t) * theta) / scale;
  const behind = Math.sin(t * theta) / scale;
  return [left[0] * ahead + x * behind, left[1] * ahead + y * behind, left[2] * ahead + z * behind, left[3] * ahead + w * behind];
}

function paintOverlayRgb(
  rgb: Uint8Array,
  width: number,
  height: number,
  overlay: OverlayDraw,
  opacity: number,
  markerPx = 4,
  glyphPx = 1,
): void {
  const ink = glyphInk(markerPx, glyphPx);
  const shaft = ink.line / 2;
  for (const stroke of overlay.grid) {
    strokePath(rgb, width, height, stroke.points, GRID_RGB[stroke.polarity], opacity, ink.px / 2, false);
  }
  for (const pixel of overlay.dots) fillMarked(rgb, width, height, pixel.u, pixel.v, ink.radius, CREAM, opacity);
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
      strokeLine(rgb, width, height, u, v, dot.u, dot.v, color, opacity, ink.spoke / 2);
      fillCircle(rgb, width, height, dot.u, dot.v, ink.radius, color, opacity);
    }
  }
  for (const fin of overlay.sent.fins) {
    fillPolygon(rgb, width, height, fin.ribbon, AXIS[fin.name], opacity);
    strokePath(rgb, width, height, fin.ribbon, [255, 255, 255], opacity, ink.px / 2, true);
  }
  for (const points of overlay.sent.lines) strokePath(rgb, width, height, points, [230, 230, 230], opacity, shaft, false);
  for (const pixel of overlay.sent.stations) fillCircle(rgb, width, height, pixel.u, pixel.v, ink.radius, [0, 0, 0], opacity);
  for (const pixel of overlay.sent.dots) fillMarked(rgb, width, height, pixel.u, pixel.v, ink.radius, CREAM, opacity);
  for (const triad of overlay.sent.triads) {
    for (const arrow of triad.arrows) strokeArrow(rgb, width, height, triad.origin, arrow.tip, AXIS[arrow.name], opacity, ink.line);
  }
  const axes = overlay.axes;
  if (axes) {
    if (axes.ring > 0) {
      fillCircle(rgb, width, height, axes.origin.u, axes.origin.v, axes.ring, HUB, opacity);
      fillRing(rgb, width, height, axes.origin.u, axes.origin.v, axes.ring, ink.line, INK, opacity);
    }
    for (const arrow of axes.arrows) strokeArrow(rgb, width, height, axes.origin, arrow.tip, AXIS[arrow.name], opacity, ink.line);
  }
  if (overlay.caption) paintCaptionRgb(rgb, width, height, overlay.caption, opacity, ink.px);
  paintTagsRgb(rgb, width, height, overlay.tags, opacity, ink.px, ink.line);
}

function paintTagsRgb(
  rgb: Uint8Array,
  width: number,
  height: number,
  tags: readonly OverlayTag[],
  opacity: number,
  px: number,
  line: number,
): void {
  for (const tag of tags) {
    const fill = tag.fill === TICK_FILL ? TICK_RGB : CREAM;
    if (tag.arrow !== false) strokeArrow(rgb, width, height, tag.tip, tag.at, fill, opacity, line * 0.7);
    paintCaptionRgb(rgb, width, height, tag.text, opacity, px, tag.at.u + 4 * px, tag.at.v, fill);
  }
}

function paintCaptionRgb(
  rgb: Uint8Array,
  width: number,
  height: number,
  caption: string,
  opacity: number,
  px: number,
  originU?: number,
  originV?: number,
  fill: Rgb = CREAM,
): void {
  if (typeof OffscreenCanvas === "undefined") return;
  const size = Math.max(12, Math.round(14 * px));
  const padU = originU ?? Math.max(4, Math.round(8 * px));
  const padV = originV ?? Math.max(4, Math.round(8 * px));
  const canvas = new OffscreenCanvas(Math.min(width, Math.ceil(caption.length * size * 0.7 + 8)), Math.min(height, Math.ceil(size * 2)));
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = `${size}px sans-serif`;
  ctx.lineWidth = Math.max(1, px);
  ctx.strokeStyle = "#1a1c20";
  ctx.fillStyle = `#${fill.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
  ctx.strokeText(caption, 0, size);
  ctx.fillText(caption, 0, size);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const src = (y * image.width + x) * 4;
      const alpha = ((image.data[src + 3] ?? 0) / 255) * opacity;
      if (!(alpha > 0)) continue;
      const dx = Math.round(padU + x);
      const dy = Math.round(padV + y - size);
      if (dx < 0 || dy < 0 || dx >= width || dy >= height) continue;
      blend(rgb, (dy * width + dx) * 3, [image.data[src] ?? 0, image.data[src + 1] ?? 0, image.data[src + 2] ?? 0], alpha);
    }
  }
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

function fillMarked(
  rgb: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  color: Rgb,
  alpha: number,
): void {
  fillCircle(rgb, width, height, cx, cy, radius, color, alpha);
  fillRing(rgb, width, height, cx, cy, radius, radius * 0.35, INK, alpha);
}

function fillRing(
  rgb: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  stroke: number,
  color: Rgb,
  alpha: number,
): void {
  if (!(alpha > 0) || !(stroke > 0) || !(radius > 0)) return;
  const outer = radius + stroke / 2;
  const inner = Math.max(0, radius - stroke / 2);
  const x0 = Math.max(0, Math.floor(cx - outer));
  const x1 = Math.min(width - 1, Math.ceil(cx + outer));
  const y0 = Math.max(0, Math.floor(cy - outer));
  const y1 = Math.min(height - 1, Math.ceil(cy + outer));
  const outer2 = outer * outer;
  const inner2 = inner * inner;
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const dist = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      if (dist > outer2 || dist < inner2) continue;
      blend(rgb, (y * width + x) * 3, color, alpha);
    }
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
