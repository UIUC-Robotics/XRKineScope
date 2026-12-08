import { expect, it } from "vitest";
import {
  bitmapPoint,
  ringBox,
  initialPhase,
  cartesianGrid,
  cylinderGrid,
  floorGrid,
  originAxes,
  parseCloud,
  parseExtrinsic,
  project,
  projectDistorted,
  reduceAnchors,
  cameraAt,
  pairOffset,
  rigidBodyNames,
  searchMarkers,
  serializeExtrinsic,
  settleAnchors,
  solveCameraPose,
  tuneOffset,
  type Anchor,
  type Lens,
  type Phase,
  type Rigid,
  type Vec3,
} from "./anchors";

const lens: Lens = {
  fx: 1000,
  fy: 1000,
  cx: 500,
  cy: 400,
  k1: 0,
  k2: 0,
  p1: 0,
  p2: 0,
  k3: 0,
};

const pose: Rigid = {
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  translation: [0, 0, 0],
};

function collecting(phase: Phase): Extract<Phase, { kind: "collecting" }> {
  if (phase.kind !== "collecting") throw new Error(phase.kind);
  return phase;
}

function anchor(id: string, position: Vec3, u: number, v: number): Anchor {
  return { marker: { id, position }, pixel: { u, v } };
}

const anchors: Anchor[] = [
  anchor("a", [0, 0, 2], 500, 400),
  anchor("b", [0.2, 0, 2], 600, 400),
  anchor("c", [-0.2, 0, 2], 400, 400),
  anchor("d", [0, 0.2, 2], 500, 500),
  anchor("e", [0, -0.2, 2], 500, 300),
  anchor("f", [0.2, 0.2, 4], 550, 450),
];

it("applies OpenCV distortion on the camera image", () => {
  const wide: Lens = { fx: 1000, fy: 1000, cx: 640, cy: 360, k1: 0.2, k2: 0, p1: 0, p2: 0, k3: 0 };
  const hit = projectDistorted(wide, pose, [0.1, -0.05, 1]);
  expect(hit).not.toBeNull();
  if (!hit) return;
  expect(hit.u).toBeCloseTo(740.25, 6);
  expect(hit.v).toBeCloseTo(309.875, 6);
  expect(projectDistorted(wide, pose, [0, 0, -1])).toBeNull();
});

it("places 30 cm origin axes when world zero is in front of the lens", () => {
  const ahead: Rigid = { rotation: pose.rotation, translation: [0, 0, 2] };
  const axes = originAxes(lens, ahead);
  expect(axes).not.toBeNull();
  if (!axes) return;
  expect(axes.origin.u).toBeCloseTo(500);
  expect(axes.origin.v).toBeCloseTo(400);
  expect(axes.arrows.map((arrow) => arrow.name)).toEqual(["x", "y", "z"]);
  expect(axes.arrows[0]?.tip.u).toBeCloseTo(650);
  expect(axes.arrows[0]?.tip.v).toBeCloseTo(400);
  expect(axes.arrows[1]?.tip.u).toBeCloseTo(500);
  expect(axes.arrows[1]?.tip.v).toBeCloseTo(550);
  expect(axes.arrows[2]?.tip.u).toBeCloseTo(500);
  expect(axes.arrows[2]?.tip.v).toBeCloseTo(400);
  expect(axes.ring).toBeCloseTo(25);
  expect(originAxes(lens, ahead, project, 0.6)?.arrows[0]?.tip.u).toBeCloseTo(800);
  expect(originAxes(lens, pose)).toBeNull();
});

it("projects an XY floor grid in front of the lens", () => {
  const ahead: Rigid = { rotation: pose.rotation, translation: [0, 0, 2] };
  const grid = floorGrid(lens, ahead, project, 1, 1);
  const lines = grid.lines.map((line) => line.points);
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.every((line) => line.length === 2)).toBe(true);
  const alongX = lines.find((line) => line[0]?.u === 500 && line[0]?.v === 400 && line[1]?.u === 1000 && line[1]?.v === 400);
  expect(alongX).toEqual([
    { u: 500, v: 400 },
    { u: 1000, v: 400 },
  ]);
  const alongY = lines.find((line) => line[0]?.u === 500 && line[0]?.v === 400 && line[1]?.u === 500 && line[1]?.v === 900);
  expect(alongY).toEqual([
    { u: 500, v: 400 },
    { u: 500, v: 900 },
  ]);
  const tracked = trackPlace();
  const tagged = floorGrid(lens, pose, tracked.place, 1, 1);
  const tips = tagged.tags.map((tag) => worldAt(tracked.worlds, tag.tip));
  expect(tips).toEqual(
    expect.arrayContaining([
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
    ]),
  );
  expect(tagged.tags.map((tag) => tag.text)).toEqual(["1", "1", "1", "1"]);
});

function trackPlace() {
  const worlds: Vec3[] = [];
  const place = (_lens: Lens, _pose: Rigid, world: Vec3) => {
    const index = worlds.length;
    worlds.push([world[0], world[1], world[2]]);
    return { u: index, v: 0 };
  };
  return { worlds, place };
}

function worldAt(worlds: readonly Vec3[], pixel: { u: number }): Vec3 {
  const point = worlds[pixel.u];
  if (!point) throw new Error(`missing world ${pixel.u}`);
  return point;
}

function rayDegrees(point: Vec3): number | null {
  const radius = Math.hypot(point[0], point[1]);
  if (radius < 1e-6 || Math.abs(point[2]) > 1e-6) return null;
  return Math.round(((Math.atan2(point[1], point[0]) * 180) / Math.PI + 360) % 360);
}

function inCartesian(point: Vec3, extent: number): boolean {
  const [x, y, z] = point;
  const xy = Math.abs(z) <= 1e-6 && Math.abs(x) <= extent + 1e-6 && Math.abs(y) <= extent + 1e-6;
  const xz = Math.abs(y) <= 1e-6 && Math.abs(x) <= extent + 1e-6 && z >= -1e-6 && z <= extent + 1e-6;
  const yz = Math.abs(x) <= 1e-6 && Math.abs(y) <= extent + 1e-6 && z >= -1e-6 && z <= extent + 1e-6;
  return xy || xz || yz;
}

it("fills the XY floor and draws positive Z on the XZ and YZ planes", () => {
  const { worlds, place } = trackPlace();
  const grid = cartesianGrid(lens, pose, place, 2, 1);
  expect(grid.lines.length).toBeGreaterThan(0);
  expect(worlds.every((point) => inCartesian(point, 2))).toBe(true);
  expect(worlds.some((point) => point[2] < -1e-6)).toBe(false);
  expect(worlds.some((point) => Math.abs(point[2]) <= 1e-6 && point[0] > 1 && point[1] > 1)).toBe(true);
  expect(worlds.some((point) => Math.abs(point[2]) <= 1e-6 && point[0] < -1 && point[1] < -1)).toBe(true);
  expect(worlds.some((point) => Math.abs(point[1]) <= 1e-6 && point[2] > 1 && point[0] > 1)).toBe(true);
  expect(worlds.some((point) => Math.abs(point[0]) <= 1e-6 && point[2] > 1 && point[1] < -1)).toBe(true);

  let floor = false;
  let positiveZ = false;
  for (const line of grid.lines) {
    expect(line.points).toHaveLength(2);
    const start = line.points[0];
    const end = line.points[1];
    if (!start || !end) continue;
    const a = worldAt(worlds, start);
    const b = worldAt(worlds, end);
    const span = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    if (span < 0.2) continue;
    const xy = Math.abs(a[2]) <= 1e-6 && Math.abs(b[2]) <= 1e-6;
    if (xy && (Math.abs(a[0]) > 1e-6 || Math.abs(b[0]) > 1e-6 || Math.abs(a[1]) > 1e-6 || Math.abs(b[1]) > 1e-6)) {
      expect(line.polarity).toBe("neutral");
      floor = true;
    }
    const rising = a[2] > 1e-6 || b[2] > 1e-6;
    if (rising) {
      expect(a[2]).toBeGreaterThanOrEqual(-1e-6);
      expect(b[2]).toBeGreaterThanOrEqual(-1e-6);
      expect(line.polarity).toBe("positive");
      positiveZ = true;
    }
  }
  expect(floor).toBe(true);
  expect(positiveZ).toBe(true);

  expect(grid.tags.map((tag) => tag.text)).toEqual(expect.arrayContaining(["1", "2"]));
  expect(grid.tags.some((tag) => tag.text === "0")).toBe(false);
  for (const tag of grid.tags) {
    const tip = worldAt(worlds, tag.tip);
    const onAxis = [tip[0], tip[1], tip[2]].filter((value) => Math.abs(value) <= 1e-6).length;
    expect(onAxis).toBe(2);
    expect(tag.text).toBe(String(Math.round(Math.abs(tip[0] + tip[1] + tip[2]))));
    expect(inCartesian(tip, 2)).toBe(true);
    expect(inCartesian(worldAt(worlds, tag.at), 2)).toBe(true);
  }
});

it("defaults the cartesian grid to x and y within 8 m and z from 0 to 8 m", () => {
  const { worlds, place } = trackPlace();
  cartesianGrid(lens, pose, place);
  expect(worlds.some((point) => Math.abs(point[0]) >= 7.9 && Math.abs(point[2]) <= 1e-6)).toBe(true);
  expect(worlds.some((point) => Math.abs(point[1]) >= 7.9 && Math.abs(point[2]) <= 1e-6)).toBe(true);
  expect(worlds.some((point) => point[2] >= 7.9)).toBe(true);
  expect(worlds.every((point) => inCartesian(point, 8))).toBe(true);
});

it("draws round cylinder rings on the XY floor out to 8 m", () => {
  const { worlds, place } = trackPlace();
  const grid = cylinderGrid(lens, pose, place, 2, 1);
  const circles = grid.lines.filter((line) => {
    const start = line.points[0];
    const end = line.points[1];
    if (!start || !end) return false;
    const a = worldAt(worlds, start);
    const b = worldAt(worlds, end);
    const left = Math.hypot(a[0], a[1]);
    const right = Math.hypot(b[0], b[1]);
    return Math.abs(a[2]) <= 1e-6 && Math.abs(b[2]) <= 1e-6 && Math.abs(left - right) <= 1e-6 && left > 0.5;
  });
  const radii = new Set(
    circles.map((line) => Math.round(Math.hypot(worldAt(worlds, line.points[0]!)[0], worldAt(worlds, line.points[0]!)[1]))),
  );
  expect(radii).toEqual(new Set([1, 2]));
  expect(circles.some((line) => worldAt(worlds, line.points[0]!)[0] > 0 && worldAt(worlds, line.points[0]!)[1] > 0)).toBe(true);
  expect(circles.some((line) => worldAt(worlds, line.points[0]!)[0] < 0 && worldAt(worlds, line.points[0]!)[1] < 0)).toBe(true);
  expect(circles.every((line) => Math.abs(worldAt(worlds, line.points[0]!)[2]) <= 1e-6)).toBe(true);
  let longest = 0;
  const segments = new Map<number, number>();
  for (const line of circles) {
    const a = worldAt(worlds, line.points[0]!);
    const b = worldAt(worlds, line.points[1]!);
    const radius = Math.round(Math.hypot(a[0], a[1]));
    segments.set(radius, (segments.get(radius) ?? 0) + 1);
    longest = Math.max(longest, Math.hypot(a[0] - b[0], a[1] - b[1]));
  }
  expect(longest).toBeLessThan(0.13);
  expect(segments.get(1)).toBeGreaterThanOrEqual(72);
  const spokeDegrees = new Set<number>();
  for (const line of grid.lines) {
    const start = line.points[0];
    const end = line.points[1];
    if (!start || !end) continue;
    const a = worldAt(worlds, start);
    const b = worldAt(worlds, end);
    const left = rayDegrees(a);
    const right = rayDegrees(b);
    if (left === null || right === null || left !== right) continue;
    if (Math.abs(Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1])) < 0.2) continue;
    spokeDegrees.add(left);
  }
  expect([...spokeDegrees].sort((left, right) => left - right)).toEqual([
    0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330,
  ]);
  expect(worlds.some((point) => rayDegrees(point) === 30 && Math.hypot(point[0], point[1]) >= 1.99)).toBe(true);
  expect(worlds.some((point) => point[2] < -1e-6)).toBe(false);

  const onX = grid.tags.filter((tag) => {
    const tip = worldAt(worlds, tag.tip);
    return Math.abs(tip[1]) <= 1e-6 && Math.abs(tip[2]) <= 1e-6 && Math.abs(tip[0]) > 0.5;
  });
  const onPositiveZ = grid.tags.filter((tag) => worldAt(worlds, tag.tip)[2] > 0.5);
  expect(onX.map((tag) => tag.text).sort()).toEqual(["1", "1", "2", "2"]);
  expect(onPositiveZ.map((tag) => tag.text).sort()).toEqual(["1", "2"]);
  expect(grid.tags.some((tag) => worldAt(worlds, tag.tip)[2] < -0.5)).toBe(false);
  for (const tag of grid.tags) {
    const tip = worldAt(worlds, tag.tip);
    const meters = Math.abs(tip[0]) <= 1e-6 && Math.abs(tip[1]) <= 1e-6 ? tip[2] : tip[0];
    expect(tag.text).toBe(String(Math.round(Math.abs(meters))));
    expect(tag.text.startsWith("-")).toBe(false);
  }

  const reach = cylinderGrid(lens, pose, place);
  const far = reach.lines.some((line) => {
    const start = line.points[0];
    if (!start) return false;
    const point = worldAt(worlds, start);
    return Math.hypot(point[0], point[1]) >= 7.9 && Math.abs(point[2]) <= 1e-6;
  });
  expect(far).toBe(true);
});

it("maps the fitted bitmap center and ignores the letterbox", () => {
  const rect = { left: 0, top: 0, width: 200, height: 200 };
  expect(bitmapPoint(rect, 200, 100, 100, 100)).toEqual({ u: 100, v: 50 });
  expect(bitmapPoint(rect, 200, 100, 100, 10)).toBeNull();
  const box = ringBox(rect, { left: 0, top: 0 }, 200, 100, { u: 100, v: 50 }, 24);
  expect(box).toEqual({ left: 100, top: 100, size: 48 });
  if (!box) return;
  expect(bitmapPoint(rect, 200, 100, box.left, box.top)).toEqual({ u: 100, v: 50 });
});

it("solves six pairs and five pairs inside the pixel tolerance", () => {
  const solved = solveCameraPose(lens, anchors);
  expect(solved).not.toBeNull();
  if (!solved) return;
  expect(solved.rms).toBeLessThan(0.05);
  const held = project(lens, solved.pose, [0.1, 0.1, 2]);
  expect(held).not.toBeNull();
  if (!held) return;
  expect(Math.abs(held.u - 550)).toBeLessThanOrEqual(0.05);
  expect(Math.abs(held.v - 450)).toBeLessThanOrEqual(0.05);

  const five = solveCameraPose(lens, anchors.slice(0, 5));
  expect(five).not.toBeNull();
  if (!five) return;
  const side = project(lens, five.pose, [0.1, 0, 2]);
  expect(side).not.toBeNull();
  if (!side) return;
  expect(Math.abs(side.u - 550)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(side.v - 400)).toBeLessThanOrEqual(0.5);
  const offPlane = project(lens, five.pose, [0.2, 0, 4]);
  expect(offPlane).not.toBeNull();
  if (!offPlane) return;
  expect(Math.abs(offPlane.u - 550)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(offPlane.v - 400)).toBeLessThanOrEqual(0.5);
});

it("solves a small rigid body that is turned relative to the camera", () => {
  const half = Math.sin((Math.PI * 187) / 360);
  const turned: Rigid = {
    rotation: { x: half, y: 0, z: 0, w: Math.cos((Math.PI * 187) / 360) },
    translation: [-0.36, 0.02, 2.26],
  };
  const cluster: Vec3[] = [
    [0.361, 0.023, 1.088],
    [0.387, 0.02, 1.065],
    [0.368, 0.012, 1.039],
    [0.338, 0.028, 1.036],
    [0.336, 0.018, 1.069],
  ];
  const pairs = cluster.map((position, index) => {
    const pixel = project(lens, turned, position);
    if (!pixel) throw new Error(`behind ${index}`);
    return anchor(String(index), position, pixel.u, pixel.v);
  });
  const solved = solveCameraPose(lens, pairs);
  expect(solved).not.toBeNull();
  if (!solved) return;
  expect(solved.rms).toBeLessThan(0.5);
  for (const pair of pairs) {
    const hit = project(lens, solved.pose, pair.marker.position);
    expect(hit).not.toBeNull();
    if (!hit) return;
    expect(Math.hypot(hit.u - pair.pixel.u, hit.v - pair.pixel.v)).toBeLessThan(0.5);
  }
});

it("keeps the pixel error when one click is far from the others", () => {
  const shifted = anchors.map((item, index) =>
    index === 0 ? { ...item, pixel: { u: item.pixel.u + 40, v: item.pixel.v } } : item,
  );
  const solved = solveCameraPose(lens, shifted);
  expect(solved).not.toBeNull();
  if (!solved) return;
  expect(solved.rms).toBeGreaterThan(5);
  const offsets = pairOffset(lens, solved.pose, shifted);
  const worst = offsets.reduce((best, row) => ((row.pixels ?? -1) > (best.pixels ?? -1) ? row : best));
  expect(worst.id).toBe("a");
  expect(worst.pixels).toBeGreaterThan(5);
});

it("lists rigid body names and keeps the chosen name on the pose", () => {
  expect(
    rigidBodyNames([
      { id: "CamViewer:0" },
      { id: "CamViewer:1" },
      { id: "unlabeled:0" },
      { id: "wand:0" },
      { id: "loose" },
    ]),
  ).toEqual(["CamViewer", "wand"]);
  const savedAt = "2020-01-01T00:00:00.000Z";
  const file = serializeExtrinsic(pose, 0.4, 100, 80, savedAt, "CamViewer");
  expect(parseExtrinsic(file)?.body).toBe("CamViewer");
  const older = serializeExtrinsic(pose, 0.4, 100, 80, savedAt, null);
  expect(parseExtrinsic(older)?.body).toBeNull();
  expect(parseExtrinsic(older)?.bodyAt).toBeNull();
  expect("body" in older).toBe(false);
  expect(parseExtrinsic({ ...file, body: "" })).toBeNull();
});

it("keeps a body point fixed when that body moves", () => {
  const saved: Rigid = { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0.1, -0.2, 0.3] };
  const bodyThen: Rigid = { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0.2, 0, 1] };
  const half = Math.sin(Math.PI / 4);
  const bodyNow: Rigid = { rotation: { x: 0, y: 0, z: half, w: half }, translation: [0.5, 0.1, 1.2] };
  const still = cameraAt(saved, bodyThen, bodyThen);
  const moved = cameraAt(saved, bodyThen, bodyNow);
  const world: Vec3 = [0.4, -0.1, 3];
  const before = project(lens, saved, world);
  const held = project(lens, still, world);
  expect(held?.u).toBeCloseTo(before?.u ?? NaN, 6);
  expect(held?.v).toBeCloseTo(before?.v ?? NaN, 6);
  const onBodyThen = project(lens, still, [0.3, 0, 1]);
  const onBodyNow = project(lens, moved, [0.5, 0.2, 1.2]);
  expect(onBodyNow?.u).toBeCloseTo(onBodyThen?.u ?? NaN, 6);
  expect(onBodyNow?.v).toBeCloseTo(onBodyThen?.v ?? NaN, 6);
  const parked = project(lens, moved, world);
  expect(parked?.u).not.toBeCloseTo(before?.u ?? NaN, 1);
  const savedAt = "2020-01-01T00:00:00.000Z";
  const file = serializeExtrinsic(pose, 0.4, 100, 80, savedAt, "CamViewer", bodyNow);
  const loaded = parseExtrinsic(file);
  expect(loaded?.bodyAt?.translation).toEqual([0.5, 0.1, 1.2]);
  expect(loaded?.bodyAt?.rotation.z).toBeCloseTo(half, 6);
  const { body_translation_m: _dropped, ...halfFile } = file;
  expect(parseExtrinsic(halfFile)).toBeNull();
});

it("rejects four anchors, a rigid cloud, and a repeated marker id", () => {
  expect(solveCameraPose(lens, anchors.slice(0, 4))).toBeNull();
  expect(
    parseCloud({
      kind: "markers",
      points: [{ position_m: [0, 0, 2] }, { id: "b", position_m: [0.2, 0, 2] }],
    }),
  ).toEqual([
    { id: "0", position: [0, 0, 2] },
    { id: "b", position: [0.2, 0, 2] },
  ]);
  expect(parseCloud({ kind: "rigid", points: [] })).toBeNull();
  expect(
    parseCloud({
      kind: "markers",
      points: [
        { id: "a", position_m: [0, 0, 1] },
        { id: "a", position_m: [1, 0, 1] },
      ],
    }),
  ).toBeNull();
});

it("adds a circle and removes the nearest one within 12 pixels", () => {
  let phase = reduceAnchors(initialPhase, { type: "snap", pixel: { u: 10, v: 12 } });
  expect(collecting(phase)).toEqual({ kind: "collecting", pixels: [{ u: 10, v: 12 }], notice: null });

  phase = reduceAnchors(phase, { type: "snap", pixel: { u: 22, v: 12 } });
  expect(collecting(phase).pixels).toEqual([]);

  phase = reduceAnchors(initialPhase, { type: "snap", pixel: { u: 0, v: 0 } });
  phase = reduceAnchors(phase, { type: "snap", pixel: { u: 12.1, v: 0 } });
  expect(collecting(phase).pixels).toEqual([
    { u: 0, v: 0 },
    { u: 12.1, v: 0 },
  ]);

  phase = reduceAnchors(initialPhase, { type: "snap", pixel: { u: 0, v: 0 } });
  phase = reduceAnchors(phase, { type: "snap", pixel: { u: 20, v: 0 } });
  phase = reduceAnchors(phase, { type: "snap", pixel: { u: 8, v: 0 } });
  expect(collecting(phase).pixels).toEqual([{ u: 20, v: 0 }]);
});

it("drops the last circle on undo and clears them on reset", () => {
  let phase = reduceAnchors(initialPhase, { type: "snap", pixel: { u: 10, v: 12 } });
  phase = reduceAnchors(phase, { type: "snap", pixel: { u: 40, v: 12 } });
  phase = reduceAnchors(phase, { type: "undo" });
  expect(collecting(phase).pixels).toEqual([{ u: 10, v: 12 }]);
  phase = reduceAnchors(phase, { type: "undo" });
  expect(collecting(phase).pixels).toEqual([]);
  expect(reduceAnchors(phase, { type: "undo" })).toEqual(initialPhase);
  expect(reduceAnchors(phase, { type: "reset" })).toEqual(initialPhase);
});

it("solves five circles and ignores later clicks", () => {
  const clicks = [
    { u: 10, v: 10 },
    { u: 40, v: 10 },
    { u: 10, v: 40 },
    { u: 40, v: 40 },
    { u: 25, v: 80 },
  ];
  let phase: Phase = initialPhase;
  for (const pixel of clicks.slice(0, 4)) phase = reduceAnchors(phase, { type: "snap", pixel });
  expect(reduceAnchors(phase, { type: "solved", anchors, pose, rms: 0.2 }).kind).toBe("collecting");

  const fifth = clicks[4];
  if (!fifth) return;
  phase = reduceAnchors(phase, { type: "snap", pixel: fifth });
  const open = collecting(phase);
  const solved = reduceAnchors(phase, { type: "solved", anchors, pose, rms: 0.2 });
  expect(solved).toEqual({ kind: "solved", pixels: open.pixels, anchors, pose, rms: 0.2 });
  expect(reduceAnchors(solved, { type: "snap", pixel: { u: 1, v: 1 } })).toEqual(solved);
  expect(reduceAnchors(solved, { type: "solved", anchors: [], pose, rms: 9 })).toEqual(solved);
  expect(reduceAnchors(solved, { type: "undo" })).toEqual({
    kind: "collecting",
    pixels: clicks.slice(0, 4),
    notice: null,
  });
  expect(reduceAnchors(solved, { type: "reset" })).toEqual(initialPhase);
});

it("matches six projected markers and leaves distractors outside the picture", () => {
  const visible = anchors.flatMap((item) => {
    const pixel = project(lens, pose, item.marker.position);
    return pixel ? [{ marker: item.marker, pixel }] : [];
  });
  expect(visible).toHaveLength(6);
  const distractors: { id: string; position: Vec3 }[] = [
    { id: "out-a", position: [3, 0, 1] },
    { id: "out-b", position: [-3, 2, 1] },
    { id: "out-c", position: [0, -3, 0.5] },
  ];
  for (const marker of distractors) {
    const pixel = project(lens, pose, marker.position);
    const outside = pixel === null || Math.hypot(pixel.u - lens.cx, pixel.v - lens.cy) > 1000;
    expect(outside).toBe(true);
  }
  const found = searchMarkers(
    lens,
    visible.map((item) => item.pixel),
    [...visible.map((item) => item.marker), ...distractors],
  );
  expect(found.kind).toBe("matched");
  if (found.kind !== "matched") return;
  expect(found.anchors.map((item) => item.marker.id).sort()).toEqual(["a", "b", "c", "d", "e", "f"]);
  expect(found.rms).toBeLessThan(0.5);
});

it("matches the turned five-point cluster and the pose fit stays under half a pixel", () => {
  const half = Math.sin((Math.PI * 187) / 360);
  const turned: Rigid = {
    rotation: { x: half, y: 0, z: 0, w: Math.cos((Math.PI * 187) / 360) },
    translation: [-0.36, 0.02, 2.26],
  };
  const cluster: Vec3[] = [
    [0.361, 0.023, 1.088],
    [0.387, 0.02, 1.065],
    [0.368, 0.012, 1.039],
    [0.338, 0.028, 1.036],
    [0.336, 0.018, 1.069],
  ];
  const visible = cluster.flatMap((position, index) => {
    const pixel = project(lens, turned, position);
    return pixel ? [{ marker: { id: String(index), position }, pixel }] : [];
  });
  expect(visible).toHaveLength(5);
  const distractors: { id: string; position: Vec3 }[] = [
    { id: "far", position: [1.2, -0.4, 0.2] },
    { id: "far2", position: [-0.8, 0.9, 0.4] },
    { id: "far3", position: [0.4, 1.1, 2.5] },
  ];
  const found = searchMarkers(
    lens,
    visible.map((item) => item.pixel),
    [...visible.map((item) => item.marker), ...distractors],
  );
  expect(found.kind).toBe("matched");
  if (found.kind !== "matched") return;
  expect(found.anchors.map((item) => item.marker.id).sort()).toEqual(["0", "1", "2", "3", "4"]);
  expect(found.rms).toBeLessThan(0.5);
  const fitted = solveCameraPose(lens, found.anchors);
  expect(fitted).not.toBeNull();
  if (!fitted) return;
  expect(fitted.rms).toBeLessThan(0.5);
});

it("calls two copies of the same five points ambiguous", () => {
  const half = Math.sin((Math.PI * 187) / 360);
  const turned: Rigid = {
    rotation: { x: half, y: 0, z: 0, w: Math.cos((Math.PI * 187) / 360) },
    translation: [-0.36, 0.02, 2.26],
  };
  const cluster: Vec3[] = [
    [0.361, 0.023, 1.088],
    [0.387, 0.02, 1.065],
    [0.368, 0.012, 1.039],
    [0.338, 0.028, 1.036],
    [0.336, 0.018, 1.069],
  ];
  const visible = cluster.flatMap((position, index) => {
    const pixel = project(lens, turned, position);
    return pixel ? [{ marker: { id: String(index), position }, pixel }] : [];
  });
  const copy = visible.map((item, index) => ({ id: `copy-${index}`, position: item.marker.position }));
  const found = searchMarkers(
    lens,
    visible.map((item) => item.pixel),
    [...visible.map((item) => item.marker), ...copy],
  );
  expect(found).toEqual({ kind: "ambiguous" });
});

it("leaves out a circle that misses the cloud and still matches the rest", () => {
  const visible = anchors.flatMap((item) => {
    const pixel = project(lens, pose, item.marker.position);
    return pixel ? [{ marker: item.marker, pixel }] : [];
  });
  expect(visible).toHaveLength(6);
  const stray = visible[0];
  if (!stray) return;
  const found = searchMarkers(
    lens,
    [...visible.map((item) => item.pixel), { u: stray.pixel.u + 80, v: stray.pixel.v }],
    visible.map((item) => item.marker),
  );
  expect(found.kind).toBe("matched");
  if (found.kind !== "matched") return;
  expect(found.anchors.map((item) => item.marker.id).sort()).toEqual(["a", "b", "c", "d", "e", "f"]);
  const settled = settleAnchors(lens, found.anchors);
  expect(settled).not.toBeNull();
  if (!settled) return;
  expect(settled.anchors).toHaveLength(6);
  expect(settled.rms).toBeLessThan(0.5);
});

it("drops a circle past the fit uncertainty and refits the rest", () => {
  const loose = anchors.map((item, index) =>
    index === 0 ? { ...item, pixel: { u: item.pixel.u + 80, v: item.pixel.v } } : item,
  );
  const settled = settleAnchors(lens, loose);
  expect(settled).not.toBeNull();
  if (!settled) return;
  expect(settled.anchors.map((item) => item.marker.id)).toEqual(["b", "c", "d", "e", "f"]);
  expect(settled.rms).toBeLessThan(0.5);
});

it("returns none for four circles", () => {
  const pixels = anchors.slice(0, 4).flatMap((item) => {
    const pixel = project(lens, pose, item.marker.position);
    return pixel ? [pixel] : [];
  });
  expect(pixels).toHaveLength(4);
  expect(searchMarkers(lens, pixels, anchors.map((item) => item.marker))).toEqual({ kind: "none" });
});

it("refits one body offset from two viewpoints", () => {
  const bodyThen: Rigid = { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0.2, 0, 1] };
  const half = Math.sin(Math.PI / 4);
  const bodyNow: Rigid = { rotation: { x: 0, y: 0, z: half, w: half }, translation: [0.5, 0.1, 1.2] };
  const saved: Rigid = { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0.04, -0.02, 0.01] };
  const cloud: { id: string; position: Vec3 }[] = [
    { id: "a", position: [0, 0, 2] },
    { id: "b", position: [0.25, -0.1, 2.1] },
    { id: "c", position: [-0.2, 0.15, 2.3] },
    { id: "d", position: [0.1, 0.2, 1.7] },
    { id: "e", position: [-0.15, -0.2, 2.6] },
    { id: "f", position: [0.05, 0.05, 3.1] },
  ];
  const viewOf = (bodyAt: Rigid) => {
    const placed = cameraAt(saved, bodyThen, bodyAt);
    const seen = cloud.flatMap((marker) => {
      const pixel = project(lens, placed, marker.position);
      return pixel ? [{ pixel, marker }] : [];
    });
    return { bodyAt, anchors: seen };
  };
  const first = viewOf(bodyThen);
  const second = viewOf(bodyNow);
  expect(first.anchors.length).toBeGreaterThanOrEqual(5);
  expect(second.anchors.length).toBeGreaterThanOrEqual(5);
  const tuned = tuneOffset(lens, [first, second]);
  expect(tuned).not.toBeNull();
  if (!tuned) return;
  expect(tuned.rms).toBeLessThan(0.5);
  const again = cameraAt(tuned.pose, tuned.bodyAt, bodyNow);
  for (const anchor of second.anchors) {
    const hit = project(lens, again, anchor.marker.position);
    expect(hit).not.toBeNull();
    if (!hit) return;
    expect(Math.hypot(hit.u - anchor.pixel.u, hit.v - anchor.pixel.v)).toBeLessThan(0.5);
  }
  const savedAt = "2020-01-01T00:00:00.000Z";
  const file = serializeExtrinsic(tuned.pose, tuned.rms, 100, 80, savedAt, "CamViewer", tuned.bodyAt, [first, second]);
  const loaded = parseExtrinsic(file);
  expect(loaded?.views).toHaveLength(2);
  expect(loaded?.views[1]?.anchors.map((item) => item.marker.id)).toEqual(second.anchors.map((item) => item.marker.id));
  const { views: _views, ...withoutViews } = file;
  expect(parseExtrinsic(withoutViews)?.views).toEqual([]);
});
