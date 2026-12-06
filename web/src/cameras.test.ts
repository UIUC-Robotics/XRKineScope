import { expect, it } from "vitest";
import { serializeExtrinsic } from "./anchors";
import {
  bodyTaken,
  cameraIdFrom,
  packFrame,
  parseCameraStore,
  replaceCamera,
  serializeCameraStore,
  unpackFrame,
  type StoredCamera,
} from "./cameras";
import type { CalibrationCache } from "./session";

const cache: CalibrationCache = {
  fx: 1,
  fy: 1,
  cx: 1,
  cy: 1,
  k1: 0,
  k2: 0,
  p1: 0,
  p2: 0,
  k3: 0,
  width: 2,
  height: 2,
  rms: 0.1,
  board: { innerCols: 9, innerRows: 6, squareSizeM: 0.025 },
  viewCount: 4,
  savedAt: "2020-01-01T00:00:00.000Z",
};

function pose(body: string): StoredCamera["extrinsic"] {
  return serializeExtrinsic(
    { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0, 0, 0] },
    0.1,
    10,
    10,
    "2020-01-01T00:00:00.000Z",
    body,
    { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [1, 2, 3] },
  );
}

it("keeps a camera id and rejects a second camera on the same rigid body", () => {
  expect(cameraIdFrom("phone-a", () => "other")).toBe("phone-a");
  expect(cameraIdFrom("bad id", () => "phone-b")).toBe("phone-b");
  const first: StoredCamera = { id: "phone-a", cache, extrinsic: pose("CamViewer") };
  const stored = parseCameraStore(serializeCameraStore([first]));
  expect(stored).toEqual([first]);
  const withSecond = replaceCamera(stored ?? [], { id: "phone-b", cache: null, extrinsic: pose("Wand") });
  expect(bodyTaken(withSecond, "phone-b", "CamViewer")).toBe(true);
  expect(bodyTaken(withSecond, "phone-a", "CamViewer")).toBe(false);
  expect(parseCameraStore({ cameras: [{ id: "phone-a" }, { id: "phone-a" }] })).toBeNull();
});

it("packs a frame with the camera that sent it", () => {
  const jpeg = new Uint8Array([1, 2, 3, 4]);
  const packed = packFrame("phone-a", jpeg);
  const copy = new ArrayBuffer(packed.byteLength);
  new Uint8Array(copy).set(packed);
  const frame = unpackFrame(copy);
  expect(frame?.camera).toBe("phone-a");
  expect(new Uint8Array(frame?.jpeg ?? new ArrayBuffer(0))).toEqual(jpeg);
  expect(unpackFrame(new Uint8Array([0, 0]).buffer)).toBeNull();
});
