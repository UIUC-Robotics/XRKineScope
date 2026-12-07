import { expect, it } from "vitest";
import { poseMoved, VrpnSession, type VrpnPose } from "./vrpn";

function message(sender: number, type: number, payload: Uint8Array): Uint8Array {
  const pad = (8 - (payload.byteLength % 8)) % 8;
  const bytes = new Uint8Array(24 + payload.byteLength + pad);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 24 + payload.byteLength, false);
  view.setInt32(12, sender, false);
  view.setInt32(16, type, false);
  bytes.set(payload, 24);
  return bytes;
}

function named(text: string): Uint8Array {
  const chars = new TextEncoder().encode(`${text}\0`);
  const payload = new Uint8Array(4 + chars.byteLength);
  new DataView(payload.buffer).setUint32(0, chars.byteLength, false);
  payload.set(chars, 4);
  return payload;
}

function tracker(x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number): Uint8Array {
  const payload = new Uint8Array(64);
  const view = new DataView(payload.buffer);
  view.setFloat64(8, x, false);
  view.setFloat64(16, y, false);
  view.setFloat64(24, z, false);
  view.setFloat64(32, qx, false);
  view.setFloat64(40, qy, false);
  view.setFloat64(48, qz, false);
  view.setFloat64(56, qw, false);
  return payload;
}

it("ignores a repeated pose and keeps one whose position changed", () => {
  const pose: VrpnPose = { name: "Wand", position: [0.25, 0, 1], rotation: [0, 0, 0, 1] };
  expect(poseMoved(pose, pose)).toBe(false);
  expect(poseMoved(pose, { ...pose, rotation: [0, 0, 0, -1] })).toBe(false);
  expect(poseMoved(pose, { ...pose, position: [0.25, 0.01, 1] })).toBe(true);
});

it("reads a tracker pose after the sender and type are named", () => {
  const session = new VrpnSession();
  expect(session.note(message(4, -2, named("vrpn_Tracker Pos_Quat")))).toBeNull();
  expect(session.note(message(7, -1, named("Wand")))).toBeNull();
  expect(session.note(message(7, 4, tracker(0.25, 0, 1, 0, 0, 0, 2)))).toEqual({
    name: "Wand",
    position: [0.25, 0, 1],
    rotation: [0, 0, 0, 1],
  });
  expect(session.note(message(7, 9, tracker(0, 0, 1, 0, 0, 0, 1)))).toBeNull();
});
