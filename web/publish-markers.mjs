import WebSocket from "ws";

const port = process.env.XRK_PORT || "8731";
const url = `ws://127.0.0.1:${port}/markers`;
const points = [
  { id: "a", position_m: [0, 0, 2] },
  { id: "b", position_m: [0.2, 0, 2] },
  { id: "c", position_m: [-0.2, 0, 2] },
  { id: "d", position_m: [0, 0.2, 2] },
  { id: "e", position_m: [0, -0.2, 2] },
  { id: "f", position_m: [0.2, 0.2, 4] },
];

const socket = new WebSocket(url);
socket.once("open", () => {
  console.log(url);
  setInterval(() => {
    socket.send(JSON.stringify({ kind: "markers", points }));
  }, 200);
});
socket.on("error", (error) => {
  console.error(error.message);
});
