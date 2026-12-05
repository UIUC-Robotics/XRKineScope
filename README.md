# XRKineScope

The phone page lives in `camera-check/`. The calibration math lives in `core/`. Open the page, use a camera, see three calibrated points, read motion samples, and save a PNG. `PRD.md` is the product specification.

You need Node.js and `openssl`. Run the commands from the repository root.

## Start the server

```
node camera-check/server.mjs
```

The process prints one `http` line and one `https` line. The `http` port is 8731. The `https` port is 8732.

Set `XRK_PORT` or `XRK_TLS_PORT` before the command when those ports are taken.

If the log says `xrkinescope https unavailable: openssl did not write a certificate`, the phone page will not work. Fix `openssl`, then start the server again.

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

Tap **Save image**. The status line names the file. The server writes `camera-check/out/frame-<time>.png` and `camera-check/out/frame-<time>.json`. The JSON file holds the pixel coordinates.

Tap **Synthetic frame** when no camera is available. That draws the same marks on a gray 640 by 480 image. Then tap **Save image**.

## Record a clip

Tap **Use camera** and allow the camera. Tap **Record**. Tap **Stop** to end the clip.

Use the video controls to play the clip. Tap **Download clip** to keep the file. The video file stays on the phone. This server does not store it.

**Save image** still sends a PNG.

## Run the automated check

Google Chrome must be installed.

```
node --test camera-check/project.test.mjs camera-check/imu.test.mjs camera-check/clip.test.mjs camera-check/rod.test.mjs
node camera-check/check.mjs
```

The second command opens a headless Chrome, saves both frames, checks the motion text, records about one second, and checks that a published rod moves on the frame. The clip stays in the browser. It does not read a physical phone.

## Show a rod

Start the server. On the phone, open the printed `https` address and tap **Use camera**. On this Mac, publish a rod in the camera frame.

```
node camera-check/publish-rod.mjs
```

The white line is the rod centerline. The short colored arms are the station axes, labeled x, y, and z. **Show rod** draws one fixed sample when you are not publishing.

## Show the origin

Tap **Use camera**, then **Show origin**. Three arrows meet at world zero. Red is x, green is y, and blue is z.

Until you load a calibration file, the page uses a demo pose. World zero sits 1 m in front of the lens, pitched so each arrow has length on the picture. The readout lists the origin and each arrow tip.

Load `camera-check/origin-demo.json`, or your own file, and the arrows use that pose. If world zero is behind the camera, the status line says so and the arrows stay off the picture.

The page listens on `/v1/ingest`. A message is a `pose_field`. `frame` `camera` means the positions are already in the camera frame, in meters. `frame` `mocap_world` uses the loaded pose.

## Set the calibration

The default focal length is the image width, the principal point is the center, and distortion is zero. Change **Focal length** and the rod moves. A larger value spreads the stations apart.

To load a profile, choose a JSON file with `fx`, `fy`, `cx`, `cy`, optional `k1`, `k2`, `p1`, `p2`, `k3`, and an optional 16-number `pose`. The pose is `T_C_W`, row major. It maps a world point into the camera. A `camera` frame sample ignores that pose.

This slice does not solve a checkerboard and it does not read Motive. OpenCV is not installed here, and the motion-capture machines are not part of this check. Use the focal length and the pose file to see whether an overlay sits on a real object. Anchor calibration and a checkerboard solve are still later.

## Run core

`core` owns calibration parameters, SE3, and nanosecond timestamps. The phone page still draws the overlay.

From the repository root, run:

```
cargo test
```

The tests check the same pixels as the camera page. `e2e` loads a profile, takes the pose at one frame time, and checks that pixel. `behavior` checks the error a caller branches on, and that a sign-flipped quaternion takes the short rotation. A query outside the pose span returns nothing.

This module does not solve a checkerboard. It does not run the SE3 filter. Those steps call `core` later.

## Stop

Press Control-C in the server terminal.
