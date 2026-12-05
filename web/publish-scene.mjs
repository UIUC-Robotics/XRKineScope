import WebSocket from "ws";

const port = process.env.XRK_INGEST_PORT || "8733";
const host = process.argv[2] || "127.0.0.1";
const url = `ws://${host}:${port}/v1/ingest`;

const wand = {
  version: 1,
  source: "vrpn",
  stream: "vrpn/Wand",
  kind: "pose",
  frame: "mocap_world",
  data: { position_m: [0.4, 0, 0], quaternion_xyzw: [0, 0, 0, 1] },
};

const rod = {
  version: 1,
  source: "lab-pc",
  stream: "rod/main",
  kind: "pose_field",
  frame: "mocap_world",
  data: {
    s_m: [0, 0.2],
    positions_m: [[0, 0.2, 0], [0.2, 0.25, 0]],
    quaternions_xyzw: [[0, 0, 0, 1], [0, 0, 0, 1]],
  },
};

const socket = new WebSocket(url);
socket.once("open", () => {
  console.log(url);
  setInterval(() => {
    socket.send(JSON.stringify(wand));
    socket.send(JSON.stringify(rod));
  }, 200);
});
socket.on("error", (error) => {
  console.error(error.message);
});
