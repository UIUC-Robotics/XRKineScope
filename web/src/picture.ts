import {
  cameraAt,
  cartesianGrid,
  cylinderGrid,
  floorGrid,
  originAxes,
  project,
  rigidBodyName,
  scaledLens,
  type Extrinsic,
  type GridStroke,
  type GridTag,
  type Lens,
  type Marker,
  type Pixel,
  type Rigid,
} from "./anchors";
import { sameFrameShape } from "./camera";
import {
  DEBUG_CAPTION,
  DEBUG_POSE_AXIS_M,
  debugCallouts,
  debugFigures,
  FIXTURE_AXIS_M,
  fixtureFigures,
  poseForBody,
  projectSent,
  type Place,
  type SceneSample,
  type SentDraw,
} from "./scene";
import type { CalibrationCache } from "./session";

export type OverlayLook = {
  readonly debug: boolean;
  readonly fixture?: boolean;
  readonly stream: boolean;
  readonly origin: boolean;
  readonly bodies: boolean;
  readonly axes: boolean;
  readonly markers: boolean;
  readonly gridCartesian: boolean;
  readonly gridCylinder: boolean;
  readonly axisM?: number;
  readonly finM?: number;
};

export type OverlayTag = {
  readonly text: string;
  readonly tip: Pixel;
  readonly at: Pixel;
  readonly arrow?: boolean;
  readonly fill?: string;
};

export type GlyphInk = {
  readonly px: number;
  readonly line: number;
  readonly radius: number;
  readonly spoke: number;
};

export type BodyMark = { readonly name: string; readonly dots: readonly Pixel[] };

export type OverlayDraw = {
  readonly dots: readonly Pixel[];
  readonly axes: ReturnType<typeof originAxes>;
  readonly bodies: readonly BodyMark[];
  readonly sent: SentDraw;
  readonly grid: readonly GridStroke[];
  readonly caption: string | null;
  readonly tags: readonly OverlayTag[];
};

const AXIS_COLOR = { x: "#ff5a5a", y: "#3ddc84", z: "#6ab7ff" } as const;
const BODY_COLOR = ["#6ab7ff", "#3ddc84", "#ff5a5a", "#d28bff", "#f2e38a", "#7ee0d6"] as const;
const GRID_COLOR = {
  positive: "#4e5660",
  negative: "#343a40",
  neutral: "#464d55",
} as const;
export const TICK_FILL = "#ff3b30";
const STAND_IN: Rigid = { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0, 0, 0] };
const EMPTY_SENT: SentDraw = { dots: [], lines: [], triads: [], fins: [], stations: [] };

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
  const empty: OverlayDraw = { dots: [], axes: null, bodies: [], sent: EMPTY_SENT, grid: [], caption: null, tags: [] };
  const fitted =
    extrinsic && sameFrameShape(width, height, extrinsic.width, extrinsic.height) ? extrinsic.pose : null;
  const fixture = look.fixture === true;
  const lens = cache ? scaledLens(cache, width, height) : look.debug ? standInLens(width, height) : null;
  if (!lens || (!fitted && !look.debug)) return empty;
  const pose = fitted && extrinsic ? followBody(fitted, extrinsic, samples) : STAND_IN;
  const dots: Pixel[] = [];
  if (look.markers && markers) {
    for (const marker of markers) {
      if (rigidBodyName(marker.id)) continue;
      const pixel = place(lens, pose, marker.position);
      if (pixel) dots.push(pixel);
    }
  }
  let sent = projectSent(lens, pose, samples, { bodies: look.axes, external: look.stream }, place, look.axisM, look.finM);
  const body = extrinsic?.body ?? null;
  const inVolume = body !== null && poseForBody(samples, body) !== null;
  let axes = look.origin && inVolume ? originAxes(lens, pose, place) : null;
  let grid: GridStroke[] = [];
  let caption: string | null = null;
  let tags: OverlayTag[] = [];
  if (look.debug && look.stream) {
    const debug = projectSent(
      lens,
      pose,
      debugFigures(),
      { bodies: true, external: true },
      place,
      DEBUG_POSE_AXIS_M,
      DEBUG_POSE_AXIS_M,
    );
    sent = joinSent(sent, debug);
    caption = DEBUG_CAPTION;
    // Callouts sit in the camera frame with the figures. The live pose would stick them to the world fixtures.
    tags = projectDebugTags(lens, STAND_IN, place);
  }
  if (fixture && fitted && inVolume && !(look.debug && look.stream)) {
    const fixtures = projectSent(
      lens,
      pose,
      fixtureFigures(),
      { bodies: false, external: true },
      place,
      FIXTURE_AXIS_M,
      look.finM,
    );
    sent = joinSent(sent, fixtures);
    if (!axes) axes = originAxes(lens, pose, place);
    const floor = floorGrid(lens, pose, place);
    grid = [...floor.lines];
    tags = [...tags, ...tickTags(floor.tags)];
  }
  if (fitted && inVolume && look.gridCartesian) {
    const drawn = cartesianGrid(lens, pose, place);
    grid = [...grid, ...drawn.lines];
    tags = [...tags, ...tickTags(drawn.tags)];
  }
  if (fitted && inVolume && look.gridCylinder) {
    const drawn = cylinderGrid(lens, pose, place);
    grid = [...grid, ...drawn.lines];
    tags = [...tags, ...tickTags(drawn.tags)];
  }
  return {
    dots,
    axes,
    bodies: look.bodies && markers ? rigidBodies(lens, pose, markers, place) : [],
    sent,
    grid,
    caption,
    tags,
  };
}

export function projectDebugTags(lens: Lens, pose: Rigid, place: Place = project): OverlayTag[] {
  const tags: OverlayTag[] = [];
  for (const callout of debugCallouts()) {
    const tip = place(lens, pose, callout.tip);
    const at = place(lens, pose, callout.label);
    if (tip && at) tags.push({ text: callout.text, tip, at });
  }
  return tags;
}

function joinSent(left: SentDraw, right: SentDraw): SentDraw {
  return {
    dots: [...left.dots, ...right.dots],
    lines: [...left.lines, ...right.lines],
    triads: [...left.triads, ...right.triads],
    fins: [...left.fins, ...right.fins],
    stations: [...left.stations, ...right.stations],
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

// Screen strokes stay a constant size on the preview. pixelScale is frame pixels per screen pixel.
export function glyphInk(markerPx: number, pixelScale: number): GlyphInk {
  const px = pixelScale > 0 && Number.isFinite(pixelScale) ? pixelScale : 1;
  return { px, line: 2.5 * px, radius: markerPx * px, spoke: 2 * px };
}

export function overlayPixelScale(canvas: HTMLCanvasElement, width: number, height: number): number {
  return 1 / shownScale(canvas, width, height);
}

export function paintOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  overlay: OverlayDraw,
  opacity: number,
  markerPx = 4,
  pixelScale?: number,
): void {
  if (opacity <= 0) return;
  const ink = glyphInk(markerPx, pixelScale ?? overlayPixelScale(ctx.canvas, width, height));
  const px = ink.px;
  const line = ink.line;
  const radius = ink.radius;
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.fillStyle = "#eceae4";
  ctx.lineWidth = px;
  for (const stroke of overlay.grid) {
    ctx.strokeStyle = GRID_COLOR[stroke.polarity];
    strokePath(ctx, stroke.points);
  }
  for (const pixel of overlay.dots) fillDot(ctx, pixel, radius);
  drawBodies(ctx, overlay.bodies, px, radius);
  drawSent(ctx, overlay.sent, px, line, radius);
  const axes = overlay.axes;
  if (axes && axes.arrows.length > 0) {
    if (axes.ring > 0) {
      ctx.beginPath();
      ctx.fillStyle = "#ff1f1f";
      ctx.arc(axes.origin.u, axes.origin.v, axes.ring, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = line;
      ctx.strokeStyle = "#1a1c20";
      ctx.stroke();
    }
    ctx.font = `${14 * px}px sans-serif`;
    for (const arrow of axes.arrows) {
      const color = AXIS_COLOR[arrow.name];
      strokeArrow(ctx, color, axes.origin, arrow.tip, line);
      const angle = Math.atan2(arrow.tip.v - axes.origin.v, arrow.tip.u - axes.origin.u);
      ctx.fillStyle = color;
      ctx.fillText(arrow.name, arrow.tip.u + Math.cos(angle) * line * 8, arrow.tip.v + Math.sin(angle) * line * 8);
    }
  }
  if (overlay.caption) paintCaption(ctx, overlay.caption, px);
  paintTags(ctx, overlay.tags, px, line);
  ctx.restore();
}

function followBody(saved: Rigid, extrinsic: Extrinsic, samples: readonly SceneSample[]): Rigid {
  if (!extrinsic.body || !extrinsic.bodyAt) return saved;
  const live = poseForBody(samples, extrinsic.body);
  return cameraAt(saved, extrinsic.bodyAt, live ?? extrinsic.bodyAt);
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

function fillDot(ctx: CanvasRenderingContext2D, pixel: Pixel, radius: number) {
  ctx.beginPath();
  ctx.fillStyle = "#eceae4";
  ctx.arc(pixel.u, pixel.v, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = radius * 0.35;
  ctx.strokeStyle = "#1a1c20";
  ctx.stroke();
}

function drawBodies(ctx: CanvasRenderingContext2D, bodies: readonly BodyMark[], px: number, radius: number) {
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
      ctx.arc(dot.u, dot.v, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawSent(ctx: CanvasRenderingContext2D, sent: SentDraw, px: number, line: number, radius: number) {
  if (sent.dots.length === 0 && sent.lines.length === 0 && sent.triads.length === 0 && sent.fins.length === 0 && sent.stations.length === 0) {
    return;
  }
  for (const fin of sent.fins) fillFin(ctx, fin);
  ctx.strokeStyle = "#e6e6e6";
  ctx.lineWidth = line;
  for (const points of sent.lines) strokePath(ctx, points);
  for (const fin of sent.fins) strokePath(ctx, fin.ribbon, "#ffffff", px, true);
  ctx.fillStyle = "#000000";
  for (const pixel of sent.stations) {
    ctx.beginPath();
    ctx.arc(pixel.u, pixel.v, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const pixel of sent.dots) fillDot(ctx, pixel, radius);
  for (const triad of sent.triads) {
    for (const arrow of triad.arrows) strokeArrow(ctx, AXIS_COLOR[arrow.name], triad.origin, arrow.tip, line);
  }
}

function paintCaption(ctx: CanvasRenderingContext2D, caption: string, px: number) {
  const x = 12 * px;
  const y = 22 * px;
  ctx.font = `${14 * px}px sans-serif`;
  ctx.lineWidth = Math.max(1, px);
  ctx.strokeStyle = "#1a1c20";
  ctx.fillStyle = "#eceae4";
  ctx.strokeText(caption, x, y);
  ctx.fillText(caption, x, y);
}

function tickTags(tags: readonly GridTag[]): OverlayTag[] {
  return tags.map((tag) => ({ text: tag.text, tip: tag.tip, at: tag.at, arrow: false, fill: TICK_FILL }));
}

function paintTags(ctx: CanvasRenderingContext2D, tags: readonly OverlayTag[], px: number, line: number) {
  if (tags.length === 0) return;
  ctx.font = `${12 * px}px sans-serif`;
  ctx.lineWidth = Math.max(1, px);
  for (const tag of tags) {
    const fill = tag.fill ?? "#eceae4";
    if (tag.arrow !== false) strokeArrow(ctx, fill, tag.tip, tag.at, line * 0.7);
    ctx.strokeStyle = "#1a1c20";
    ctx.fillStyle = fill;
    ctx.strokeText(tag.text, tag.at.u + 4 * px, tag.at.v);
    ctx.fillText(tag.text, tag.at.u + 4 * px, tag.at.v);
  }
}

function fillFin(ctx: CanvasRenderingContext2D, fin: SentDraw["fins"][number]) {
  if (fin.ribbon.length < 3) return;
  trace(ctx, fin.ribbon, true);
  ctx.fillStyle = AXIS_COLOR[fin.name];
  ctx.fill();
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
