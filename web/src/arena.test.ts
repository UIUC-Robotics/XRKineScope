import { expect, it } from "vitest";
import type { Marker } from "./anchors";
import { applyPose, arenaSegments, stageFromWorld, type ArenaLayers, type ArenaSegment, type XrPose } from "./arena";
import type { SceneSample } from "./scene";

const identity: XrPose = { position: [0, 0, 0], rotation: [0, 0, 0, 1] };

const markers: readonly Marker[] = [
  { id: "unlabeled:1", position: [0.2, 0.4, 0.6] },
  { id: "Wand:1", position: [1.5, 2.5, 3.5] },
];

const vrpn: SceneSample = {
  stream: "vrpn/Wand",
  source: "vrpn",
  frame: "mocap_world",
  kind: "pose",
  position: [2, 0, 0],
  rotation: [0, 0, 0, 1],
};

const cameraCloud: SceneSample = {
  stream: "points/cam",
  source: "lab",
  frame: "camera",
  kind: "point_cloud",
  positions: [[9, 8, 7]],
};

const rod: SceneSample = {
  stream: "rod/main",
  source: "lab",
  frame: "mocap_world",
  kind: "posture",
  positions: [
    [0.1, 0.2, 0.3],
    [0.4, 0.5, 0.6],
  ],
  rotations: [
    [0, 0, 0, 1],
    [0, 0, 0, 1],
  ],
};

const samples: readonly SceneSample[] = [vrpn, cameraCloud, rod];

const on: ArenaLayers = { origin: true, bodies: true, axes: true, markers: true, sent: true };

const originX: ArenaSegment["color"] = [1, 0.353, 0.353, 1];

it("keeps a world point when the viewer and the body are both the identity", () => {
  expect(applyPose(stageFromWorld(identity, identity), [1, 2, 3])).toEqual([1, 2, 3]);
});

it("puts the body origin on the viewer when the body is shifted", () => {
  const stage = stageFromWorld(identity, { position: [1, 0, 0], rotation: [0, 0, 0, 1] });
  expect(applyPose(stage, [1, 0, 0])).toEqual([0, 0, 0]);
  expect(applyPose(stage, [0, 0, 0])).toEqual([-1, 0, 0]);
});

it("maps a body yaw of 90 degrees about Y onto the stage", () => {
  const stage = stageFromWorld(identity, { position: [0, 0, 0], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] });
  const mapped = applyPose(stage, [1, 0, 0]);
  expect(mapped[0]).toBeCloseTo(0, 10);
  expect(mapped[1]).toBeCloseTo(0, 10);
  expect(mapped[2]).toBeCloseTo(1, 10);
});

it("draws unlabeled markers in white and a named marker on its body", () => {
  const drawn = arenaSegments(markers, [], { origin: false, bodies: true, axes: true, markers: true, sent: false });
  const white = drawn.find((segment) => segment.kind === "points" && sameColor(segment.color, [1, 1, 1, 1]));
  const body = drawn.find((segment) => segment.kind === "points" && !sameColor(segment.color, [1, 1, 1, 1]));
  expect(white?.positions).toEqual([0.2, 0.4, 0.6]);
  expect(hasPoint(white?.positions ?? [], [1.5, 2.5, 3.5])).toBe(false);
  expect(body?.positions).toEqual([1.5, 2.5, 3.5]);
});

it("draws rigid body markers and orientation axes on separate switches", () => {
  const markersOnly = arenaSegments(markers, samples, { origin: false, bodies: true, axes: false, markers: false, sent: true });
  expect(markersOnly.filter((segment) => startsAt(segment, [2, 0, 0]))).toEqual([]);
  expect(markersOnly.some((segment) => hasPoint(segment.positions, [1.5, 2.5, 3.5]))).toBe(true);
  const shown = arenaSegments([], [vrpn], { origin: false, bodies: false, axes: true, markers: false, sent: true });
  const arms = shown.filter((segment) => startsAt(segment, [2, 0, 0]));
  expect(arms.map((segment) => segment.kind)).toEqual(["lines", "lines", "lines"]);
  expect(arms[0]?.positions).toEqual([2, 0, 0, 2.05, 0, 0]);
  const longer = arenaSegments([], [vrpn], { origin: false, bodies: false, axes: true, markers: false, sent: true }, 0.6);
  expect(longer[0]?.positions[3]).toBeCloseTo(2.6);
});

it("omits a camera-frame point cloud", () => {
  const drawn = arenaSegments(markers, samples, on);
  expect(drawn.some((segment) => hasPoint(segment.positions, [9, 8, 7]))).toBe(false);
});

it("joins a longer pose field into line pairs", () => {
  const field: SceneSample = {
    stream: "rod/main",
    source: "lab",
    frame: "mocap_world",
    kind: "posture",
    positions: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
    ],
    rotations: [
      [0, 0, 0, 1],
      [0, 0, 0, 1],
      [0, 0, 0, 1],
    ],
  };
  const drawn = arenaSegments([], [field], { origin: false, bodies: false, axes: false, markers: false, sent: true });
  const line = drawn.find((segment) => segment.kind === "lines" && segment.positions.length === 12);
  expect(line?.positions).toEqual([0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0]);
});

it("draws a pose field centerline through both stations", () => {
  const drawn = arenaSegments([], [rod], { origin: false, bodies: false, axes: false, markers: false, sent: true });
  const line = drawn.find(
    (segment) =>
      segment.kind === "lines" &&
      segment.positions.length === 6 &&
      segment.positions[0] === 0.1 &&
      segment.positions[1] === 0.2 &&
      segment.positions[2] === 0.3 &&
      segment.positions[3] === 0.4 &&
      segment.positions[4] === 0.5 &&
      segment.positions[5] === 0.6,
  );
  expect(line?.positions).toEqual([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]);
  expect(drawn.find((segment) => segment.kind === "lines" && segment.positions[3] === 0.1 + (0.05 * 0.08) / 0.3)?.positions[0]).toBe(0.1);
  const longer = arenaSegments([], [rod], { origin: false, bodies: false, axes: false, markers: false, sent: true }, 0.6);
  const arm = longer.find(
    (segment) =>
      segment.kind === "lines" &&
      segment.positions[0] === 0.1 &&
      segment.positions[1] === 0.2 &&
      segment.positions[2] === 0.3 &&
      segment.positions[4] === 0.2 &&
      segment.positions[5] === 0.3,
  );
  expect(arm?.positions[3]).toBeCloseTo(0.26);
});

it("draws the origin axis from zero and hides it when the layer is off", () => {
  const shown = arenaSegments([], [], { origin: true, bodies: false, axes: false, markers: false, sent: false });
  expect(shown.map((segment) => [...segment.positions])).toEqual([
    [0, 0, 0, 0.3, 0, 0],
    [0, 0, 0, 0, 0.3, 0],
    [0, 0, 0, 0, 0, 0.3],
  ]);
  expect(shown.map((segment) => [...segment.color])).toEqual([
    [1, 0.353, 0.353, 1],
    [0.239, 0.863, 0.518, 1],
    [0.416, 0.718, 1, 1],
  ]);
  const hidden = arenaSegments(markers, samples, { origin: false, bodies: true, axes: true, markers: true, sent: true });
  expect(hidden.find((segment) => sameColor(segment.color, originX) && startsAt(segment, [0, 0, 0]) && segment.positions[3] === 0.3)).toBeUndefined();
});

it("draws nothing when every layer is off", () => {
  expect(arenaSegments(markers, samples, { origin: false, bodies: false, axes: false, markers: false, sent: false })).toEqual([]);
});

function hasPoint(positions: readonly number[], point: readonly [number, number, number]): boolean {
  for (let index = 0; index + 2 < positions.length; index += 3) {
    if (positions[index] === point[0] && positions[index + 1] === point[1] && positions[index + 2] === point[2]) return true;
  }
  return false;
}

function startsAt(segment: ArenaSegment, point: readonly [number, number, number]): boolean {
  return segment.positions[0] === point[0] && segment.positions[1] === point[1] && segment.positions[2] === point[2];
}

function sameColor(color: readonly number[], expected: readonly number[]): boolean {
  return color.length === expected.length && color.every((channel, index) => channel === expected[index]);
}
