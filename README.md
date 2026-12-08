# XRKineScope

XRKineScope (XR Kinematic Scope) overlays motion-capture data on live phone video. Point a phone at an experiment in an OptiTrack volume to see measured axes, markers, and rod orientation on the desktop. The phone captures stills and clips, and the server saves them under the camera ID.

The two pictures are screenshots of the running pages. The camera picture is a saved clip.

## What you see

<table>
  <tr>
    <td valign="top">
      <img src="assets/phone.PNG" alt="Phone page. A lab frame fills the screen. The ID is lab-cam. Take image, Record, and Calibration sit along the bottom." height="480">
    </td>
    <td valign="top">
      <img src="assets/desktop.jpg" alt="Desktop page. The phone picture is on the left, with red and green fins and black station dots on the hanging rig. The side panel lists arm_cam1, four saved views, and the layer switches." height="480">
    </td>
  </tr>
</table>

The phone page asks for an ID, then opens the camera. Take image, Record, and Calibration are the controls. The phone picture stays the raw camera.

The desktop page shows that picture once a phone is connected. This shot is camera arm_cam1, with body arm_cam1 and four saved views. Data opacity is 52% and background contrast is 100%. Arrows are 5 cm, fins are 3.5 cm, and markers are 4 px. The red and green fins and the black dots are a posture on the ingest socket. Origin draws the world axes. Rigid body markers draws Motive marker sets. Orientation axes draws VRPN poses. Marker positions draws the unlabeled marker cloud. Stream draws points, poses, and rod fins that arrive on the ingest socket. Those switches are on in this shot. Take image and Record ask the selected phone to capture.

## What you can do

You can do the following from the two pages.

- Name each phone, then save stills and clips under `captures/<phone id>/`.
- Solve the lens from a checkerboard with 9 × 6 inner corners and 25 mm squares.
- Mark anchors in several phone views to align the camera with Motive.
- Turn Origin, Rigid bodies, Marker positions, and Stream on or off.
- Double-tap the phone picture to cycle Phone motion, Debug figures, and World fixtures.
- Send points, poses, and postures as JSON on a WebSocket.
- Start and stop phone recording from another process with `POST /api/recording/start` and `POST /api/recording/stop`.

The pages live in `web/`.

## Time a take from a script

With the phone connected and the camera on, another process can mark the experiment window:

```
curl -X POST 'http://127.0.0.1:8731/api/recording/start?camera=lab-cam'
curl 'http://127.0.0.1:8731/api/recording?camera=lab-cam'
curl -X POST 'http://127.0.0.1:8731/api/recording/stop?camera=lab-cam'
```

Each start/stop reply includes `serverDate`. Poll `/api/recording` until `recording` and `takeId` match the phone note. Pass `camera` as a query string or JSON body when more than one phone is connected.

## Shared lab setup

For live OptiTrack overlays, the cameras feed a workstation running [Motive](https://optitrack.com/software/motive/). XRKineScope reads marker positions and rigid-body poses from that workstation. See [OptiTrack's equipment documentation](https://docs.optitrack.com/) for camera setup and the [motion capture streams wiki page](https://github.com/skim0119/XRKineScope/wiki/Motion-capture-streams) for the Motive-to-desktop connection.

| Lab detail | Where to find it |
| --- | --- |
| OptiTrack cameras | **TODO** — List the installed camera models, link their manuals, and give the serial numbers or a link to the lab inventory. |
| Tracking volume | **TODO** — Give the building, room, and name or description of the tracking area. |
| Room and workstation access | **TODO** — Add the lab contact or request form for room access and explain how authorized users obtain a Motive workstation login. |

## Open the pages

CI uses Node.js 22. Phone HTTPS requires `openssl`, live NatNet and VRPN input requires Python 3, and drawing marker samples onto a saved clip requires `ffmpeg`. From the repository root:

```
npm ci
npm run dev
```

Open the printed `http://127.0.0.1:8731` address on the controlling computer. On the phone or headset, scan the desktop pairing QR code. Verify that the HTTPS address belongs to that computer before accepting its local certificate. On the phone, choose an ID and turn on **Camera** to start streaming. Use **Pair another device** when a picture is already visible.

Each computer runs its own desktop and pairs its own devices. The pairing link stays with the local certificate, so a server restart, a page reload, or the phone screen turning off does not require another scan. A reboot of this computer clears it. Keep it within the experiment team and scan again after a reboot. Internet access can stay enabled.

The [Ingest API guide](https://github.com/skim0119/XRKineScope/wiki/Ingest-API) covers local measurements and authenticated remote publishers.

Once both pages are open, calibrate in this order.

1. [Calibrate the phone lens with a checkerboard](https://github.com/skim0119/XRKineScope/wiki/Phone-page#checkerboard-lens-calibration).
2. [Align the phone with Motive using anchor markers](https://github.com/skim0119/XRKineScope/wiki/Space-sync).

Motive NatNet and VRPN addresses live in root `config.ini`. Lens and camera pose state live in root `cameras.json` and `calibration-cache.json`. Rod reconstruction keeps its own file at `script/config.ini`.

Phone capture, lens calibration, space sync, pose math, the VR arena, and the ingest WebSocket live in the [wiki](https://github.com/skim0119/XRKineScope/wiki).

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

## Technical notes

| Wiki page | Contents |
| --- | --- |
| [Phone page](https://github.com/skim0119/XRKineScope/wiki/Phone-page) | Camera ID, capture, debug glances, checkerboard lens calibration |
| [VR arena](https://github.com/skim0119/XRKineScope/wiki/VR-arena) | Headset session, rigid-body origin, overlay controls |
| [Space sync](https://github.com/skim0119/XRKineScope/wiki/Space-sync) | Pairing picture clicks with Motive markers on the desktop |
| [Phone pose](https://github.com/skim0119/XRKineScope/wiki/Phone-pose) | Extrinsics math, body offset, live projection, VRPN |
| [Motion capture streams](https://github.com/skim0119/XRKineScope/wiki/Motion-capture-streams) | NatNet vs VRPN, Motive wiring, host discovery, overlay layers |
| [Ingest API](https://github.com/skim0119/XRKineScope/wiki/Ingest-API) | Measurement WebSocket schema and Python / C++ / Rust samples |
