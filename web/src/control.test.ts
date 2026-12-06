import { expect, it } from "vitest";
import { textRoute } from "./control";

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
  expect(
    textRoute("desktop", JSON.stringify({ command: "photo", camera: "phone-a", contrast: 0, opacity: 1, debug: true, stream: false })),
  ).toEqual({
    kind: "command",
    command: "photo",
    camera: "phone-a",
    look: { contrast: 0, opacity: 1, debug: true, stream: false, origin: true, bodies: true, markers: true },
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
    look: { contrast: 0, opacity: 0.4, debug: false, stream: true, origin: true, bodies: true, markers: true },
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
});
