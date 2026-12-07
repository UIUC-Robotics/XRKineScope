import { rigidBodyName, type Marker } from "./anchors";
import type { SceneSample } from "./scene";

export type XrPose = {
  readonly position: readonly [number, number, number];
  readonly rotation: readonly [number, number, number, number];
};

export type ArenaLayers = {
  readonly origin: boolean;
  readonly bodies: boolean;
  readonly axes: boolean;
  readonly markers: boolean;
  readonly sent: boolean;
};

export type ArenaSegment = {
  readonly kind: "points" | "lines";
  readonly color: readonly [number, number, number, number];
  readonly positions: readonly number[];
};

type Vec3 = readonly [number, number, number];
type Quat = readonly [number, number, number, number];
type Rgba = readonly [number, number, number, number];

const ORIGIN_AXIS_M = 0.3;
const BODY_AXIS_M = 0.05;
const ROD_AXIS_M = 0.08;
const ROD_REF_M = 0.3;

const WHITE: Rgba = [1, 1, 1, 1];
const SENT_CLOUD: Rgba = [0.949, 0.89, 0.541, 1];
const ROD_LINE: Rgba = [244 / 255, 244 / 255, 246 / 255, 1];

const AXIS_COLOR = {
  x: [1, 0.353, 0.353, 1],
  y: [0.239, 0.863, 0.518, 1],
  z: [0.416, 0.718, 1, 1],
} as const satisfies Record<"x" | "y" | "z", Rgba>;

const BODY_HEX = ["#6ab7ff", "#3ddc84", "#ff5a5a", "#d28bff", "#f2e38a", "#7ee0d6"] as const;

const UNIT_AXES = [
  ["x", [1, 0, 0]],
  ["y", [0, 1, 0]],
  ["z", [0, 0, 1]],
] as const;

export function stageFromWorld(viewer: XrPose, body: XrPose): XrPose {
  return compose(viewer, inverse(body));
}

export function applyPose(pose: XrPose, world: readonly [number, number, number]): readonly [number, number, number] {
  const turned = rotate(pose.rotation, world);
  return [turned[0] + pose.position[0], turned[1] + pose.position[1], turned[2] + pose.position[2]];
}

export function arenaSegments(
  markers: readonly Marker[],
  samples: readonly SceneSample[],
  layers: ArenaLayers,
  axisM = BODY_AXIS_M,
): readonly ArenaSegment[] {
  const finM = (axisM * ROD_AXIS_M) / ROD_REF_M;
  const segments: ArenaSegment[] = [];
  if (layers.origin) segments.push(...triad([0, 0, 0], [0, 0, 0, 1], ORIGIN_AXIS_M));
  if (layers.markers) {
    const positions: number[] = [];
    for (const marker of markers) {
      if (rigidBodyName(marker.id) !== null) continue;
      positions.push(marker.position[0], marker.position[1], marker.position[2]);
    }
    pushPoints(segments, WHITE, positions);
  }
  if (layers.bodies) {
    const groups = new Map<string, number[]>();
    for (const marker of markers) {
      const name = rigidBodyName(marker.id);
      if (!name) continue;
      const positions = groups.get(name);
      const point = marker.position;
      if (positions) positions.push(point[0], point[1], point[2]);
      else groups.set(name, [point[0], point[1], point[2]]);
    }
    let index = 0;
    for (const positions of groups.values()) {
      segments.push({ kind: "points", color: bodyColor(index), positions });
      index += 1;
    }
  }
  if (layers.axes) {
    for (const sample of samples) {
      if (sample.kind !== "pose" || !vrpnPose(sample)) continue;
      segments.push(...triad(sample.position, sample.rotation, axisM));
    }
  }
  if (layers.sent) {
    for (const sample of samples) {
      if (sample.frame !== "mocap_world" || vrpnPose(sample)) continue;
      if (sample.kind === "point_cloud") {
        pushPoints(segments, SENT_CLOUD, flatPositions(sample.positions));
        continue;
      }
      if (sample.kind === "pose") {
        segments.push(...triad(sample.position, sample.rotation, axisM));
        continue;
      }
      const line = spans(sample.positions);
      if (line.length >= 6) segments.push({ kind: "lines", color: ROD_LINE, positions: line });
      for (let index = 0; index < sample.positions.length; index += 1) {
        const position = sample.positions[index];
        const rotation = sample.rotations[index];
        if (!position || !rotation) continue;
        segments.push(...triad(position, rotation, finM));
      }
    }
  }
  return segments;
}

function compose(left: XrPose, right: XrPose): XrPose {
  const turned = rotate(left.rotation, right.position);
  return {
    rotation: multiply(left.rotation, right.rotation),
    position: [turned[0] + left.position[0], turned[1] + left.position[1], turned[2] + left.position[2]],
  };
}

function inverse(pose: XrPose): XrPose {
  const rotation = conjugate(pose.rotation);
  return {
    rotation,
    position: rotate(rotation, [-pose.position[0], -pose.position[1], -pose.position[2]]),
  };
}

function conjugate(rotation: Quat): Quat {
  return [-rotation[0], -rotation[1], -rotation[2], rotation[3]];
}

function multiply(left: Quat, right: Quat): Quat {
  const x1 = left[0];
  const y1 = left[1];
  const z1 = left[2];
  const w1 = left[3];
  const x2 = right[0];
  const y2 = right[1];
  const z2 = right[2];
  const w2 = right[3];
  return [
    w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2,
    w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2,
    w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2,
    w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2,
  ];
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

function triad(origin: Vec3, rotation: Quat, length: number): ArenaSegment[] {
  const segments: ArenaSegment[] = [];
  for (const [name, axis] of UNIT_AXES) {
    const tip = rotate(rotation, [axis[0] * length, axis[1] * length, axis[2] * length]);
    segments.push({
      kind: "lines",
      color: AXIS_COLOR[name],
      positions: [origin[0], origin[1], origin[2], origin[0] + tip[0], origin[1] + tip[1], origin[2] + tip[2]],
    });
  }
  return segments;
}

function pushPoints(segments: ArenaSegment[], color: Rgba, positions: number[]): void {
  if (positions.length === 0) return;
  segments.push({ kind: "points", color, positions });
}

function flatPositions(points: readonly Vec3[]): number[] {
  const positions: number[] = [];
  for (const point of points) positions.push(point[0], point[1], point[2]);
  return positions;
}

function spans(points: readonly Vec3[]): number[] {
  const positions: number[] = [];
  for (let index = 0; index + 1 < points.length; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    if (!start || !end) continue;
    positions.push(start[0], start[1], start[2], end[0], end[1], end[2]);
  }
  return positions;
}

function bodyColor(index: number): Rgba {
  const hex = BODY_HEX[index % BODY_HEX.length] ?? BODY_HEX[0];
  const value = Number.parseInt(hex.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255, 1];
}

function vrpnPose(sample: SceneSample): boolean {
  return sample.kind === "pose" && (sample.source === "vrpn" || sample.stream.startsWith("vrpn/"));
}
