# Use the camera check

This is the camera check for XRKineScope. You open a camera, see three fake calibrated points, read motion samples, and save a PNG. `PRD.md` is the product specification.

You need Node.js and `openssl`. Run the commands from the repository root.

## Start the server

```
node spike/server.mjs
```

The process prints one `http` line and one `https` line. The `http` port is 8731. The `https` port is 8732.

Set `SPIKE_PORT` or `SPIKE_TLS_PORT` before the command when those ports are taken.

If the log says `spike https unavailable: openssl did not write a certificate`, the phone page will not work. Fix `openssl`, then start the server again.

## Open it on this Mac

Open the printed `http://127.0.0.1:8731` address in a browser on this Mac.

## Open it on an iPhone

Use the printed `https` address. The phone and the Mac must be on the same Wi-Fi.

Safari warns that the certificate is not private. Tap Show Details, then visit the website. The certificate is new each time the server starts, so Safari asks again after a restart.

If the page does not load, the network is blocking the phone from reaching the Mac.

## Capture and save

Tap **Use camera** and allow the camera.

You should see three marks on the picture.

- `center` is the middle of the image.
- `right` is 0.1 m to the camera's right, 1 m in front of the lens.
- `down` is 0.1 m down, at the same depth.

`back` is behind the camera. The page lists it and does not draw it. The calibration uses the image width for both focal lengths, puts the principal point at the center, and uses no distortion.

Tap **Show motion** when you want a sample. Allow motion. The readout sits on top of the picture. Tap **Hide motion** to hide the readout. The page keeps listening. The next **Show motion** shows the latest sample.

Acceleration is meters per second squared. Rotation is radians per second, in the browser order alpha, beta, gamma. A missing value stays `absent`. A Mac with no motion sensor stays on `Listening. No motion samples yet.`

Tap **Save image**. The status line names the file. The server writes `spike/out/frame-<time>.png` and `spike/out/frame-<time>.json`. The JSON file holds the pixel coordinates.

Tap **Synthetic frame** when no camera is available. That draws the same marks on a gray 640 by 480 image. Then tap **Save image**.

## Record a clip

Tap **Use camera** and allow the camera. Tap **Record**. Tap **Stop** to end the clip.

Use the video controls to play the clip. Tap **Download clip** to keep the file. The video file stays on the phone. This server does not store it.

**Save image** still sends a PNG.

## Run the automated check

Google Chrome must be installed.

```
node --test spike/project.test.mjs spike/imu.test.mjs spike/clip.test.mjs
node spike/check.mjs
```

The second command opens a headless Chrome, saves both frames, checks the motion text, and records about one second. The clip stays in the browser. It does not read a physical phone.

## Stop

Press Control-C in the server terminal.
