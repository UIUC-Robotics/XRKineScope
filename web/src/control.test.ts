import { expect, it } from "vitest";
import { scrollGlyphs, textRoute } from "./control";

it("forwards a desktop capture command to the phone", () => {
  expect(textRoute(null, JSON.stringify({ role: "desktop" }))).toEqual({ kind: "join", role: "desktop", camera: null });
  expect(textRoute(null, JSON.stringify({ role: "phone", camera: "phone-a" }))).toEqual({
    kind: "join",
    role: "phone",
    camera: "phone-a",
  });
  expect(textRoute("desktop", JSON.stringify({ command: "photo" }))).toEqual({
    kind: "command",
    command: "photo",
    camera: null,
    look: null,
  });
  expect(textRoute("desktop", JSON.stringify({ command: "record", camera: "phone-a" }))).toEqual({
    kind: "command",
    command: "record",
    camera: "phone-a",
    look: null,
  });
  expect(textRoute("desktop", JSON.stringify({ command: "record_start", camera: "phone-a" }))).toEqual({
    kind: "command",
    command: "record_start",
    camera: "phone-a",
    look: null,
  });
  expect(textRoute("desktop", JSON.stringify({ command: "record_stop" }))).toEqual({
    kind: "command",
    command: "record_stop",
    camera: null,
    look: null,
  });
  expect(
    textRoute("desktop", JSON.stringify({ command: "photo", camera: "phone-a", contrast: 0, opacity: 1, debug: true, stream: false })),
  ).toEqual({
    kind: "command",
    command: "photo",
    camera: "phone-a",
    look: { contrast: 0, opacity: 1, debug: true, fixture: false, stream: false, origin: true, bodies: true, axes: true, markers: true, axisM: 0.05, finM: 0.08, markerPx: 4, gridCartesian: false, gridCylinder: false },
  });
  expect(textRoute(null, JSON.stringify({ command: "photo" }))).toEqual({ kind: "drop" });
  expect(textRoute("phone", JSON.stringify({ command: "record" }))).toEqual({ kind: "drop" });
});

it("forwards a phone capture note to the desktop", () => {
  expect(textRoute("phone", JSON.stringify({ status: "Saved.", recording: false }))).toEqual({
    kind: "note",
    note: { status: "Saved.", recording: false },
  });
  expect(textRoute("desktop", JSON.stringify({ status: "Saved." }))).toEqual({ kind: "drop" });
  expect(textRoute("phone", "nope")).toEqual({ kind: "drop" });
  expect(textRoute("phone", JSON.stringify({ motion: "samples 1" }))).toEqual({
    kind: "note",
    note: { motion: "samples 1" },
  });
  expect(textRoute("desktop", JSON.stringify({ contrast: 0, opacity: 0.4, debug: false, stream: true }))).toEqual({
    kind: "look",
    look: { contrast: 0, opacity: 0.4, debug: false, fixture: false, stream: true, origin: true, bodies: true, axes: true, markers: true, axisM: 0.05, finM: 0.08, markerPx: 4, gridCartesian: false, gridCylinder: false },
  });
  expect(
    textRoute("desktop", JSON.stringify({ contrast: 0, opacity: 0.4, debug: false, stream: true, axisM: 0.5, markerPx: 12 })),
  ).toEqual({
    kind: "look",
    look: { contrast: 0, opacity: 0.4, debug: false, fixture: false, stream: true, origin: true, bodies: true, axes: true, markers: true, axisM: 0.5, finM: 0.08, markerPx: 12, gridCartesian: false, gridCylinder: false },
  });
  expect(textRoute("desktop", JSON.stringify({ contrast: 0, opacity: 0.4, debug: false, stream: true, axisM: 9 }))).toEqual({
    kind: "drop",
  });
  expect(textRoute("desktop", JSON.stringify({ contrast: 0, opacity: 0.4, debug: false, stream: true, finM: 0.1 }))).toEqual({
    kind: "drop",
  });
  const grown = scrollGlyphs(0.3, 0.08, 4, 0, -100, false);
  expect(grown.markerPx).toBe(4);
  expect(grown.finM).toBe(0.08);
  expect(grown.axisM).toBeCloseTo(0.3 * Math.exp(0.15));
  const markers = scrollGlyphs(0.3, 0.08, 4, -100, 0, true);
  expect(markers.axisM).toBe(0.3);
  expect(markers.finM).toBe(0.08);
  expect(markers.markerPx).toBeCloseTo(4 * Math.exp(0.15));
  const fins = scrollGlyphs(0.3, 0.04, 4, 0, -100, false, true);
  expect(fins.axisM).toBe(0.3);
  expect(fins.markerPx).toBe(4);
  expect(fins.finM).toBeCloseTo(0.04 * Math.exp(0.15));
  expect(scrollGlyphs(0.3, 0.08, 4, 0, -10000, false, true).finM).toBe(0.08);
  expect(scrollGlyphs(0.3, 0.001, 4, 0, 10000, false, true).finM).toBe(0.001);
  expect(scrollGlyphs(0.3, 0.08, 4, 0, -100, true).axisM).toBe(0.3);
  expect(scrollGlyphs(2, 0.08, 4, 0, -10000, false).axisM).toBe(2);
  expect(scrollGlyphs(0.3, 0.08, 4, 0, 1, false, false, 1).axisM).toBeCloseTo(0.3 * Math.exp(-0.024));
  expect(textRoute("desktop", JSON.stringify({ contrast: 0, opacity: 0.4, debug: false, stream: true, bodies: false }))).toEqual({
    kind: "look",
    look: { contrast: 0, opacity: 0.4, debug: false, fixture: false, stream: true, origin: true, bodies: false, axes: false, markers: true, axisM: 0.05, finM: 0.08, markerPx: 4, gridCartesian: false, gridCylinder: false },
  });
  expect(
    textRoute("desktop", JSON.stringify({ contrast: 0, opacity: 0.4, debug: false, stream: true, bodies: true, axes: false })),
  ).toEqual({
    kind: "look",
    look: { contrast: 0, opacity: 0.4, debug: false, fixture: false, stream: true, origin: true, bodies: true, axes: false, markers: true, axisM: 0.05, finM: 0.08, markerPx: 4, gridCartesian: false, gridCylinder: false },
  });
  expect(
    textRoute("desktop", JSON.stringify({ contrast: 0, opacity: 0.4, debug: false, fixture: true, stream: true })),
  ).toEqual({
    kind: "look",
    look: { contrast: 0, opacity: 0.4, debug: false, fixture: true, stream: true, origin: true, bodies: true, axes: true, markers: true, axisM: 0.05, finM: 0.08, markerPx: 4, gridCartesian: false, gridCylinder: false },
  });
  expect(
    textRoute("desktop", JSON.stringify({ contrast: 0, opacity: 0.4, debug: false, stream: true, gridCartesian: true, gridCylinder: true })),
  ).toEqual({
    kind: "look",
    look: {
      contrast: 0,
      opacity: 0.4,
      debug: false,
      fixture: false,
      stream: true,
      origin: true,
      bodies: true,
      axes: true,
      markers: true,
      gridCartesian: true,
      gridCylinder: true,
      axisM: 0.05,
      finM: 0.08,
      markerPx: 4,
    },
  });
  expect(textRoute("desktop", JSON.stringify({ contrast: 0, opacity: 0.4, debug: false, stream: true, gridCartesian: "yes" }))).toEqual({
    kind: "drop",
  });
  expect(textRoute("desktop", JSON.stringify({ opacity: 0.4 }))).toEqual({ kind: "drop" });
  expect(textRoute("desktop", JSON.stringify({ contrast: 0, opacity: 0.4, debug: false }))).toEqual({ kind: "drop" });
  expect(textRoute("phone", JSON.stringify({ contrast: 0, opacity: 0.4, debug: false, stream: true }))).toEqual({ kind: "drop" });
  expect(
    textRoute("phone", JSON.stringify({ recording: true, date: 10, takeId: "6f1b9c3e-1b2a-4c5d-8e9f-0a1b2c3d4e5f" })),
  ).toEqual({
    kind: "note",
    note: { recording: true, date: 10, takeId: "6f1b9c3e-1b2a-4c5d-8e9f-0a1b2c3d4e5f" },
  });
  expect(textRoute("desktop", JSON.stringify({ command: "sync", camera: "phone-a" }))).toEqual({
    kind: "command",
    command: "sync",
    camera: "phone-a",
    look: null,
  });
  expect(textRoute("phone", JSON.stringify({ still: true }))).toEqual({ kind: "note", note: { still: true } });
  expect(textRoute("phone", JSON.stringify({ still: false }))).toEqual({ kind: "drop" });
});
