import { expect, it } from "vitest";
import type { Extrinsic } from "./anchors";
import { markersAt, paintTakeFrame, scenesAt } from "./compose";
import type { CalibrationCache } from "./session";

const identity: Extrinsic = {
  pose: { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0, 0, 0] },
  rms: 0.1,
  width: 64,
  height: 64,
  savedAt: "2020-01-01T00:00:00.000Z",
  body: null,
  bodyAt: null,
  views: [],
};

const cache = {
  fx: 64,
  fy: 64,
  cx: 32,
  cy: 32,
  k1: 0,
  k2: 0,
  p1: 0,
  p2: 0,
  k3: 0,
  width: 64,
  height: 64,
  rms: 0.1,
  board: { innerCols: 9, innerRows: 6, squareSizeM: 0.025 },
  viewCount: 4,
  savedAt: "2020-01-01T00:00:00.000Z",
} satisfies CalibrationCache;

function look(contrast: number) {
  return {
    contrast,
    opacity: 1,
    debug: false,
    fixture: false,
    stream: true,
    origin: false,
    bodies: false,
    axes: false,
    markers: false,
    gridCartesian: false,
    gridCylinder: false,
    axisM: 0.3,
    finM: 0.08,
    markerPx: 4,
  };
}

it("bakes the contrast and overlay from the time they changed", () => {
  const varied = new Uint8Array(64 * 64 * 3);
  for (let index = 0; index < varied.length; index += 3) {
    const value = (index / 3) % 2 === 0 ? 0 : 255;
    varied[index] = value;
    varied[index + 1] = value;
    varied[index + 2] = value;
  }
  const early = varied.slice();
  const late = varied.slice();
  const looks = [
    { date: 0, look: look(1) },
    { date: 1000, look: look(0) },
  ];
  paintTakeFrame(early, 64, 64, 100, cache, identity, looks, [], [], null);
  paintTakeFrame(late, 64, 64, 1000, cache, identity, looks, [], [], null);
  expect(spread(early)).toBeGreaterThan(200);
  expect(spread(late)).toBeLessThan(8);

  const before = new Uint8Array(64 * 64 * 3).fill(128);
  const after = before.slice();
  const scenes = [
    { date: 0, samples: [] },
    {
      date: 1000,
      samples: [
        {
          stream: "pose/tip",
          source: "stream",
          frame: "camera" as const,
          kind: "pose" as const,
          position: [0, 0, 1] as const,
          rotation: [0, 0, 0, 1] as const,
        },
      ],
    },
  ];
  const shown = [{ date: 0, look: look(1) }];
  paintTakeFrame(before, 64, 64, 100, cache, identity, shown, [], scenes, null);
  paintTakeFrame(after, 64, 64, 1000, cache, identity, shown, [], scenes, null);
  expect(chroma(before)).toBe(0);
  expect(chroma(after)).toBeGreaterThan(20);
});

it("slides a rigid marker between samples and keeps unlabeled points on the nearer cloud", () => {
  const samples = [
    {
      date: 0,
      markers: [
        { id: "arm:0", position: [0, 0, 1] as const },
        { id: "unlabeled:0", position: [0, 0, 2] as const },
      ],
    },
    {
      date: 100,
      markers: [
        { id: "arm:0", position: [10, 0, 1] as const },
        { id: "unlabeled:0", position: [4, 0, 2] as const },
      ],
    },
  ];
  const early = markersAt(samples, 25);
  expect(early.find((marker) => marker.id === "arm:0")?.position).toEqual([2.5, 0, 1]);
  expect(early.find((marker) => marker.id === "unlabeled:0")?.position).toEqual([0, 0, 2]);
  expect(markersAt(samples, 75).find((marker) => marker.id === "unlabeled:0")?.position).toEqual([4, 0, 2]);

  const scenes = [
    {
      date: 0,
      samples: [
        {
          stream: "vrpn/arm",
          source: "vrpn",
          frame: "mocap_world" as const,
          kind: "pose" as const,
          position: [0, 0, 0] as const,
          rotation: [0, 0, 0, 1] as const,
        },
      ],
    },
    {
      date: 100,
      samples: [
        {
          stream: "vrpn/arm",
          source: "vrpn",
          frame: "mocap_world" as const,
          kind: "pose" as const,
          position: [10, 0, 0] as const,
          rotation: [0, 0, 1, 0] as const,
        },
      ],
    },
  ];
  const mid = scenesAt(scenes, 50)[0];
  expect(mid?.kind).toBe("pose");
  if (mid?.kind === "pose") {
    expect(mid.position[0]).toBeCloseTo(5);
    expect(mid.rotation[2]).toBeCloseTo(Math.SQRT1_2);
    expect(mid.rotation[3]).toBeCloseTo(Math.SQRT1_2);
  }
});

it("grows baked markers and arrows with the same sizes as the screen", () => {
  const point = [{ date: 0, markers: [{ id: "unlabeled:0", position: [0, 0, 1] as const }] }];
  const small = new Uint8Array(64 * 64 * 3);
  const large = small.slice();
  const scaled = small.slice();
  paintTakeFrame(small, 64, 64, 0, cache, identity, [{ date: 0, look: { ...look(1), markers: true, markerPx: 4 } }], point, [], null, 1);
  paintTakeFrame(large, 64, 64, 0, cache, identity, [{ date: 0, look: { ...look(1), markers: true, markerPx: 12 } }], point, [], null, 1);
  paintTakeFrame(scaled, 64, 64, 0, cache, identity, [{ date: 0, look: { ...look(1), markers: true, markerPx: 4 } }], point, [], null, 2);
  expect(ink(large)).toBeGreaterThan(ink(small) * 3);
  expect(ink(scaled)).toBeGreaterThan(ink(small) * 2);

  const pose = [
    {
      date: 0,
      samples: [
        {
          stream: "vrpn/arm",
          source: "vrpn",
          frame: "camera" as const,
          kind: "pose" as const,
          position: [0, 0, 1] as const,
          rotation: [0, 0, 0, 1] as const,
        },
      ],
    },
  ];
  const short = new Uint8Array(64 * 64 * 3);
  const long = short.slice();
  const hidden = short.slice();
  paintTakeFrame(short, 64, 64, 0, cache, identity, [{ date: 0, look: { ...look(1), stream: true, axes: true, axisM: 0.15 } }], [], pose, null, 1);
  paintTakeFrame(long, 64, 64, 0, cache, identity, [{ date: 0, look: { ...look(1), stream: true, axes: true, axisM: 0.6 } }], [], pose, null, 1);
  paintTakeFrame(hidden, 64, 64, 0, cache, identity, [{ date: 0, look: { ...look(1), stream: true, axes: false, axisM: 0.6 } }], [], pose, null, 1);
  expect(ink(long)).toBeGreaterThan(ink(short));
  expect(ink(hidden)).toBe(0);
});

function spread(rgb: Uint8Array): number {
  let min = 255;
  let max = 0;
  for (let index = 0; index < rgb.length; index += 3) {
    const luma = ((rgb[index] ?? 0) + (rgb[index + 1] ?? 0) + (rgb[index + 2] ?? 0)) / 3;
    if (luma < min) min = luma;
    if (luma > max) max = luma;
  }
  return max - min;
}

function ink(rgb: Uint8Array): number {
  let count = 0;
  for (let index = 0; index < rgb.length; index += 3) {
    if ((rgb[index] ?? 0) + (rgb[index + 1] ?? 0) + (rgb[index + 2] ?? 0) > 0) count += 1;
  }
  return count;
}

function chroma(rgb: Uint8Array): number {
  let ink = 0;
  for (let index = 0; index < rgb.length; index += 3) {
    const red = rgb[index] ?? 0;
    const green = rgb[index + 1] ?? 0;
    const blue = rgb[index + 2] ?? 0;
    const luma = (red + green + blue) / 3;
    if (Math.abs(red - luma) + Math.abs(green - luma) + Math.abs(blue - luma) > 40) ink += 1;
  }
  return ink;
}
