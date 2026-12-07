# XRKineScope

XRKineScope (XR Kinematic Scope) assist motion capture system puts measured motion on a phone picture. You point a phone at an experiment in an OptiTrack volume. The desktop page draws axis icons, marker rings, and rod fins on that picture, using the saved lens and the camera pose. The phone keeps its own camera and saves the still or the clip there.

The two pictures are screenshots of the running pages. The camera picture is a saved clip.

## What you see

<img src="assets/phone.jpg" alt="Phone page. A lab frame fills the screen. The ID is lab-cam. Take image, Record, and Calibration sit along the bottom." width="640">

The phone page asks for an ID, then opens the camera. Take image, Record, and Calibration are the controls. The phone picture stays the raw camera.

<img src="assets/desktop.jpg" alt="Desktop page. The phone picture is on the left, with red and green fins and black station dots on the hanging rig. The side panel lists arm_cam1, four saved views, and the layer switches." width="720">

The desktop page shows that picture once a phone is connected. This shot is camera arm_cam1, with body arm_cam1 and four saved views. Data opacity is 52% and background contrast is 100%. Arrows are 5 cm, fins are 3.5 cm, and markers are 4 px. The red and green fins and the black dots are a posture on the ingest socket. Origin draws the world axes. Rigid body markers draws Motive marker sets. Orientation axes draws VRPN poses. Marker positions draws the unlabeled marker cloud. Stream draws points, poses, and rod fins that arrive on the ingest socket. Those switches are on in this shot. Take image and Record ask the selected phone to capture.

## What you can do

You can do the following from the two pages.

- Name each phone, then save stills and clips under `captures/<phone id>/`.
- Solve the lens from a 9 by 6 checkerboard with 25 mm squares.
- Pair clicked pixels with Motive markers and save that camera pose.
- Turn Origin, Rigid bodies, Marker positions, and Stream on or off.
- Double-tap the phone picture to cycle Phone motion, Debug figures, and World fixtures.
- Send points, poses, and postures as JSON on a WebSocket.

`PRD.md` is the product specification. The pages live in `web/`.

## Tests

`.github/workflows/ci.yml` runs these commands on Ubuntu when you push the branch or open a pull request.

From the repository root:

```
npm test
npm run test:integration
npm run test:browser
```

`npm test` runs the web unit tests. The integration test starts the dev server and checks the camera socket, the marker socket, and the ingest socket. The browser test opens the phone page and the desktop page in Chromium. The integration test and the browser test keep calibration files in a temporary directory.

Install Chromium once before the browser test.

```
npx playwright install chromium
```

The browser test uses a fake camera. It does not need a phone, Motive, or a checkerboard.

## Open the main page

You need Node.js and `openssl`. Drawing marker samples onto a clip also needs `ffmpeg`. Run the commands from the repository root.

From the repository root, install dependencies and start both pages.

```
npm install
npm run dev
```

On this Mac, open the printed `http://127.0.0.1:8731` address. That page shows the phone picture.

On the iPhone, open a printed `https` address on port 8732, or scan the QR code under it. With more than one address, the first is labeled Top and the last is labeled Bottom. The phone and the Mac must be on the same Wi-Fi. Safari warns that the certificate is not private. The server reuses that certificate across restarts until it expires or this computer's LAN address changes. A reboot of this computer removes the saved certificate, and Safari asks again after that. Tap Show Details, then visit the website.

The phone page asks for an ID before the camera. Type letters, numbers, `-`, or `_`, and the page remembers it. Tap **Use camera** and allow the camera. Tap **Camera off** to release it when you are done. That stops the sensor. **Use camera** opens it again. The page asks for the largest frame the phone will give, preferring the same shape as the saved lens. A different shape needs a new calibration before a still or a clip will save. Tap **Take image** to save a still under `captures/<phone id>/` at the repository root. Tap **Record**, then **Stop**, to save a clip in that same phone folder. The still and the clip include the background contrast and whichever of Origin, Rigid bodies, Marker positions, and Stream are on. Debug figures and world fixtures follow the glances below. The clip is the camera video. After Stop, the server bakes that contrast and overlay into the file, and a change during the clip is baked from that moment. The camera file is kept as `clip-<time>.mp4.raw`. Data opacity at zero leaves the overlay out. The live phone draws those same layers on the camera. Contrast stays on the desktop picture and in the saved still and clip. Marker samples, look changes, and stream samples from the take are saved beside the clip. A still is straightened with the saved lens, then the contrast and the overlay are applied. Without a calibration file, neither is saved. The Mac page has the same **Take image** and **Record** buttons. They ask the phone to capture.

### Debug glances

<!-- TODO: add a figure or real phone photo that shows the three debug glances (Phone motion, Debug figures with "Fixture, static to screen" and feature labels, World fixtures). -->

With the camera on, double-tap the picture within about 400 ms to cycle debug views. The same cycle works on the desktop phone picture. A further double-tap clears the glance.

1. **Phone motion** — live IMU text (acceleration with gravity, linear acceleration when the phone reports it, and rotation rate). When the camera rigid body has a live mocap pose, the same glance also shows that body's world position and quaternion. The phone may ask for motion permission the first time.
2. **Debug figures** — fixed camera-frame points, two short orientation triads, and a rod that runs from one body to the other. Labels mark rigidbody 1, rigidbody 2, p1–p4, and posture. The overlay is captioned **Fixture, static to screen** so it is clear these do not follow Motive or the phone body. Stream must be on to show them and to bake them into a still or clip.
3. **World fixtures** — origin axes, an XZ floor grid, a pose at `(1, 1, 1)` m with 10 cm axes, and a nearby rod. These sit in mocap world and move with the calibrated camera. They need a saved lens, Space sync, and a live pose for the camera rigid body. Use this glance to check communication, calibration, and that a recording can bake projected data.

Leave the checkerboard in place and carry the phone. The board is 9 by 6 inner corners and 25 mm squares. Tap **Calibration**. The camera buttons go away, and the choices are **Collect**, **Undo**, **Reset**, and **Complete**.

Hold the phone at one angle and tap **Collect**. The page freezes that frame and looks for every inner corner. Tap **Confirm** to keep the view, or **Retake** to drop it. You return to **Collect**, **Undo**, **Reset**, and **Complete**. **Undo** drops the last kept view. **Reset** drops all of them. A view that sits too close to one already kept is not added.

Tap **Complete**. With at least 4 confirmed views, the page solves the lens and writes `web/calibration-cache.json`. The next run loads that file until a later calibration replaces it. Completing with fewer than 4 views leaves the previous file unchanged.

## VR arena

On a headset, open the same `https` address printed for the phone. When that browser can start a VR session, the phone page switches to the arena.

Pick the rigid body taped to the headset. **Enter arena** starts the view once that body's VRPN pose has arrived. The body origin is the view origin. Motive is Y-up meters, and the headset floor uses that up axis. The view draws Origin, Rigid bodies, Marker positions, and Stream. A sample with frame `camera` is left out. **Arrows** sets the orientation axes. A posture is a centerline with a black dot at each station, and **Markers** sets that dot and the marker size. Markers start at 8 px. Scrolling the page moves **Arrows**. Shift-scroll moves **Markers**.

On a desktop browser with a headset attached, open `/vr.html`. The desktop **VR arena (WIP)** control is disabled for now.

## Pair anchors on the computer

Leave the phone fixed. The computer picture is the phone frame with the saved lens removed. Open the printed http address. The page listens to Motive's NatNet multicast `239.255.42.99:1511` and lists those markers. The set named `all` is omitted because it repeats the others. Unlabeled markers are listed too.

Click **Space sync** before you click the picture. The page freezes that frame and the marker list. When a pose is already saved for this frame size and that camera's rigid body has a live pose, **Origin** draws red, green, and blue arrows from world zero. Those arrows start at 30 cm. **Rigid bodies** draws the Motive marker sets. **Marker positions** draws the unlabeled cloud. Those layers start on. Turn one off to hide that layer. Clicks outside that mode do nothing.

Each phone uses the ID typed on its page. The desktop lists the phones that are connected. Pick one to see its picture. Take image and Record go to that phone. The phones share one Motive marker cloud.

Click a marker in the frozen picture. `[` and `]` change the ring radius. The click itself is the marker position. Then click the matching row in the list. A row already used stays disabled. Pair at least five markers. Click **Calibrate**. If the clicks land within 5 pixels, the page lists the rigid bodies in that frozen frame. Those names are the Motive asset names, the same names VRPN streams. Pick the body taped to that phone and click **OK**. The page writes that camera's pose and body name to `web/cameras.json`. Another camera cannot take the same rigid body. The live cloud, the rigid-body figures, and the origin arrows use the camera you have selected. **Origin** hides the axes. **Rigid bodies** hides the marker-set figures and a `vrpn` pose. **Marker positions** hides the unlabeled marker cloud. **Stream** hides points, poses, and postures. A calibration saved before this file is kept by the first camera that connects.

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

\(R\) and \(t\) are six numbers. Each paired marker adds the click \((u_i, v_i)\), which is two numbers. Three markers give six equations, and that count still leaves more than one pose. The page requires five markers: ten equations for the six unknowns. The fit keeps the pose when the clicks land within 5 pixels. The normal matrix of that fit is 6×6. The page writes the pose under that camera in `web/cameras.json`.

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

Many phones also adjust the picture for hand motion (electronic or optical stabilization). That can shift pixels without moving the Motive body, so under fast camera motion the overlay can sit slightly off the scene. That limit is tracked in [issue #3](https://github.com/skim0119/XRScope/issues/3).

A Motive point then projects with the updated pose and the same lens:

$$
X_c(t) = T_{cw}(t) \begin{bmatrix} X_w \\ 1 \end{bmatrix},
\qquad
s \begin{bmatrix} u \\ v \\ 1 \end{bmatrix} = K X_c(t)
$$

Space sync keeps each VRPN pose with the frozen picture. Calibrate stores the click pose, the body name, and that body's pose from the freeze. A later sample of the same name moves the overlay with \(T_{cw}(t)\). The frozen body pose is the sample from that moment. A pose saved without it stays on the calibration picture.

On the desktop, **Origin** draws the world axes. **Rigid bodies** draws each Motive marker set, and each VRPN tracker the app reads from Motive: position in meters and quaternion `x, y, z, w`. **Marker positions** draws the unlabeled markers. **Stream** draws everything else that arrives on the socket below. The phone picture stays the raw camera.

The VRPN host is the computer that sent the NatNet packets, on port `3883`. Set `XRK_VRPN_HOST` or `XRK_VRPN_PORT` to point somewhere else. Motive's VRPN units need to be meters. The same JSON below still works if another program forwards a pose.

## Send a measurement

Another program opens a WebSocket and sends one JSON text frame per sample. The same `stream` replaces the previous sample. More than one program can hold the socket open. A new `stream` name is drawn next to the ones already there. Reusing a name replaces that sample, including a name sent by a different program. Positions are meters. Quaternions are `x, y, z, w`.

From this Mac, while `npm run dev` is running:

```
ws://127.0.0.1:8731/v1/ingest
```

From another computer on the same network, use the printed ingest line. It looks like `ws://192.168.1.242:8733/v1/ingest`. That port is `8733` unless `XRK_INGEST_PORT` is set. The desktop page uses the same path on the port it was opened with.

`frame` `mocap_world` is a Motive point. It is drawn with the saved camera pose. `frame` `camera` is already in the lens frame, x right, y down, z forward, and ignores that pose.

A rigid body:

```json
{
  "version": 1,
  "source": "vrpn",
  "stream": "vrpn/Wand",
  "kind": "pose",
  "frame": "mocap_world",
  "data": { "position_m": [0.4, 0, 0], "quaternion_xyzw": [0, 0, 0, 1] }
}
```

Points:

```json
{
  "version": 1,
  "source": "lab-pc",
  "stream": "points/tips",
  "kind": "point_cloud",
  "frame": "mocap_world",
  "data": { "positions_m": [[0.1, 0.2, 0.3], [0.2, 0.2, 0.3]] }
}
```

A posture is a rod, a continuum of poses along one coordinate. Each quaternion is that station's director frame. The page draws the centerline and three fins: red along the frame's x axis, green along y, and blue along z. A fin is the ribbon from the centerline out to that director, with a rib every few stations. `s_m` is optional. When present it must increase along the rod, and it must have one entry per station.

```json
{
  "version": 1,
  "source": "lab-pc",
  "stream": "rod/main",
  "kind": "posture",
  "frame": "mocap_world",
  "data": {
    "s_m": [0, 0.2],
    "positions_m": [[0, 0.2, 0], [0.2, 0.25, 0]],
    "quaternions_xyzw": [[0, 0, 0, 1], [0, 0, 0, 1]]
  }
}
```

Python, C++, and Rust send a moving point, a moving pose, and a moving posture. Each loop replaces `points/tip`, `pose/body`, and `rod/main`. From another machine, use the printed ingest address instead of `127.0.0.1:8731`.

<details open>
<summary>Python</summary>

```
python3 -m pip install websockets
```

```python
import asyncio
import json
import math
import time
import websockets

def point(t):
    return {
        "version": 1,
        "source": "lab-pc",
        "stream": "points/tip",
        "kind": "point_cloud",
        "frame": "mocap_world",
        "data": {"positions_m": [[0.25 * math.cos(t), 0.25 * math.sin(t), 0.2]]},
    }

def pose(t):
    half = 0.3 * t
    return {
        "version": 1,
        "source": "lab-pc",
        "stream": "pose/body",
        "kind": "pose",
        "frame": "mocap_world",
        "data": {
            "position_m": [0.15 * math.cos(t), 0.15 * math.sin(t), 0.45],
            "quaternion_xyzw": [0, 0, math.sin(half), math.cos(half)],
        },
    }

def posture(t):
    count = 17
    length = 0.45
    material = []
    positions = []
    quaternions = []
    for index in range(count):
        station = length * index / (count - 1)
        phase = 2 * math.pi * station / length + t
        slope = 0.06 * 2 * math.pi / length * math.cos(phase)
        bend = math.atan2(slope, 1) / 2
        roll = (0.5 * t + 2 * station) / 2
        material.append(station)
        positions.append([station - length / 2, 0.06 * math.sin(phase), 0.15 * math.sin(t)])
        quaternions.append([
            math.cos(bend) * math.sin(roll),
            math.sin(bend) * math.sin(roll),
            math.sin(bend) * math.cos(roll),
            math.cos(bend) * math.cos(roll),
        ])
    return {
        "version": 1,
        "source": "lab-pc",
        "stream": "rod/main",
        "kind": "posture",
        "frame": "mocap_world",
        "data": {"s_m": material, "positions_m": positions, "quaternions_xyzw": quaternions},
    }

async def main():
    async with websockets.connect("ws://127.0.0.1:8731/v1/ingest") as socket:
        started = time.monotonic()
        while True:
            t = time.monotonic() - started
            for sample in (point(t), pose(t), posture(t)):
                await socket.send(json.dumps(sample))
            await asyncio.sleep(0.2)

asyncio.run(main())
```

</details>

<details>
<summary>C++</summary>

Save this as `send-scene.cpp`. It opens a TCP socket and writes the WebSocket handshake itself, so a C++17 compiler is enough.

```
c++ -std=c++17 -o send-scene send-scene.cpp
./send-scene
```

```cpp
#include <arpa/inet.h>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <netinet/in.h>
#include <signal.h>
#include <sstream>
#include <string>
#include <string_view>
#include <sys/socket.h>
#include <thread>
#include <unistd.h>
#include <vector>

bool writeAll(int fd, const unsigned char* data, size_t length) {
    size_t sent = 0;
    while (sent < length) {
        ssize_t count = send(fd, data + sent, length - sent, 0);
        if (count <= 0) return false;
        sent += static_cast<size_t>(count);
    }
    return true;
}

bool sendText(int fd, std::string_view text) {
    if (text.size() > 65535) return false;
    std::vector<unsigned char> frame = {0x81};
    if (text.size() < 126) {
        frame.push_back(static_cast<unsigned char>(0x80 | text.size()));
    } else {
        frame.push_back(0x80 | 126);
        frame.push_back(static_cast<unsigned char>((text.size() >> 8) & 0xff));
        frame.push_back(static_cast<unsigned char>(text.size() & 0xff));
    }
    const unsigned char mask[4] = {0x11, 0x22, 0x33, 0x44};
    frame.insert(frame.end(), mask, mask + 4);
    for (size_t index = 0; index < text.size(); ++index) {
        frame.push_back(static_cast<unsigned char>(text[index]) ^ mask[index % 4]);
    }
    return writeAll(fd, frame.data(), frame.size());
}

std::string point(double t) {
    std::ostringstream out;
    out << "{\"version\":1,\"source\":\"lab-pc\",\"stream\":\"points/tip\",\"kind\":\"point_cloud\",\"frame\":\"mocap_world\",\"data\":{\"positions_m\":[["
        << (0.25 * std::cos(t)) << ',' << (0.25 * std::sin(t)) << ",0.2]]}}";
    return out.str();
}

std::string pose(double t) {
    double half = 0.3 * t;
    std::ostringstream out;
    out << "{\"version\":1,\"source\":\"lab-pc\",\"stream\":\"pose/body\",\"kind\":\"pose\",\"frame\":\"mocap_world\",\"data\":{\"position_m\":["
        << (0.15 * std::cos(t)) << ',' << (0.15 * std::sin(t)) << ",0.45],\"quaternion_xyzw\":[0,0,"
        << std::sin(half) << ',' << std::cos(half) << "]}}";
    return out.str();
}

std::string posture(double t) {
    const int count = 17;
    const double length = 0.45;
    std::ostringstream material;
    std::ostringstream positions;
    std::ostringstream quaternions;
    for (int index = 0; index < count; ++index) {
        if (index) {
            material << ',';
            positions << ',';
            quaternions << ',';
        }
        double station = length * index / (count - 1);
        double phase = 2 * M_PI * station / length + t;
        double slope = 0.06 * 2 * M_PI / length * std::cos(phase);
        double bend = std::atan2(slope, 1) / 2;
        double roll = (0.5 * t + 2 * station) / 2;
        material << station;
        positions << '[' << (station - length / 2) << ',' << (0.06 * std::sin(phase)) << ',' << (0.15 * std::sin(t)) << ']';
        quaternions << '[' << (std::cos(bend) * std::sin(roll)) << ',' << (std::sin(bend) * std::sin(roll)) << ','
                    << (std::sin(bend) * std::cos(roll)) << ',' << (std::cos(bend) * std::cos(roll)) << ']';
    }
    std::ostringstream out;
    out << "{\"version\":1,\"source\":\"lab-pc\",\"stream\":\"rod/main\",\"kind\":\"posture\",\"frame\":\"mocap_world\",\"data\":{\"s_m\":["
        << material.str() << "],\"positions_m\":[" << positions.str() << "],\"quaternions_xyzw\":[" << quaternions.str() << "]}}";
    return out.str();
}

int main() {
    signal(SIGPIPE, SIG_IGN);
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return 1;
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_port = htons(8731);
    inet_pton(AF_INET, "127.0.0.1", &address.sin_addr);
    if (connect(fd, reinterpret_cast<sockaddr*>(&address), sizeof(address)) != 0) {
        std::perror("connect");
        close(fd);
        return 1;
    }
    const char* handshake =
        "GET /v1/ingest HTTP/1.1\r\n"
        "Host: 127.0.0.1:8731\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
        "Sec-WebSocket-Version: 13\r\n"
        "\r\n";
    if (!writeAll(fd, reinterpret_cast<const unsigned char*>(handshake), std::strlen(handshake))) return 1;
    std::string response;
    char buffer[256];
    while (response.find("\r\n\r\n") == std::string::npos) {
        ssize_t count = recv(fd, buffer, sizeof(buffer), 0);
        if (count <= 0) return 1;
        response.append(buffer, buffer + count);
    }
    if (response.find(" 101 ") == std::string::npos) {
        std::cerr << response;
        return 1;
    }
    const auto started = std::chrono::steady_clock::now();
    while (true) {
        double t = std::chrono::duration<double>(std::chrono::steady_clock::now() - started).count();
        if (!sendText(fd, point(t)) || !sendText(fd, pose(t)) || !sendText(fd, posture(t))) break;
        std::this_thread::sleep_for(std::chrono::milliseconds(200));
    }
    std::perror("send");
    return 1;
}
```

</details>

<details>
<summary>Rust</summary>

```
cargo new send-scene
cd send-scene
cargo add tokio --features macros,rt-multi-thread,time
cargo add tokio-tungstenite futures-util
```

Replace `src/main.rs` with this, then run `cargo run`.

```rust
use std::f64::consts::PI;
use std::time::{Duration, Instant};

use futures_util::SinkExt;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

fn point(t: f64) -> String {
    format!(
        r#"{{"version":1,"source":"lab-pc","stream":"points/tip","kind":"point_cloud","frame":"mocap_world","data":{{"positions_m":[[{},{},0.2]]}}}}"#,
        0.25 * t.cos(),
        0.25 * t.sin()
    )
}

fn pose(t: f64) -> String {
    let half = 0.3 * t;
    format!(
        r#"{{"version":1,"source":"lab-pc","stream":"pose/body","kind":"pose","frame":"mocap_world","data":{{"position_m":[{},{},0.45],"quaternion_xyzw":[0,0,{},{}]}}}}"#,
        0.15 * t.cos(),
        0.15 * t.sin(),
        half.sin(),
        half.cos()
    )
}

fn posture(t: f64) -> String {
    let count = 17;
    let length = 0.45;
    let mut material = String::new();
    let mut positions = String::new();
    let mut quaternions = String::new();
    for index in 0..count {
        if index > 0 {
            material.push(',');
            positions.push(',');
            quaternions.push(',');
        }
        let station = length * index as f64 / (count - 1) as f64;
        let phase = 2.0 * PI * station / length + t;
        let slope = 0.06 * 2.0 * PI / length * phase.cos();
        let bend = slope.atan2(1.0) / 2.0;
        let roll = (0.5 * t + 2.0 * station) / 2.0;
        material.push_str(&station.to_string());
        positions.push_str(&format!(
            "[{},{},{}]",
            station - length / 2.0,
            0.06 * phase.sin(),
            0.15 * t.sin()
        ));
        quaternions.push_str(&format!(
            "[{},{},{},{}]",
            bend.cos() * roll.sin(),
            bend.sin() * roll.sin(),
            bend.sin() * roll.cos(),
            bend.cos() * roll.cos()
        ));
    }
    format!(
        r#"{{"version":1,"source":"lab-pc","stream":"rod/main","kind":"posture","frame":"mocap_world","data":{{"s_m":[{material}],"positions_m":[{positions}],"quaternions_xyzw":[{quaternions}]}}}}"#
    )
}

#[tokio::main]
async fn main() {
    let (mut socket, _) = connect_async("ws://127.0.0.1:8731/v1/ingest")
        .await
        .expect("connect");
    let started = Instant::now();
    loop {
        let t = started.elapsed().as_secs_f64();
        for sample in [point(t), pose(t), posture(t)] {
            socket.send(Message::text(sample)).await.expect("send");
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}
```

</details>

`node web/publish-scene.mjs` sends the same moving point, pose, and posture to `127.0.0.1:8733`. Pass the Mac's address to send from another machine that has this repository: `node web/publish-scene.mjs 192.168.1.242`.

A pose message draws the body. It does not move the camera. The saved pose from **Calibrate** is still the one that projects these points.