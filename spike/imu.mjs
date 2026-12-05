function component(value) {
  if (value == null || Number.isNaN(value)) return null;
  return value;
}

function vector(value) {
  if (!value) return null;
  const x = component(value.x);
  const y = component(value.y);
  const z = component(value.z);
  if (x == null || y == null || z == null) return null;
  return { x, y, z };
}

function radians(degrees) {
  const value = component(degrees);
  if (value == null) return null;
  return (value * Math.PI) / 180;
}

function rotation(value) {
  if (!value) return null;
  return {
    alpha: radians(value.alpha),
    beta: radians(value.beta),
    gamma: radians(value.gamma),
  };
}

export function motionSample(event) {
  return {
    intervalMs: component(event.interval),
    accelerationIncludingGravity: vector(event.accelerationIncludingGravity),
    acceleration: vector(event.acceleration),
    rotationRadPerSec: rotation(event.rotationRate),
  };
}

function fixed(value) {
  return value == null ? "absent" : value.toFixed(3);
}

function triple(value) {
  if (!value) return "absent";
  return `${fixed(value.x)} ${fixed(value.y)} ${fixed(value.z)}`;
}

function rate(value) {
  if (!value) return "absent";
  return `alpha ${fixed(value.alpha)} beta ${fixed(value.beta)} gamma ${fixed(value.gamma)}`;
}

export function formatMotion(sample, count) {
  return [
    `samples ${count}`,
    `interval ${fixed(sample.intervalMs)} ms`,
    `with gravity ${triple(sample.accelerationIncludingGravity)}`,
    `linear ${triple(sample.acceleration)}`,
    `rate ${rate(sample.rotationRadPerSec)} rad/s`,
  ].join("\n");
}
