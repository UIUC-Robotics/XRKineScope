import { MIN_ANCHORS } from "./anchors";

export type CalibrationControls = {
  readonly frozen: boolean;
  readonly lens: boolean;
  readonly circles: number;
  readonly picking: boolean;
  readonly bodyChosen: boolean;
  readonly views: number;
  readonly matching: boolean;
};

export type CalibrationButtons = {
  readonly undo: boolean;
  readonly reset: boolean;
  readonly cancel: boolean;
  readonly calibrate: boolean;
  readonly dropView: boolean;
  readonly ok: boolean;
};

// Finish needs a frozen lens and five circles. Extend is that again while views are stored.
// Remove is Drop view. Matching only leaves Cancel, so a second click cannot start another search.
export function calibrationButtons(controls: CalibrationControls): CalibrationButtons {
  const ready = controls.frozen && controls.lens && !controls.matching;
  const circles = controls.circles > 0;
  return {
    undo: ready && circles,
    reset: ready && (circles || controls.picking),
    cancel: controls.frozen && controls.lens,
    calibrate: ready && controls.circles >= MIN_ANCHORS,
    dropView: controls.views > 0 && !controls.matching,
    ok: ready && controls.picking && controls.bodyChosen,
  };
}
