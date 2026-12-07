import { expect, it } from "vitest";
import {
  parseCalibrationCache,
  reduceSession,
  type CalibrationCache,
  type Point,
  type Session,
} from "./session";

const board = { innerCols: 3, innerRows: 2, squareSizeM: 0.025 };

function sampleCache(fx = 800): CalibrationCache {
  return {
    fx,
    fy: 810,
    cx: 320,
    cy: 240,
    k1: 0,
    k2: 0,
    p1: 0,
    p2: 0,
    k3: 0,
    width: 640,
    height: 480,
    rms: 0.25,
    board: { innerCols: 3, innerRows: 2, squareSizeM: 0.025 },
    viewCount: 4,
    savedAt: "2026-01-01T00:00:00.000Z",
  };
}

function ready(cache: CalibrationCache | null): Session {
  return { kind: "ready", cache, notice: null };
}

function grid(cols: number, rows: number, shift: number): Point[] {
  const points: Point[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      points.push({ x: col * 40 + shift, y: row * 40 });
    }
  }
  return points;
}

function start(cache: CalibrationCache | null = null): Session {
  return reduceSession(ready(cache), { type: "start", board });
}

function hit(shift: number, width = 640, height = 480, count = grid(3, 2, shift)) {
  return { corners: count, width, height };
}

function assertCapturing(session: Session): Extract<Session, { kind: "capturing" }> {
  if (session.kind !== "capturing") throw new Error(`expected capturing, got ${session.kind}`);
  return session;
}

function captureCount(count: number, cache: CalibrationCache): Session {
  let session = start(cache);
  for (let index = 0; index < count; index += 1) {
    session = reduceSession(session, { type: "accept", hit: hit(index * 20) });
  }
  return session;
}

it("starts from ready into capturing with zero views and keeps the cache", () => {
  const cache = sampleCache();
  const session = assertCapturing(reduceSession(ready(cache), { type: "start", board }));
  expect(session.views).toHaveLength(0);
  expect(session.notice).toBeNull();
  expect(session.cache).toBe(cache);
});

it("stores a confirmed frame and keeps the cache", () => {
  const cache = sampleCache();
  const capturing = assertCapturing(reduceSession(start(cache), { type: "accept", hit: hit(0) }));
  expect(capturing.views).toHaveLength(1);
  expect(capturing.notice).toBeNull();
  expect(capturing.cache).toBe(cache);
});

it("does not store a second frame of the same pose", () => {
  let session = reduceSession(start(), { type: "accept", hit: hit(0) });
  session = reduceSession(session, { type: "accept", hit: hit(0) });
  const capturing = assertCapturing(session);
  expect(capturing.views).toHaveLength(1);
  expect(capturing.notice).toBe("This view is too close to one already kept.");
});

it("stores a frame shifted by more than 15 px", () => {
  let session = reduceSession(start(), { type: "accept", hit: hit(0) });
  session = reduceSession(session, { type: "accept", hit: hit(16) });
  expect(assertCapturing(session).views).toHaveLength(2);
});

it("does not store a frame with the wrong corner count", () => {
  const session = reduceSession(start(), {
    type: "accept",
    hit: hit(0, 640, 480, grid(3, 2, 0).slice(0, 5)),
  });
  const capturing = assertCapturing(session);
  expect(capturing.views).toHaveLength(0);
  expect(capturing.notice).toBe("The frame does not have every inner corner.");
});

it("clears earlier views when the frame size changes and stores the new one", () => {
  let session = reduceSession(start(), { type: "accept", hit: hit(0) });
  session = reduceSession(session, { type: "accept", hit: hit(0, 320, 240) });
  const capturing = assertCapturing(session);
  expect(capturing.views).toHaveLength(1);
  expect(capturing.views[0]?.width).toBe(320);
  expect(capturing.views[0]?.height).toBe(240);
  expect(capturing.notice).toBe("Camera size changed. Earlier views were dropped.");
});

it("clears views when the inner corner count changes and keeps them when the square size changes", () => {
  const session = reduceSession(start(), { type: "accept", hit: hit(0) });
  const cleared = assertCapturing(
    reduceSession(session, { type: "set-board", board: { ...board, innerCols: 4 } }),
  );
  expect(cleared.views).toHaveLength(0);
  const kept = assertCapturing(
    reduceSession(session, { type: "set-board", board: { ...board, squareSizeM: 0.05 } }),
  );
  expect(kept.views).toHaveLength(1);
  expect(kept.board.squareSizeM).toBe(0.05);
});

it("returns ready with the same cache when stop has fewer than 4 views", () => {
  const cache = sampleCache();
  const session = reduceSession(captureCount(3, cache), { type: "stop" });
  expect(session.kind).toBe("ready");
  if (session.kind !== "ready") return;
  expect(session.cache).toBe(cache);
  expect(session.notice).toBe("Need at least 4 different views. The saved calibration was kept.");
});

it("drops a checkerboard capture when the camera turns off", () => {
  const cache = sampleCache();
  const started = reduceSession(ready(cache), { type: "start", board });
  expect(reduceSession(started, { type: "leave" })).toEqual(ready(cache));
  expect(reduceSession(ready(cache), { type: "leave" })).toEqual(ready(cache));
});

it("enters solving when stop has 4 views", () => {
  const cache = sampleCache();
  const session = reduceSession(captureCount(4, cache), { type: "stop" });
  expect(session.kind).toBe("solving");
  if (session.kind !== "solving") return;
  expect(session.views).toHaveLength(4);
  expect(session.cache).toBe(cache);
});

it("keeps collecting after a save and keeps the views when a solve fails", () => {
  const cache = sampleCache();
  const capturing = assertCapturing(captureCount(4, cache));
  const replacement = { ...sampleCache(900), savedAt: "2026-02-02T00:00:00.000Z" };
  const saved = assertCapturing(reduceSession(capturing, { type: "saved", cache: replacement }));
  expect(saved.cache).toEqual(replacement);
  expect(saved.views).toHaveLength(4);
  expect(saved.notice).toBe("Saved.");
  const failed = assertCapturing(reduceSession(capturing, { type: "solve-failed", notice: "The lens did not solve." }));
  expect(failed.cache).toBe(cache);
  expect(failed.views).toHaveLength(4);
  expect(failed.notice).toBe("The lens did not solve.");
});

it("replaces the cache on saved and keeps the old cache on solve-failed", () => {
  const cache = sampleCache();
  const solving = reduceSession(captureCount(4, cache), { type: "stop" });
  const replacement = { ...sampleCache(900), savedAt: "2026-02-02T00:00:00.000Z" };
  const saved = reduceSession(solving, { type: "saved", cache: replacement });
  expect(saved.kind).toBe("ready");
  if (saved.kind === "ready") {
    expect(saved.cache).toEqual(replacement);
    expect(saved.notice).toBe("Saved.");
  }
  const failed = assertCapturing(reduceSession(solving, { type: "solve-failed", notice: "The lens did not solve." }));
  expect(failed.cache).toBe(cache);
  expect(failed.views).toHaveLength(4);
  expect(failed.notice).toBe("The lens did not solve.");
});

it("undo drops the last view and reset drops every view", () => {
  const session = assertCapturing(captureCount(2, sampleCache()));
  const undone = assertCapturing(reduceSession(session, { type: "undo" }));
  expect(undone.views).toHaveLength(1);
  const cleared = assertCapturing(reduceSession(session, { type: "reset" }));
  expect(cleared.views).toHaveLength(0);
  expect(reduceSession(cleared, { type: "undo" })).toBe(cleared);
  expect(reduceSession(cleared, { type: "reset" })).toBe(cleared);
});

it("ignores loaded while capturing", () => {
  const cache = sampleCache();
  const capturing = start(cache);
  const session = reduceSession(capturing, { type: "loaded", cache: sampleCache(111) });
  expect(session).toBe(capturing);
  expect(assertCapturing(session).cache).toBe(cache);
});

function minimal(): Record<string, unknown> {
  return {
    fx: 500,
    fy: 510,
    cx: 320,
    cy: 240,
    k1: 0,
    k2: 0,
    p1: 0,
    p2: 0,
    k3: 0,
    width: 640,
    height: 480,
    rms: 0.4,
    viewCount: 4,
    savedAt: "2026-12-04T00:00:00.000Z",
    board: { innerCols: 9, innerRows: 6, squareSizeM: 0.025 },
  };
}

it("rejects a cache missing fx, a non-finite fx, a missing size, and a bad board", () => {
  const missingFx = minimal();
  delete missingFx.fx;
  expect(parseCalibrationCache(missingFx)).toBeNull();

  const nonFinite = minimal();
  nonFinite.fx = Number.NaN;
  expect(parseCalibrationCache(nonFinite)).toBeNull();

  const missingWidth = minimal();
  delete missingWidth.width;
  expect(parseCalibrationCache(missingWidth)).toBeNull();

  const missingHeight = minimal();
  delete missingHeight.height;
  expect(parseCalibrationCache(missingHeight)).toBeNull();

  const badBoard = minimal();
  badBoard.board = { innerCols: 1, innerRows: 6, squareSizeM: 0.025 };
  expect(parseCalibrationCache(badBoard)).toBeNull();
});

it("accepts a minimal valid calibration object", () => {
  const input = minimal();
  input.note = "extra";
  expect(parseCalibrationCache(input)).toEqual({
    fx: 500,
    fy: 510,
    cx: 320,
    cy: 240,
    k1: 0,
    k2: 0,
    p1: 0,
    p2: 0,
    k3: 0,
    width: 640,
    height: 480,
    rms: 0.4,
    viewCount: 4,
    savedAt: "2026-12-04T00:00:00.000Z",
    board: { innerCols: 9, innerRows: 6, squareSizeM: 0.025 },
  });
});
