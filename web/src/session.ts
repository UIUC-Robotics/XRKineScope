export type Point = { x: number; y: number };

export type BoardSpec = {
  innerCols: number;
  innerRows: number;
  squareSizeM: number;
};

export type View = {
  width: number;
  height: number;
  corners: Point[];
};

export type CalibrationCache = {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  k1: number;
  k2: number;
  p1: number;
  p2: number;
  k3: number;
  width: number;
  height: number;
  rms: number;
  board: BoardSpec;
  viewCount: number;
  savedAt: string;
};

export type Session =
  | { kind: "ready"; cache: CalibrationCache | null; notice: string | null }
  | {
      kind: "capturing";
      board: BoardSpec;
      views: View[];
      cache: CalibrationCache | null;
      notice: string | null;
    }
  | {
      kind: "solving";
      board: BoardSpec;
      views: [View, View, View, View, ...View[]];
      cache: CalibrationCache | null;
    };

export type FrameHit = {
  corners: Point[];
  width: number;
  height: number;
};

export type SessionEvent =
  | { type: "loaded"; cache: CalibrationCache | null }
  | { type: "start"; board: BoardSpec }
  | { type: "set-board"; board: BoardSpec }
  | { type: "accept"; hit: FrameHit }
  | { type: "undo" }
  | { type: "reset" }
  | { type: "stop" }
  | { type: "leave" }
  | { type: "saved"; cache: CalibrationCache }
  | { type: "solve-failed"; notice: string };

export const MIN_VIEWS = 4;
export const MAX_VIEWS = 30;
export const MIN_SHIFT_PX = 15;

export const DEFAULT_BOARD: BoardSpec = {
  innerCols: 9,
  innerRows: 6,
  squareSizeM: 0.025,
};

export const initialSession: Session = {
  kind: "ready",
  cache: null,
  notice: null,
};

const SHORT_STOP = "Need at least 4 different views. The saved calibration was kept.";
const SIZE_CHANGED = "Camera size changed. Earlier views were dropped.";
const TOO_CLOSE = "This view is too close to one already kept.";
const FULL = "30 views are already kept.";
const INCOMPLETE = "The frame does not have every inner corner.";

export function reduceSession(session: Session, event: SessionEvent): Session {
  switch (event.type) {
    case "loaded":
      return onLoaded(session, event.cache);
    case "start":
      return onStart(session, event.board);
    case "set-board":
      return onSetBoard(session, event.board);
    case "accept":
      return onAccept(session, event.hit);
    case "undo":
      return onUndo(session);
    case "reset":
      return onReset(session);
    case "stop":
      return onStop(session);
    case "leave":
      return onLeave(session);
    case "saved":
      return onSaved(session, event.cache);
    case "solve-failed":
      return onSolveFailed(session, event.notice);
    default:
      return assertNever(event);
  }
}

export function parseCalibrationCache(value: unknown): CalibrationCache | null {
  if (!isRecord(value)) return null;
  const numbers = readNumbers(value);
  const width = positiveInt(value.width);
  const height = positiveInt(value.height);
  const viewCount = positiveInt(value.viewCount);
  if (!numbers || width === null || height === null || viewCount === null) return null;
  if (typeof value.savedAt !== "string") return null;
  const board = parseBoard(value.board);
  if (!board) return null;
  return {
    fx: numbers.fx,
    fy: numbers.fy,
    cx: numbers.cx,
    cy: numbers.cy,
    k1: numbers.k1,
    k2: numbers.k2,
    p1: numbers.p1,
    p2: numbers.p2,
    k3: numbers.k3,
    rms: numbers.rms,
    width,
    height,
    viewCount,
    savedAt: value.savedAt,
    board,
  };
}

function onLoaded(session: Session, cache: CalibrationCache | null): Session {
  if (session.kind !== "ready") return session;
  return { kind: "ready", cache, notice: session.notice };
}

function onStart(session: Session, board: BoardSpec): Session {
  if (session.kind !== "ready") return session;
  return {
    kind: "capturing",
    board,
    views: [],
    cache: session.cache,
    notice: null,
  };
}

function onSetBoard(session: Session, board: BoardSpec): Session {
  if (session.kind !== "capturing") return session;
  const shapeChanged =
    board.innerCols !== session.board.innerCols || board.innerRows !== session.board.innerRows;
  if (!shapeChanged) return { ...session, board };
  return { ...session, board, views: [] };
}

function onAccept(session: Session, hit: FrameHit): Session {
  if (session.kind !== "capturing") return session;
  const expected = session.board.innerCols * session.board.innerRows;
  if (hit.corners.length !== expected) return { ...session, notice: INCOMPLETE };
  const corners = hit.corners.map((point) => ({ x: point.x, y: point.y }));
  const view: View = { width: hit.width, height: hit.height, corners };
  const existing = session.views[0];
  if (existing !== undefined && (existing.width !== hit.width || existing.height !== hit.height)) {
    return { ...session, views: [view], notice: SIZE_CHANGED };
  }
  if (session.views.length >= MAX_VIEWS) return { ...session, notice: FULL };
  const novel = session.views.every((stored) => meanDistance(corners, stored.corners) > MIN_SHIFT_PX);
  if (!novel) return { ...session, notice: TOO_CLOSE };
  return { ...session, views: [...session.views, view], notice: null };
}

function onUndo(session: Session): Session {
  if (session.kind !== "capturing" || session.views.length === 0) return session;
  return { ...session, views: session.views.slice(0, -1), notice: null };
}

function onReset(session: Session): Session {
  if (session.kind !== "capturing" || session.views.length === 0) return session;
  return { ...session, views: [], notice: null };
}

function onLeave(session: Session): Session {
  if (session.kind !== "capturing") return session;
  return { kind: "ready", cache: session.cache, notice: null };
}

function onStop(session: Session): Session {
  if (session.kind !== "capturing") return session;
  if (session.views.length < MIN_VIEWS) {
    return { kind: "ready", cache: session.cache, notice: SHORT_STOP };
  }
  return {
    kind: "solving",
    board: session.board,
    views: fourViews(session.views),
    cache: session.cache,
  };
}

function onSaved(session: Session, cache: CalibrationCache): Session {
  if (session.kind === "capturing") return { ...session, cache, notice: "Saved." };
  if (session.kind !== "solving") return session;
  return { kind: "ready", cache, notice: "Saved." };
}

function onSolveFailed(session: Session, notice: string): Session {
  if (session.kind === "capturing") return { ...session, notice };
  if (session.kind !== "solving") return session;
  return {
    kind: "capturing",
    board: session.board,
    views: [...session.views],
    cache: session.cache,
    notice,
  };
}

function fourViews(views: View[]): [View, View, View, View, ...View[]] {
  const [first, second, third, fourth, ...rest] = views;
  if (first === undefined || second === undefined || third === undefined || fourth === undefined) {
    throw new Error("expected four views");
  }
  return [first, second, third, fourth, ...rest];
}

function meanDistance(left: Point[], right: Point[]): number {
  if (left.length === 0 || left.length !== right.length) return Number.POSITIVE_INFINITY;
  let sum = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined || b === undefined) return Number.POSITIVE_INFINITY;
    sum += Math.hypot(a.x - b.x, a.y - b.y);
  }
  return sum / left.length;
}

function readNumbers(value: Record<string, unknown>): {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  k1: number;
  k2: number;
  p1: number;
  p2: number;
  k3: number;
  rms: number;
} | null {
  const fx = finiteNumber(value.fx);
  const fy = finiteNumber(value.fy);
  const cx = finiteNumber(value.cx);
  const cy = finiteNumber(value.cy);
  const k1 = finiteNumber(value.k1);
  const k2 = finiteNumber(value.k2);
  const p1 = finiteNumber(value.p1);
  const p2 = finiteNumber(value.p2);
  const k3 = finiteNumber(value.k3);
  const rms = finiteNumber(value.rms);
  if (
    fx === null ||
    fy === null ||
    cx === null ||
    cy === null ||
    k1 === null ||
    k2 === null ||
    p1 === null ||
    p2 === null ||
    k3 === null ||
    rms === null
  ) {
    return null;
  }
  return { fx, fy, cx, cy, k1, k2, p1, p2, k3, rms };
}

function parseBoard(value: unknown): BoardSpec | null {
  if (!isRecord(value)) return null;
  const innerCols = integerAtLeast(value.innerCols, 2);
  const innerRows = integerAtLeast(value.innerRows, 2);
  const squareSizeM = finiteNumber(value.squareSizeM);
  if (innerCols === null || innerRows === null || squareSizeM === null || squareSizeM <= 0) return null;
  return { innerCols, innerRows, squareSizeM };
}

function finiteNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function positiveInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) return null;
  return value;
}

function integerAtLeast(value: unknown, min: number): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min) return null;
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNever(value: never): Session {
  throw new Error(`unexpected event ${JSON.stringify(value)}`);
}
