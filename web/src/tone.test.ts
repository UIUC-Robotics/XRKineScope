import { describe, expect, it } from "vitest";
import { applyContrast } from "./tone";

describe("applyContrast", () => {
  it("keeps the picture at 1 and the mid gray at any contrast", () => {
    const same = new Uint8ClampedArray([10, 20, 30, 255]);
    applyContrast(same, 1);
    expect(Array.from(same)).toEqual([10, 20, 30, 255]);

    const gray = new Uint8ClampedArray([64, 128, 200, 200]);
    applyContrast(gray, 0);
    expect(Array.from(gray)).toEqual([128, 128, 128, 200]);
  });

  it("spreads dark and light pixels away from gray", () => {
    const pixels = new Uint8ClampedArray([64, 200, 0, 255]);
    applyContrast(pixels, 2);
    expect(Array.from(pixels)).toEqual([0, 255, 0, 255]);
  });
});
