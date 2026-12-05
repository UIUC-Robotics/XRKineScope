import type { BoardSpec } from "./session";

export type ObjectPoint = { x: number; y: number; z: number };

export function objectPoints(board: BoardSpec): ObjectPoint[] {
  const points: ObjectPoint[] = [];
  for (let row = 0; row < board.innerRows; row += 1) {
    for (let col = 0; col < board.innerCols; col += 1) {
      points.push({
        x: col * board.squareSizeM,
        y: row * board.squareSizeM,
        z: 0,
      });
    }
  }
  return points;
}
