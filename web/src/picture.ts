import {
  cameraAt,
  originAxes,
  project,
  rigidBodyName,
  scaledLens,
  type Extrinsic,
  type Lens,
  type Marker,
  type Pixel,
  type Rigid,
} from "./anchors";
import { sameFrameShape } from "./camera";
import { debugFigures, projectSent, vrpnBodies, type Place, type SceneSample, type SentDraw } from "./scene";
import type { CalibrationCache } from "./session";

export type OverlayLook = {
  readonly debug: boolean;
  readonly stream: boolean;
  readonly origin: boolean;
  readonly bodies: boolean;
  readonly markers: boolean;
};

export type BodyMark = { readonly name: string; readonly dots: readonly Pixel[] };

export type OverlayDraw = {
  readonly dots: readonly Pixel[];
  readonly axes: ReturnType<typeof originAxes>;
  readonly bodies: readonly BodyMark[];
  readonly sent: SentDraw;
};

const AXIS_COLOR = { x: "#ff5a5a", y: "#3ddc84", z: "#6ab7ff" } as const;
const BODY_COLOR = ["#6ab7ff", "#3ddc84", "#ff5a5a", "#d28bff", "#f2e38a", "#7ee0d6"] as const;
const STAND_IN: Rigid = { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0, 0, 0] };
const EMPTY_SENT: SentDraw = { dots: [], lines: [], triads: [], fins: [] };

export function projectOverlay(
  width: number,
  height: number,
  cache: CalibrationCache | null,
  extrinsic: Extrinsic | null,
  markers: readonly Marker[] | null,
  samples: readonly SceneSample[],
  look: OverlayLook,
  place: Place = project,
): OverlayDraw {
  const empty: OverlayDraw = { dots: [], axes: null, bodies: [], sent: EMPTY_SENT };
  const fitted =
    extrinsic && sameFrameShape(width, height, extrinsic.width, extrinsic.height) ? extrinsic.pose : null;
  const lens = cache ? scaledLens(cache, width, height) : look.debug ? standInLens(width, height) : null;
  if (!lens || (!fitted && !look.debug)) return empty;
  const pose = fitted && extrinsic ? followBody(fitted, extrinsic, samples) : STAND_IN;
  const drawn = look.debug && look.stream ? [...samples, ...debugFigures()] : samples;
  const dots: Pixel[] = [];
  if (look.markers && markers) {
    for (const marker of markers) {
      if (rigidBodyName(marker.id)) continue;
      const pixel = place(lens, pose, marker.position);
      if (pixel) dots.push(pixel);
    }
  }
  return {
    dots,
    axes: look.origin ? originAxes(lens, pose, place) : null,
    bodies: look.bodies && markers ? rigidBodies(lens, pose, markers, place) : [],
    sent: projectSent(lens, pose, drawn, { bodies: look.bodies, external: look.stream }, place),
  };
}

export function rigidBodies(lens: Lens, pose: Rigid, markers: readonly Marker[], place: Place = project): BodyMark[] {
  const groups = new Map<string, Pixel[]>();
  for (const marker of markers) {
    const name = rigidBodyName(marker.id);
    if (!name) continue;
    const pixel = place(lens, pose, marker.position);
    if (!pixel) continue;
    const dots = groups.get(name);
    if (dots) dots.push(pixel);
    else groups.set(name, [pixel]);
  }
  const bodies: BodyMark[] = [];
  for (const [name, dots] of groups) bodies.push({ name, dots });
  return bodies;
}

export function paintOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  overlay: OverlayDraw,
  opacity: number,
): void {
  if (opacity <= 0) return;
  const px = 1 / shownScale(ctx.canvas, width, height);
  const line = 2.5 * px;
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.fillStyle = "#eceae4";
  for (const pixel of overlay.dots) fillDot(ctx, pixel);
  drawBodies(ctx, overlay.bodies, px);
  drawSent(ctx, overlay.sent, px, line);
  const axes = overlay.axes;
  if (axes && axes.arrows.length > 0) {
    ctx.font = `${14 * px}px sans-serif`;
    for (const arrow of axes.arrows) {
      const color = AXIS_COLOR[arrow.name];
      strokeArrow(ctx, color, axes.origin, arrow.tip, line);
      const angle = Math.atan2(arrow.tip.v - axes.origin.v, arrow.tip.u - axes.origin.u);
      ctx.fillStyle = color;
      ctx.fillText(arrow.name, arrow.tip.u + Math.cos(angle) * line * 8, arrow.tip.v + Math.sin(angle) * line * 8);
    }
    const hub = 18 * px;
    ctx.beginPath();
    ctx.fillStyle = "#ff1f1f";
    ctx.arc(axes.origin.u, axes.origin.v, hub, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 2.5 * px;
    ctx.strokeStyle = "#1a1c20";
    ctx.stroke();
  }
  ctx.restore();
}

function followBody(saved: Rigid, extrinsic: Extrinsic, samples: readonly SceneSample[]): Rigid {
  if (!extrinsic.body || !extrinsic.bodyAt) return saved;
  const live = vrpnBodies(samples).find((item) => item.name === extrinsic.body);
  return cameraAt(saved, extrinsic.bodyAt, live?.pose ?? extrinsic.bodyAt);
}

function standInLens(width: number, height: number): Lens {
  const focal = Math.max(width, height);
  return { fx: focal, fy: focal, cx: width / 2, cy: height / 2, k1: 0, k2: 0, p1: 0, p2: 0, k3: 0 };
}

function shownScale(canvas: HTMLCanvasElement, width: number, height: number): number {
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / width, rect.height / height);
  return scale > 0 && Number.isFinite(scale) ? scale : 1;
}

function fillDot(ctx: CanvasRenderingContext2D, pixel: Pixel) {
  ctx.beginPath();
  ctx.fillStyle = "#eceae4";
  ctx.arc(pixel.u, pixel.v, 3, 0, Math.PI * 2);
  ctx.fill();
}

function drawBodies(ctx: CanvasRenderingContext2D, bodies: readonly BodyMark[], px: number) {
  if (bodies.length === 0) return;
  ctx.lineWidth = 2 * px;
  for (let index = 0; index < bodies.length; index += 1) {
    const body = bodies[index];
    if (!body || body.dots.length === 0) continue;
    const color = BODY_COLOR[index % BODY_COLOR.length] ?? "#6ab7ff";
    let u = 0;
    let v = 0;
    for (const dot of body.dots) {
      u += dot.u;
      v += dot.v;
    }
    u /= body.dots.length;
    v /= body.dots.length;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const dot of body.dots) {
      ctx.moveTo(u, v);
      ctx.lineTo(dot.u, dot.v);
    }
    ctx.stroke();
    for (const dot of body.dots) {
      ctx.beginPath();
      ctx.arc(dot.u, dot.v, 4 * px, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawSent(ctx: CanvasRenderingContext2D, sent: SentDraw, px: number, line: number) {
  if (sent.dots.length === 0 && sent.lines.length === 0 && sent.triads.length === 0 && sent.fins.length === 0) return;
  for (const fin of sent.fins) fillFin(ctx, fin);
  ctx.strokeStyle = "#e6e6e6";
  ctx.lineWidth = line;
  for (const points of sent.lines) strokePath(ctx, points);
  for (const fin of sent.fins) {
    strokePath(ctx, fin.ribbon, "#ffffff", px, true);
    ctx.strokeStyle = AXIS_COLOR[fin.name];
    ctx.lineWidth = 2 * px;
    ctx.beginPath();
    for (const rib of fin.ribs) {
      ctx.moveTo(rib.origin.u, rib.origin.v);
      ctx.lineTo(rib.tip.u, rib.tip.v);
    }
    ctx.stroke();
  }
  for (const pixel of sent.dots) fillDot(ctx, pixel);
  for (const triad of sent.triads) {
    for (const arrow of triad.arrows) strokeArrow(ctx, AXIS_COLOR[arrow.name], triad.origin, arrow.tip, line);
  }
}

function fillFin(ctx: CanvasRenderingContext2D, fin: SentDraw["fins"][number]) {
  if (fin.ribbon.length < 3) return;
  trace(ctx, fin.ribbon, true);
  ctx.save();
  ctx.globalAlpha *= 0.3;
  ctx.fillStyle = AXIS_COLOR[fin.name];
  ctx.fill();
  ctx.restore();
}

function strokePath(
  ctx: CanvasRenderingContext2D,
  points: readonly Pixel[],
  color?: string,
  width?: number,
  close = false,
) {
  if (color) ctx.strokeStyle = color;
  if (width !== undefined) ctx.lineWidth = width;
  trace(ctx, points, close);
  ctx.stroke();
}

function trace(ctx: CanvasRenderingContext2D, points: readonly Pixel[], close: boolean) {
  const first = points[0];
  if (!first) return;
  ctx.beginPath();
  ctx.moveTo(first.u, first.v);
  for (const point of points.slice(1)) ctx.lineTo(point.u, point.v);
  if (close) ctx.closePath();
}

function strokeArrow(ctx: CanvasRenderingContext2D, color: string, from: Pixel, to: Pixel, line: number) {
  const angle = Math.atan2(to.v - from.v, to.u - from.u);
  const head = line * 6;
  ctx.lineWidth = line;
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(from.u, from.v);
  ctx.lineTo(to.u, to.v);
  ctx.moveTo(to.u, to.v);
  ctx.lineTo(to.u - head * Math.cos(angle - 0.45), to.v - head * Math.sin(angle - 0.45));
  ctx.moveTo(to.u, to.v);
  ctx.lineTo(to.u - head * Math.cos(angle + 0.45), to.v - head * Math.sin(angle + 0.45));
  ctx.stroke();
}
