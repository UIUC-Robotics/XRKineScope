import { expect, it } from "vitest";
import { calibrationButtons, type CalibrationControls } from "./calibrate";

function controls(patch: Partial<CalibrationControls>): CalibrationControls {
  return {
    frozen: false,
    lens: true,
    circles: 0,
    picking: false,
    bodyChosen: false,
    views: 0,
    matching: false,
    ...patch,
  };
}

it("finishes, extends, and removes a calibration with the buttons", () => {
  const live = calibrationButtons(controls({}));
  expect(live).toEqual({ undo: false, reset: false, cancel: false, calibrate: false, dropView: false, ok: false });

  const emptyFreeze = calibrationButtons(controls({ frozen: true }));
  expect(emptyFreeze.calibrate).toBe(false);
  expect(emptyFreeze.undo).toBe(false);
  expect(emptyFreeze.reset).toBe(false);
  expect(emptyFreeze.cancel).toBe(true);

  const finish = calibrationButtons(controls({ frozen: true, circles: 5 }));
  expect(finish.calibrate).toBe(true);
  expect(finish.undo).toBe(true);
  expect(finish.reset).toBe(true);
  expect(finish.dropView).toBe(false);
  expect(finish.ok).toBe(false);

  const picking = calibrationButtons(controls({ frozen: true, circles: 5, picking: true, bodyChosen: true }));
  expect(picking.ok).toBe(true);
  expect(picking.calibrate).toBe(true);
  expect(picking.reset).toBe(true);

  const saved = calibrationButtons(controls({ views: 1 }));
  expect(saved.dropView).toBe(true);
  expect(saved.calibrate).toBe(false);

  const extend = calibrationButtons(controls({ frozen: true, circles: 6, views: 1 }));
  expect(extend.calibrate).toBe(true);
  expect(extend.dropView).toBe(true);

  const again = calibrationButtons(controls({ frozen: true, circles: 5, views: 0 }));
  expect(again.calibrate).toBe(true);
  expect(again.dropView).toBe(false);

  const matching = calibrationButtons(controls({ frozen: true, circles: 6, views: 2, matching: true }));
  expect(matching.calibrate).toBe(false);
  expect(matching.dropView).toBe(false);
  expect(matching.undo).toBe(false);
  expect(matching.ok).toBe(false);
  expect(matching.cancel).toBe(true);
});

it("asks for a body before OK and ignores a short freeze", () => {
  const unpicked = calibrationButtons(controls({ frozen: true, circles: 5, picking: true, bodyChosen: false }));
  expect(unpicked.ok).toBe(false);
  expect(unpicked.calibrate).toBe(true);
  expect(calibrationButtons(controls({ frozen: true, circles: 4 })).calibrate).toBe(false);
  expect(calibrationButtons(controls({ frozen: true, circles: 5, lens: false })).calibrate).toBe(false);
});
