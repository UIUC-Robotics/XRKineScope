type Axis = { x: number | null; y: number | null; z: number | null };

type Degrees = { alpha: number | null; beta: number | null; gamma: number | null };

type Triple = { x: number; y: number; z: number };

type Rate = { alpha: number | null; beta: number | null; gamma: number | null };

export type MotionSample = {
  intervalMs: number | null;
  accelerationIncludingGravity: Triple | null;
  acceleration: Triple | null;
  rotationRadPerSec: Rate | null;
};

export type MotionEvent = {
  interval: number | null;
  accelerationIncludingGravity: Axis | null;
  acceleration: Axis | null;
  rotationRate: Degrees | null;
};

export function motionSample(event: MotionEvent): MotionSample {
  return {
    intervalMs: finite(event.interval),
    accelerationIncludingGravity: vector(event.accelerationIncludingGravity),
    acceleration: vector(event.acceleration),
    rotationRadPerSec: rotation(event.rotationRate),
  };
}

export function formatMotion(sample: MotionSample, count: number): string {
  return [
    `samples ${count}`,
    `interval ${fixed(sample.intervalMs)} ms`,
    `with gravity ${triple(sample.accelerationIncludingGravity)}`,
    `linear ${triple(sample.acceleration)}`,
    `rate ${rate(sample.rotationRadPerSec)} rad/s`,
  ].join("\n");
}

function vector(value: Axis | null): Triple | null {
  if (!value) return null;
  const x = finite(value.x);
  const y = finite(value.y);
  const z = finite(value.z);
  if (x == null || y == null || z == null) return null;
  return { x, y, z };
}

function rotation(value: Degrees | null): Rate | null {
  if (!value) return null;
  return {
    alpha: radians(value.alpha),
    beta: radians(value.beta),
    gamma: radians(value.gamma),
  };
}

function radians(degrees: number | null): number | null {
  const value = finite(degrees);
  if (value == null) return null;
  return (value * Math.PI) / 180;
}

function finite(value: number | null): number | null {
  if (value == null || Number.isNaN(value)) return null;
  return value;
}

function fixed(value: number | null): string {
  return value == null ? "absent" : value.toFixed(3);
}

function triple(value: Triple | null): string {
  if (!value) return "absent";
  return `${fixed(value.x)} ${fixed(value.y)} ${fixed(value.z)}`;
}

function rate(value: Rate | null): string {
  if (!value) return "absent";
  return `alpha ${fixed(value.alpha)} beta ${fixed(value.beta)} gamma ${fixed(value.gamma)}`;
}
