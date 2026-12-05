# XRKineScope

XRKineScope (XR Kinematic Scope) assist motion capture system puts measured motion on a phone picture. You point a phone at an experiment in an OptiTrack volume. The desktop page draws axis icons, marker rings, and rod stations on that picture, using the saved lens and the camera pose. The phone keeps its own camera and saves the still or the clip there.

The two pictures are screenshots of the running pages. The camera picture is a saved clip.

## What you see

<img src="assets/phone.jpg" alt="Phone page. A lab frame fills the screen. The ID is lab-cam. Take image, Record, and Calibration sit along the bottom." width="640">

The phone page asks for an ID, then opens the camera. Take image, Record, and Calibration are the controls. The phone picture stays the raw camera.

<img src="assets/desktop.jpg" alt="Desktop page. The same lab frame is on the left. The side panel lists lab-cam, Space sync, and the Origin, Rigid bodies, and Sent data switches." width="720">

The desktop page shows that picture once a phone is connected. This shot has no saved calibration, so the icons stay off. Origin draws the world axes. Rigid bodies draws Motive marker sets and VRPN poses. Marker positions draws the unlabeled marker cloud. Stream draws points and rods that arrive on the ingest socket. Take image and Record ask the selected phone to capture.

## What you can do

You can do the following from the two pages.

- Name each phone, then save stills and clips under `captures/<phone id>/`.
- Solve the lens from a 9 by 6 checkerboard with 25 mm squares.
- Pair clicked pixels with Motive markers and save that camera pose.
- Turn Origin, Rigid bodies, Marker positions, and Stream on or off.
- Send poses, point clouds, and rod stations as JSON on a WebSocket.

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

On the iPhone, open a printed `https` address on port 8732, or scan the QR code under it. With more than one address, the first is labeled Top and the last is labeled Bottom. The phone and the Mac must be on the same Wi-Fi. Safari warns that the certificate is not private. Tap Show Details, then visit the website.

The phone page asks for an ID before the camera. Type letters, numbers, `-`, or `_`, and the page remembers it. Tap **Use camera** and allow the camera. The page asks for the largest frame the phone will give, preferring the same shape as the saved lens. A different shape needs a new calibration before a still or a clip will save. Tap **Take image** to save a still under `captures/<phone id>/` at the repository root. Tap **Record**, then **Stop**, to save a clip in that same phone folder. The clip is the camera video at the camera frame rate. Marker samples from that take are saved beside it and drawn onto `clip-<time>-data.mp4` when a pose is saved. A still is straightened with the saved lens. Without a calibration file, neither is saved. The Mac page has the same **Take image** and **Record** buttons. They ask the phone to capture.

Leave the checkerboard in place and carry the phone. The board is 9 by 6 inner corners and 25 mm squares. Tap **Calibration**. The camera buttons go away, and the choices are **Collect**, **Undo**, **Reset**, and **Complete**.

Hold the phone at one angle and tap **Collect**. The page freezes that frame and looks for every inner corner. Tap **Confirm** to keep the view, or **Retake** to drop it. You return to **Collect**, **Undo**, **Reset**, and **Complete**. **Undo** drops the last kept view. **Reset** drops all of them. A view that sits too close to one already kept is not added.

Tap **Complete**. With at least 4 confirmed views, the page solves the lens and writes `web/calibration-cache.json`. The next run loads that file until a later calibration replaces it. Completing with fewer than 4 views leaves the previous file unchanged.

## Pair anchors on the computer

Leave the phone fixed. The computer picture is the phone frame with the saved lens removed. Open the printed http address. The page listens to Motive's NatNet multicast `239.255.42.99:1511` and lists those markers. The set named `all` is omitted because it repeats the others. Unlabeled markers are listed too.

Click **Space sync** before you click the picture. The page freezes that frame and the marker list. If a pose is already saved for this frame size, **Origin** draws red, green, and blue arrows from world zero, each 30 cm. **Rigid bodies** draws the Motive marker sets. **Marker positions** draws the unlabeled cloud. Those layers start on. Turn one off to hide that layer. Clicks outside that mode do nothing.

Each phone uses the ID typed on its page. The desktop lists the phones that are connected. Pick one to see its picture. Take image and Record go to that phone. The phones share one Motive marker cloud.

Click a marker in the frozen picture. `[` and `]` change the ring radius. The click itself is the marker position. Then click the matching row in the list. A row already used stays disabled. Pair at least five markers. Click **Calibrate**. If the clicks land within 5 pixels, the page lists the rigid bodies in that frozen frame. Those names are the Motive asset names, the same names VRPN streams. Pick the body taped to that phone and click **OK**. The page writes that camera's pose and body name to `web/cameras.json`. Another camera cannot take the same rigid body. The live cloud, the rigid-body figures, and the origin arrows use the camera you have selected. **Origin** hides the axes. **Rigid bodies** hides the marker-set figures and a `vrpn` pose. **Marker positions** hides the unlabeled marker cloud. **Stream** hides points, other poses, and rods. A calibration saved before this file is kept by the first camera that connects.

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

A Motive point then projects with the updated pose and the same lens:

$$
X_c(t) = T_{cw}(t) \begin{bmatrix} X_w \\ 1 \end{bmatrix},
\qquad
s \begin{bmatrix} u \\ v \\ 1 \end{bmatrix} = K X_c(t)
$$

The page stores the pose from the clicks and the rigid body name you pick. It does not yet read that body's pose or apply \(T_{wb}(t)\). The body sample inside \(T_{cb}\) has to be the sample from the same moment as the clicks.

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

A rod. `s_m` is optional. When present it must increase along the rod, and it must have one entry per station.

```json
{
  "version": 1,
  "source": "lab-pc",
  "stream": "rod/main",
  "kind": "pose_field",
  "frame": "mocap_world",
  "data": {
    "s_m": [0, 0.2],
    "positions_m": [[0, 0.2, 0], [0.2, 0.25, 0]],
    "quaternions_xyzw": [[0, 0, 0, 1], [0, 0, 0, 1]]
  }
}
```

Python, C++, and Rust can send that JSON. Open a language. Each loop sends the point cloud again, which replaces `points/tips`. From another machine, use the printed ingest address instead of `127.0.0.1:8731`.

<details open>
<summary>Python</summary>

```
python3 -m pip install websockets
```

```python
import asyncio
import json
import websockets

sample = {
    "version": 1,
    "source": "lab-pc",
    "stream": "points/tips",
    "kind": "point_cloud",
    "frame": "mocap_world",
    "data": {"positions_m": [[0.1, 0.2, 0.3], [0.2, 0.2, 0.3]]},
}

async def main():
    async with websockets.connect("ws://127.0.0.1:8731/v1/ingest") as socket:
        while True:
            await socket.send(json.dumps(sample))
            await asyncio.sleep(0.2)

asyncio.run(main())
```

</details>

<details>
<summary>C++</summary>

Save this as `send-points.cpp`. It opens a TCP socket and writes the WebSocket handshake itself, so a C++17 compiler is enough.

```
c++ -std=c++17 -o send-points send-points.cpp
./send-points
```

```cpp
#include <arpa/inet.h>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <netinet/in.h>
#include <signal.h>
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

int main() {
    signal(SIGPIPE, SIG_IGN);
    const char* sample =
        R"({"version":1,"source":"lab-pc","stream":"points/tips","kind":"point_cloud","frame":"mocap_world","data":{"positions_m":[[0.1,0.2,0.3],[0.2,0.2,0.3]]}})";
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
    while (sendText(fd, sample)) std::this_thread::sleep_for(std::chrono::milliseconds(200));
    std::perror("send");
    return 1;
}
```

</details>

<details>
<summary>Rust</summary>

```
cargo new send-points
cd send-points
cargo add tokio --features macros,rt-multi-thread,time
cargo add tokio-tungstenite futures-util
```

Replace `src/main.rs` with this, then run `cargo run`.

```rust
use std::time::Duration;

use futures_util::SinkExt;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

#[tokio::main]
async fn main() {
    let (mut socket, _) = connect_async("ws://127.0.0.1:8731/v1/ingest")
        .await
        .expect("connect");
    let sample = r#"{"version":1,"source":"lab-pc","stream":"points/tips","kind":"point_cloud","frame":"mocap_world","data":{"positions_m":[[0.1,0.2,0.3],[0.2,0.2,0.3]]}}"#;
    loop {
        socket.send(Message::text(sample)).await.expect("send");
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}
```

</details>

`node web/publish-scene.mjs` sends the Wand pose and that rod to `127.0.0.1:8733`. Pass the Mac's address to send from another machine that has this repository: `node web/publish-scene.mjs 192.168.1.242`.

A pose message draws the body. It does not move the camera. The saved pose from **Calibrate** is still the one that projects these points.