import { project, type Lens, type Pixel, type Rigid, type Vec3 } from "./anchors";
import { FIN_M } from "./control";

export type Place = (lens: Lens, pose: Rigid, world: Vec3) => Pixel | null;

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
      readonly kind: "posture";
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

export type Fin = {
  readonly name: "x" | "y" | "z";
  readonly ribbon: readonly Pixel[];
  readonly ribs: readonly { readonly origin: Pixel; readonly tip: Pixel }[];
};

export type SentDraw = {
  readonly dots: readonly Pixel[];
  readonly lines: readonly (readonly Pixel[])[];
  readonly triads: readonly Triad[];
  readonly fins: readonly Fin[];
  readonly stations: readonly Pixel[];
};

type Quat = readonly [number, number, number, number];

const POSE_AXIS_M = 0.05;
const RIB_STRIDE = 6;
// shortcut: 32 streams and 2000 points, raise both if one sender needs more
const MAX_STREAMS = 32;
const MAX_POINTS = 2000;

const CAMERA_FRAME: Rigid = { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0, 0, 0] };

const AXES = [
  ["x", [1, 0, 0]],
  ["y", [0, 1, 0]],
  ["z", [0, 0, 1]],
] as const;

// A pose stream named like the rigid body carries its origin and its quaternion. `vrpn/<name>` wins over a bare name.
export function poseForBody(samples: readonly SceneSample[], name: string): Rigid | null {
  return bodyPoses(samples).find((body) => body.name === name)?.pose ?? null;
}

export function bodyPoses(
  samples: readonly SceneSample[],
): readonly { readonly name: string; readonly pose: Rigid; readonly vrpn: boolean }[] {
  const bodies: { name: string; pose: Rigid; vrpn: boolean }[] = [];
  for (const sample of samples) {
    if (sample.kind !== "pose" || sample.frame === "camera") continue;
    const vrpn = sample.stream.startsWith("vrpn/");
    const name = vrpn ? sample.stream.slice(5) : sample.stream;
    if (!name || name.includes("/")) continue;
    const pose: Rigid = {
      rotation: { x: sample.rotation[0], y: sample.rotation[1], z: sample.rotation[2], w: sample.rotation[3] },
      translation: [sample.position[0], sample.position[1], sample.position[2]],
    };
    const index = bodies.findIndex((body) => body.name === name);
    if (index < 0) {
      bodies.push({ name, pose, vrpn });
      continue;
    }
    if (vrpn && !bodies[index]?.vrpn) bodies[index] = { name, pose, vrpn };
  }
  return bodies;
}

export function rememberSample(samples: Map<string, SceneSample>, value: unknown): boolean {
  const sample = parseSample(value);
  if (!sample) return false;
  if (!samples.has(sample.stream) && samples.size >= MAX_STREAMS) return false;
  samples.set(sample.stream, sample);
  return true;
}

export function forgetStream(value: unknown): string | null {
  if (!isRecord(value) || value.forget !== true) return null;
  return text(value.stream, 128);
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
  place: Place = project,
  axisM = POSE_AXIS_M,
  finM = FIN_M,
): SentDraw {
  const dots: Pixel[] = [];
  const lines: Pixel[][] = [];
  const triads: Triad[] = [];
  const fins: Fin[] = [];
  const stations: Pixel[] = [];
  for (const sample of samples) {
    if (!visible(sample, layers)) continue;
    const pose = sample.frame === "camera" ? CAMERA_FRAME : cameraPose;
    if (sample.kind === "point_cloud") {
      for (const position of sample.positions) {
        const pixel = place(lens, pose, position);
        if (pixel) dots.push(pixel);
      }
      continue;
    }
    if (sample.kind === "pose") {
      const triad = projectTriad(lens, pose, label(sample.stream), sample.position, sample.rotation, axisM, place);
      if (triad) triads.push(triad);
      continue;
    }
    const posture = projectPosture(lens, pose, sample.positions, sample.rotations, place, finM);
    lines.push(...posture.lines);
    fins.push(...posture.fins);
    stations.push(...posture.stations);
  }
  return { dots, lines, triads, fins, stations };
}

function visible(sample: SceneSample, layers: SceneLayers): boolean {
  if (sample.kind === "pose" && (sample.source === "vrpn" || sample.stream.startsWith("vrpn/"))) return layers.bodies;
  return layers.external;
}

function label(stream: string): string {
  return stream.startsWith("vrpn/") ? stream.slice(5) : stream;
}

function projectPosture(
  lens: Lens,
  pose: Rigid,
  positions: readonly Vec3[],
  rotations: readonly Quat[],
  place: Place,
  finM: number,
): { lines: Pixel[][]; fins: Fin[]; stations: Pixel[] } {
  const lines: Pixel[][] = [];
  const fins: Fin[] = [];
  const stations: Pixel[] = [];
  let run: { center: Pixel; tips: readonly [Pixel, Pixel, Pixel] }[] = [];
  const flush = () => {
    if (run.length === 0) return;
    stations.push(...run.map((station) => station.center));
    if (run.length >= 2) lines.push(run.map((station) => station.center));
    for (let axis = 0; axis < AXES.length; axis += 1) {
      const name = AXES[axis]?.[0];
      if (!name) continue;
      const tips = run.map((station) => station.tips[axis]).filter((tip): tip is Pixel => tip !== undefined);
      const ribbon = [...run.map((station) => station.center), ...tips.reverse()];
      const ribs: { origin: Pixel; tip: Pixel }[] = [];
      for (let index = 0; index < run.length; index += RIB_STRIDE) {
        const station = run[index];
        const tip = station?.tips[axis];
        if (station && tip) ribs.push({ origin: station.center, tip });
      }
      const last = run[run.length - 1];
      const lastTip = last?.tips[axis];
      if (last && lastTip && (run.length - 1) % RIB_STRIDE !== 0) ribs.push({ origin: last.center, tip: lastTip });
      fins.push({ name, ribbon, ribs });
    }
    run = [];
  };
  for (let index = 0; index < positions.length; index += 1) {
    const position = positions[index];
    const rotation = rotations[index];
    const station = position && rotation ? projectStation(lens, pose, position, rotation, place, finM) : null;
    if (!station) {
      flush();
      continue;
    }
    run.push(station);
  }
  flush();
  return { lines, fins, stations };
}

function projectStation(
  lens: Lens,
  pose: Rigid,
  position: Vec3,
  rotation: Quat,
  place: Place,
  finM: number,
): { center: Pixel; tips: readonly [Pixel, Pixel, Pixel] } | null {
  const center = place(lens, pose, position);
  if (!center) return null;
  const tips: Pixel[] = [];
  for (const [, axis] of AXES) {
    const turned = rotate(rotation, [axis[0] * finM, axis[1] * finM, axis[2] * finM]);
    const tip = place(lens, pose, [position[0] + turned[0], position[1] + turned[1], position[2] + turned[2]]);
    if (!tip) return null;
    tips.push(tip);
  }
  const x = tips[0];
  const y = tips[1];
  const z = tips[2];
  if (!x || !y || !z) return null;
  return { center, tips: [x, y, z] };
}

function projectTriad(
  lens: Lens,
  pose: Rigid,
  name: string,
  position: Vec3,
  rotation: Quat,
  length: number,
  place: Place,
): Triad | null {
  const origin = place(lens, pose, position);
  if (!origin) return null;
  const arrows: { name: "x" | "y" | "z"; tip: Pixel }[] = [];
  for (const [axisName, axis] of AXES) {
    const turned = rotate(rotation, [axis[0] * length, axis[1] * length, axis[2] * length]);
    const tip = place(lens, pose, [position[0] + turned[0], position[1] + turned[1], position[2] + turned[2]]);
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
  if (value.kind === "posture") {
    const positions = vecList(value.data.positions_m, 1);
    const rotations = quatList(value.data.quaternions_xyzw);
    if (!positions || !rotations || positions.length !== rotations.length) return null;
    if (!increasing(value.data.s_m, positions.length)) return null;
    return { stream, source, frame, kind: "posture", positions, rotations };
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

// Camera-frame debug glance. Axis and fin length match so the triad and posture read at one scale.
export const DEBUG_POSE_AXIS_M = 0.05;
export const DEBUG_CAPTION = "Fixture, static to screen";

const DEBUG_BODY1: Vec3 = [-0.14, 0.02, 0.65];
const DEBUG_BODY2: Vec3 = [0.16, -0.04, 0.8];
const DEBUG_BODY1_Q = axisAngle(0.55, 0.75, 0.35, 32);
const DEBUG_BODY2_Q = axisAngle(-0.25, 0.45, 0.85, 48);
const DEBUG_POINTS: readonly Vec3[] = [
  [-0.12, -0.08, 0.7],
  [0.12, -0.08, 0.7],
  [0, 0.1, 0.75],
  [-0.04, 0.02, 0.9],
];

export type DebugCallout = {
  readonly text: string;
  readonly tip: Vec3;
  readonly label: Vec3;
};

export function debugFigures(): readonly SceneSample[] {
  const stations = 9;
  const positions: Vec3[] = [];
  const rotations: Quat[] = [];
  for (let index = 0; index < stations; index += 1) {
    if (index === 0) {
      positions.push(DEBUG_BODY1);
      rotations.push(DEBUG_BODY1_Q);
      continue;
    }
    if (index === stations - 1) {
      positions.push(DEBUG_BODY2);
      rotations.push(DEBUG_BODY2_Q);
      continue;
    }
    const along = index / (stations - 1);
    const bow = 0.04 * Math.sin(along * Math.PI);
    positions.push([
      DEBUG_BODY1[0] + (DEBUG_BODY2[0] - DEBUG_BODY1[0]) * along,
      DEBUG_BODY1[1] + (DEBUG_BODY2[1] - DEBUG_BODY1[1]) * along + bow,
      DEBUG_BODY1[2] + (DEBUG_BODY2[2] - DEBUG_BODY1[2]) * along,
    ]);
    rotations.push(slerpQuat(DEBUG_BODY1_Q, DEBUG_BODY2_Q, along));
  }
  return [
    {
      stream: "debug/points",
      source: "debug",
      frame: "camera",
      kind: "point_cloud",
      positions: DEBUG_POINTS,
    },
    {
      stream: "vrpn/DebugA",
      source: "vrpn",
      frame: "camera",
      kind: "pose",
      position: DEBUG_BODY1,
      // Mild yaw/pitch/roll so the triad is clearly oriented, not axis-aligned.
      rotation: DEBUG_BODY1_Q,
    },
    {
      stream: "vrpn/DebugB",
      source: "vrpn",
      frame: "camera",
      kind: "pose",
      position: DEBUG_BODY2,
      rotation: DEBUG_BODY2_Q,
    },
    {
      stream: "debug/rod",
      source: "debug",
      frame: "camera",
      kind: "posture",
      positions,
      rotations,
    },
  ];
}

// Screen labels for the static debug glance. `tip` is the feature; `label` is where the text sits.
export function debugCallouts(): readonly DebugCallout[] {
  const mid: Vec3 = [
    (DEBUG_BODY1[0] + DEBUG_BODY2[0]) / 2,
    (DEBUG_BODY1[1] + DEBUG_BODY2[1]) / 2 + 0.06,
    (DEBUG_BODY1[2] + DEBUG_BODY2[2]) / 2,
  ];
  return [
    { text: "rigidbody 1", tip: DEBUG_BODY1, label: [DEBUG_BODY1[0] - 0.08, DEBUG_BODY1[1] - 0.06, DEBUG_BODY1[2]] },
    { text: "rigidbody 2", tip: DEBUG_BODY2, label: [DEBUG_BODY2[0] + 0.06, DEBUG_BODY2[1] - 0.06, DEBUG_BODY2[2]] },
    { text: "p1", tip: DEBUG_POINTS[0]!, label: [DEBUG_POINTS[0]![0] - 0.04, DEBUG_POINTS[0]![1] - 0.05, DEBUG_POINTS[0]![2]] },
    { text: "p2", tip: DEBUG_POINTS[1]!, label: [DEBUG_POINTS[1]![0] + 0.03, DEBUG_POINTS[1]![1] - 0.05, DEBUG_POINTS[1]![2]] },
    { text: "p3", tip: DEBUG_POINTS[2]!, label: [DEBUG_POINTS[2]![0] + 0.03, DEBUG_POINTS[2]![1] + 0.02, DEBUG_POINTS[2]![2]] },
    { text: "p4", tip: DEBUG_POINTS[3]!, label: [DEBUG_POINTS[3]![0] - 0.05, DEBUG_POINTS[3]![1] + 0.02, DEBUG_POINTS[3]![2]] },
    { text: "posture", tip: mid, label: [mid[0], mid[1] - 0.05, mid[2]] },
  ];
}

function slerpQuat(left: Quat, right: Quat, t: number): Quat {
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

function axisAngle(x: number, y: number, z: number, degrees: number): Quat {
  const length = Math.hypot(x, y, z);
  const half = ((degrees * Math.PI) / 180) / 2;
  const scale = length > 0 ? Math.sin(half) / length : 0;
  return [x * scale, y * scale, z * scale, Math.cos(half)];
}

// World-frame fixtures for the calibration glance. The pose triad is drawn at FIXTURE_AXIS_M.
export const FIXTURE_AXIS_M = 0.1;

export function fixtureFigures(): readonly SceneSample[] {
  const stations = 9;
  const positions: Vec3[] = [];
  const rotations: Quat[] = [];
  for (let index = 0; index < stations; index += 1) {
    const along = index / (stations - 1);
    const roll = (along * Math.PI) / 4;
    positions.push([0.82 + 0.36 * along, 1 + 0.03 * Math.sin(along * Math.PI), 1]);
    rotations.push([Math.sin(roll), 0, 0, Math.cos(roll)]);
  }
  return [
    {
      stream: "debug/body",
      source: "debug",
      frame: "mocap_world",
      kind: "pose",
      position: [1, 1, 1],
      rotation: [0, 0, 0, 1],
    },
    {
      stream: "debug/rod",
      source: "debug",
      frame: "mocap_world",
      kind: "posture",
      positions,
      rotations,
    },
  ];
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
