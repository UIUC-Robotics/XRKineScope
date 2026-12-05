// T_C_W is a row-major 4x4. It maps a world point into the camera frame.
// Calibration is the OpenCV pinhole model: fx, fy, cx, cy, k1, k2, p1, p2, k3.

export function identityPose() {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

export function cameraPoint(pose, world) {
  const x = world.x;
  const y = world.y;
  const z = world.z;
  return {
    x: pose[0] * x + pose[1] * y + pose[2] * z + pose[3],
    y: pose[4] * x + pose[5] * y + pose[6] * z + pose[7],
    z: pose[8] * x + pose[9] * y + pose[10] * z + pose[11],
  };
}

export function projectPoint(calibration, pose, world) {
  const camera = cameraPoint(pose, world);
  if (!(camera.z > 0)) {
    return { name: world.name, inFront: false };
  }
  const xn = camera.x / camera.z;
  const yn = camera.y / camera.z;
  const r2 = xn * xn + yn * yn;
  const r4 = r2 * r2;
  const r6 = r4 * r2;
  const radial = 1 + calibration.k1 * r2 + calibration.k2 * r4 + calibration.k3 * r6;
  const u =
    calibration.fx *
      (xn * radial + 2 * calibration.p1 * xn * yn + calibration.p2 * (r2 + 2 * xn * xn)) +
    calibration.cx;
  const v =
    calibration.fy *
      (yn * radial + calibration.p1 * (r2 + 2 * yn * yn) + 2 * calibration.p2 * xn * yn) +
    calibration.cy;
  return { name: world.name, inFront: true, u, v };
}

export function fakeScene(width, height) {
  const calibration = {
    fx: width,
    fy: width,
    cx: width / 2,
    cy: height / 2,
    k1: 0,
    k2: 0,
    p1: 0,
    p2: 0,
    k3: 0,
    width,
    height,
  };
  const points = [
    { name: "center", x: 0, y: 0, z: 1 },
    { name: "right", x: 0.1, y: 0, z: 1 },
    { name: "down", x: 0, y: 0.1, z: 1 },
    { name: "back", x: 0, y: 0, z: -1 },
  ];
  return { calibration, pose: identityPose(), points };
}
