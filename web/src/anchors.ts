export const MIN_ANCHORS = 5;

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
  | { readonly kind: "collecting"; readonly anchors: readonly Anchor[]; readonly pending: Pixel | null; readonly notice: string | null }
  | { readonly kind: "solved"; readonly anchors: readonly Anchor[]; readonly pose: Rigid; readonly rms: number };

export type AnchorEvent =
  | { readonly type: "snap"; readonly pixel: Pixel }
  | { readonly type: "pick"; readonly marker: Marker }
  | { readonly type: "undo" }
  | { readonly type: "reset" }
  | { readonly type: "solved"; readonly pose: Rigid; readonly rms: number };

export type RgbaImage = {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
};

export type Extrinsic = {
  readonly pose: Rigid;
  readonly rms: number;
  readonly width: number;
  readonly height: number;
  readonly savedAt: string;
  readonly body: string | null;
  readonly bodyAt: Rigid | null;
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
  anchors: [],
  pending: null,
  notice: null,
};

export function reduceAnchors(phase: Phase, event: AnchorEvent): Phase {
  switch (event.type) {
    case "snap":
      return onSnap(phase, event.pixel);
    case "pick":
      return onPick(phase, event.marker);
    case "undo":
      return onUndo(phase);
    case "reset":
      return initialPhase;
    case "solved":
      return onSolved(phase, event.pose, event.rms);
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

export function originAxes(
  lens: Lens,
  pose: Rigid,
  place: (lens: Lens, pose: Rigid, world: Vec3) => Pixel | null = project,
): { readonly origin: Pixel; readonly arrows: readonly { readonly name: "x" | "y" | "z"; readonly tip: Pixel }[] } | null {
  const origin = place(lens, pose, [0, 0, 0]);
  if (!origin) return null;
  const tips = [
    ["x", [ORIGIN_AXIS_M, 0, 0]],
    ["y", [0, ORIGIN_AXIS_M, 0]],
    ["z", [0, 0, ORIGIN_AXIS_M]],
  ] as const;
  const arrows: { name: "x" | "y" | "z"; tip: Pixel }[] = [];
  for (const [name, world] of tips) {
    const tip = place(lens, pose, world);
    if (tip) arrows.push({ name, tip });
  }
  return { origin, arrows };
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
  return { ...file, body, body_rotation, body_translation_m };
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

function onSnap(phase: Phase, pixel: Pixel): Phase {
  if (phase.kind !== "collecting") return phase;
  return { ...phase, pending: { u: pixel.u, v: pixel.v }, notice: null };
}

function onPick(phase: Phase, marker: Marker): Phase {
  if (phase.kind !== "collecting") return phase;
  if (phase.pending === null) return { ...phase, notice: "Click the marker in the picture first." };
  if (phase.anchors.some((anchor) => anchor.marker.id === marker.id)) {
    return { ...phase, notice: "That marker is already paired." };
  }
  const position: Vec3 = [marker.position[0], marker.position[1], marker.position[2]];
  return {
    kind: "collecting",
    anchors: [...phase.anchors, { pixel: { u: phase.pending.u, v: phase.pending.v }, marker: { id: marker.id, position } }],
    pending: null,
    notice: null,
  };
}

function onUndo(phase: Phase): Phase {
  if (phase.kind === "solved") {
    return { kind: "collecting", anchors: phase.anchors.slice(0, -1), pending: null, notice: null };
  }
  if (phase.pending !== null) return { ...phase, pending: null, notice: null };
  if (phase.anchors.length === 0) return phase;
  return { ...phase, anchors: phase.anchors.slice(0, -1), notice: null };
}

function onSolved(phase: Phase, pose: Rigid, rms: number): Phase {
  if (phase.kind !== "collecting" || phase.anchors.length < MIN_ANCHORS || phase.pending !== null) return phase;
  return { kind: "solved", anchors: phase.anchors, pose, rms };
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
