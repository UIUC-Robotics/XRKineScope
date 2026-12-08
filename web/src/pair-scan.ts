// Inlined so pairingPath.toString() is the whole check the phone runs.
// Same secret rule as isPairingSecret in web/device-access.ts.
export function pairingPath(text: string, origin: string): string | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  if (!/^\/pair\/([A-Za-z0-9_-]{22,128})$/.test(url.pathname)) return null;
  return url.pathname;
}

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Pair</title>
<style>
:root {
  color-scheme: dark;
  --bg: #09090d;
  --panel: #16141f;
  --surface: #252132;
  --surface-hover: #332d42;
  --border: #383145;
  --accent: #a78bfa;
  --accent-hover: #c4b5fd;
  --accent-active: #8b5cf6;
  --accent-muted: #a78bfa20;
  --accent-text: #16141f;
  --text: #ede9f5;
  --text-muted: #a39ab5;
  --disabled: #5b536b;
  --success: #34d399;
  --danger: #fb7185;
  --warning: #fbbf24;
  --radius-sm: 4px;
  --radius-md: 6px;
  --radius-lg: 8px;
  font-family: system-ui, sans-serif;
  background: var(--bg);
  color: var(--text);
}
html, body {
  height: 100%;
  margin: 0;
}
video {
  position: fixed;
  inset: 0;
  z-index: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  background: #000;
}
.notice {
  position: fixed;
  z-index: 1;
  left: 16px;
  right: 16px;
  bottom: calc(16px + env(safe-area-inset-bottom));
  padding: 12px 16px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
}
p { margin: 0; }
#status:empty { display: none; }
#status { margin-top: 8px; color: var(--warning); }
button {
  display: block;
  margin-top: 12px;
  padding: 12px 16px;
  border: 0;
  border-radius: var(--radius-md);
  background: var(--accent);
  color: var(--accent-text);
  font: inherit;
}
button[hidden] { display: none; }
</style>
</head>
<body>
<video playsinline muted autoplay></video>
<div class="notice">
<p>Scan the pairing QR code on the controlling computer.</p>
<p id="status"></p>
<button id="open" type="button" hidden>Open camera</button>
</div>
<script>
__PAIRING_PATH__
const video = document.querySelector("video");
const open = document.querySelector("button");
const status = document.getElementById("status");
let closed = false;

function stopTracks() {
  closed = true;
  const stream = video.srcObject;
  if (!stream) return;
  for (const track of stream.getTracks()) track.stop();
}

async function start() {
  open.hidden = true;
  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
  } catch {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    } catch {
      stream = null;
    }
  }
  if (closed) {
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
    }
    return;
  }
  if (stream) {
    video.muted = true;
    video.srcObject = stream;
    open.hidden = true;
    try {
      await video.play();
    } catch {
      // The stream is already on the video. Scanning waits for a frame.
    }
    if (closed) return;
  } else {
    open.hidden = false;
  }
  if (typeof BarcodeDetector !== "function") {
    status.textContent = "This browser cannot scan from this page. Use the Camera app on the pairing code.";
    return;
  }
  if (!stream) return;
  const detector = new BarcodeDetector({ formats: ["qr_code"] });
  const tick = async () => {
    if (closed) return;
    if (video.readyState >= 2) {
      try {
        const codes = await detector.detect(video);
        if (closed) return;
        for (const code of codes) {
          const path = pairingPath(code.rawValue, location.origin);
          if (path) {
            stopTracks();
            location.replace(path);
            return;
          }
          status.textContent = "That code is not this computer's pairing link.";
        }
      } catch {
        // A bad frame is not a reason to stop.
      }
    }
    if (!closed) setTimeout(tick, 200);
  };
  void tick();
}

addEventListener("pagehide", stopTracks);
open.addEventListener("click", () => { void start(); });
void start();
</script>
</body>
</html>
`;

// The scan page cannot import this module. The function source is the check it runs.
export function scanPageHtml(): string {
  return PAGE.replace("__PAIRING_PATH__", pairingPath.toString());
}
