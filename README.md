# XRKineScope

The main page is the Vite app in `web/`. `camera-check/` is the earlier phone check. The calibration math lives in `core/`. `PRD.md` is the product specification.

You need Node.js and `openssl`. Drawing marker samples onto a clip also needs `ffmpeg`. Run the commands from the repository root.

## Open the main page

From the repository root, install dependencies and start both pages.

```
npm install
npm run dev
```

On this Mac, open the printed `http://127.0.0.1:8731` address. That page shows the phone picture.

On the iPhone, open the printed `https` address on port 8732. The phone and the Mac must be on the same Wi-Fi. Safari warns that the certificate is not private. Tap Show Details, then visit the website.

The phone page has the camera and the calibration controls. Tap **Use camera** and allow the camera. The page asks for the largest frame the phone will give, preferring the same shape as the saved lens. A different shape needs a new calibration before a still or a clip will save. Tap **Take image** to save a still in the `captures` folder at the repository root. Tap **Record**, then **Stop**, to save a clip there. The clip is the camera video at the camera frame rate. Marker samples from that take are saved beside it and drawn onto `clip-<time>-data.mp4` when a pose is saved. A still is straightened with the saved lens. Without a calibration file, neither is saved. The Mac page has the same **Take image** and **Record** buttons. They ask the phone to capture.

Leave the checkerboard in place and carry the phone. The board is 9 by 6 inner corners and 25 mm squares. Tap **Calibration**. The camera buttons go away, and the choices are **Collect**, **Undo**, **Reset**, and **Complete**.

Hold the phone at one angle and tap **Collect**. The page freezes that frame and looks for every inner corner. Tap **Confirm** to keep the view, or **Retake** to drop it. You return to **Collect**, **Undo**, **Reset**, and **Complete**. **Undo** drops the last kept view. **Reset** drops all of them. A view that sits too close to one already kept is not added.

Tap **Complete**. With at least 4 confirmed views, the page solves the lens and writes `web/calibration-cache.json`. The next run loads that file until a later calibration replaces it. Completing with fewer than 4 views leaves the previous file unchanged.

## Pair anchors on the computer

Leave the phone fixed. The computer picture is the phone frame with the saved lens removed. Open the printed http address. The page listens to Motive's NatNet multicast `239.255.42.99:1511` and lists those markers. The set named `all` is omitted because it repeats the others. Unlabeled markers are listed too.

Click **Space sync** before you click the picture. The page freezes that frame and the marker list. If a pose is already saved for this frame size, the origin stays on the picture: red, green, and blue arrows, each 30 cm. Clicks outside that mode do nothing.

Click a marker in the frozen picture. `[` and `]` change the ring radius. The click itself is the marker position. Then click the matching row in the list. A row already used stays disabled. Pair at least five markers. Click **Calibrate**. The page solves one camera pose, writes `web/extrinsic.json`, and draws the live cloud and the origin arrows on the live picture.

**Undo** drops the pending click, or the last pair when no click is pending. **Reset** drops the pairs and the pending click and keeps the frozen frame. **Cancel** drops the pairs from this freeze and returns to the live picture. A pose already saved stays.

## Phone pose

**Calibrate** uses the saved lens and the pairs from the frozen frame. It solves the pose that takes a Motive point into the camera. \(X_w\) is that point in meters. \(X_c\) is the same point in the camera frame: x to the right, y down, z forward.

$$
X_c = R X_w + t
$$

\(R\) is 3×3 and \(t\) is 3×1. As one matrix the pose is the 3×4 block \([R\ t]\), or the 4×4

$$
T_{cw} = \begin{bmatrix} R & t \\ 0 & 1 \end{bmatrix}
$$

The pixel uses the 3×3 lens from the checkerboard. The frozen frame is already undistorted, so this step has no distortion term.

$$
K = \begin{bmatrix} f_x & 0 & c_x \\ 0 & f_y & c_y \\ 0 & 0 & 1 \end{bmatrix},
\qquad
s \begin{bmatrix} u \\ v \\ 1 \end{bmatrix} = K X_c
$$

\(s\) is the depth, the third entry of \(X_c\). The point is drawn when \(s > 0\).

\(R\) and \(t\) are six numbers. Each paired marker adds the click \((u_i, v_i)\), which is two numbers. Three markers give six equations, and that count still leaves more than one pose. The page requires five markers: ten equations for the six unknowns. The fit keeps the pose when the clicks land within 5 pixels. The normal matrix of that fit is 6×6. The page writes the pose to `web/extrinsic.json`.

A rigid body taped to the phone has its own origin. Motive reports that body in the world:

$$
T_{wb} = \begin{bmatrix} R_b & t_b \\ 0 & 1 \end{bmatrix}
$$

\(t_b\) is the body origin in Motive. \(R_b\) is the body axes. At the calibration instant the camera pose and this body pose are both known, so the offset from the body to the lens is

$$
T_{cb} = T_{cw} T_{wb}
$$

That 4×4 stays fixed. It holds the gap from the marker origin to the optical center, and the turn from the body axes onto the camera axes. When the phone moves, replace only the body pose:

$$
T_{cw}(t) = T_{cb}\, T_{wb}(t)^{-1}
$$

$$
T_{wb}^{-1} = \begin{bmatrix} R_b^{\mathsf T} & -R_b^{\mathsf T} t_b \\ 0 & 1 \end{bmatrix}
$$

A Motive point then projects with the updated pose and the same lens:

$$
X_c(t) = T_{cw}(t) \begin{bmatrix} X_w \\ 1 \end{bmatrix},
\qquad
s \begin{bmatrix} u \\ v \\ 1 \end{bmatrix} = K X_c(t)
$$

The page stores the pose from the clicks. It does not yet read the phone's rigid body or apply \(T_{wb}(t)\). The body sample inside \(T_{cb}\) has to be the sample from the same moment as the clicks.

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

This check does not solve a checkerboard. The phone page does. This check does not read Motive. OpenCV is not installed here, and the motion-capture machines are not part of this check. Use the focal length and the pose file to see whether an overlay sits on a real object.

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
