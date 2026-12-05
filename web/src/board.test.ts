import { expect, it } from "vitest";
import { objectPoints } from "./board";

it("builds six object points for a 3 by 2 board with 0.1 m squares", () => {
  expect(objectPoints({ innerCols: 3, innerRows: 2, squareSizeM: 0.1 })).toEqual([
    { x: 0, y: 0, z: 0 },
    { x: 0.1, y: 0, z: 0 },
    { x: 0.2, y: 0, z: 0 },
    { x: 0, y: 0.1, z: 0 },
    { x: 0.1, y: 0.1, z: 0 },
    { x: 0.2, y: 0.1, z: 0 },
  ]);
});
