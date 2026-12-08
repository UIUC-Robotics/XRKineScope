import { expect, it } from "vitest";
import { markersFromNatNet, natNetFrame } from "./natnet";

function packet(parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const body = new Uint8Array(4 + size);
  const view = new DataView(body.buffer);
  view.setUint16(0, 7, true);
  view.setUint16(2, size, true);
  let offset = 4;
  for (const part of parts) {
    body.set(part, offset);
    offset += part.length;
  }
  return body;
}

function i32(value: number): Uint8Array {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setInt32(0, value, true);
  return bytes;
}

function f32(value: number): Uint8Array {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setFloat32(0, value, true);
  return bytes;
}

function name(value: string): Uint8Array {
  return new Uint8Array([...new TextEncoder().encode(value), 0]);
}

function vec(x: number, y: number, z: number): Uint8Array {
  const bytes = new Uint8Array(12);
  bytes.set(f32(x), 0);
  bytes.set(f32(y), 4);
  bytes.set(f32(z), 8);
  return bytes;
}

it("lists asset markers and unlabeled points, and skips the duplicate all set", () => {
  const arm = new Uint8Array([...name("arm_base"), ...i32(1), ...vec(1, 2, 3)]);
  const all = new Uint8Array([...name("all"), ...i32(1), ...vec(1, 2, 3)]);
  const sets = new Uint8Array(arm.length + all.length);
  sets.set(arm, 0);
  sets.set(all, arm.length);
  const unlabeled = vec(0.25, 0.5, -1.5);
  const frame = packet([i32(10), i32(2), i32(sets.length), sets, i32(1), i32(unlabeled.length), unlabeled]);
  const points = markersFromNatNet(frame);
  expect(points).toEqual([
    { id: "arm_base:0", position_m: [1, 2, 3] },
    { id: "unlabeled:0", position_m: [0.25, 0.5, -1.5] },
  ]);
  expect(markersFromNatNet(new Uint8Array([1, 0, 0, 0]))).toBeNull();
  expect(natNetFrame(frame)?.bodies).toEqual([]);
  expect(natNetFrame(frame)?.sets).toEqual(["arm_base"]);
});

it("reads a rigid body pose after the unlabeled cloud and skips the rest of its record", () => {
  const arm = new Uint8Array([...name("arm_cam1"), ...i32(1), ...vec(1, 2, 3)]);
  const pose = new Uint8Array([
    ...i32(1),
    ...i32(38),
    ...i32(72),
    ...vec(0.25, 0.5, 1.5),
    ...f32(0),
    ...f32(0),
    ...f32(0),
    ...f32(2),
    ...new Uint8Array(44),
  ]);
  const frame = packet([i32(10), i32(1), i32(arm.length), arm, i32(0), i32(0), pose]);
  expect(natNetFrame(frame)?.sets).toEqual(["arm_cam1"]);
  expect(natNetFrame(frame)?.bodies).toEqual([
    { id: 38, position_m: [0.25, 0.5, 1.5], rotation: [0, 0, 0, 1] },
  ]);
});
