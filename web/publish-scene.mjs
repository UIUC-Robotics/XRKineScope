import WebSocket from "ws";

const host = process.argv[2] || "127.0.0.1";
const local = host === "127.0.0.1" || host === "localhost";
const port = local ? process.env.XRK_INGEST_PORT || "8733" : process.env.XRK_TLS_PORT || "8732";
const token = process.env.XRK_INGEST_TOKEN;
if (!local && !token) throw new Error("Set XRK_INGEST_TOKEN for the remote publisher.");
const url = `${local ? "ws" : "wss"}://${host}:${port}/v1/ingest`;

function point(t) {
  return {
    version: 1,
    source: "lab-pc",
    stream: "points/tip",
    kind: "point_cloud",
    frame: "mocap_world",
    data: { positions_m: [[0.25 * Math.cos(t), 0.25 * Math.sin(t), 0.2]] },
  };
}

function pose(t) {
  const half = 0.3 * t;
  return {
    version: 1,
    source: "lab-pc",
    stream: "pose/body",
    kind: "pose",
    frame: "mocap_world",
    data: {
      position_m: [0.15 * Math.cos(t), 0.15 * Math.sin(t), 0.45],
      quaternion_xyzw: [0, 0, Math.sin(half), Math.cos(half)],
    },
  };
}

function posture(t) {
  const count = 17;
  const length = 0.45;
  const material = [];
  const positions = [];
  const quaternions = [];
  for (let index = 0; index < count; index += 1) {
    const station = (length * index) / (count - 1);
    const phase = (2 * Math.PI * station) / length + t;
    const slope = ((0.06 * 2 * Math.PI) / length) * Math.cos(phase);
    const bend = Math.atan2(slope, 1) / 2;
    const roll = (0.5 * t + 2 * station) / 2;
    material.push(station);
    positions.push([station - length / 2, 0.06 * Math.sin(phase), 0.15 * Math.sin(t)]);
    quaternions.push([
      Math.cos(bend) * Math.sin(roll),
      Math.sin(bend) * Math.sin(roll),
      Math.sin(bend) * Math.cos(roll),
      Math.cos(bend) * Math.cos(roll),
    ]);
  }
  return {
    version: 1,
    source: "lab-pc",
    stream: "rod/main",
    kind: "posture",
    frame: "mocap_world",
    data: { s_m: material, positions_m: positions, quaternions_xyzw: quaternions },
  };
}

const socket = new WebSocket(url, local ? {} : { headers: { Authorization: `Bearer ${token}` } });
socket.once("open", () => {
  console.log(url);
  const started = Date.now();
  setInterval(() => {
    const t = (Date.now() - started) / 1000;
    for (const sample of [point(t), pose(t), posture(t)]) socket.send(JSON.stringify(sample));
  }, 200);
});
socket.on("error", (error) => {
  console.error(error.message);
});
