import { parseCameraId } from "./cameras";

export type CaptureCommand = "photo" | "record" | "record_start" | "record_stop" | "sync";

export type CameraLink = { readonly id: string; readonly recording: boolean };

export type CaptureNote = {
  status?: string;
  recording?: boolean;
  date?: number;
  takeId?: string;
  camera?: string;
  motion?: string;
  still?: boolean;
};

export const AXIS_M = 0.05;
export const FIN_M = 0.08;
export const MARKER_PX = 4;
export const AXIS_MIN_M = 0.02;
export const AXIS_MAX_M = 2;
export const FIN_MIN_M = 0.001;
export const FIN_MAX_M = 0.08;
export const MARKER_MIN_PX = 1;
export const MARKER_MAX_PX = 48;

export type PictureLook = {
  readonly contrast: number;
  readonly opacity: number;
  readonly debug: boolean;
  readonly fixture: boolean;
  readonly stream: boolean;
  readonly origin: boolean;
  readonly bodies: boolean;
  readonly axes: boolean;
  readonly markers: boolean;
  readonly gridCartesian: boolean;
  readonly gridCylinder: boolean;
  readonly axisM: number;
  readonly finM: number;
  readonly markerPx: number;
};

// Scroll up lengthens the axes. Option-scroll lengthens the fins. Shift-scroll changes the marker size.
export function scrollGlyphs(
  axisM: number,
  finM: number,
  markerPx: number,
  deltaX: number,
  deltaY: number,
  shift: boolean,
  alt = false,
  deltaMode = 0,
): { readonly axisM: number; readonly finM: number; readonly markerPx: number } {
  const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1;
  const raw = (shift && deltaY === 0 ? deltaX : deltaY) * unit;
  if (shift) return { axisM, finM, markerPx: stepGlyph(markerPx, raw, MARKER_MIN_PX, MARKER_MAX_PX) };
  if (alt) return { axisM, finM: stepGlyph(finM, raw, FIN_MIN_M, FIN_MAX_M), markerPx };
  return { axisM: stepGlyph(axisM, raw, AXIS_MIN_M, AXIS_MAX_M), finM, markerPx };
}

export type TextRoute =
  | { kind: "join"; role: "phone" | "desktop"; camera: string | null }
  | { kind: "command"; command: CaptureCommand; camera: string | null; look: PictureLook | null }
  | { kind: "note"; note: CaptureNote }
  | { kind: "look"; look: PictureLook }
  | { kind: "drop" };

export function textRoute(role: "phone" | "desktop" | null, text: string): TextRoute {
  const joined = parseRole(text);
  if (joined) return { kind: "join", role: joined.role, camera: joined.camera };
  if (role === "desktop") {
    const command = parseCommand(text);
    if (command) return { kind: "command", command: command.command, camera: command.camera, look: command.look };
    const look = parseLook(text);
    if (look) return { kind: "look", look };
  }
  if (role === "phone") {
    const note = parseNote(text);
    if (note) return { kind: "note", note };
  }
  return { kind: "drop" };
}

export function readLook(value: Record<string, unknown>): PictureLook | null {
  const contrast = value.contrast;
  const opacity = value.opacity;
  const debug = value.debug;
  const stream = value.stream;
  if (typeof contrast !== "number" || !Number.isFinite(contrast) || contrast < 0 || contrast > 2) return null;
  if (typeof opacity !== "number" || !Number.isFinite(opacity) || opacity < 0 || opacity > 1) return null;
  if (typeof debug !== "boolean" || typeof stream !== "boolean") return null;
  const fixture = value.fixture === undefined ? false : value.fixture;
  const origin = value.origin === undefined ? true : value.origin;
  const bodies = value.bodies === undefined ? true : value.bodies;
  const axes = value.axes === undefined ? bodies : value.axes;
  const markers = value.markers === undefined ? true : value.markers;
  const gridCartesian = value.gridCartesian === undefined ? false : value.gridCartesian;
  const gridCylinder = value.gridCylinder === undefined ? false : value.gridCylinder;
  const axisM = value.axisM === undefined ? AXIS_M : value.axisM;
  const finM = value.finM === undefined ? FIN_M : value.finM;
  const markerPx = value.markerPx === undefined ? MARKER_PX : value.markerPx;
  if (
    typeof fixture !== "boolean" ||
    typeof origin !== "boolean" ||
    typeof bodies !== "boolean" ||
    typeof axes !== "boolean" ||
    typeof markers !== "boolean" ||
    typeof gridCartesian !== "boolean" ||
    typeof gridCylinder !== "boolean"
  ) {
    return null;
  }
  if (!glyphInRange(axisM, AXIS_MIN_M, AXIS_MAX_M) || !glyphInRange(finM, FIN_MIN_M, FIN_MAX_M)) return null;
  if (!glyphInRange(markerPx, MARKER_MIN_PX, MARKER_MAX_PX)) return null;
  return {
    contrast,
    opacity,
    debug,
    fixture,
    stream,
    origin,
    bodies,
    axes,
    markers,
    gridCartesian,
    gridCylinder,
    axisM,
    finM,
    markerPx,
  };
}

function glyphInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function stepGlyph(current: number, delta: number, min: number, max: number): number {
  if (!Number.isFinite(current) || !Number.isFinite(delta) || delta === 0) return current;
  const next = current * Math.exp(delta * -0.0015);
  if (!Number.isFinite(next)) return current;
  return Math.min(max, Math.max(min, next));
}

export function parseLook(text: string): PictureLook | null {
  const value = readObject(text);
  if (!value || "command" in value) return null;
  return readLook(value);
}

export function parseCommand(text: string): { command: CaptureCommand; camera: string | null; look: PictureLook | null } | null {
  const value = readObject(text);
  if (!value) return null;
  if (
    value.command !== "photo" &&
    value.command !== "record" &&
    value.command !== "record_start" &&
    value.command !== "record_stop" &&
    value.command !== "sync"
  ) {
    return null;
  }
  const hasLook = "contrast" in value || "opacity" in value || "debug" in value || "stream" in value;
  const look = hasLook ? readLook(value) : null;
  if (hasLook && !look) return null;
  if (value.camera === undefined) return { command: value.command, camera: null, look };
  const camera = parseCameraId(value.camera);
  if (!camera) return null;
  return { command: value.command, camera, look };
}

export function parseCameraLinks(text: string): readonly CameraLink[] | null {
  const value = readObject(text);
  if (!value || !Array.isArray(value.cameras)) return null;
  const links: CameraLink[] = [];
  const seen = new Set<string>();
  for (const item of value.cameras) {
    if (!isRecord(item)) return null;
    const id = parseCameraId(item.id);
    if (!id || seen.has(id) || typeof item.recording !== "boolean") return null;
    seen.add(id);
    links.push({ id, recording: item.recording });
  }
  return links;
}

export function parseNote(text: string): CaptureNote | null {
  const value = readObject(text);
  if (!value) return null;
  const note: CaptureNote = {};
  if (typeof value.status === "string") note.status = value.status;
  if (typeof value.recording === "boolean") note.recording = value.recording;
  if (typeof value.date === "number" && Number.isFinite(value.date)) note.date = value.date;
  if (typeof value.takeId === "string" && value.takeId.length > 0 && value.takeId.length < 80) note.takeId = value.takeId;
  if (value.camera !== undefined) {
    const camera = parseCameraId(value.camera);
    if (!camera) return null;
    note.camera = camera;
  }
  if (typeof value.motion === "string" && value.motion.length > 0 && value.motion.length <= 500) note.motion = value.motion;
  if (value.still === true) note.still = true;
  if (note.status === undefined && note.recording === undefined && note.motion === undefined && note.still !== true) return null;
  return note;
}

function parseRole(text: string): { role: "phone" | "desktop"; camera: string | null } | null {
  const value = readObject(text);
  if (!value) return null;
  if (value.role === "desktop") return { role: "desktop", camera: null };
  if (value.role !== "phone") return null;
  if (value.camera === undefined) return { role: "phone", camera: null };
  const camera = parseCameraId(value.camera);
  if (!camera) return null;
  return { role: "phone", camera };
}

function readObject(text: string): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
