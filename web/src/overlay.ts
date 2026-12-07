import { projectDistorted, type Lens, type Marker, type Pixel, type Rigid } from "./anchors";
import { parseCameraId } from "./cameras";
import { readLook, type PictureLook } from "./control";
import type { CalibrationCache } from "./session";

export type FrameStamp = { readonly mediaTime: number; readonly date: number };

export type TimedMarkers = { readonly date: number; readonly markers: readonly Marker[] };

export type TakeRequest = {
  readonly file: string;
  readonly takeId: string;
  readonly startedDate: number;
  readonly width: number;
  readonly height: number;
  readonly frameRate: number | null;
  readonly frames: readonly FrameStamp[];
  readonly camera: string | null;
  readonly look: PictureLook | null;
  readonly overlay: string | null;
  readonly painted: boolean;
  readonly glyphPx: number;
};

const FILE_NAME = /^(?:[A-Za-z0-9_-]{1,64}\/)?clip-\d+\.(mp4|webm|mov|ogv)$/;
const TAKE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function lensOnFrame(cache: CalibrationCache, width: number, height: number): Lens | null {
  if (!(cache.width > 0) || !(cache.height > 0) || !(width > 0) || !(height > 0)) return null;
  const sx = width / cache.width;
  const sy = height / cache.height;
  return {
    fx: cache.fx * sx,
    fy: cache.fy * sy,
    cx: cache.cx * sx,
    cy: cache.cy * sy,
    k1: cache.k1,
    k2: cache.k2,
    p1: cache.p1,
    p2: cache.p2,
    k3: cache.k3,
  };
}

// shortcut: frame i is the first camera callback plus i/fps, read packet timestamps if the dots drift.
export function mediaTimeAt(stamps: readonly FrameStamp[], frame: number, fps: number): number {
  if (!(fps > 0) || frame < 0) return 0;
  const origin = stamps.length > 0 ? stamps[0].mediaTime : 0;
  return origin + frame / fps;
}

export function dateForMediaTime(stamps: readonly FrameStamp[], mediaTime: number, startedDate: number): number {
  const first = stamps[0];
  const last = stamps[stamps.length - 1];
  if (!first || !last) return startedDate + mediaTime * 1000;
  if (!(last.mediaTime > first.mediaTime)) return first.date + (mediaTime - first.mediaTime) * 1000;
  if (stamps.length === 1 || mediaTime <= first.mediaTime) return first.date + (mediaTime - first.mediaTime) * 1000;
  if (mediaTime >= last.mediaTime) return last.date + (mediaTime - last.mediaTime) * 1000;
  let lo = 0;
  let hi = stamps.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const stamp = stamps[mid];
    if (stamp && stamp.mediaTime <= mediaTime) lo = mid;
    else hi = mid;
  }
  const left = stamps[lo];
  const right = stamps[hi];
  if (!left || !right || !(right.mediaTime > left.mediaTime)) return left?.date ?? startedDate;
  const t = (mediaTime - left.mediaTime) / (right.mediaTime - left.mediaTime);
  return left.date + (right.date - left.date) * t;
}

export function markersNearest(samples: readonly TimedMarkers[], date: number): readonly Marker[] {
  if (samples.length === 0) return [];
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const sample = samples[mid];
    if (sample && sample.date < date) lo = mid + 1;
    else hi = mid;
  }
  const next = samples[lo];
  const prev = samples[lo - 1];
  if (!next) return [];
  if (!prev) return next.markers;
  return date - prev.date <= next.date - date ? prev.markers : next.markers;
}

export function dotsForFrame(
  lens: Lens,
  pose: Rigid,
  samples: readonly TimedMarkers[],
  stamps: readonly FrameStamp[],
  phoneDate: number,
  serverDate: number,
  mediaTime: number,
): Pixel[] {
  const onPhone = dateForMediaTime(stamps, mediaTime, phoneDate);
  const onServer = serverDate + (onPhone - phoneDate);
  const dots: Pixel[] = [];
  for (const marker of markersNearest(samples, onServer)) {
    const pixel = projectDistorted(lens, pose, marker.position);
    if (pixel) dots.push(pixel);
  }
  return dots;
}

export function parseTake(value: unknown): TakeRequest | null {
  if (!isRecord(value)) return null;
  if (typeof value.file !== "string" || !FILE_NAME.test(value.file)) return null;
  if (typeof value.takeId !== "string" || !TAKE_ID.test(value.takeId)) return null;
  if (typeof value.startedDate !== "number" || !Number.isFinite(value.startedDate)) return null;
  const width = value.width;
  const height = value.height;
  if (typeof width !== "number" || typeof height !== "number" || !Number.isInteger(width) || !Number.isInteger(height)) {
    return null;
  }
  if (width < 2 || height < 2) return null;
  let frameRate: number | null = null;
  if (value.frameRate !== null && value.frameRate !== undefined) {
    if (typeof value.frameRate !== "number" || !(value.frameRate > 0) || !Number.isFinite(value.frameRate)) return null;
    frameRate = value.frameRate;
  }
  let camera: string | null = null;
  if (value.camera !== undefined && value.camera !== null) {
    camera = parseCameraId(value.camera);
    if (!camera) return null;
  }
  const slash = value.file.indexOf("/");
  const folder = slash === -1 ? null : value.file.slice(0, slash);
  if (folder) {
    if (camera && camera !== folder) return null;
    camera = folder;
  }
  const hasLook = "contrast" in value || "opacity" in value || "debug" in value || "stream" in value;
  const look = hasLook ? readLook(value) : null;
  if (hasLook && !look) return null;
  let overlay: string | null = null;
  if (value.overlay !== undefined && value.overlay !== null) {
    if (typeof value.overlay !== "string" || value.overlay.length === 0 || value.overlay.length > 40_000_000) return null;
    overlay = value.overlay;
  }
  let painted = false;
  if (value.painted !== undefined) {
    if (typeof value.painted !== "boolean") return null;
    painted = value.painted;
  }
  let glyphPx = 1;
  if (value.glyphPx !== undefined) {
    if (typeof value.glyphPx !== "number" || !Number.isFinite(value.glyphPx) || value.glyphPx < 0.05 || value.glyphPx > 64) {
      return null;
    }
    glyphPx = value.glyphPx;
  }
  if (!Array.isArray(value.frames) || value.frames.length > 200_000) return null;
  const frames: FrameStamp[] = [];
  for (const frame of value.frames) {
    if (!isRecord(frame) || typeof frame.mediaTime !== "number" || typeof frame.date !== "number") return null;
    if (!Number.isFinite(frame.mediaTime) || !Number.isFinite(frame.date)) return null;
    frames.push({ mediaTime: frame.mediaTime, date: frame.date });
  }
  return {
    file: value.file,
    takeId: value.takeId,
    startedDate: value.startedDate,
    width,
    height,
    frameRate,
    frames,
    camera,
    look,
    overlay,
    painted,
    glyphPx,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
