export const MIN_ANCHORS = 5;
export const MAX_TUNE_VIEWS = 30;

const CIRCLE_PX = 12;

export type Vec3 = readonly [number, number, number];

export type Pixel = { readonly u: number; readonly v: number };

export type Rigid = {
  readonly rotation: { readonly x: number; readonly y: number; readonly z: number; readonly w: number };
  readonly translation: Vec3;
};

export type Lens = {
  readonly fx: number;
  readonly fy: number;
  readonly cx: number;
  readonly cy: number;
  readonly k1: number;
  readonly k2: number;
  readonly p1: number;
  readonly p2: number;
  readonly k3: number;
};

export type Marker = { readonly id: string; readonly position: Vec3 };

export type Anchor = { readonly pixel: Pixel; readonly marker: Marker };

export type Phase =
  | { readonly kind: "collecting"; readonly pixels: readonly Pixel[]; readonly notice: string | null }
  | { readonly kind: "solved"; readonly pixels: readonly Pixel[]; readonly anchors: readonly Anchor[]; readonly pose: Rigid; readonly rms: number };

export type AnchorEvent =
  | { readonly type: "snap"; readonly pixel: Pixel }
  | { readonly type: "undo" }
  | { readonly type: "reset" }
  | { readonly type: "solved"; readonly anchors: readonly Anchor[]; readonly pose: Rigid; readonly rms: number };

export type MarkerSearch =
  | { readonly kind: "matched"; readonly anchors: readonly Anchor[]; readonly pose: Rigid; readonly rms: number }
  | { readonly kind: "ambiguous" }
  | { readonly kind: "none" };

export type RgbaImage = {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
};

export type TuneView = {
  readonly bodyAt: Rigid;
  readonly anchors: readonly Anchor[];
};

export type Extrinsic = {
  readonly pose: Rigid;
  readonly rms: number;
  readonly width: number;
  readonly height: number;
  readonly savedAt: string;
  readonly body: string | null;
  readonly bodyAt: Rigid | null;
  readonly views: readonly TuneView[];
};

export type ExtrinsicFile = {
  readonly rotation: readonly [number, number, number, number];
  readonly translation_m: readonly [number, number, number];
  readonly rms: number;
  readonly width: number;
  readonly height: number;
  readonly savedAt: string;
  readonly body?: string;
  readonly body_rotation?: readonly [number, number, number, number];
  readonly body_translation_m?: readonly [number, number, number];
  readonly views?: readonly {
    readonly body_rotation: readonly [number, number, number, number];
    readonly body_translation_m: readonly [number, number, number];
    readonly anchors: readonly {
      readonly u: number;
      readonly v: number;
      readonly id: string;
      readonly position_m: readonly [number, number, number];
    }[];
  }[];
};

export type LensCache = {
  readonly fx: number;
  readonly fy: number;
  readonly cx: number;
  readonly cy: number;
  readonly width: number;
  readonly height: number;
};

type Quaternion = Rigid["rotation"];
type Param = readonly [number, number, number, number, number, number];

export const initialPhase: Phase = {
  kind: "collecting",
  pixels: [],
  notice: null,
};

export function reduceAnchors(phase: Phase, event: AnchorEvent): Phase {
  switch (event.type) {
    case "snap":
      return onSnap(phase, event.pixel);
    case "undo":
      return onUndo(phase);
    case "reset":
      return initialPhase;
    case "solved":
      return onSolved(phase, event.anchors, event.pose, event.rms);
    default:
      return assertNever(event);
  }
}

export function bitmapPoint(
  rect: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  bitmapWidth: number,
  bitmapHeight: number,
  clientX: number,
  clientY: number,
): Pixel | null {
  if (!(bitmapWidth > 0) || !(bitmapHeight > 0) || !(rect.width > 0) || !(rect.height > 0)) return null;
  const scale = Math.min(rect.width / bitmapWidth, rect.height / bitmapHeight);
  if (!(scale > 0) || !Number.isFinite(scale)) return null;
  const drawnWidth = bitmapWidth * scale;
  const drawnHeight = bitmapHeight * scale;
  const offsetX = (rect.width - drawnWidth) / 2;
  const offsetY = (rect.height - drawnHeight) / 2;
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  if (x < offsetX || y < offsetY || x >= offsetX + drawnWidth || y >= offsetY + drawnHeight) return null;
  const u = (x - offsetX) / scale;
  const v = (y - offsetY) / scale;
  if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
  return { u, v };
}

export function ringBox(
  rect: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  stage: { readonly left: number; readonly top: number },
  bitmapWidth: number,
  bitmapHeight: number,
  pixel: Pixel,
  radius: number,
): { readonly left: number; readonly top: number; readonly size: number } | null {
  if (!(bitmapWidth > 0) || !(bitmapHeight > 0) || !(rect.width > 0) || !(rect.height > 0)) return null;
  if (!Number.isFinite(pixel.u) || !Number.isFinite(pixel.v) || !Number.isFinite(radius) || radius <= 0) return null;
  const scale = Math.min(rect.width / bitmapWidth, rect.height / bitmapHeight);
  if (!(scale > 0) || !Number.isFinite(scale)) return null;
  const offsetX = (rect.width - bitmapWidth * scale) / 2;
  const offsetY = (rect.height - bitmapHeight * scale) / 2;
  return {
    left: rect.left - stage.left + offsetX + pixel.u * scale,
    top: rect.top - stage.top + offsetY + pixel.v * scale,
    size: radius * 2 * scale,
  };
}

export function project(lens: Lens, pose: Rigid, world: Vec3): Pixel | null {
  if (!finiteLens(lens) || !finiteVec(world) || !finiteRigid(pose)) return null;
  const camera = transformPoint(pose, world);
  if (!(camera[2] > 0)) return null;
  const u = lens.fx * (camera[0] / camera[2]) + lens.cx;
  const v = lens.fy * (camera[1] / camera[2]) + lens.cy;
  if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
  return { u, v };
}

const ORIGIN_AXIS_M = 0.3;
const ORIGIN_RING_M = 0.05;

export function originAxes(
  lens: Lens,
  pose: Rigid,
  place: (lens: Lens, pose: Rigid, world: Vec3) => Pixel | null = project,
  axisM = ORIGIN_AXIS_M,
): { readonly origin: Pixel; readonly ring: number; readonly arrows: readonly { readonly name: "x" | "y" | "z"; readonly tip: Pixel }[] } | null {
  const origin = place(lens, pose, [0, 0, 0]);
  if (!origin) return null;
  const tips = [
    ["x", [axisM, 0, 0]],
    ["y", [0, axisM, 0]],
    ["z", [0, 0, axisM]],
  ] as const;
  const arrows: { name: "x" | "y" | "z"; tip: Pixel }[] = [];
  for (const [name, world] of tips) {
    const tip = place(lens, pose, world);
    if (tip) arrows.push({ name, tip });
  }
  const facing = rotate(
    { x: -pose.rotation.x, y: -pose.rotation.y, z: -pose.rotation.z, w: pose.rotation.w },
    [ORIGIN_RING_M, 0, 0],
  );
  const rim = place(lens, pose, facing);
  const ring = rim ? Math.hypot(rim.u - origin.u, rim.v - origin.v) : 0;
  return { origin, ring, arrows };
}

// Ground is the XY plane (z up), same frame as the cylinder grid. Each cell edge is its own segment so a clip behind the camera breaks only that edge.
export function floorGrid(
  lens: Lens,
  pose: Rigid,
  place: (lens: Lens, pose: Rigid, world: Vec3) => Pixel | null = project,
  extentM = 2,
  stepM = 0.5,
): ReferenceGrid {
  if (!gridSpan(extentM, stepM)) return EMPTY_REFERENCE;
  const lines: GridStroke[] = [];
  const tags: GridTag[] = [];
  for (let fixed = -extentM; fixed <= extentM + stepM * 0.5; fixed += stepM) {
    const a = snapGrid(fixed, stepM);
    for (let along = -extentM; along < extentM - stepM * 0.5; along += stepM) {
      const b0 = snapGrid(along, stepM);
      const b1 = snapGrid(along + stepM, stepM);
      const x0 = place(lens, pose, [b0, a, 0]);
      const x1 = place(lens, pose, [b1, a, 0]);
      if (x0 && x1) lines.push({ points: [x0, x1], polarity: "neutral" });
      const y0 = place(lens, pose, [a, b0, 0]);
      const y1 = place(lens, pose, [a, b1, 0]);
      if (y0 && y1) lines.push({ points: [y0, y1], polarity: "neutral" });
    }
  }
  for (const mark of meterMarks(extentM, stepM)) {
    addMeterTick(tags, lens, pose, place, [mark, 0, 0], [0, 0, 1], mark);
    addMeterTick(tags, lens, pose, place, [-mark, 0, 0], [0, 0, 1], mark);
    addMeterTick(tags, lens, pose, place, [0, mark, 0], [0, 0, 1], mark);
    addMeterTick(tags, lens, pose, place, [0, -mark, 0], [0, 0, 1], mark);
  }
  return { lines, tags };
}

function snapGrid(value: number, step: number): number {
  return Math.round(value / step) * step;
}

const GRID_EXTENT_M = 8;
const GRID_STEP_M = 1;
const GRID_SPLIT_M = 0.5;
const RING_CHORD_M = 0.12;
const MIN_RING_SEGMENTS = 72;
const RADIAL_STEP_RAD = Math.PI / 6;
const LABEL_M = 0.14;
const DIAG = Math.SQRT1_2;

export type GridPolarity = "positive" | "negative" | "neutral";

export type GridTag = {
  readonly text: string;
  readonly tip: Pixel;
  readonly at: Pixel;
};

export type GridStroke = {
  readonly points: readonly Pixel[];
  readonly polarity: GridPolarity;
};

export type ReferenceGrid = {
  readonly lines: readonly GridStroke[];
  readonly tags: readonly GridTag[];
};

type PlacePoint = (lens: Lens, pose: Rigid, world: Vec3) => Pixel | null;

const EMPTY_REFERENCE: ReferenceGrid = { lines: [], tags: [] };

type AxisIndex = 0 | 1 | 2;

type LatticePlane = {
  readonly uAxis: AxisIndex;
  readonly vAxis: AxisIndex;
  readonly uMin: number;
  readonly uMax: number;
  readonly vMin: number;
  readonly vMax: number;
  readonly skipU: number | null;
  readonly skipV: number | null;
  readonly polarity: GridPolarity;
};

function xyFloor(extent: number): LatticePlane {
  return {
    uAxis: 0,
    vAxis: 1,
    uMin: -extent,
    uMax: extent,
    vMin: -extent,
    vMax: extent,
    skipU: null,
    skipV: null,
    polarity: "neutral",
  };
}

function xzPositiveZ(extent: number): LatticePlane {
  return {
    uAxis: 0,
    vAxis: 2,
    uMin: -extent,
    uMax: extent,
    vMin: 0,
    vMax: extent,
    skipU: null,
    skipV: 0,
    polarity: "positive",
  };
}

function yzPositiveZ(extent: number): LatticePlane {
  return {
    uAxis: 1,
    vAxis: 2,
    uMin: -extent,
    uMax: extent,
    vMin: 0,
    vMax: extent,
    skipU: 0,
    skipV: 0,
    polarity: "positive",
  };
}

function floorRingPoint(radius: number, angle: number): Vec3 {
  return [radius * Math.cos(angle), radius * Math.sin(angle), 0];
}

function axisX(x: number): Vec3 {
  return [x, 0, 0];
}

function heightZ(z: number): Vec3 {
  return [0, 0, z];
}

export function cartesianGrid(
  lens: Lens,
  pose: Rigid,
  place: PlacePoint = project,
  extentM = GRID_EXTENT_M,
  stepM = GRID_STEP_M,
): ReferenceGrid {
  if (!gridSpan(extentM, stepM)) return EMPTY_REFERENCE;
  const lines: GridStroke[] = [];
  const tags: GridTag[] = [];
  const split = Math.min(stepM, GRID_SPLIT_M);
  addLattice(lines, lens, pose, place, xyFloor(extentM), stepM, split);
  addLattice(lines, lens, pose, place, xzPositiveZ(extentM), stepM, split);
  addLattice(lines, lens, pose, place, yzPositiveZ(extentM), stepM, split);
  for (const mark of meterMarks(extentM, stepM)) {
    const label = Math.round(mark / stepM);
    addMeterTick(tags, lens, pose, place, [-mark, 0, 0], [DIAG, -DIAG, 0], label);
    addMeterTick(tags, lens, pose, place, [mark, 0, 0], [-DIAG, 0, DIAG], label);
    addMeterTick(tags, lens, pose, place, [0, -mark, 0], [-DIAG, DIAG, 0], label);
    addMeterTick(tags, lens, pose, place, [0, mark, 0], [0, -DIAG, DIAG], label);
    addMeterTick(tags, lens, pose, place, [0, 0, mark], [DIAG, 0, -DIAG], label);
  }
  return { lines, tags };
}

export function cylinderGrid(
  lens: Lens,
  pose: Rigid,
  place: PlacePoint = project,
  extentM = GRID_EXTENT_M,
  stepM = GRID_STEP_M,
): ReferenceGrid {
  if (!gridSpan(extentM, stepM)) return EMPTY_REFERENCE;
  const lines: GridStroke[] = [];
  const tags: GridTag[] = [];
  const split = Math.min(stepM, GRID_SPLIT_M);
  for (const mark of meterMarks(extentM, stepM)) {
    const label = Math.round(mark / stepM);
    addFloorRing(lines, lens, pose, place, mark);
    addMeterTick(tags, lens, pose, place, [mark, 0, 0], [0, 1, 0], label);
    addMeterTick(tags, lens, pose, place, [-mark, 0, 0], [0, 1, 0], label);
    addMeterTick(tags, lens, pose, place, [0, 0, mark], [1, 0, 0], label);
  }
  pushRun(lines, lens, pose, place, axisX, -extentM, extentM, split, "neutral");
  pushRun(lines, lens, pose, place, heightZ, 0, extentM, split, "neutral");
  addRadials(lines, lens, pose, place, extentM, split);
  return { lines, tags };
}

function gridSpan(extent: number, step: number): boolean {
  return extent > 0 && step > 0 && Number.isFinite(extent) && Number.isFinite(step);
}

function meterMarks(extent: number, step: number): number[] {
  const marks: number[] = [];
  for (let index = 1; index * step <= extent + step * 1e-9; index += 1) marks.push(snapGrid(index * step, step));
  return marks;
}

function meterStops(min: number, max: number, step: number): number[] {
  const first = Math.ceil(min / step - 1e-9);
  const last = Math.floor(max / step + 1e-9);
  const stops: number[] = [];
  for (let index = first; index <= last; index += 1) stops.push(snapGrid(index * step, step));
  return stops;
}

function addLattice(
  lines: GridStroke[],
  lens: Lens,
  pose: Rigid,
  place: PlacePoint,
  plane: LatticePlane,
  step: number,
  split: number,
): void {
  for (const u of meterStops(plane.uMin, plane.uMax, step)) {
    if (plane.skipU !== null && Math.abs(u - plane.skipU) <= step * 1e-6) continue;
    pushRun(
      lines,
      lens,
      pose,
      place,
      (v) => planePoint(plane.uAxis, plane.vAxis, u, v),
      plane.vMin,
      plane.vMax,
      split,
      plane.polarity,
    );
  }
  for (const v of meterStops(plane.vMin, plane.vMax, step)) {
    if (plane.skipV !== null && Math.abs(v - plane.skipV) <= step * 1e-6) continue;
    pushRun(
      lines,
      lens,
      pose,
      place,
      (u) => planePoint(plane.uAxis, plane.vAxis, u, v),
      plane.uMin,
      plane.uMax,
      split,
      plane.polarity,
    );
  }
}

function addRadials(
  lines: GridStroke[],
  lens: Lens,
  pose: Rigid,
  place: PlacePoint,
  extent: number,
  split: number,
): void {
  const count = Math.round((2 * Math.PI) / RADIAL_STEP_RAD);
  for (let index = 0; index < count; index += 1) {
    const angle = index * RADIAL_STEP_RAD;
    if (Math.abs(Math.sin(angle)) <= 1e-9) continue;
    pushRun(lines, lens, pose, place, (radius) => floorRingPoint(radius, angle), 0, extent, split, "neutral");
  }
}

function addFloorRing(
  lines: GridStroke[],
  lens: Lens,
  pose: Rigid,
  place: PlacePoint,
  radius: number,
): void {
  const count = Math.max(MIN_RING_SEGMENTS, Math.ceil((2 * Math.PI * radius) / RING_CHORD_M));
  for (let index = 0; index < count; index += 1) {
    const a0 = (2 * Math.PI * index) / count;
    const a1 = (2 * Math.PI * (index + 1)) / count;
    const start = place(lens, pose, floorRingPoint(radius, a0));
    const end = place(lens, pose, floorRingPoint(radius, a1));
    if (start && end) lines.push({ points: [start, end], polarity: "neutral" });
  }
}

function addMeterTick(
  tags: GridTag[],
  lens: Lens,
  pose: Rigid,
  place: PlacePoint,
  at: Vec3,
  dir: Vec3,
  meters: number,
): void {
  const tip = place(lens, pose, at);
  const textAt = place(lens, pose, move(at, dir, LABEL_M));
  if (tip && textAt) tags.push({ text: meterText(meters), tip, at: textAt });
}

function meterText(meters: number): string {
  return String(Math.round(meters * 1000) / 1000);
}

function pushRun(
  lines: GridStroke[],
  lens: Lens,
  pose: Rigid,
  place: PlacePoint,
  at: (t: number) => Vec3,
  from: number,
  to: number,
  split: number,
  polarity: GridPolarity,
): void {
  const span = to - from;
  const count = Math.max(1, Math.round(Math.abs(span) / split));
  const piece = span / count;
  for (let index = 0; index < count; index += 1) {
    const start = place(lens, pose, at(from + piece * index));
    const end = place(lens, pose, at(from + piece * (index + 1)));
    if (start && end) lines.push({ points: [start, end], polarity });
  }
}

function planePoint(uAxis: AxisIndex, vAxis: AxisIndex, u: number, v: number): Vec3 {
  const point: [number, number, number] = [0, 0, 0];
  point[uAxis] = u;
  point[vAxis] = v;
  return point;
}

function move(at: Vec3, dir: Vec3, distance: number): Vec3 {
  return [at[0] + dir[0] * distance, at[1] + dir[1] * distance, at[2] + dir[2] * distance];
}

// OpenCV forward distortion, for drawing on the camera image. `project` stays pinhole for an undistorted frame.
export function projectDistorted(lens: Lens, pose: Rigid, world: Vec3): Pixel | null {
  if (!finiteLens(lens) || !finiteVec(world) || !finiteRigid(pose)) return null;
  const camera = transformPoint(pose, world);
  if (!(camera[2] > 0)) return null;
  const xn = camera[0] / camera[2];
  const yn = camera[1] / camera[2];
  const r2 = xn * xn + yn * yn;
  const r4 = r2 * r2;
  const r6 = r4 * r2;
  const radial = 1 + lens.k1 * r2 + lens.k2 * r4 + lens.k3 * r6;
  const u =
    lens.fx * (xn * radial + 2 * lens.p1 * xn * yn + lens.p2 * (r2 + 2 * xn * xn)) + lens.cx;
  const v =
    lens.fy * (yn * radial + lens.p1 * (r2 + 2 * yn * yn) + 2 * lens.p2 * xn * yn) + lens.cy;
  if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
  return { u, v };
}

export function solveCameraPose(lens: Lens, anchors: readonly Anchor[]): { pose: Rigid; rms: number } | null {
  if (anchors.length < MIN_ANCHORS || !finiteLens(lens) || !anchorsAreFinite(anchors)) return null;
  // Motive is not the camera frame, and a small rigid body has a second pose a few pixels off. Keep the tighter one.
  let best: { pose: Rigid; rms: number } | null = null;
  for (const params of startingPoses(lens, anchors)) {
    const fit = refinePose(lens, params, anchors);
    if (!fit) continue;
    if (!best || fit.rms < best.rms) best = fit;
  }
  if (!best) return null;
  return best;
}

export function pairOffset(
  lens: Lens,
  pose: Rigid,
  anchors: readonly Anchor[],
): readonly { readonly id: string; readonly pixels: number | null }[] {
  return anchors.map((anchor) => {
    const hit = project(lens, pose, anchor.marker.position);
    if (!hit) return { id: anchor.marker.id, pixels: null };
    return { id: anchor.marker.id, pixels: Math.hypot(hit.u - anchor.pixel.u, hit.v - anchor.pixel.v) };
  });
}

// Drop the worst circle and fit again until the rest land inside the uncertainty. At least five have to remain.
export function settleAnchors(
  lens: Lens,
  anchors: readonly Anchor[],
): { pose: Rigid; rms: number; anchors: readonly Anchor[] } | null {
  let current = anchors.slice();
  let fit = solveCameraPose(lens, current);
  if (!fit) return null;
  while (fit.rms > FIT_UNCERTAINTY_PX && current.length > MIN_ANCHORS) {
    const worstAt = worstAnchor(lens, fit.pose, current);
    if (worstAt < 0) break;
    current = current.filter((_, index) => index !== worstAt);
    const next = solveCameraPose(lens, current);
    if (!next) return null;
    fit = next;
  }
  if (fit.rms > FIT_UNCERTAINTY_PX) return null;
  return { pose: fit.pose, rms: fit.rms, anchors: current };
}

function worstAnchor(lens: Lens, pose: Rigid, anchors: readonly Anchor[]): number {
  const offsets = pairOffset(lens, pose, anchors);
  let worst = FIT_UNCERTAINTY_PX;
  let worstAt = -1;
  for (let index = 0; index < offsets.length; index += 1) {
    const pixels = offsets[index]?.pixels ?? Number.POSITIVE_INFINITY;
    if (pixels > worst) {
      worst = pixels;
      worstAt = index;
    }
  }
  return worstAt;
}

const DEPTH_NEAR_M = 0.05;
const DEPTH_FAR_M = 12;
const DEPTH_CAP_M = 40;
const CHORD_MARGIN_M = 0.015;
const DEPTH_FIT = 1e-12;
const DEPTH_CLUSTER_M = 0.02;
const SEED_MISS_PX = 3;
const ASSIGN_MISS_PX = 30;
export const FIT_UNCERTAINTY_PX = 12;
const AMBIGUOUS_GAP_PX = 2;

type ScoredMatch = {
  readonly rms: number;
  readonly pose: Rigid;
  readonly anchors: readonly Anchor[];
};

export function searchMarkers(lens: Lens, pixels: readonly Pixel[], markers: readonly Marker[]): MarkerSearch {
  if (pixels.length < MIN_ANCHORS || markers.length < MIN_ANCHORS) return { kind: "none" };
  if (!finiteLens(lens) || !pixelsAreFinite(pixels) || !markersAreFinite(markers)) return { kind: "none" };
  const rays: Vec3[] = [];
  for (const pixel of pixels) {
    const ray = pixelRay(lens, pixel);
    if (!ray) return { kind: "none" };
    rays.push(ray);
  }
  const seed = widestTriplet(rays);
  if (!seed) return { kind: "none" };
  const ray0 = rays[seed[0]];
  const ray1 = rays[seed[1]];
  const ray2 = rays[seed[2]];
  if (!ray0 || !ray1 || !ray2) return { kind: "none" };
  const seedRays: readonly [Vec3, Vec3, Vec3] = [ray0, ray1, ray2];
  const band01 = chordRange(ray0, ray1);
  const band02 = chordRange(ray0, ray2);
  const band12 = chordRange(ray1, ray2);
  const distances = markerDistances(markers);
  let best: ScoredMatch | null = null;
  let rival: ScoredMatch | null = null;
  for (let first = 0; first < markers.length; first += 1) {
    for (let second = 0; second < markers.length; second += 1) {
      if (second === first) continue;
      const d01 = distances[first]?.[second];
      if (d01 === undefined || d01 < band01[0] || d01 > band01[1]) continue;
      for (let third = 0; third < markers.length; third += 1) {
        if (third === first || third === second) continue;
        const d02 = distances[first]?.[third];
        const d12 = distances[second]?.[third];
        if (d02 === undefined || d12 === undefined) continue;
        if (d02 < band02[0] || d02 > band02[1] || d12 < band12[0] || d12 > band12[1]) continue;
        const markerA = markers[first];
        const markerB = markers[second];
        const markerC = markers[third];
        if (!markerA || !markerB || !markerC) continue;
        const world: readonly [Vec3, Vec3, Vec3] = [markerA.position, markerB.position, markerC.position];
        for (const depths of solveDepths(seedRays, d01, d02, d12)) {
          const camera: readonly [Vec3, Vec3, Vec3] = [
            scale3(ray0, depths[0]),
            scale3(ray1, depths[1]),
            scale3(ray2, depths[2]),
          ];
          const pose = alignTriplet(world, camera);
          if (!pose) continue;
          const seedPixels = pixelTriple(pixels, seed);
          if (!seedPixels || !seedsLand(lens, pose, world, seedPixels)) continue;
          const anchors = assignRest(lens, pose, pixels, markers, seed, [first, second, third]);
          if (!anchors) continue;
          const rms = assignmentRms(lens, pose, anchors);
          if (rms === null) continue;
          const next = rememberMatch(best, rival, { rms, pose, anchors });
          best = next.best;
          rival = next.rival;
        }
      }
    }
  }
  if (!best) return { kind: "none" };
  if (
    rival &&
    best.anchors.length === rival.anchors.length &&
    best.rms <= FIT_UNCERTAINTY_PX &&
    rival.rms <= FIT_UNCERTAINTY_PX &&
    !sameMarkerIds(best.anchors, rival.anchors) &&
    rival.rms - best.rms < AMBIGUOUS_GAP_PX
  ) {
    return { kind: "ambiguous" };
  }
  return { kind: "matched", anchors: best.anchors, pose: best.pose, rms: best.rms };
}

export function scaledLens(cache: LensCache, frameWidth: number, frameHeight: number): Lens {
  const sx = frameWidth / cache.width;
  const sy = frameHeight / cache.height;
  return {
    fx: cache.fx * sx,
    fy: cache.fy * sy,
    cx: cache.cx * sx,
    cy: cache.cy * sy,
    k1: 0,
    k2: 0,
    p1: 0,
    p2: 0,
    k3: 0,
  };
}

export function rigidBodyName(id: string): string | null {
  const split = id.indexOf(":");
  if (split <= 0) return null;
  const name = id.slice(0, split);
  if (name === "unlabeled") return null;
  return name;
}

export function rigidBodyNames(markers: readonly { readonly id: string }[]): readonly string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const marker of markers) {
    const name = rigidBodyName(marker.id);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

export function parseCloud(value: unknown): readonly Marker[] | null {
  if (!isRecord(value) || value.kind !== "markers" || !Array.isArray(value.points)) return null;
  const markers: Marker[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < value.points.length; index += 1) {
    const point = value.points[index];
    if (!isRecord(point)) return null;
    const id = markerId(point, index);
    const position = vec3(point.position_m);
    if (id === null || !position || seen.has(id)) return null;
    seen.add(id);
    markers.push({ id, position });
  }
  return markers;
}

export function parseExtrinsic(value: unknown): Extrinsic | null {
  if (!isRecord(value) || !Array.isArray(value.rotation) || value.rotation.length !== 4) return null;
  const qx = finite(value.rotation[0]);
  const qy = finite(value.rotation[1]);
  const qz = finite(value.rotation[2]);
  const qw = finite(value.rotation[3]);
  const translation = vec3(value.translation_m);
  const rms = finite(value.rms);
  const width = positiveInt(value.width);
  const height = positiveInt(value.height);
  if (qx === null || qy === null || qz === null || qw === null || !translation || rms === null || rms < 0) return null;
  if (width === null || height === null || typeof value.savedAt !== "string") return null;
  const body = bodyName(value.body);
  if (body === undefined) return null;
  const bodyAt = readBodyAt(value);
  if (bodyAt === undefined || (bodyAt !== null && body === null)) return null;
  const views = readViews(value, body);
  if (views === null) return null;
  const norm = Math.hypot(qx, qy, qz, qw);
  if (norm === 0) return null;
  return {
    pose: {
      rotation: { x: qx / norm, y: qy / norm, z: qz / norm, w: qw / norm },
      translation,
    },
    rms,
    width,
    height,
    savedAt: value.savedAt,
    body,
    bodyAt,
    views,
  };
}

export function serializeExtrinsic(
  pose: Rigid,
  rms: number,
  width: number,
  height: number,
  savedAt: string,
  body: string | null,
  bodyAt: Rigid | null = null,
  views: readonly TuneView[] = [],
): ExtrinsicFile {
  const rotation: ExtrinsicFile["rotation"] = [pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w];
  const translation_m: ExtrinsicFile["translation_m"] = [pose.translation[0], pose.translation[1], pose.translation[2]];
  const file: ExtrinsicFile = { rotation, translation_m, rms, width, height, savedAt };
  if (!body) return file;
  if (!bodyAt) return { ...file, body };
  const body_rotation: ExtrinsicFile["body_rotation"] = [
    bodyAt.rotation.x,
    bodyAt.rotation.y,
    bodyAt.rotation.z,
    bodyAt.rotation.w,
  ];
  const body_translation_m: ExtrinsicFile["body_translation_m"] = [
    bodyAt.translation[0],
    bodyAt.translation[1],
    bodyAt.translation[2],
  ];
  const saved = { ...file, body, body_rotation, body_translation_m };
  if (views.length === 0) return saved;
  return { ...saved, views: writeViews(views) };
}

function bodyName(value: unknown): string | null | undefined {
  if (value === undefined) return null;
  if (typeof value !== "string" || value.length === 0 || value.length > 128) return undefined;
  return value;
}

function readBodyAt(value: Record<string, unknown>): Rigid | null | undefined {
  const hasRotation = value.body_rotation !== undefined;
  const hasTranslation = value.body_translation_m !== undefined;
  if (!hasRotation && !hasTranslation) return null;
  if (!hasRotation || !hasTranslation || !Array.isArray(value.body_rotation) || value.body_rotation.length !== 4) {
    return undefined;
  }
  const qx = finite(value.body_rotation[0]);
  const qy = finite(value.body_rotation[1]);
  const qz = finite(value.body_rotation[2]);
  const qw = finite(value.body_rotation[3]);
  const translation = vec3(value.body_translation_m);
  if (qx === null || qy === null || qz === null || qw === null || !translation) return undefined;
  const norm = Math.hypot(qx, qy, qz, qw);
  if (norm === 0) return undefined;
  return {
    rotation: { x: qx / norm, y: qy / norm, z: qz / norm, w: qw / norm },
    translation,
  };
}

function writeViews(views: readonly TuneView[]): NonNullable<ExtrinsicFile["views"]> {
  return views.map((view) => ({
    body_rotation: [view.bodyAt.rotation.x, view.bodyAt.rotation.y, view.bodyAt.rotation.z, view.bodyAt.rotation.w],
    body_translation_m: [view.bodyAt.translation[0], view.bodyAt.translation[1], view.bodyAt.translation[2]],
    anchors: view.anchors.map((anchor) => ({
      u: anchor.pixel.u,
      v: anchor.pixel.v,
      id: anchor.marker.id,
      position_m: [anchor.marker.position[0], anchor.marker.position[1], anchor.marker.position[2]] as const,
    })),
  }));
}

function readViews(value: Record<string, unknown>, body: string | null): readonly TuneView[] | null {
  if (value.views === undefined) return [];
  if (!Array.isArray(value.views) || value.views.length > MAX_TUNE_VIEWS) return null;
  if (value.views.length === 0) return [];
  if (!body) return null;
  const views: TuneView[] = [];
  for (const item of value.views) {
    const view = readTuneView(item);
    if (!view) return null;
    views.push(view);
  }
  return views;
}

function readTuneView(value: unknown): TuneView | null {
  if (!isRecord(value) || !Array.isArray(value.anchors) || value.anchors.length < MIN_ANCHORS || value.anchors.length > 100) {
    return null;
  }
  const bodyAt = readBodyAt({ body_rotation: value.body_rotation, body_translation_m: value.body_translation_m });
  if (!bodyAt) return null;
  const anchors: Anchor[] = [];
  const seen = new Set<string>();
  for (const item of value.anchors) {
    if (!isRecord(item) || typeof item.id !== "string" || item.id.length < 1 || item.id.length > 128) return null;
    if (seen.has(item.id)) return null;
    seen.add(item.id);
    const u = finite(item.u);
    const v = finite(item.v);
    const position = vec3(item.position_m);
    if (u === null || v === null || !position) return null;
    anchors.push({ pixel: { u, v }, marker: { id: item.id, position } });
  }
  return { bodyAt, anchors };
}

function onSnap(phase: Phase, pixel: Pixel): Phase {
  if (phase.kind !== "collecting") return phase;
  const next = { u: pixel.u, v: pixel.v };
  let nearest = -1;
  let nearestDistance = CIRCLE_PX;
  for (let index = 0; index < phase.pixels.length; index += 1) {
    const existing = phase.pixels[index];
    if (!existing) continue;
    const distance = Math.hypot(existing.u - next.u, existing.v - next.v);
    if (distance <= CIRCLE_PX && (nearest < 0 || distance < nearestDistance)) {
      nearest = index;
      nearestDistance = distance;
    }
  }
  if (nearest >= 0) {
    return { kind: "collecting", pixels: phase.pixels.filter((_, index) => index !== nearest), notice: null };
  }
  return { kind: "collecting", pixels: [...phase.pixels, next], notice: null };
}

function onUndo(phase: Phase): Phase {
  if (phase.kind === "solved") {
    return { kind: "collecting", pixels: phase.pixels.slice(0, -1), notice: null };
  }
  if (phase.pixels.length === 0) return phase;
  return { kind: "collecting", pixels: phase.pixels.slice(0, -1), notice: null };
}

function onSolved(phase: Phase, anchors: readonly Anchor[], pose: Rigid, rms: number): Phase {
  if (phase.kind !== "collecting" || phase.pixels.length < MIN_ANCHORS) return phase;
  return { kind: "solved", pixels: phase.pixels, anchors, pose, rms };
}

function betterMatch(row: ScoredMatch, other: ScoredMatch): boolean {
  if (row.anchors.length !== other.anchors.length) return row.anchors.length > other.anchors.length;
  return row.rms < other.rms;
}

function rememberMatch(
  best: ScoredMatch | null,
  rival: ScoredMatch | null,
  row: ScoredMatch,
): { best: ScoredMatch; rival: ScoredMatch | null } {
  if (!best || betterMatch(row, best)) {
    const nextRival =
      best && best.anchors.length === row.anchors.length && !sameMarkerIds(best.anchors, row.anchors) ? best : null;
    return { best: row, rival: nextRival };
  }
  if (row.anchors.length !== best.anchors.length || sameMarkerIds(row.anchors, best.anchors)) return { best, rival };
  if (!rival || row.rms < rival.rms) return { best, rival: row };
  return { best, rival };
}

function sameMarkerIds(left: readonly Anchor[], right: readonly Anchor[]): boolean {
  const ids = new Set(left.map((anchor) => anchor.marker.id));
  if (ids.size !== new Set(right.map((anchor) => anchor.marker.id)).size) return false;
  for (const anchor of right) {
    if (!ids.has(anchor.marker.id)) return false;
  }
  return true;
}

function pixelRay(lens: Lens, pixel: Pixel): Vec3 | null {
  return unit3([(pixel.u - lens.cx) / lens.fx, (pixel.v - lens.cy) / lens.fy, 1]);
}

function widestTriplet(rays: readonly Vec3[]): readonly [number, number, number] | null {
  let best: readonly [number, number, number] | null = null;
  let score = -1;
  for (let i = 0; i < rays.length; i += 1) {
    const rayI = rays[i];
    if (!rayI) return null;
    for (let j = i + 1; j < rays.length; j += 1) {
      const rayJ = rays[j];
      if (!rayJ) return null;
      const ij = angleBetween(rayI, rayJ);
      for (let k = j + 1; k < rays.length; k += 1) {
        const rayK = rays[k];
        if (!rayK) return null;
        const sum = ij + angleBetween(rayJ, rayK) + angleBetween(rayK, rayI);
        if (sum > score) {
          score = sum;
          best = [i, j, k];
        }
      }
    }
  }
  return best;
}

function chordRange(rayA: Vec3, rayB: Vec3): readonly [number, number] {
  const cosine = Math.min(1, Math.max(-1, dot3(rayA, rayB)));
  const edge = (fixed: number) => {
    const vertex = Math.min(DEPTH_FAR_M, Math.max(DEPTH_NEAR_M, fixed * cosine));
    let min = Number.POSITIVE_INFINITY;
    for (const other of [DEPTH_NEAR_M, DEPTH_FAR_M, vertex]) {
      const value = fixed * fixed + other * other - 2 * fixed * other * cosine;
      if (value < min) min = value;
    }
    return min;
  };
  let max = 0;
  for (const left of [DEPTH_NEAR_M, DEPTH_FAR_M]) {
    for (const right of [DEPTH_NEAR_M, DEPTH_FAR_M]) {
      const value = left * left + right * right - 2 * left * right * cosine;
      if (value > max) max = value;
    }
  }
  const low = Math.sqrt(Math.max(0, Math.min(edge(DEPTH_NEAR_M), edge(DEPTH_FAR_M)))) - CHORD_MARGIN_M;
  const high = Math.sqrt(max) + CHORD_MARGIN_M;
  return [low, high];
}

function solveDepths(
  rays: readonly [Vec3, Vec3, Vec3],
  d01: number,
  d02: number,
  d12: number,
): readonly (readonly [number, number, number])[] {
  const c01 = dot3(rays[0], rays[1]);
  const c02 = dot3(rays[0], rays[2]);
  const c12 = dot3(rays[1], rays[2]);
  const chord = (distance: number, cosine: number) => {
    const sine = Math.sqrt(Math.max(1e-12, (1 - cosine) / 2));
    return distance / (2 * sine);
  };
  const z01 = chord(d01, c01);
  const z02 = chord(d02, c02);
  const z12 = chord(d12, c12);
  const base: readonly [number, number, number] = [(z01 + z02) / 2, (z01 + z12) / 2, (z02 + z12) / 2];
  const seeds: (readonly [number, number, number])[] = [];
  for (const scaleOf of [0.6, 1, 1.6]) {
    seeds.push([base[0] * scaleOf, base[1] * scaleOf, base[2] * scaleOf]);
  }
  seeds.push([base[0] * 0.7, base[1] * 1.3, base[2]]);
  seeds.push([base[0] * 1.4, base[1] * 0.6, base[2] * 1.1]);
  const found: (readonly [number, number, number])[] = [];
  for (const seed of seeds) {
    const solved = newtonDepths(seed, c01, c02, c12, d01, d02, d12);
    if (!solved) continue;
    const clustered = found.some(
      (prev) => Math.abs(prev[0] - solved[0]) + Math.abs(prev[1] - solved[1]) + Math.abs(prev[2] - solved[2]) < DEPTH_CLUSTER_M,
    );
    if (clustered) continue;
    found.push(solved);
  }
  return found;
}

function newtonDepths(
  start: readonly [number, number, number],
  c01: number,
  c02: number,
  c12: number,
  d01: number,
  d02: number,
  d12: number,
): readonly [number, number, number] | null {
  let x = start[0];
  let y = start[1];
  let z = start[2];
  const d01s = d01 * d01;
  const d02s = d02 * d02;
  const d12s = d12 * d12;
  for (let iter = 0; iter < 10; iter += 1) {
    const r0 = x * x + y * y - 2 * x * y * c01 - d01s;
    const r1 = x * x + z * z - 2 * x * z * c02 - d02s;
    const r2 = y * y + z * z - 2 * y * z * c12 - d12s;
    const cost = r0 * r0 + r1 * r1 + r2 * r2;
    if (cost < 1e-16) break;
    const step = solve3(
      [
        [2 * x - 2 * y * c01, 2 * y - 2 * x * c01, 0],
        [2 * x - 2 * z * c02, 0, 2 * z - 2 * x * c02],
        [0, 2 * y - 2 * z * c12, 2 * z - 2 * y * c12],
      ],
      [-r0, -r1, -r2],
    );
    if (!step) return null;
    if (Math.hypot(step[0], step[1], step[2]) < 1e-12) break;
    let scale = 1;
    let improved = false;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const nx = x + step[0] * scale;
      const ny = y + step[1] * scale;
      const nz = z + step[2] * scale;
      if (nx < DEPTH_NEAR_M || ny < DEPTH_NEAR_M || nz < DEPTH_NEAR_M) {
        scale *= 0.5;
        continue;
      }
      const e0 = nx * nx + ny * ny - 2 * nx * ny * c01 - d01s;
      const e1 = nx * nx + nz * nz - 2 * nx * nz * c02 - d02s;
      const e2 = ny * ny + nz * nz - 2 * ny * nz * c12 - d12s;
      if (e0 * e0 + e1 * e1 + e2 * e2 < cost) {
        x = nx;
        y = ny;
        z = nz;
        improved = true;
        break;
      }
      scale *= 0.5;
    }
    if (!improved) break;
  }
  const e0 = x * x + y * y - 2 * x * y * c01 - d01s;
  const e1 = x * x + z * z - 2 * x * z * c02 - d02s;
  const e2 = y * y + z * z - 2 * y * z * c12 - d12s;
  if (e0 * e0 + e1 * e1 + e2 * e2 > DEPTH_FIT) return null;
  if (x < DEPTH_NEAR_M || y < DEPTH_NEAR_M || z < DEPTH_NEAR_M || x > DEPTH_CAP_M || y > DEPTH_CAP_M || z > DEPTH_CAP_M) {
    return null;
  }
  return [x, y, z];
}

function solve3(
  matrix: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ],
  rhs: readonly [number, number, number],
): readonly [number, number, number] | null {
  const rows = [
    [matrix[0][0], matrix[0][1], matrix[0][2], rhs[0]],
    [matrix[1][0], matrix[1][1], matrix[1][2], rhs[1]],
    [matrix[2][0], matrix[2][1], matrix[2][2], rhs[2]],
  ];
  for (let col = 0; col < 3; col += 1) {
    let pivot = col;
    let best = Math.abs(rows[col]?.[col] ?? 0);
    for (let row = col + 1; row < 3; row += 1) {
      const value = Math.abs(rows[row]?.[col] ?? 0);
      if (value > best) {
        best = value;
        pivot = row;
      }
    }
    if (!(best > 1e-14)) return null;
    const current = rows[col];
    const swapped = rows[pivot];
    if (!current || !swapped) return null;
    rows[col] = swapped;
    rows[pivot] = current;
    const diag = swapped[col];
    if (diag === undefined || diag === 0) return null;
    for (let k = col; k < 4; k += 1) {
      const value = swapped[k];
      if (value === undefined) return null;
      swapped[k] = value / diag;
    }
    for (let row = 0; row < 3; row += 1) {
      if (row === col) continue;
      const line = rows[row];
      if (!line) return null;
      const factor = line[col];
      if (factor === undefined) return null;
      for (let k = col; k < 4; k += 1) {
        const left = line[k];
        const fromPivot = swapped[k];
        if (left === undefined || fromPivot === undefined) return null;
        line[k] = left - factor * fromPivot;
      }
    }
  }
  const x = rows[0]?.[3];
  const y = rows[1]?.[3];
  const z = rows[2]?.[3];
  if (x === undefined || y === undefined || z === undefined) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [x, y, z];
}

function alignTriplet(world: readonly [Vec3, Vec3, Vec3], camera: readonly [Vec3, Vec3, Vec3]): Rigid | null {
  const matrix = frameAlign(
    sub3(world[1], world[0]),
    sub3(world[2], world[0]),
    sub3(camera[1], camera[0]),
    sub3(camera[2], camera[0]),
  );
  if (!matrix) return null;
  const rotation = matToQuat(matrix);
  if (!rotation) return null;
  const rotated = applyMatrix(matrix, world[0]);
  if (!rotated) return null;
  const translation: Vec3 = [camera[0][0] - rotated[0], camera[0][1] - rotated[1], camera[0][2] - rotated[2]];
  if (!finiteVec(translation)) return null;
  return { rotation, translation };
}

function frameAlign(w0: Vec3, w1: Vec3, c0: Vec3, c1: Vec3): number[][] | null {
  const wx = unit3(w0);
  const cx = unit3(c0);
  if (!wx || !cx) return null;
  const wy = unit3(cross3(w0, w1));
  const cy = unit3(cross3(c0, c1));
  if (!wy || !cy) return null;
  const wz = cross3(wy, wx);
  const cz = cross3(cy, cx);
  if (!finiteVec(wz) || !finiteVec(cz)) return null;
  const world = [wx, wy, wz];
  const camera = [cx, cy, cz];
  const rotation: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let row = 0; row < 3; row += 1) {
    const line = rotation[row];
    const worldX = world[0];
    const worldY = world[1];
    const worldZ = world[2];
    const cameraX = camera[0];
    const cameraY = camera[1];
    const cameraZ = camera[2];
    if (!line || !worldX || !worldY || !worldZ || !cameraX || !cameraY || !cameraZ) return null;
    for (let col = 0; col < 3; col += 1) {
      const wxCol = worldX[col];
      const wyCol = worldY[col];
      const wzCol = worldZ[col];
      const cxRow = cameraX[row];
      const cyRow = cameraY[row];
      const czRow = cameraZ[row];
      if (
        wxCol === undefined ||
        wyCol === undefined ||
        wzCol === undefined ||
        cxRow === undefined ||
        cyRow === undefined ||
        czRow === undefined
      ) {
        return null;
      }
      const value = cxRow * wxCol + cyRow * wyCol + czRow * wzCol;
      if (!Number.isFinite(value)) return null;
      line[col] = value;
    }
  }
  return rotation;
}

function matToQuat(rotation: readonly (readonly number[])[]): Quaternion | null {
  const r00 = rotation[0]?.[0];
  const r01 = rotation[0]?.[1];
  const r02 = rotation[0]?.[2];
  const r10 = rotation[1]?.[0];
  const r11 = rotation[1]?.[1];
  const r12 = rotation[1]?.[2];
  const r20 = rotation[2]?.[0];
  const r21 = rotation[2]?.[1];
  const r22 = rotation[2]?.[2];
  if (
    r00 === undefined ||
    r01 === undefined ||
    r02 === undefined ||
    r10 === undefined ||
    r11 === undefined ||
    r12 === undefined ||
    r20 === undefined ||
    r21 === undefined ||
    r22 === undefined
  ) {
    return null;
  }
  const trace = r00 + r11 + r22;
  let x: number;
  let y: number;
  let z: number;
  let w: number;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    if (!(s > 0)) return null;
    w = 0.25 * s;
    x = (r21 - r12) / s;
    y = (r02 - r20) / s;
    z = (r10 - r01) / s;
  } else if (r00 > r11 && r00 > r22) {
    const s = Math.sqrt(1 + r00 - r11 - r22) * 2;
    if (!(s > 0)) return null;
    w = (r21 - r12) / s;
    x = 0.25 * s;
    y = (r01 + r10) / s;
    z = (r02 + r20) / s;
  } else if (r11 > r22) {
    const s = Math.sqrt(1 + r11 - r00 - r22) * 2;
    if (!(s > 0)) return null;
    w = (r02 - r20) / s;
    x = (r01 + r10) / s;
    y = 0.25 * s;
    z = (r12 + r21) / s;
  } else {
    const s = Math.sqrt(1 + r22 - r00 - r11) * 2;
    if (!(s > 0)) return null;
    w = (r10 - r01) / s;
    x = (r02 + r20) / s;
    y = (r12 + r21) / s;
    z = 0.25 * s;
  }
  if (![x, y, z, w].every(Number.isFinite)) return null;
  const norm = Math.hypot(x, y, z, w);
  if (!(norm > 0)) return null;
  return { x: x / norm, y: y / norm, z: z / norm, w: w / norm };
}

function seedsLand(
  lens: Lens,
  pose: Rigid,
  world: readonly [Vec3, Vec3, Vec3],
  pixels: readonly [Pixel, Pixel, Pixel],
): boolean {
  for (let index = 0; index < 3; index += 1) {
    const point = world[index];
    const pixel = pixels[index];
    if (!point || !pixel) return false;
    const hit = project(lens, pose, point);
    if (!hit) return false;
    if (Math.hypot(hit.u - pixel.u, hit.v - pixel.v) > SEED_MISS_PX) return false;
  }
  return true;
}

function assignRest(
  lens: Lens,
  pose: Rigid,
  pixels: readonly Pixel[],
  markers: readonly Marker[],
  seed: readonly [number, number, number],
  markerIndex: readonly [number, number, number],
): Anchor[] | null {
  const used = new Set<number>(markerIndex);
  const anchors: Anchor[] = [];
  for (let index = 0; index < pixels.length; index += 1) {
    const pixel = pixels[index];
    if (!pixel) return null;
    const chosen = seedMarker(index, seed, markerIndex) ?? nearestUnused(lens, pose, pixel, markers, used);
    if (chosen === null) continue;
    const marker = markers[chosen];
    if (!marker) return null;
    used.add(chosen);
    anchors.push(placedAnchor(pixel, marker));
  }
  return anchors.length >= MIN_ANCHORS ? anchors : null;
}

function seedMarker(
  index: number,
  seed: readonly [number, number, number],
  markerIndex: readonly [number, number, number],
): number | null {
  if (index === seed[0]) return markerIndex[0];
  if (index === seed[1]) return markerIndex[1];
  if (index === seed[2]) return markerIndex[2];
  return null;
}

function nearestUnused(
  lens: Lens,
  pose: Rigid,
  pixel: Pixel,
  markers: readonly Marker[],
  used: ReadonlySet<number>,
): number | null {
  let nearest: number | null = null;
  let best = ASSIGN_MISS_PX;
  for (let index = 0; index < markers.length; index += 1) {
    if (used.has(index)) continue;
    const marker = markers[index];
    if (!marker) continue;
    const hit = project(lens, pose, marker.position);
    if (!hit) continue;
    const miss = Math.hypot(hit.u - pixel.u, hit.v - pixel.v);
    if (miss <= ASSIGN_MISS_PX && (nearest === null || miss < best)) {
      best = miss;
      nearest = index;
    }
  }
  return nearest;
}

function assignmentRms(lens: Lens, pose: Rigid, anchors: readonly Anchor[]): number | null {
  if (!(anchors.length > 0)) return null;
  let sum = 0;
  for (const anchor of anchors) {
    const hit = project(lens, pose, anchor.marker.position);
    if (!hit) return null;
    const du = hit.u - anchor.pixel.u;
    const dv = hit.v - anchor.pixel.v;
    sum += du * du + dv * dv;
  }
  const rms = Math.sqrt(sum / anchors.length);
  if (!Number.isFinite(rms)) return null;
  return rms;
}

function placedAnchor(pixel: Pixel, marker: Marker): Anchor {
  const position: Vec3 = [marker.position[0], marker.position[1], marker.position[2]];
  return { pixel: { u: pixel.u, v: pixel.v }, marker: { id: marker.id, position } };
}

function pixelTriple(pixels: readonly Pixel[], seed: readonly [number, number, number]): readonly [Pixel, Pixel, Pixel] | null {
  const first = pixels[seed[0]];
  const second = pixels[seed[1]];
  const third = pixels[seed[2]];
  if (!first || !second || !third) return null;
  return [first, second, third];
}

function markerDistances(markers: readonly Marker[]): number[][] {
  const distances: number[][] = [];
  for (const left of markers) {
    const row: number[] = [];
    for (const right of markers) {
      row.push(
        Math.hypot(
          left.position[0] - right.position[0],
          left.position[1] - right.position[1],
          left.position[2] - right.position[2],
        ),
      );
    }
    distances.push(row);
  }
  return distances;
}

function pixelsAreFinite(pixels: readonly Pixel[]): boolean {
  for (const pixel of pixels) {
    if (!Number.isFinite(pixel.u) || !Number.isFinite(pixel.v)) return false;
  }
  return true;
}

function markersAreFinite(markers: readonly Marker[]): boolean {
  for (const marker of markers) {
    if (!finiteVec(marker.position)) return false;
  }
  return true;
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scale3(a: Vec3, factor: number): Vec3 {
  return [a[0] * factor, a[1] * factor, a[2] * factor];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function unit3(value: Vec3): Vec3 | null {
  const length = Math.hypot(value[0], value[1], value[2]);
  if (!(length > 0) || !Number.isFinite(length)) return null;
  return [value[0] / length, value[1] / length, value[2] / length];
}

function angleBetween(a: Vec3, b: Vec3): number {
  return Math.acos(Math.min(1, Math.max(-1, dot3(a, b))));
}

function applyMatrix(matrix: readonly (readonly number[])[], value: Vec3): Vec3 | null {
  const row0 = matrix[0];
  const row1 = matrix[1];
  const row2 = matrix[2];
  if (!row0 || !row1 || !row2) return null;
  const x = (row0[0] ?? Number.NaN) * value[0] + (row0[1] ?? Number.NaN) * value[1] + (row0[2] ?? Number.NaN) * value[2];
  const y = (row1[0] ?? Number.NaN) * value[0] + (row1[1] ?? Number.NaN) * value[1] + (row1[2] ?? Number.NaN) * value[2];
  const z = (row2[0] ?? Number.NaN) * value[0] + (row2[1] ?? Number.NaN) * value[1] + (row2[2] ?? Number.NaN) * value[2];
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [x, y, z];
}

function markerId(point: Record<string, unknown>, index: number): string | null {
  if (!("id" in point) || point.id === undefined) return String(index);
  if (typeof point.id === "string") return point.id;
  return null;
}

function rotate(rotation: Quaternion, point: Vec3): Vec3 {
  const x = point[0];
  const y = point[1];
  const z = point[2];
  const tx = 2 * (rotation.y * z - rotation.z * y);
  const ty = 2 * (rotation.z * x - rotation.x * z);
  const tz = 2 * (rotation.x * y - rotation.y * x);
  return [
    x + rotation.w * tx + (rotation.y * tz - rotation.z * ty),
    y + rotation.w * ty + (rotation.z * tx - rotation.x * tz),
    z + rotation.w * tz + (rotation.x * ty - rotation.y * tx),
  ];
}

function transformPoint(pose: Rigid, point: Vec3): Vec3 {
  const rotated = rotate(pose.rotation, point);
  return [rotated[0] + pose.translation[0], rotated[1] + pose.translation[1], rotated[2] + pose.translation[2]];
}

// T_cw(t) = T_cw(t0) * T_wb(t0) * inverse(T_wb(t))
export function cameraAt(saved: Rigid, bodyThen: Rigid, bodyNow: Rigid): Rigid {
  return composeRigid(composeRigid(saved, bodyThen), invertRigid(bodyNow));
}

// One body-to-lens offset from every stored view. Each marker is moved into that view's body frame.
export function tuneOffset(
  lens: Lens,
  views: readonly TuneView[],
): { pose: Rigid; rms: number; bodyAt: Rigid } | null {
  if (views.length < 1 || views.length > MAX_TUNE_VIEWS || !finiteLens(lens)) return null;
  const pooled: Anchor[] = [];
  for (const view of views) {
    if (!finiteRigid(view.bodyAt) || view.anchors.length < MIN_ANCHORS) return null;
    const intoBody = invertRigid(view.bodyAt);
    for (const anchor of view.anchors) {
      if (!Number.isFinite(anchor.pixel.u) || !Number.isFinite(anchor.pixel.v) || !finiteVec(anchor.marker.position)) {
        return null;
      }
      pooled.push({
        pixel: { u: anchor.pixel.u, v: anchor.pixel.v },
        marker: { id: anchor.marker.id, position: transformPoint(intoBody, anchor.marker.position) },
      });
    }
  }
  const solved = solveCameraPose(lens, pooled);
  const bodyAt = views[0]?.bodyAt;
  if (!solved || !bodyAt) return null;
  return { pose: composeRigid(solved.pose, invertRigid(bodyAt)), rms: solved.rms, bodyAt };
}

function invertRigid(pose: Rigid): Rigid {
  const rotation = { x: -pose.rotation.x, y: -pose.rotation.y, z: -pose.rotation.z, w: pose.rotation.w };
  const translation = rotate(rotation, [-pose.translation[0], -pose.translation[1], -pose.translation[2]]);
  return { rotation, translation };
}

function composeRigid(left: Rigid, right: Rigid): Rigid {
  const rotated = rotate(left.rotation, right.translation);
  return {
    rotation: multiplyQuaternion(left.rotation, right.rotation),
    translation: [rotated[0] + left.translation[0], rotated[1] + left.translation[1], rotated[2] + left.translation[2]],
  };
}

function quaternionFromRodrigues(axisAngle: Vec3): Quaternion {
  const angle = Math.hypot(axisAngle[0], axisAngle[1], axisAngle[2]);
  if (!(angle > 1e-12)) return { x: 0, y: 0, z: 0, w: 1 };
  const half = angle * 0.5;
  const scale = Math.sin(half) / angle;
  return unitQuaternion(axisAngle[0] * scale, axisAngle[1] * scale, axisAngle[2] * scale, Math.cos(half));
}

function unitQuaternion(x: number, y: number, z: number, w: number): Quaternion {
  const norm = Math.hypot(x, y, z, w);
  if (!(norm > 0)) return { x: 0, y: 0, z: 0, w: 1 };
  return { x: x / norm, y: y / norm, z: z / norm, w: w / norm };
}

function poseFromParams(params: Param): Rigid {
  return {
    rotation: quaternionFromRodrigues([params[0], params[1], params[2]]),
    translation: [params[3], params[4], params[5]],
  };
}

function refinePose(lens: Lens, start: Param, anchors: readonly Anchor[]): { pose: Rigid; rms: number } | null {
  let params = start;
  let residual = pixelResiduals(lens, params, anchors);
  if (!residual) return null;
  for (let iteration = 0; iteration < 25; iteration += 1) {
    const matrix = jacobian(lens, params, anchors, residual);
    if (!matrix) break;
    const delta = gaussNewtonStep(matrix, residual);
    const norm = delta === null ? null : stepNorm(delta);
    if (delta === null || norm === null) break;
    if (norm < 1e-8) break;
    const current = squared(residual);
    let scale = 1;
    let improved = false;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const trial = addScaled(params, delta, scale);
      const next = trial === null ? null : pixelResiduals(lens, trial, anchors);
      if (trial !== null && next !== null && squared(next) < current) {
        params = trial;
        residual = next;
        improved = true;
        break;
      }
      scale *= 0.5;
    }
    if (!improved) break;
    if (norm * scale < 1e-8) break;
  }
  const rms = rootMeanSquare(residual);
  if (!Number.isFinite(rms)) return null;
  return { pose: poseFromParams(params), rms };
}

function startingPoses(lens: Lens, anchors: readonly Anchor[]): Param[] {
  const ranked: { cost: number; params: Param }[] = [];
  for (const rotation of rotationSeedList()) {
    const params = poseGuess(lens, anchors, rotation);
    if (!params) continue;
    const residual = pixelResiduals(lens, params, anchors);
    if (!residual) continue;
    const cost = squared(residual);
    const worst = ranked[ranked.length - 1];
    if (ranked.length < 6) {
      ranked.push({ cost, params });
      ranked.sort((left, right) => left.cost - right.cost);
      continue;
    }
    if (!worst || cost >= worst.cost) continue;
    ranked[ranked.length - 1] = { cost, params };
    ranked.sort((left, right) => left.cost - right.cost);
  }
  return ranked.map((item) => item.params);
}

function poseGuess(lens: Lens, anchors: readonly Anchor[], rotation: readonly [number, number, number]): Param | null {
  const rx = rotation[0];
  const ry = rotation[1];
  const rz = rotation[2];
  if (rx === undefined || ry === undefined || rz === undefined) return null;
  const turned = poseFromParams([rx, ry, rz, 0, 0, 0]);
  const count = anchors.length;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  let meanU = 0;
  let meanV = 0;
  const cameraPoints: Vec3[] = [];
  for (const anchor of anchors) {
    const camera = rotate(turned.rotation, anchor.marker.position);
    cameraPoints.push(camera);
    cx += camera[0];
    cy += camera[1];
    cz += camera[2];
    meanU += anchor.pixel.u;
    meanV += anchor.pixel.v;
  }
  cx /= count;
  cy /= count;
  cz /= count;
  meanU /= count;
  meanV /= count;
  let worldSpread = 0;
  let pixelSpread = 0;
  for (let index = 0; index < count; index += 1) {
    const camera = cameraPoints[index];
    const anchor = anchors[index];
    if (!camera || !anchor) return null;
    worldSpread += Math.hypot(camera[0] - cx, camera[1] - cy, camera[2] - cz);
    pixelSpread += Math.hypot(anchor.pixel.u - meanU, anchor.pixel.v - meanV);
  }
  worldSpread /= count;
  pixelSpread /= count;
  const ratio = worldSpread / pixelSpread;
  if (!Number.isFinite(ratio) || !(ratio > 0)) return null;
  let depth = lens.fx * ratio;
  if (!Number.isFinite(depth) || !(depth > 0)) return null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const params = asParam([
      rx,
      ry,
      rz,
      ((meanU - lens.cx) / lens.fx) * depth - cx,
      ((meanV - lens.cy) / lens.fy) * depth - cy,
      depth - cz,
    ]);
    if (params && pixelResiduals(lens, params, anchors)) return params;
    depth *= 2;
  }
  return null;
}

let rotationSeeds: ReadonlyArray<readonly [number, number, number]> | null = null;

function rotationSeedList(): ReadonlyArray<readonly [number, number, number]> {
  if (rotationSeeds) return rotationSeeds;
  const step = Math.PI / 12;
  const count = 24;
  const seeds: Array<[number, number, number]> = [];
  for (let ix = 0; ix < count; ix += 1) {
    const rx = quaternionFromRodrigues([ix * step - Math.PI, 0, 0]);
    for (let iy = 0; iy < count; iy += 1) {
      const ry = quaternionFromRodrigues([0, iy * step - Math.PI, 0]);
      const rxy = multiplyQuaternion(ry, rx);
      for (let iz = 0; iz < count; iz += 1) {
        const rz = quaternionFromRodrigues([0, 0, iz * step - Math.PI]);
        seeds.push(rodriguesFromQuaternion(multiplyQuaternion(rz, rxy)));
      }
    }
  }
  rotationSeeds = seeds;
  return seeds;
}

function multiplyQuaternion(a: Quaternion, b: Quaternion): Quaternion {
  return unitQuaternion(
    a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  );
}

function rodriguesFromQuaternion(rotation: Quaternion): [number, number, number] {
  const w = Math.min(1, Math.max(-1, rotation.w));
  const angle = 2 * Math.acos(w);
  const sine = Math.sqrt(Math.max(0, 1 - w * w));
  if (!(sine > 1e-8) || !(angle > 1e-8)) return [0, 0, 0];
  return [(rotation.x / sine) * angle, (rotation.y / sine) * angle, (rotation.z / sine) * angle];
}

function pixelResiduals(lens: Lens, params: Param, anchors: readonly Anchor[]): number[] | null {
  const pose = poseFromParams(params);
  const residual: number[] = [];
  for (const anchor of anchors) {
    const pixel = project(lens, pose, anchor.marker.position);
    if (!pixel) return null;
    residual.push(pixel.u - anchor.pixel.u, pixel.v - anchor.pixel.v);
  }
  return residual;
}

function jacobian(lens: Lens, params: Param, anchors: readonly Anchor[], residual: readonly number[]): number[][] | null {
  const step = 1e-6;
  const matrix: number[][] = [];
  for (let row = 0; row < residual.length; row += 1) matrix.push([]);
  for (let column = 0; column < 6; column += 1) {
    const upParams = nudge(params, column, step);
    const downParams = nudge(params, column, -step);
    if (!upParams || !downParams) return null;
    const up = pixelResiduals(lens, upParams, anchors);
    const down = pixelResiduals(lens, downParams, anchors);
    if (!up || !down || up.length !== residual.length || down.length !== residual.length) return null;
    for (let row = 0; row < residual.length; row += 1) {
      const high = up[row];
      const low = down[row];
      const line = matrix[row];
      if (high === undefined || low === undefined || !line) return null;
      const slope = (high - low) / (2 * step);
      if (!Number.isFinite(slope)) return null;
      line.push(slope);
    }
  }
  return matrix;
}

function gaussNewtonStep(matrix: readonly (readonly number[])[], residual: readonly number[]): number[] | null {
  const ata: number[][] = [];
  const rhs: number[] = [];
  for (let col = 0; col < 6; col += 1) {
    const row: number[] = [];
    let pull = 0;
    for (let other = 0; other < 6; other += 1) {
      let sum = 0;
      for (let index = 0; index < residual.length; index += 1) {
        const left = matrix[index]?.[col];
        const right = matrix[index]?.[other];
        if (left === undefined || right === undefined) return null;
        sum += left * right;
      }
      row.push(sum);
    }
    for (let index = 0; index < residual.length; index += 1) {
      const slope = matrix[index]?.[col];
      const error = residual[index];
      if (slope === undefined || error === undefined) return null;
      pull += slope * error;
    }
    ata.push(row);
    rhs.push(-pull);
  }
  return solveLinear(ata, rhs);
}

function solveLinear(matrix: readonly (readonly number[])[], rhs: readonly number[]): number[] | null {
  const n = rhs.length;
  const rows: number[][] = [];
  for (let index = 0; index < n; index += 1) {
    const source = matrix[index];
    const right = rhs[index];
    if (!source || right === undefined || !Number.isFinite(right)) return null;
    const row: number[] = [];
    for (let col = 0; col < n; col += 1) {
      const value = source[col];
      if (value === undefined || !Number.isFinite(value)) return null;
      row.push(value);
    }
    row.push(right);
    rows.push(row);
  }
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    let best = Math.abs(rows[col]?.[col] ?? 0);
    for (let rowIndex = col + 1; rowIndex < n; rowIndex += 1) {
      const value = Math.abs(rows[rowIndex]?.[col] ?? 0);
      if (value > best) {
        best = value;
        pivot = rowIndex;
      }
    }
    if (!(best > 1e-12)) return null;
    const current = rows[col];
    const swapped = rows[pivot];
    if (!current || !swapped) return null;
    rows[col] = swapped;
    rows[pivot] = current;
    const diag = swapped[col];
    if (diag === undefined || diag === 0) return null;
    for (let k = col; k <= n; k += 1) {
      const value = swapped[k];
      if (value === undefined) return null;
      swapped[k] = value / diag;
    }
    for (let rowIndex = 0; rowIndex < n; rowIndex += 1) {
      if (rowIndex === col) continue;
      const row = rows[rowIndex];
      if (!row) return null;
      const factor = row[col];
      if (factor === undefined) return null;
      for (let k = col; k <= n; k += 1) {
        const left = row[k];
        const fromPivot = swapped[k];
        if (left === undefined || fromPivot === undefined) return null;
        row[k] = left - factor * fromPivot;
      }
    }
  }
  const delta: number[] = [];
  for (let index = 0; index < n; index += 1) {
    const value = rows[index]?.[n];
    if (value === undefined || !Number.isFinite(value)) return null;
    delta.push(value);
  }
  return delta;
}

function nudge(params: Param, index: number, amount: number): Param | null {
  const next = [params[0], params[1], params[2], params[3], params[4], params[5]];
  const value = next[index];
  if (value === undefined) return null;
  next[index] = value + amount;
  return asParam(next);
}

function addScaled(params: Param, delta: readonly number[], scale: number): Param | null {
  const a = delta[0];
  const b = delta[1];
  const c = delta[2];
  const d = delta[3];
  const e = delta[4];
  const f = delta[5];
  if (a === undefined || b === undefined || c === undefined || d === undefined || e === undefined || f === undefined) {
    return null;
  }
  return asParam([
    params[0] + a * scale,
    params[1] + b * scale,
    params[2] + c * scale,
    params[3] + d * scale,
    params[4] + e * scale,
    params[5] + f * scale,
  ]);
}

function stepNorm(delta: readonly number[]): number | null {
  const a = delta[0];
  const b = delta[1];
  const c = delta[2];
  const d = delta[3];
  const e = delta[4];
  const f = delta[5];
  if (a === undefined || b === undefined || c === undefined || d === undefined || e === undefined || f === undefined) {
    return null;
  }
  if (![a, b, c, d, e, f].every(Number.isFinite)) return null;
  return Math.hypot(a, b, c, d, e, f);
}

function asParam(values: readonly number[]): Param | null {
  const w0 = values[0];
  const w1 = values[1];
  const w2 = values[2];
  const t0 = values[3];
  const t1 = values[4];
  const t2 = values[5];
  if (w0 === undefined || w1 === undefined || w2 === undefined || t0 === undefined || t1 === undefined || t2 === undefined) {
    return null;
  }
  if (![w0, w1, w2, t0, t1, t2].every(Number.isFinite)) return null;
  return [w0, w1, w2, t0, t1, t2];
}

function squared(residual: readonly number[]): number {
  let sum = 0;
  for (const value of residual) sum += value * value;
  return sum;
}

function rootMeanSquare(residual: readonly number[]): number {
  const points = residual.length / 2;
  if (!(points > 0)) return Number.POSITIVE_INFINITY;
  return Math.sqrt(squared(residual) / points);
}

function anchorsAreFinite(anchors: readonly Anchor[]): boolean {
  for (const anchor of anchors) {
    if (!Number.isFinite(anchor.pixel.u) || !Number.isFinite(anchor.pixel.v)) return false;
    if (!finiteVec(anchor.marker.position)) return false;
  }
  return true;
}

function finiteLens(lens: Lens): boolean {
  return [lens.fx, lens.fy, lens.cx, lens.cy, lens.k1, lens.k2, lens.p1, lens.p2, lens.k3].every(Number.isFinite);
}

function finiteRigid(pose: Rigid): boolean {
  return finiteVec(pose.translation) && [pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w].every(Number.isFinite);
}

function finiteVec(value: Vec3): boolean {
  return Number.isFinite(value[0]) && Number.isFinite(value[1]) && Number.isFinite(value[2]);
}

function vec3(value: unknown): Vec3 | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const x = finite(value[0]);
  const y = finite(value[1]);
  const z = finite(value[2]);
  if (x === null || y === null || z === null) return null;
  return [x, y, z];
}

function finite(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function positiveInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) return null;
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNever(value: never): Phase {
  throw new Error(`unexpected event ${JSON.stringify(value)}`);
}
