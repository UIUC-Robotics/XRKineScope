import { expect, it } from "vitest";
import {
  bitmapPoint,
  ringBox,
  initialPhase,
  originAxes,
  parseCloud,
  parseExtrinsic,
  project,
  projectDistorted,
  reduceAnchors,
  cameraAt,
  pairOffset,
  rigidBodyNames,
  serializeExtrinsic,
  solveCameraPose,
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
  expect(originAxes(lens, pose)).toBeNull();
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

it("stores a pair, blocks the same marker, ignores an early solve, and undoes", () => {
  const marker = { id: "a", position: [0, 0, 2] as const };
  const other = { id: "b", position: [0.2, 0, 2] as const };
  let phase = reduceAnchors(initialPhase, { type: "snap", pixel: { u: 10, v: 12 } });
  phase = reduceAnchors(phase, { type: "pick", marker });
  let open = collecting(phase);
  expect(open.anchors).toHaveLength(1);
  expect(open.pending).toBeNull();
  expect(open.notice).toBeNull();

  phase = reduceAnchors(phase, { type: "solved", pose, rms: 0.1 });
  open = collecting(phase);
  expect(open.anchors).toHaveLength(1);

  phase = reduceAnchors(phase, { type: "snap", pixel: { u: 14, v: 16 } });
  phase = reduceAnchors(phase, { type: "pick", marker });
  open = collecting(phase);
  expect(open.notice).toBe("That marker is already paired.");
  expect(open.anchors).toHaveLength(1);
  expect(open.pending).toEqual({ u: 14, v: 16 });

  expect(reduceAnchors(phase, { type: "reset" })).toEqual(initialPhase);

  phase = reduceAnchors(initialPhase, { type: "snap", pixel: { u: 10, v: 12 } });
  phase = reduceAnchors(phase, { type: "pick", marker });
  phase = reduceAnchors(phase, { type: "snap", pixel: { u: 20, v: 22 } });
  phase = reduceAnchors(phase, { type: "pick", marker: other });
  phase = reduceAnchors(phase, { type: "undo" });
  open = collecting(phase);
  expect(open.anchors).toHaveLength(1);
  expect(open.anchors[0]?.marker.id).toBe("a");
});
