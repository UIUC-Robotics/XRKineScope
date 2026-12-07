import { expect, it } from "vitest";
import type { Lens, Rigid } from "./anchors";
import {
  debugFigures,
  FIXTURE_AXIS_M,
  fixtureFigures,
  forgetStream,
  parseSample,
  parseSceneMessage,
  poseForBody,
  projectSent,
  rememberSample,
  sceneMessage,
} from "./scene";

function round(pixel: { u: number; v: number } | undefined) {
  return pixel ? { u: Math.round(pixel.u), v: Math.round(pixel.v) } : pixel;
}

const lens: Lens = { fx: 640, fy: 640, cx: 320, cy: 240, k1: 0, k2: 0, p1: 0, p2: 0, k3: 0 };
const identity: Rigid = { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0, 0, 0] };
const shifted: Rigid = { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0, 0, 5] };
const layers = { bodies: true, external: true };

const wand = {
  source: "vrpn",
  stream: "vrpn/Wand",
  kind: "pose",
  frame: "mocap_world",
  data: { position_m: [0, 0, 1], quaternion_xyzw: [0, 0, 0, 1] },
};

it("reads a body pose from a stream with position and orientation", () => {
  const bare = parseSample({
    source: "motive",
    stream: "arm_cam1",
    kind: "pose",
    frame: "mocap_world",
    data: { position_m: [0.2, 0.4, 1], quaternion_xyzw: [0, 0, Math.SQRT1_2, Math.SQRT1_2] },
  });
  const prefixed = parseSample({
    ...wand,
    stream: "vrpn/arm_cam1",
    data: { position_m: [9, 9, 9], quaternion_xyzw: [0, 0, 0, 1] },
  });
  expect(bare).not.toBeNull();
  expect(prefixed).not.toBeNull();
  if (!bare || !prefixed) return;
  const fromStream = poseForBody([bare], "arm_cam1");
  expect(fromStream?.translation).toEqual([0.2, 0.4, 1]);
  expect(fromStream?.rotation.z).toBeCloseTo(Math.SQRT1_2);
  expect(fromStream?.rotation.w).toBeCloseTo(Math.SQRT1_2);
  expect(poseForBody([bare, prefixed], "arm_cam1")?.translation).toEqual([9, 9, 9]);
  expect(poseForBody([bare], "other")).toBeNull();
});

it("keeps the latest sample per stream and drops a bad one", () => {
  const samples = new Map();
  expect(rememberSample(samples, wand)).toBe(true);
  expect(rememberSample(samples, { ...wand, data: { position_m: [0.1, 0, 1], quaternion_xyzw: [0, 0, 0, 1] } })).toBe(true);
  expect(rememberSample(samples, { kind: "pose" })).toBe(false);
  expect(samples.size).toBe(1);
  expect(forgetStream({ forget: true, stream: "vrpn/Wand" })).toBe("vrpn/Wand");
  expect(forgetStream(wand)).toBeNull();
  const parsed = parseSceneMessage(JSON.parse(sceneMessage(samples)));
  expect(parsed).toHaveLength(1);
  expect(parsed?.[0]).toMatchObject({ stream: "vrpn/Wand", position: [0.1, 0, 1] });
});

it("projects a world pose with the camera, and a camera-frame point without it", () => {
  const turned = {
    source: "vrpn",
    stream: "vrpn/Tool",
    kind: "pose",
    frame: "mocap_world",
    data: { position_m: [0, 0, 1], quaternion_xyzw: [0, 0, Math.SQRT1_2, Math.SQRT1_2] },
  };
  const cloud = {
    source: "lab-pc",
    stream: "points/tips",
    kind: "point_cloud",
    frame: "camera",
    data: { positions_m: [[0, 0, 1]] },
  };
  const drawn = projectSent(lens, identity, [parseSample(wand)!, parseSample(turned)!, parseSample(cloud)!], layers);
  const xTips = drawn.triads.map((triad) => [triad.name, round(triad.origin), round(triad.arrows.find((arrow) => arrow.name === "x")?.tip)]);
  expect(xTips).toEqual([
    ["Wand", { u: 320, v: 240 }, { u: 352, v: 240 }],
    ["Tool", { u: 320, v: 240 }, { u: 320, v: 272 }],
  ]);
  expect(projectSent(lens, shifted, [parseSample(cloud)!], layers).dots.map(round)).toEqual([{ u: 320, v: 240 }]);
});

it("hides rigid bodies and sent data on their own switches, and draws a rod centerline", () => {
  const rod = {
    source: "lab-pc",
    stream: "rod/main",
    kind: "posture",
    frame: "mocap_world",
    data: {
      s_m: [0, 0.2],
      positions_m: [[0, 0, 1], [0.2, 0, 1]],
      quaternions_xyzw: [[0, 0, 0, 1], [0, 0, 0, 1]],
    },
  };
  const samples = [parseSample(wand)!, parseSample(rod)!];
  expect(projectSent(lens, identity, samples, { bodies: false, external: false })).toEqual({ dots: [], lines: [], triads: [], fins: [], stations: [] });
  const bodies = projectSent(lens, identity, samples, { bodies: true, external: false });
  expect(bodies.triads.map((triad) => triad.name)).toEqual(["Wand"]);
  expect(bodies.lines).toEqual([]);
  expect(bodies.fins).toEqual([]);
  const sent = projectSent(lens, identity, samples, { bodies: false, external: true });
  expect(sent.lines).toEqual([[{ u: 320, v: 240 }, { u: 448, v: 240 }]]);
  expect(sent.stations.map(round)).toEqual([
    { u: 320, v: 240 },
    { u: 448, v: 240 },
  ]);
  expect(sent.triads).toEqual([]);
  const across = sent.fins.find((fin) => fin.name === "x");
  expect(across?.ribbon.map(round)).toEqual([
    { u: 320, v: 240 },
    { u: 448, v: 240 },
    { u: 499, v: 240 },
    { u: 371, v: 240 },
  ]);
  expect(sent.fins.map((fin) => fin.name)).toEqual(["x", "y", "z"]);
  const longer = projectSent(lens, identity, samples, { bodies: true, external: true }, undefined, 0.6);
  expect(round(longer.fins.find((fin) => fin.name === "x")?.ribbon[3])).toEqual({ u: 371, v: 240 });
  expect(round(longer.triads[0]?.arrows.find((arrow) => arrow.name === "x")?.tip)).toEqual({ u: 704, v: 240 });
  const wider = projectSent(lens, identity, samples, { bodies: true, external: true }, undefined, 0.05, 0.16);
  expect(round(wider.fins.find((fin) => fin.name === "x")?.ribbon[3])).toEqual({ u: 422, v: 240 });
  expect(round(wider.triads[0]?.arrows.find((arrow) => arrow.name === "x")?.tip)).toEqual({ u: 352, v: 240 });
});

it("puts debug points, two turned bodies, and a rod in front of the camera", () => {
  const figures = debugFigures();
  const bodyA = figures.find((sample) => sample.stream === "vrpn/DebugA");
  const bodyB = figures.find((sample) => sample.stream === "vrpn/DebugB");
  const rod = figures.find((sample) => sample.kind === "posture");
  expect(bodyA?.kind).toBe("pose");
  expect(bodyB?.kind).toBe("pose");
  expect(rod?.kind).toBe("posture");
  if (bodyA?.kind !== "pose" || bodyB?.kind !== "pose" || rod?.kind !== "posture") return;
  expect(rod.positions[0]).toEqual(bodyA.position);
  expect(rod.positions[rod.positions.length - 1]).toEqual(bodyB.position);
  const drawn = projectSent(lens, identity, figures, layers, undefined, 0.05, 0.05);
  expect(drawn.dots).toHaveLength(4);
  expect(drawn.lines).toHaveLength(1);
  expect(drawn.fins.map((fin) => fin.name)).toEqual(["x", "y", "z"]);
  expect(drawn.triads).toHaveLength(2);
  const tips = drawn.triads.map((triad) => {
    const x = triad.arrows.find((arrow) => arrow.name === "x");
    const y = triad.arrows.find((arrow) => arrow.name === "y");
    return {
      name: triad.name,
      right: (x?.tip.u ?? 0) > triad.origin.u,
      tilted: Math.abs((x?.tip.v ?? 0) - triad.origin.v) > 1 || Math.abs((y?.tip.u ?? 0) - triad.origin.u) > 1,
    };
  });
  expect(tips).toEqual([
    { name: "DebugA", right: true, tilted: true },
    { name: "DebugB", right: true, tilted: true },
  ]);
  const bodies = projectSent(lens, identity, figures, { bodies: true, external: false }, undefined, 0.05);
  expect(bodies.triads).toHaveLength(2);
  expect(bodies.dots).toEqual([]);
  expect(bodies.fins).toEqual([]);
  const stream = projectSent(lens, identity, figures, { bodies: false, external: true });
  expect(stream.triads).toEqual([]);
  expect(stream.dots).toHaveLength(4);
  expect(stream.fins).toHaveLength(3);
});

it("puts a world pose at one meter and a nearby rod for the fixture glance", () => {
  const fixtures = fixtureFigures();
  expect(fixtures).toEqual([
    expect.objectContaining({ stream: "debug/body", frame: "mocap_world", kind: "pose", position: [1, 1, 1] }),
    expect.objectContaining({ stream: "debug/rod", frame: "mocap_world", kind: "posture" }),
  ]);
  const drawn = projectSent(lens, identity, fixtures, { bodies: false, external: true }, undefined, FIXTURE_AXIS_M);
  expect(drawn.triads).toHaveLength(1);
  expect(drawn.lines).toHaveLength(1);
  expect(drawn.fins).toHaveLength(3);
  expect(round(drawn.triads[0]?.origin)).toEqual({ u: 960, v: 880 });
  expect(round(drawn.triads[0]?.arrows.find((arrow) => arrow.name === "x")?.tip)).toEqual({ u: 1024, v: 880 });
});

it("rejects a posture whose stations disagree", () => {
  expect(parseSample({
    stream: "rod/main",
    kind: "posture",
    frame: "mocap_world",
    data: { positions_m: [[0, 0, 1]], quaternions_xyzw: [[0, 0, 0, 1], [0, 0, 0, 1]] },
  })).toBeNull();
  expect(parseSample({
    stream: "rod/main",
    kind: "posture",
    frame: "mocap_world",
    data: { s_m: [0.2, 0], positions_m: [[0, 0, 1], [0.1, 0, 1]], quaternions_xyzw: [[0, 0, 0, 1], [0, 0, 0, 1]] },
  })).toBeNull();
});
