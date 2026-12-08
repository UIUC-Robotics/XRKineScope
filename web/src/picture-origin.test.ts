import { expect, it } from "vitest";
import type { Extrinsic, Rigid } from "./anchors";
import { projectDebugTags, projectOverlay, TICK_FILL } from "./picture";
import type { SceneSample } from "./scene";
import type { CalibrationCache } from "./session";

const width = 1000;
const height = 800;
const identity: Rigid = { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0, 0, 0] };
const ahead: Rigid = { rotation: identity.rotation, translation: [0, 0, 2] };

const cache = {
  fx: 1000,
  fy: 1000,
  cx: 500,
  cy: 400,
  k1: 0,
  k2: 0,
  p1: 0,
  p2: 0,
  k3: 0,
  width,
  height,
  rms: 0.1,
  board: { innerCols: 9, innerRows: 6, squareSizeM: 0.025 },
  viewCount: 4,
  savedAt: "2026-01-01T00:00:00.000Z",
} satisfies CalibrationCache;

const extrinsic: Extrinsic = {
  pose: ahead,
  rms: 0.1,
  width,
  height,
  savedAt: "2026-01-01T00:00:00.000Z",
  body: "arm_cam1",
  bodyAt: identity,
  views: [],
};

const live: SceneSample = {
  stream: "vrpn/arm_cam1",
  source: "vrpn",
  frame: "mocap_world",
  kind: "pose",
  position: [0, 0, 0],
  rotation: [0, 0, 0, 1],
};

function look(origin: boolean, fixture = false, gridCartesian = false, gridCylinder = false) {
  return {
    debug: false,
    fixture,
    stream: false,
    origin,
    bodies: false,
    axes: false,
    markers: false,
    gridCartesian,
    gridCylinder,
  };
}

it("hides origin axes when the camera body has no live pose", () => {
  const saved = projectOverlay(width, height, cache, extrinsic, null, [], look(true));
  const other = projectOverlay(width, height, cache, extrinsic, null, [{ ...live, stream: "vrpn/other" }], look(true));
  const unnamed = projectOverlay(width, height, cache, { ...extrinsic, body: null }, null, [live], look(true));
  expect(saved.axes).toBeNull();
  expect(other.axes).toBeNull();
  expect(unnamed.axes).toBeNull();
});

it("draws origin axes when the camera body has a live pose", () => {
  const drawn = projectOverlay(width, height, cache, extrinsic, null, [live], look(true));
  expect(drawn.axes?.arrows.map((arrow) => arrow.name)).toEqual(["x", "y", "z"]);
});

it("hides the fixture plane when the camera body has no live pose", () => {
  const drawn = projectOverlay(width, height, cache, extrinsic, null, [], look(false, true));
  expect(drawn.axes).toBeNull();
  expect(drawn.grid).toEqual([]);
  expect(drawn.sent.triads).toEqual([]);
});

it("draws the fixture plane when the camera body has a live pose", () => {
  const drawn = projectOverlay(width, height, cache, extrinsic, null, [live], look(false, true));
  expect(drawn.axes?.arrows.map((arrow) => arrow.name)).toEqual(["x", "y", "z"]);
  expect(drawn.grid.length).toBeGreaterThan(0);
  expect(drawn.sent.triads).toHaveLength(1);
  expect(drawn.tags.some((tag) => tag.text === "1")).toBe(true);
  expect(drawn.tags.every((tag) => tag.fill === TICK_FILL)).toBe(true);
});

it("hides advanced grids until the camera body has a live pose", () => {
  const drawn = projectOverlay(width, height, cache, extrinsic, null, [], look(false, false, true, true));
  expect(drawn.grid).toEqual([]);
  expect(drawn.tags).toEqual([]);
});

it("draws cartesian and cylinder grids together when the camera body is live", () => {
  const cartesian = projectOverlay(width, height, cache, extrinsic, null, [live], look(false, false, true, false));
  const cylinder = projectOverlay(width, height, cache, extrinsic, null, [live], look(false, false, false, true));
  const both = projectOverlay(width, height, cache, extrinsic, null, [live], look(false, false, true, true));
  expect(cartesian.grid.length).toBeGreaterThan(0);
  expect(cylinder.grid.length).toBeGreaterThan(0);
  expect(cartesian.tags.some((tag) => tag.text === "1")).toBe(true);
  expect(cartesian.tags.every((tag) => tag.fill === TICK_FILL && tag.arrow === false)).toBe(true);
  expect(cylinder.tags.some((tag) => tag.text === "1")).toBe(true);
  expect(cylinder.tags.every((tag) => tag.fill === TICK_FILL && tag.arrow === false)).toBe(true);
  expect(both.grid).toHaveLength(cartesian.grid.length + cylinder.grid.length);
  expect(both.tags).toHaveLength(cartesian.tags.length + cylinder.tags.length);
});

it("keeps debug callouts on the screen and leaves the world floor for fixtures", () => {
  const lens = {
    fx: cache.fx,
    fy: cache.fy,
    cx: cache.cx,
    cy: cache.cy,
    k1: 0,
    k2: 0,
    p1: 0,
    p2: 0,
    k3: 0,
  };
  const screen = projectDebugTags(lens, identity).find((tag) => tag.text === "rigidbody 1");
  const drifted = projectDebugTags(lens, ahead).find((tag) => tag.text === "rigidbody 1");
  const drawn = projectOverlay(width, height, cache, extrinsic, null, [live], { ...look(true), debug: true, stream: true });
  const tag = drawn.tags.find((item) => item.text === "rigidbody 1");
  expect(screen && drifted && tag).toBeTruthy();
  if (!screen || !drifted || !tag) return;
  expect(drawn.caption).toBe("Fixture, static to screen");
  expect(drawn.grid).toEqual([]);
  expect(tag.tip.u).toBeCloseTo(screen.tip.u);
  expect(tag.tip.v).toBeCloseTo(screen.tip.v);
  expect(Math.hypot(tag.tip.u - drifted.tip.u, tag.tip.v - drifted.tip.v)).toBeGreaterThan(20);

  const mixed = projectOverlay(width, height, cache, extrinsic, null, [live], {
    ...look(false, true),
    debug: true,
    stream: true,
  });
  expect(mixed.grid).toEqual([]);
  expect(mixed.tags.some((item) => item.text === "1")).toBe(false);
  expect(mixed.caption).toBe("Fixture, static to screen");
});

it("keeps the fixture floor grid when advanced grids are off", () => {
  const fixture = projectOverlay(width, height, cache, extrinsic, null, [live], look(false, true));
  const withCartesian = projectOverlay(width, height, cache, extrinsic, null, [live], look(false, true, true, false));
  expect(fixture.grid.length).toBeGreaterThan(0);
  expect(fixture.tags.length).toBeGreaterThan(0);
  expect(fixture.tags.every((tag) => tag.fill === TICK_FILL)).toBe(true);
  expect(withCartesian.grid.length).toBeGreaterThan(fixture.grid.length);
  expect(withCartesian.tags.length).toBeGreaterThan(fixture.tags.length);
});
