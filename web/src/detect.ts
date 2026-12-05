import { objectPoints } from "./board";
import type { BoardSpec, CalibrationCache, Point, View } from "./session";

type Hit = { corners: Point[]; width: number; height: number };

let pending: Promise<{ module: object }> | null = null;

export async function detectBoard(jpeg: ArrayBuffer, board: BoardSpec): Promise<Hit | null> {
  const cv = (await loadCv()).module;
  const bitmap = await createImageBitmap(new Blob([jpeg], { type: "image/jpeg" }));
  const width = bitmap.width;
  const height = bitmap.height;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Could not read the frame.");
    ctx.drawImage(bitmap, 0, 0);
    const image = ctx.getImageData(0, 0, width, height);
    return findCorners(cv, image, board, width, height);
  } finally {
    bitmap.close();
  }
}

export async function solveLens(
  views: readonly [View, View, View, View, ...View[]],
  board: BoardSpec,
): Promise<CalibrationCache> {
  const cv = (await loadCv()).module;
  const count = board.innerCols * board.innerRows;
  const size = views[0];
  if (views.some((view) => view.corners.length !== count || view.width !== size.width || view.height !== size.height)) {
    throw new Error("The views do not match the board.");
  }
  const trash: object[] = [];
  try {
    const objectSet = newVector(cv, trash);
    const imageSet = newVector(cv, trash);
    const model = objectPoints(board);
    for (const view of views) {
      pushMat(
        objectSet,
        matFromArray(cv, trash, count, numberField(cv, "CV_32FC3"), model.flatMap((point) => [point.x, point.y, point.z])),
      );
      pushMat(
        imageSet,
        matFromArray(
          cv,
          trash,
          count,
          numberField(cv, "CV_32FC2"),
          view.corners.flatMap((point) => [point.x, point.y]),
        ),
      );
    }
    const cameraMatrix = track(construct(cv, "Mat", []), trash);
    const distCoeffs = track(matZeros(cv, 5, 1, numberField(cv, "CV_64F")), trash);
    const rvecs = newVector(cv, trash);
    const tvecs = newVector(cv, trash);
    const imageSize = construct(cv, "Size", [size.width, size.height]);
    const deviations = track(construct(cv, "Mat", []), trash);
    const extrinsic = track(construct(cv, "Mat", []), trash);
    const perView = track(construct(cv, "Mat", []), trash);
    // This build exports calibrateCameraExtended, not calibrateCamera. The return value is the RMS.
    const rms = invoke(cv, "calibrateCameraExtended", [
      objectSet,
      imageSet,
      imageSize,
      cameraMatrix,
      distCoeffs,
      rvecs,
      tvecs,
      deviations,
      extrinsic,
      perView,
    ]);
    if (typeof rms !== "number" || !Number.isFinite(rms)) throw new Error("The lens did not solve.");
    const cache: CalibrationCache = {
      fx: matrixAt(cameraMatrix, 0, 0),
      fy: matrixAt(cameraMatrix, 1, 1),
      cx: matrixAt(cameraMatrix, 0, 2),
      cy: matrixAt(cameraMatrix, 1, 2),
      k1: coeffAt(distCoeffs, 0),
      k2: coeffAt(distCoeffs, 1),
      p1: coeffAt(distCoeffs, 2),
      p2: coeffAt(distCoeffs, 3),
      k3: coeffAt(distCoeffs, 4),
      width: size.width,
      height: size.height,
      rms,
      board,
      viewCount: views.length,
      savedAt: new Date().toISOString(),
    };
    if (!Number.isFinite(cache.fx) || !Number.isFinite(cache.fy)) throw new Error("The lens did not solve.");
    return cache;
  } finally {
    release(trash);
  }
}

export async function undistortImageData(image: ImageData, cache: CalibrationCache): Promise<ImageData> {
  const cv = (await loadCv()).module;
  const trash: object[] = [];
  try {
    const sx = image.width / cache.width;
    const sy = image.height / cache.height;
    const src = track(invoke(cv, "matFromImageData", [image]), trash);
    const dst = track(construct(cv, "Mat", []), trash);
    const camera = track(
      invoke(cv, "matFromArray", [
        3,
        3,
        numberField(cv, "CV_64F"),
        [cache.fx * sx, 0, cache.cx * sx, 0, cache.fy * sy, cache.cy * sy, 0, 0, 1],
      ]),
      trash,
    );
    const dist = track(
      invoke(cv, "matFromArray", [
        5,
        1,
        numberField(cv, "CV_64F"),
        [cache.k1, cache.k2, cache.p1, cache.p2, cache.k3],
      ]),
      trash,
    );
    const sameLens = track(construct(cv, "Mat", []), trash);
    invoke(cv, "undistort", [src, dst, camera, dist, sameLens]);
    const pixels = readField(dst, "data");
    const cols = readField(dst, "cols");
    const rows = readField(dst, "rows");
    if (!(pixels instanceof Uint8Array) || cols !== image.width || rows !== image.height) {
      throw new Error("The frame did not undistort.");
    }
    const copy = new Uint8ClampedArray(pixels.byteLength);
    copy.set(pixels);
    return new ImageData(copy, image.width, image.height);
  } finally {
    release(trash);
  }
}

function findCorners(cv: object, image: ImageData, board: BoardSpec, width: number, height: number): Hit | null {
  const trash: object[] = [];
  try {
    const src = track(invoke(cv, "matFromImageData", [image]), trash);
    const gray = track(construct(cv, "Mat", []), trash);
    invoke(cv, "cvtColor", [src, gray, numberField(cv, "COLOR_RGBA2GRAY")]);
    const corners = cornersInGray(cv, gray, width, height, board);
    if (!corners) return null;
    return { corners, width, height };
  } finally {
    release(trash);
  }
}

// The published OpenCV.js build does not bind findChessboardCorners or cornerSubPix.
// Dark squares stay closed against a light border, so their corners rebuild the grid.
function cornersInGray(
  cv: object,
  gray: object,
  width: number,
  height: number,
  board: BoardSpec,
): Point[] | null {
  const attempts: Array<(trash: object[]) => object> = [
    (trash) => threshold(cv, gray, trash, numberField(cv, "THRESH_BINARY") + numberField(cv, "THRESH_OTSU"), 0),
  ];
  for (const block of oddBlocks(width, height)) {
    attempts.push((trash) => adaptive(cv, gray, trash, block));
  }
  for (const make of attempts) {
    const trash: object[] = [];
    try {
      const binary = separateSquares(cv, make(trash), trash);
      const inverse = track(construct(cv, "Mat", []), trash);
      invoke(cv, "bitwise_not", [binary, inverse]);
      const quads = [...readQuads(cv, binary, trash), ...readQuads(cv, inverse, trash)];
      const corners = cornersFromQuads(quads, width, height, board);
      if (corners) return corners;
    } finally {
      release(trash);
    }
  }
  return null;
}

// The published file has no findChessboardCorners. It also has a then() that
// fulfills with itself, so a promise must never resolve to the module.
function loadCv(): Promise<{ module: object }> {
  if (!pending) {
    pending = initCv().catch((error: unknown) => {
      pending = null;
      throw error;
    });
  }
  return pending;
}

async function initCv(): Promise<{ module: object }> {
  const box = await loadOpenCvScript();
  const cv = box.module;
  if (typeof readField(cv, "Mat") === "function") return box;
  await new Promise<void>((resolve) => {
    const previous = readField(cv, "onRuntimeInitialized");
    Reflect.set(cv, "onRuntimeInitialized", () => {
      if (typeof previous === "function") previous.call(cv);
      resolve();
    });
    if (typeof readField(cv, "Mat") === "function") resolve();
  });
  if (typeof readField(cv, "Mat") !== "function") throw new Error("OpenCV did not start.");
  return box;
}

function loadOpenCvScript(): Promise<{ module: object }> {
  const current = Reflect.get(globalThis, "cv");
  if (isObject(current)) return Promise.resolve({ module: current });
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/opencv.js";
    script.onload = () => {
      const loaded = Reflect.get(globalThis, "cv");
      if (!isObject(loaded)) {
        reject(new Error("OpenCV did not start."));
        return;
      }
      resolve({ module: loaded });
    };
    script.onerror = () => reject(new Error("OpenCV did not start."));
    document.head.appendChild(script);
  });
}

function newVector(cv: object, trash: object[]): object {
  return track(construct(cv, "MatVector", []), trash);
}

function matFromArray(cv: object, trash: object[], rows: number, type: number, data: number[]): object {
  return track(invoke(cv, "matFromArray", [rows, 1, type, data]), trash);
}

function pushMat(vector: object, mat: object) {
  invoke(vector, "push_back", [mat]);
}

function matZeros(cv: object, rows: number, cols: number, type: number): object {
  const mat = readField(cv, "Mat");
  if (typeof mat !== "function") throw new Error("OpenCV is missing Mat.");
  const zeros = readField(mat, "zeros");
  if (typeof zeros !== "function") throw new Error("OpenCV is missing Mat.zeros.");
  const value: unknown = zeros.call(mat, rows, cols, type);
  if (!isObject(value)) throw new Error("OpenCV is missing Mat.zeros.");
  return value;
}

function matrixAt(mat: object, row: number, col: number): number {
  const direct = readField(mat, "doubleAt");
  if (typeof direct === "function") {
    const value: unknown = direct.call(mat, row, col);
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  const data = readField(mat, "data64F");
  const cols = readField(mat, "cols");
  if (data instanceof Float64Array && typeof cols === "number") {
    const value = data[row * cols + col];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  throw new Error("The lens did not solve.");
}

function coeffAt(mat: object, index: number): number {
  const rows = readField(mat, "rows");
  if (rows === 1) return matrixAt(mat, 0, index);
  return matrixAt(mat, index, 0);
}

function threshold(cv: object, gray: object, trash: object[], flags: number, level: number): object {
  const binary = track(construct(cv, "Mat", []), trash);
  invoke(cv, "threshold", [gray, binary, level, 255, flags]);
  return binary;
}

function adaptive(cv: object, gray: object, trash: object[], block: number): object {
  const binary = track(construct(cv, "Mat", []), trash);
  invoke(cv, "adaptiveThreshold", [
    gray,
    binary,
    255,
    numberField(cv, "ADAPTIVE_THRESH_GAUSSIAN_C"),
    numberField(cv, "THRESH_BINARY"),
    block,
    2,
  ]);
  return binary;
}

function oddBlocks(width: number, height: number): number[] {
  const blocks: number[] = [];
  const limit = Math.min(width, height);
  for (const seed of [11, 21, 41, 61]) {
    const block = seed % 2 === 0 ? seed + 1 : seed;
    if (block < limit && !blocks.includes(block)) blocks.push(block);
  }
  return blocks;
}

function separateSquares(cv: object, binary: object, trash: object[]): object {
  const kernel = track(
    invoke(cv, "getStructuringElement", [
      numberField(cv, "MORPH_RECT"),
      construct(cv, "Size", [3, 3]),
    ]),
    trash,
  );
  const opened = track(construct(cv, "Mat", []), trash);
  invoke(cv, "dilate", [binary, opened, kernel]);
  return opened;
}

function readQuads(cv: object, binary: object, trash: object[]): Point[][] {
  const contours = track(construct(cv, "MatVector", []), trash);
  const hierarchy = track(construct(cv, "Mat", []), trash);
  invoke(cv, "findContours", [
    binary,
    contours,
    hierarchy,
    numberField(cv, "RETR_LIST"),
    numberField(cv, "CHAIN_APPROX_SIMPLE"),
  ]);
  const quads: Point[][] = [];
  const count = vectorSize(contours);
  for (let index = 0; index < count; index += 1) {
    const contour = vectorAt(contours, index, trash);
    if (!contour) continue;
    const perimeter = invoke(cv, "arcLength", [contour, true]);
    if (typeof perimeter !== "number" || perimeter < 12) continue;
    const approx = track(construct(cv, "Mat", []), trash);
    invoke(cv, "approxPolyDP", [contour, approx, perimeter * 0.05, true]);
    const polygon = readVec2(approx);
    if (polygon.length !== 4 || !convexQuad(polygon)) continue;
    const area = polygonArea(polygon);
    if (area < 40) continue;
    const sides = sideLengths(polygon);
    const shortest = Math.min(...sides);
    const longest = Math.max(...sides);
    if (shortest <= 0 || longest / shortest > 4) continue;
    quads.push(polygon);
  }
  return quads;
}

function cornersFromQuads(quads: Point[][], width: number, height: number, board: BoardSpec): Point[] | null {
  const squares = (board.innerCols - 1) * (board.innerRows - 1);
  if (squares < 1 || quads.length < Math.max(4, Math.floor(squares / 4))) return null;
  const areas = quads.map((quad) => polygonArea(quad));
  const typical = median(areas);
  const imageArea = width * height;
  const kept = quads.filter((quad) => {
    const area = polygonArea(quad);
    return area <= imageArea * 0.2 && area >= typical * 0.35 && area <= typical * 3;
  });
  if (kept.length < 4) return null;
  const raw: Point[] = [];
  const sides: number[] = [];
  for (const quad of kept) {
    raw.push(...quad);
    sides.push(...sideLengths(quad));
  }
  const clustered = clusterPoints(raw, median(sides) * 0.45);
  return assembleInnerCorners(clustered, board.innerCols, board.innerRows);
}

export function assembleInnerCorners(points: Point[], cols: number, rows: number): Point[] | null {
  const indexed = lattice(points, cols, rows);
  if (!indexed) return null;
  return upright(indexed, cols, rows);
}

function lattice(points: Point[], cols: number, rows: number): Point[] | null {
  if (points.length < 4) return null;
  const step = medianNearest(points);
  if (!(step > 0)) return null;
  const start = densest(points, step * 1.6);
  if (!start) return null;
  const neighbors = near(points, start, step * 1.35);
  if (neighbors.length < 2) return null;
  const first = neighbors[0];
  if (!first) return null;
  const firstLength = Math.hypot(first.x - start.x, first.y - start.y);
  let second = neighbors[1];
  let bestScore = 0;
  for (const candidate of neighbors) {
    if (candidate === first) continue;
    const cross = Math.abs(crossAt(start, first, candidate));
    const length = Math.hypot(candidate.x - start.x, candidate.y - start.y);
    const ratio = Math.min(firstLength, length) / Math.max(firstLength, length);
    const score = cross * ratio;
    if (score > bestScore) {
      bestScore = score;
      second = candidate;
    }
  }
  if (!second || bestScore < step * step * 0.2) return null;
  const indexed = new Map<string, Point[]>();
  const queue: Array<{ point: Point; col: number; row: number; colVec: Point; rowVec: Point }> = [
    {
      point: start,
      col: 0,
      row: 0,
      colVec: { x: first.x - start.x, y: first.y - start.y },
      rowVec: { x: second.x - start.x, y: second.y - start.y },
    },
  ];
  const seen = new Set<Point>([start]);
  indexed.set(keyOf(0, 0), [start]);
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) break;
    const moves = [
      { vec: current.colVec, colStep: 1, rowStep: 0 },
      { vec: { x: -current.colVec.x, y: -current.colVec.y }, colStep: -1, rowStep: 0 },
      { vec: current.rowVec, colStep: 0, rowStep: 1 },
      { vec: { x: -current.rowVec.x, y: -current.rowVec.y }, colStep: 0, rowStep: -1 },
    ];
    for (const move of moves) {
      const length = Math.hypot(move.vec.x, move.vec.y);
      if (!(length > 0)) continue;
      const next = nearestUnused(points, seen, current.point.x + move.vec.x, current.point.y + move.vec.y, length * 0.65);
      if (!next) continue;
      const moved = { x: next.x - current.point.x, y: next.y - current.point.y };
      const other = move.colStep === 0 ? current.colVec : current.rowVec;
      const otherLength = Math.hypot(other.x, other.y) || 1;
      const along = Math.abs(dot(moved, move.vec)) / length;
      const across = Math.abs(dot(moved, other)) / otherLength;
      if (across > along * 0.75) continue;
      seen.add(next);
      const col = current.col + move.colStep;
      const row = current.row + move.rowStep;
      const bucket = indexed.get(keyOf(col, row)) ?? [];
      bucket.push(next);
      indexed.set(keyOf(col, row), bucket);
      const traveled = { x: next.x - current.point.x, y: next.y - current.point.y };
      const colVec = move.colStep === 0 ? current.colVec : scaleStep(traveled, move.colStep);
      const rowVec = move.rowStep === 0 ? current.rowVec : scaleStep(traveled, move.rowStep);
      queue.push({ point: next, col, row, colVec, rowVec });
    }
  }
  return orient(indexed, cols, rows);
}

function nearestUnused(points: Point[], seen: Set<Point>, x: number, y: number, radius: number): Point | null {
  let best: Point | null = null;
  let bestDistance = radius;
  for (const point of points) {
    if (seen.has(point)) continue;
    const distance = Math.hypot(point.x - x, point.y - y);
    if (distance < bestDistance) {
      best = point;
      bestDistance = distance;
    }
  }
  return best;
}

function scaleStep(step: Point, sign: number): Point {
  return { x: step.x * sign, y: step.y * sign };
}

function dot(a: Point, b: Point): number {
  return a.x * b.x + a.y * b.y;
}

function orient(indexed: Map<string, Point[]>, cols: number, rows: number): Point[] | null {
  const entries = [...indexed.entries()].map(([key, group]) => {
    const [colText, rowText] = key.split(",");
    return { col: Number(colText), row: Number(rowText), point: meanPoint(group) };
  });
  const direct = normalize(entries, cols, rows);
  if (direct) return direct;
  const swapped = entries.map((entry) => ({ col: entry.row, row: entry.col, point: entry.point }));
  return normalize(swapped, cols, rows);
}

function normalize(
  entries: Array<{ col: number; row: number; point: Point }>,
  cols: number,
  rows: number,
): Point[] | null {
  if (entries.length === 0) return null;
  const minCol = Math.min(...entries.map((entry) => entry.col));
  const minRow = Math.min(...entries.map((entry) => entry.row));
  const spanCols = Math.max(...entries.map((entry) => entry.col)) - minCol + 1;
  const spanRows = Math.max(...entries.map((entry) => entry.row)) - minRow + 1;
  const origin = innerOrigin(spanCols, spanRows, cols, rows);
  if (!origin) return null;
  const placed = new Map<string, Point>();
  for (const entry of entries) placed.set(keyOf(entry.col - minCol, entry.row - minRow), entry.point);
  for (let guard = 0; guard < cols * rows; guard += 1) {
    let filled = false;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const key = keyOf(origin.col + col, origin.row + row);
        if (placed.has(key)) continue;
        const left = placed.get(keyOf(origin.col + col - 1, origin.row + row));
        const up = placed.get(keyOf(origin.col + col, origin.row + row - 1));
        const right = placed.get(keyOf(origin.col + col + 1, origin.row + row));
        const down = placed.get(keyOf(origin.col + col, origin.row + row + 1));
        const point =
          complete(left, up, placed.get(keyOf(origin.col + col - 1, origin.row + row - 1))) ??
          complete(right, down, placed.get(keyOf(origin.col + col + 1, origin.row + row + 1))) ??
          complete(left, down, placed.get(keyOf(origin.col + col - 1, origin.row + row + 1))) ??
          complete(right, up, placed.get(keyOf(origin.col + col + 1, origin.row + row - 1)));
        if (!point) continue;
        placed.set(key, point);
        filled = true;
      }
    }
    if (!filled) break;
  }
  const ordered: Point[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const point = placed.get(keyOf(origin.col + col, origin.row + row));
      if (!point) return null;
      ordered.push(point);
    }
  }
  return ordered;
}

function innerOrigin(
  spanCols: number,
  spanRows: number,
  cols: number,
  rows: number,
): { col: number; row: number } | null {
  if (spanCols === cols && spanRows === rows) return { col: 0, row: 0 };
  if (spanCols === cols + 2 && spanRows === rows + 2) return { col: 1, row: 1 };
  return null;
}

function upright(points: Point[], cols: number, rows: number): Point[] {
  let grid = points;
  const first = grid[0];
  const below = grid[(rows - 1) * cols];
  if (first && below && below.y < first.y) grid = reverseRows(grid, cols, rows);
  const left = grid[0];
  const right = grid[1];
  if (left && right && right.x < left.x) grid = reverseCols(grid, cols, rows);
  return grid;
}

function reverseRows(points: Point[], cols: number, rows: number): Point[] {
  const grid: Point[] = [];
  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let col = 0; col < cols; col += 1) {
      const point = points[row * cols + col];
      if (point) grid.push(point);
    }
  }
  return grid;
}

function reverseCols(points: Point[], cols: number, rows: number): Point[] {
  const grid: Point[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = cols - 1; col >= 0; col -= 1) {
      const point = points[row * cols + col];
      if (point) grid.push(point);
    }
  }
  return grid;
}

function complete(a: Point | undefined, b: Point | undefined, diag: Point | undefined): Point | null {
  if (!a || !b || !diag) return null;
  return { x: a.x + b.x - diag.x, y: a.y + b.y - diag.y };
}

function clusterPoints(points: Point[], radius: number): Point[] {
  const used = new Array<boolean>(points.length).fill(false);
  const centers: Point[] = [];
  for (let index = 0; index < points.length; index += 1) {
    if (used[index]) continue;
    const group: Point[] = [];
    const queue = [index];
    used[index] = true;
    while (queue.length > 0) {
      const current = queue.pop();
      const origin = current === undefined ? undefined : points[current];
      if (!origin) break;
      group.push(origin);
      for (let otherIndex = 0; otherIndex < points.length; otherIndex += 1) {
        if (used[otherIndex]) continue;
        const other = points[otherIndex];
        if (!other) continue;
        if (Math.hypot(other.x - origin.x, other.y - origin.y) <= radius) {
          used[otherIndex] = true;
          queue.push(otherIndex);
        }
      }
    }
    centers.push(meanPoint(group));
  }
  return centers;
}

function readVec2(mat: object): Point[] {
  const rows = readField(mat, "rows");
  const data32S = readField(mat, "data32S");
  const data32F = readField(mat, "data32F");
  const data = data32S instanceof Int32Array ? data32S : data32F instanceof Float32Array ? data32F : null;
  if (!(typeof rows === "number") || !data) return [];
  const count = Math.min(rows, Math.floor(data.length / 2));
  const points: Point[] = [];
  for (let index = 0; index < count; index += 1) {
    const x = data[index * 2];
    const y = data[index * 2 + 1];
    if (x === undefined || y === undefined) break;
    points.push({ x, y });
  }
  return points;
}

function vectorSize(vector: object): number {
  const size = readField(vector, "size");
  if (typeof size !== "function") return 0;
  const value: unknown = size.call(vector);
  return typeof value === "number" ? value : 0;
}

function vectorAt(vector: object, index: number, trash: object[]): object | null {
  const get = readField(vector, "get");
  if (typeof get !== "function") return null;
  const value: unknown = get.call(vector, index);
  if (!isObject(value)) return null;
  return track(value, trash);
}

function convexQuad(points: Point[]): boolean {
  let sign = 0;
  for (let index = 0; index < 4; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % 4];
    const c = points[(index + 2) % 4];
    if (!a || !b || !c) return false;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross === 0) return false;
    const next = Math.sign(cross);
    if (sign === 0) sign = next;
    else if (next !== sign) return false;
  }
  return true;
}

function polygonArea(points: Point[]): number {
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    if (!a || !b) return 0;
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function sideLengths(points: Point[]): number[] {
  const sides: number[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    if (!a || !b) continue;
    sides.push(Math.hypot(a.x - b.x, a.y - b.y));
  }
  return sides;
}

function medianNearest(points: Point[]): number {
  const distances: number[] = [];
  for (const point of points) {
    let best = Number.POSITIVE_INFINITY;
    for (const other of points) {
      if (other === point) continue;
      best = Math.min(best, Math.hypot(point.x - other.x, point.y - other.y));
    }
    if (Number.isFinite(best)) distances.push(best);
  }
  return median(distances);
}

function densest(points: Point[], radius: number): Point | null {
  let best: Point | null = null;
  let count = -1;
  for (const point of points) {
    const nearby = near(points, point, radius).length;
    if (nearby > count) {
      best = point;
      count = nearby;
    }
  }
  return best;
}

function near(points: Point[], origin: Point, radius: number): Point[] {
  return points
    .filter((point) => point !== origin && Math.hypot(point.x - origin.x, point.y - origin.y) <= radius)
    .sort((a, b) => Math.hypot(a.x - origin.x, a.y - origin.y) - Math.hypot(b.x - origin.x, b.y - origin.y));
}

function crossAt(origin: Point, a: Point, b: Point): number {
  return (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
}

function meanPoint(points: Point[]): Point {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point.x;
    y += point.y;
  }
  const count = points.length || 1;
  return { x: x / count, y: y / count };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const right = sorted[mid] ?? 0;
  if (sorted.length % 2 === 1) return right;
  const left = sorted[mid - 1] ?? right;
  return (left + right) / 2;
}

function keyOf(col: number, row: number): string {
  return `${col},${row}`;
}

function construct(cv: object, key: string, args: unknown[]): object {
  const ctor = readField(cv, key);
  if (typeof ctor !== "function") throw new Error(`OpenCV is missing ${key}.`);
  const value: unknown = Reflect.construct(ctor, args);
  if (!isObject(value)) throw new Error(`OpenCV is missing ${key}.`);
  return value;
}

function invoke(target: object, key: string, args: unknown[]): unknown {
  const fn = readField(target, key);
  if (typeof fn !== "function") throw new Error(`OpenCV is missing ${key}.`);
  return fn.apply(target, args);
}

function track(value: unknown, trash: object[]): object {
  if (!isObject(value)) throw new Error("OpenCV returned an unexpected value.");
  trash.push(value);
  return value;
}

function release(trash: object[]) {
  for (let index = trash.length - 1; index >= 0; index -= 1) {
    const item = trash[index];
    if (!item) continue;
    const del = readField(item, "delete");
    if (typeof del !== "function") continue;
    try {
      del.call(item);
    } catch {
      // The vector may already have freed a matrix it owns.
    }
  }
}

function numberField(cv: object, key: string): number {
  const value = readField(cv, key);
  if (typeof value !== "number") throw new Error(`OpenCV is missing ${key}.`);
  return value;
}

function readField(target: object, key: string): unknown {
  if (!(key in target)) return undefined;
  return Reflect.get(target, key);
}

function isObject(value: unknown): value is object {
  return (typeof value === "object" || typeof value === "function") && value !== null;
}
