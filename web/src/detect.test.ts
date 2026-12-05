import { expect, it } from "vitest";
import { assembleInnerCorners } from "./detect";
import type { Point } from "./session";

function flatGrid(cols: number, rows: number, step: number): Point[] {
  const points: Point[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      points.push({ x: 20 + col * step, y: 30 + row * step });
    }
  }
  return points;
}

function angledGrid(cols: number, rows: number): Point[] {
  const points: Point[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const depth = 5 + row * 0.45;
      points.push({
        x: 320 + ((col - (cols - 1) / 2) * 220) / depth,
        y: 200 + ((row - (rows - 1) / 2) * 220) / depth,
      });
    }
  }
  return points;
}

it("drops the outer square corners and keeps a 9 by 6 inner grid", () => {
  const corners = assembleInnerCorners(flatGrid(11, 8, 24), 9, 6);
  expect(corners).toHaveLength(54);
  expect(corners?.[0]).toEqual({ x: 44, y: 54 });
  expect(corners?.[8]?.x).toBeGreaterThan(corners?.[0]?.x ?? 0);
});

it("keeps an inner grid that was found without the outer squares", () => {
  const corners = assembleInnerCorners(flatGrid(9, 6, 24), 9, 6);
  expect(corners).toHaveLength(54);
  expect(corners?.[0]).toEqual({ x: 20, y: 30 });
});

it("keeps the inner grid when the board is tilted in depth", () => {
  const corners = assembleInnerCorners(angledGrid(11, 8), 9, 6);
  expect(corners).toHaveLength(54);
  expect(corners?.[1]?.x).toBeGreaterThan(corners?.[0]?.x ?? 0);
  expect(corners?.[9]?.y).toBeGreaterThan(corners?.[0]?.y ?? 0);
});
