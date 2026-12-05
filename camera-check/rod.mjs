import { identityPose, projectPoint } from "./project.mjs";

const LOCAL_AXES = {
  x: { x: 1, y: 0, z: 0 },
  y: { x: 0, y: 1, z: 0 },
  z: { x: 0, y: 0, z: 1 },
};

export function rotateXyzw(quaternion, vector) {
  const qx = quaternion[0];
  const qy = quaternion[1];
  const qz = quaternion[2];
  const qw = quaternion[3];
  const tx = 2 * (qy * vector.z - qz * vector.y);
  const ty = 2 * (qz * vector.x - qx * vector.z);
  const tz = 2 * (qx * vector.y - qy * vector.x);
  return {
    x: vector.x + qw * tx + (qy * tz - qz * ty),
    y: vector.y + qw * ty + (qz * tx - qx * tz),
    z: vector.z + qw * tz + (qx * ty - qy * tx),
  };
}

export function originArrows() {
  return {
    version: 1,
    source: "demo",
    stream: "origin",
    kind: "pose_field",
    frame: "mocap_world",
    clock_id: "demo",
    timestamp_ns: "0",
    sequence: 1,
    data: {
      s_m: [0],
      positions_m: [[0, 0, 0]],
      quaternions_xyzw: [[0, 0, 0, 1]],
    },
  };
}

// Pitch 45 degrees about x. World zero lands 1 m in front of the lens, and y and z both have length on screen.
export function originDemoCalibration(width, height) {
  const tilt = Math.SQRT1_2;
  return {
    fx: width,
    fy: width,
    cx: width / 2,
    cy: height / 2,
    pose: [1, 0, 0, 0, 0, tilt, -tilt, 0, 0, tilt, tilt, 1, 0, 0, 0, 1],
  };
}

export function demoRod() {
  return {
    version: 1,
    source: "demo",
    stream: "rod/main",
    kind: "pose_field",
    frame: "camera",
    clock_id: "demo",
    timestamp_ns: "0",
    sequence: 1,
    data: {
      s_m: [0, 0.05],
      positions_m: [
        [0, 0, 1],
        [0.05, 0, 1],
      ],
      quaternions_xyzw: [
        [0, 0, 0, 1],
        [0, 0, 0, 1],
      ],
    },
  };
}

export function loadCalibration(input, width, height) {
  const fx = Number(input.fx);
  const fy = Number(input.fy ?? input.fx);
  if (!Number.isFinite(fx) || !Number.isFinite(fy)) {
    throw new Error("calibration needs fx");
  }
  const calibration = {
    fx,
    fy,
    cx: Number(input.cx ?? width / 2),
    cy: Number(input.cy ?? height / 2),
    k1: Number(input.k1 ?? 0),
    k2: Number(input.k2 ?? 0),
    p1: Number(input.p1 ?? 0),
    p2: Number(input.p2 ?? 0),
    k3: Number(input.k3 ?? 0),
    width,
    height,
  };
  const pose =
    Array.isArray(input.pose) && input.pose.length === 16 ? input.pose.map(Number) : identityPose();
  return { calibration, pose };
}

export function projectPoseField(calibration, worldPose, sample, axisLength = 0.05) {
  const data = sample?.data;
  if (!data) throw new Error("rod sample has no data");
  const count = data.s_m.length;
  if (data.positions_m.length !== count || data.quaternions_xyzw.length !== count) {
    throw new Error("rod stations disagree in length");
  }
  const pose = sample.frame === "camera" ? identityPose() : worldPose;
  const stations = [];
  for (let index = 0; index < count; index += 1) {
    const position = data.positions_m[index];
    const origin = {
      name: `s${index}`,
      x: position[0],
      y: position[1],
      z: position[2],
    };
    const quaternion = data.quaternions_xyzw[index];
    const axes = {};
    for (const [name, direction] of Object.entries(LOCAL_AXES)) {
      const rotated = rotateXyzw(quaternion, {
        x: direction.x * axisLength,
        y: direction.y * axisLength,
        z: direction.z * axisLength,
      });
      axes[name] = projectPoint(calibration, pose, {
        name,
        x: origin.x + rotated.x,
        y: origin.y + rotated.y,
        z: origin.z + rotated.z,
      });
    }
    stations.push({
      s: data.s_m[index],
      origin: projectPoint(calibration, pose, origin),
      axes,
    });
  }
  return stations;
}

function formatTip(name, tip) {
  return tip.inFront ? `${name} ${tip.u.toFixed(1)} ${tip.v.toFixed(1)}` : `${name} behind`;
}

export function formatRod(stations) {
  if (!stations || stations.length === 0) return "rod none";
  return stations
    .map((station) => {
      const lines = [
        station.origin.inFront
          ? `s ${station.s} ${station.origin.u.toFixed(1)} ${station.origin.v.toFixed(1)}`
          : `s ${station.s} behind`,
      ];
      if (station.axes) {
        for (const name of ["x", "y", "z"]) lines.push(formatTip(name, station.axes[name]));
      }
      return lines.join("\n");
    })
    .join("\n");
}
