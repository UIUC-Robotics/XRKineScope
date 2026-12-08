export type CameraRequest = {
  video: MediaTrackConstraints;
  minShort: number;
  minLong: number;
};

// Exact sizes fail fast when the phone has no such mode. 4:3 matches the saved lens.
// shortcut: 4K collect can stall OpenCV.js, drop 3840×2160 if Collect stops finishing.
export const cameraRequests: CameraRequest[] = [
  { video: { facingMode: { ideal: "environment" }, width: { exact: 1920 }, height: { exact: 1440 } }, minShort: 1440, minLong: 1920 },
  { video: { facingMode: { ideal: "environment" }, width: { exact: 1440 }, height: { exact: 1080 } }, minShort: 1080, minLong: 1440 },
  { video: { facingMode: { ideal: "environment" }, width: { exact: 1280 }, height: { exact: 960 } }, minShort: 960, minLong: 1280 },
  { video: { facingMode: { ideal: "environment" }, width: { exact: 3840 }, height: { exact: 2160 } }, minShort: 2160, minLong: 3840 },
  { video: { facingMode: { ideal: "environment" }, width: { exact: 1920 }, height: { exact: 1080 } }, minShort: 1080, minLong: 1920 },
  { video: { facingMode: { ideal: "environment" }, width: { exact: 1280 }, height: { exact: 720 } }, minShort: 720, minLong: 1280 },
  {
    video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } },
    minShort: 720,
    minLong: 1280,
  },
  { video: { facingMode: { ideal: "environment" } }, minShort: 0, minLong: 0 },
];

export function frameFits(width: number, height: number, request: CameraRequest): boolean {
  if (request.minShort === 0 && request.minLong === 0) return true;
  if (width === 0 || height === 0) return true;
  const short = Math.min(width, height);
  const long = Math.max(width, height);
  return short >= request.minShort * 0.95 && long >= request.minLong * 0.95;
}

export function sameFrameShape(
  width: number,
  height: number,
  cacheWidth: number,
  cacheHeight: number,
): boolean {
  if (width === 0 || height === 0 || cacheWidth === 0 || cacheHeight === 0) return false;
  const frame = Math.max(width, height) / Math.min(width, height);
  const cached = Math.max(cacheWidth, cacheHeight) / Math.min(cacheWidth, cacheHeight);
  return Math.abs(frame - cached) / cached < 0.03;
}

// shortcut: 0.35 bits per pixel, cap 50 Mbps. Raise the cap if the file still looks soft and the phone accepts it.
export function recordBits(width: number, height: number, fps: number): number {
  return Math.min(50_000_000, Math.round(width * height * fps * 0.35));
}

// JPEG readback on the phone. 20 fps while watching, 10 fps while the encoder is running.
export const PREVIEW_IDLE_MS = 50;
export const PREVIEW_LONG_SIDE = 960;
// shortcut: 1920 long side, a 4K still stalls undistort, raise this if the frozen frame is still soft.
export const SYNC_LONG_SIDE = 1920;
export const SYNC_JPEG_QUALITY = 0.92;
export const PREVIEW_RECORD_MS = 100;

export function previewDue(recording: boolean, elapsedMs: number): boolean {
  if (!recording) return true;
  return elapsedMs >= PREVIEW_RECORD_MS;
}

export function isPermissionError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("name" in error)) return false;
  return error.name === "NotAllowedError" || error.name === "SecurityError" || error.name === "PermissionDeniedError";
}
