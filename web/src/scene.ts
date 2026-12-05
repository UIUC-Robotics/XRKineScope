import { project, type Lens, type Pixel, type Rigid, type Vec3 } from "./anchors";

export type SceneFrame = "mocap_world" | "camera";

export type SceneSample =
  | {
      readonly stream: string;
      readonly source: string;
      readonly frame: SceneFrame;
      readonly kind: "point_cloud";
      readonly positions: readonly Vec3[];
    }
  | {
      readonly stream: string;
      readonly source: string;
      readonly frame: SceneFrame;
      readonly kind: "pose";
      readonly position: Vec3;
      readonly rotation: Quat;
    }
  | {
      readonly stream: string;
      readonly source: string;
      readonly frame: SceneFrame;
      readonly kind: "pose_field";
      readonly positions: readonly Vec3[];
      readonly rotations: readonly Quat[];
    };

export type SceneLayers = {
  readonly bodies: boolean;
  readonly external: boolean;
};

export type Triad = {
  readonly name: string;
  readonly origin: Pixel;
  readonly arrows: readonly { readonly name: "x" | "y" | "z"; readonly tip: Pixel }[];
};

export type SentDraw = {
  readonly dots: readonly Pixel[];
  readonly lines: readonly (readonly Pixel[])[];
  readonly triads: readonly Triad[];
};

type Quat = readonly [number, number, number, number];

const POSE_AXIS_M = 0.3;
const ROD_AXIS_M = 0.08;
// shortcut: 32 streams and 2000 points, raise both if one sender needs more
const MAX_STREAMS = 32;
const MAX_POINTS = 2000;

const CAMERA_FRAME: Rigid = { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0, 0, 0] };

const AXES = [
  ["x", [1, 0, 0]],
  ["y", [0, 1, 0]],
  ["z", [0, 0, 1]],
] as const;

export function rememberSample(samples: Map<string, SceneSample>, value: unknown): boolean {
  const sample = parseSample(value);
  if (!sample) return false;
  if (!samples.has(sample.stream) && samples.size >= MAX_STREAMS) return false;
  samples.set(sample.stream, sample);
  return true;
}

export function sceneMessage(samples: ReadonlyMap<string, SceneSample>): string {
  return JSON.stringify({ kind: "scene", samples: [...samples.values()].map(wireSample) });
}

export function parseSceneMessage(value: unknown): readonly SceneSample[] | null {
  if (!isRecord(value) || value.kind !== "scene" || !Array.isArray(value.samples)) return null;
  const samples: SceneSample[] = [];
  for (const item of value.samples) {
    const sample = parseSample(item);
    if (!sample) return null;
    samples.push(sample);
  }
  return samples;
}

export function projectSent(
  lens: Lens,
  cameraPose: Rigid,
  samples: readonly SceneSample[],
  layers: SceneLayers,
): SentDraw {
  const dots: Pixel[] = [];
  const lines: Pixel[][] = [];
  const triads: Triad[] = [];
  for (const sample of samples) {
    if (!visible(sample, layers)) continue;
    const pose = sample.frame === "camera" ? CAMERA_FRAME : cameraPose;
    if (sample.kind === "point_cloud") {
      for (const position of sample.positions) {
        const pixel = project(lens, pose, position);
        if (pixel) dots.push(pixel);
      }
      continue;
    }
    if (sample.kind === "pose") {
      const triad = projectTriad(lens, pose, label(sample.stream), sample.position, sample.rotation, POSE_AXIS_M);
      if (triad) triads.push(triad);
      continue;
    }
    const line: Pixel[] = [];
    for (let index = 0; index < sample.positions.length; index += 1) {
      const position = sample.positions[index];
      const rotation = sample.rotations[index];
      if (!position || !rotation) continue;
      const pixel = project(lens, pose, position);
      if (pixel) line.push(pixel);
      const triad = projectTriad(lens, pose, "", position, rotation, ROD_AXIS_M);
      if (triad) triads.push(triad);
    }
    if (line.length >= 2) lines.push(line);
  }
  return { dots, lines, triads };
}

function visible(sample: SceneSample, layers: SceneLayers): boolean {
  if (sample.kind === "pose" && (sample.source === "vrpn" || sample.stream.startsWith("vrpn/"))) return layers.bodies;
  return layers.external;
}

function label(stream: string): string {
  return stream.startsWith("vrpn/") ? stream.slice(5) : stream;
}

function projectTriad(
  lens: Lens,
  pose: Rigid,
  name: string,
  position: Vec3,
  rotation: Quat,
  length: number,
): Triad | null {
  const origin = project(lens, pose, position);
  if (!origin) return null;
  const arrows: { name: "x" | "y" | "z"; tip: Pixel }[] = [];
  for (const [axisName, axis] of AXES) {
    const turned = rotate(rotation, [axis[0] * length, axis[1] * length, axis[2] * length]);
    const tip = project(lens, pose, [position[0] + turned[0], position[1] + turned[1], position[2] + turned[2]]);
    if (tip) arrows.push({ name: axisName, tip });
  }
  if (arrows.length === 0) return null;
  return { name, origin, arrows };
}

function rotate(rotation: Quat, point: Vec3): Vec3 {
  const x = point[0];
  const y = point[1];
  const z = point[2];
  const tx = 2 * (rotation[1] * z - rotation[2] * y);
  const ty = 2 * (rotation[2] * x - rotation[0] * z);
  const tz = 2 * (rotation[0] * y - rotation[1] * x);
  return [
    x + rotation[3] * tx + (rotation[1] * tz - rotation[2] * ty),
    y + rotation[3] * ty + (rotation[2] * tx - rotation[0] * tz),
    z + rotation[3] * tz + (rotation[0] * ty - rotation[1] * tx),
  ];
}

export function parseSample(value: unknown): SceneSample | null {
  if (!isRecord(value)) return null;
  if (value.version !== undefined && value.version !== 1) return null;
  const stream = text(value.stream, 128);
  const frame = value.frame === "mocap_world" || value.frame === "camera" ? value.frame : null;
  const source = value.source === undefined ? "" : text(value.source, 128);
  if (!stream || !frame || source === null || !isRecord(value.data)) return null;
  if (value.kind === "point_cloud") {
    const positions = vecList(value.data.positions_m, 1);
    if (!positions) return null;
    return { stream, source, frame, kind: "point_cloud", positions };
  }
  if (value.kind === "pose") {
    const position = vec3(value.data.position_m);
    const rotation = quat(value.data.quaternion_xyzw);
    if (!position || !rotation) return null;
    return { stream, source, frame, kind: "pose", position, rotation };
  }
  if (value.kind === "pose_field") {
    const positions = vecList(value.data.positions_m, 1);
    const rotations = quatList(value.data.quaternions_xyzw);
    if (!positions || !rotations || positions.length !== rotations.length) return null;
    if (!increasing(value.data.s_m, positions.length)) return null;
    return { stream, source, frame, kind: "pose_field", positions, rotations };
  }
  return null;
}

function wireSample(sample: SceneSample): unknown {
  const head = { version: 1, source: sample.source, stream: sample.stream, kind: sample.kind, frame: sample.frame };
  if (sample.kind === "point_cloud") return { ...head, data: { positions_m: sample.positions } };
  if (sample.kind === "pose") return { ...head, data: { position_m: sample.position, quaternion_xyzw: sample.rotation } };
  return { ...head, data: { positions_m: sample.positions, quaternions_xyzw: sample.rotations } };
}

function increasing(value: unknown, count: number): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length !== count) return false;
  let previous = Number.NEGATIVE_INFINITY;
  for (const item of value) {
    if (typeof item !== "number" || !Number.isFinite(item) || !(item > previous)) return false;
    previous = item;
  }
  return true;
}

function vecList(value: unknown, minimum: number): Vec3[] | null {
  if (!Array.isArray(value) || value.length < minimum || value.length > MAX_POINTS) return null;
  const points: Vec3[] = [];
  for (const item of value) {
    const point = vec3(item);
    if (!point) return null;
    points.push(point);
  }
  return points;
}

function quatList(value: unknown): Quat[] | null {
  if (!Array.isArray(value) || value.length > MAX_POINTS) return null;
  const quaternions: Quat[] = [];
  for (const item of value) {
    const rotation = quat(item);
    if (!rotation) return null;
    quaternions.push(rotation);
  }
  return quaternions;
}

function vec3(value: unknown): Vec3 | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const x = finite(value[0]);
  const y = finite(value[1]);
  const z = finite(value[2]);
  if (x === null || y === null || z === null) return null;
  return [x, y, z];
}

function quat(value: unknown): Quat | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const x = finite(value[0]);
  const y = finite(value[1]);
  const z = finite(value[2]);
  const w = finite(value[3]);
  if (x === null || y === null || z === null || w === null) return null;
  const norm = Math.hypot(x, y, z, w);
  if (!(norm > 1e-8)) return null;
  return [x / norm, y / norm, z / norm, w / norm];
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > max) return null;
  return value;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
