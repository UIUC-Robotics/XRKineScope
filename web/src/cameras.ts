import { parseExtrinsic, serializeExtrinsic, type ExtrinsicFile } from "./anchors";
import { parseCalibrationCache, type CalibrationCache } from "./session";

const CAMERA_ID = /^[A-Za-z0-9_-]{1,64}$/;

export type StoredCamera = {
  readonly id: string;
  readonly cache: CalibrationCache | null;
  readonly extrinsic: ExtrinsicFile | null;
};

export type CameraSummary = { readonly id: string; readonly body: string | null };

export function parseCameraId(value: unknown): string | null {
  if (typeof value !== "string" || !CAMERA_ID.test(value)) return null;
  return value;
}

export function cameraIdFrom(stored: string | null, next: () => string): string {
  const kept = parseCameraId(stored);
  if (kept) return kept;
  return parseCameraId(next()) ?? "camera";
}

export function parseCameraStore(value: unknown): StoredCamera[] | null {
  if (!isRecord(value) || !Array.isArray(value.cameras)) return null;
  const cameras: StoredCamera[] = [];
  const seen = new Set<string>();
  for (const item of value.cameras) {
    if (!isRecord(item)) return null;
    const id = parseCameraId(item.id);
    if (!id || seen.has(id)) return null;
    seen.add(id);
    let cache: CalibrationCache | null = null;
    if (item.cache !== undefined && item.cache !== null) {
      cache = parseCalibrationCache(item.cache);
      if (!cache) return null;
    }
    let extrinsic: ExtrinsicFile | null = null;
    if (item.extrinsic !== undefined && item.extrinsic !== null) {
      const parsed = parseExtrinsic(item.extrinsic);
      if (!parsed) return null;
      extrinsic = serializeExtrinsic(
        parsed.pose,
        parsed.rms,
        parsed.width,
        parsed.height,
        parsed.savedAt,
        parsed.body,
        parsed.bodyAt,
      );
    }
    cameras.push({ id, cache, extrinsic });
  }
  return cameras;
}

export function serializeCameraStore(cameras: readonly StoredCamera[]): { cameras: StoredCamera[] } {
  return {
    cameras: cameras.map((camera) => {
      const item: { id: string; cache?: CalibrationCache; extrinsic?: ExtrinsicFile } = { id: camera.id };
      if (camera.cache) item.cache = camera.cache;
      if (camera.extrinsic) item.extrinsic = camera.extrinsic;
      return item as StoredCamera;
    }),
  };
}

export function replaceCamera(cameras: readonly StoredCamera[], next: StoredCamera): StoredCamera[] {
  const index = cameras.findIndex((camera) => camera.id === next.id);
  if (index < 0) return [...cameras, next];
  const copy = cameras.slice();
  copy[index] = next;
  return copy;
}

export function bodyTaken(cameras: readonly StoredCamera[], id: string, body: string | null): boolean {
  if (!body) return false;
  return cameras.some((camera) => camera.id !== id && camera.extrinsic?.body === body);
}

export function cameraSummaries(cameras: readonly StoredCamera[]): CameraSummary[] {
  return cameras.map((camera) => ({ id: camera.id, body: camera.extrinsic?.body ?? null }));
}

export function packFrame(camera: string, jpeg: Uint8Array): Uint8Array {
  const id = new TextEncoder().encode(camera);
  const out = new Uint8Array(2 + id.length + jpeg.length);
  new DataView(out.buffer).setUint16(0, id.length, true);
  out.set(id, 2);
  out.set(jpeg, 2 + id.length);
  return out;
}

export function unpackFrame(buffer: ArrayBuffer): { camera: string; jpeg: ArrayBuffer } | null {
  if (buffer.byteLength < 2) return null;
  const length = new DataView(buffer).getUint16(0, true);
  if (length < 1 || length > 64 || 2 + length > buffer.byteLength) return null;
  const camera = new TextDecoder().decode(new Uint8Array(buffer, 2, length));
  if (!parseCameraId(camera)) return null;
  return { camera, jpeg: buffer.slice(2 + length) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
