import { expect, it } from "vitest";
import { phoneReconnectMs } from "./link";

it("reconnects after a dropped socket and stops when the camera id is replaced", () => {
  expect(phoneReconnectMs(4000)).toBeNull();
  expect(phoneReconnectMs(1000)).toBe(500);
  expect(phoneReconnectMs(1006)).toBe(500);
  expect(phoneReconnectMs(1011)).toBe(500);
});
