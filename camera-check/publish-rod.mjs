import { demoRod } from "./rod.mjs";

const url = process.argv[2] || "ws://127.0.0.1:8731/v1/ingest";
const sample = demoRod();
const socket = new WebSocket(url);

socket.addEventListener("open", () => {
  console.log(`publishing rod samples to ${url}`);
  setInterval(() => {
    sample.sequence += 1;
    sample.timestamp_ns = String(Date.now() * 1_000_000);
    const bend = 0.04 * Math.sin(sample.sequence / 5);
    sample.data.positions_m[1] = [0.05, bend, 1];
    socket.send(JSON.stringify(sample));
  }, 100);
});

socket.addEventListener("error", () => {
  console.error(`cannot reach ${url}. Start camera-check/server.mjs first.`);
  process.exit(1);
});
