# XRKineScope

XRKineScope (Xtended-Reality Kinematic Scope) overlays kinematic robotics data on live phone screen using motion-capture tracking. Point a phone at an experiment in an OptiTrack volume to see measured axes, markers, rigid-bodies, and robotics postures in realtime. The phone captures stills and clips, best for debuging, data collection, and recording for presentation.

The first two pictures are screenshots of the running pages. The camera picture is a saved clip. The grid pictures are the tracking volume with Grid (Cartesian) or Grid (Cylinder) on.

## What you see

<table>
  <tr>
    <td valign="top">
      <img src="assets/phone.PNG" alt="Phone page. A lab frame fills the screen. The ID is lab-cam. Take image, Record, and Calibration sit along the bottom." width="228">
    </td>
    <td valign="top">
      <img src="assets/desktop.jpg" alt="Desktop page. The phone picture is on the left, with red and green fins and black station dots on the hanging rig. The side panel lists arm_cam1, four saved views, and the layer switches." width="573">
    </td>
  </tr>
</table>

The phone page asks for an ID, then opens the camera. Take image, Record, and Calibration are the controls. The phone picture stays the raw camera.

The desktop page shows that picture once a phone is connected. This shot is camera arm_cam1, with body arm_cam1 and four saved views. Data opacity is 52% and background contrast is 100%. Arrows are 5 cm, fins are 3.5 cm, and markers are 4 px. The red and green fins and the black dots are a posture on the ingest socket. Origin draws the world axes. Rigid body markers draws Motive marker sets. Orientation axes draws VRPN poses. Marker positions draws the unlabeled marker cloud. Stream draws points, poses, and rod fins that arrive on the ingest socket. Those switches are on in this shot. Take image and Record ask the selected phone to capture.

<table>
  <tr>
    <td valign="top">
      <img src="assets/grid-cartesian.jpg" alt="Cartesian grid on the tracking volume. Gray lines mark 1 m cells on the floor and the two upright planes. Red numbers count the meters. Red, green, and blue arrows sit at the origin beside a stool." width="300">
    </td>
    <td valign="top">
      <img src="assets/grid-cartesian-dark.jpg" alt="The same cartesian grid with background contrast pulled down. The room is dark. The gray lines, red meter numbers, and origin arrows stay visible." width="300">
    </td>
    <td valign="top">
      <img src="assets/grid-cylinder.jpg" alt="Cylinder grid on the same volume. Rings and spokes lie on the floor, with an upright line at the origin. Red numbers count the meters. The same arrows sit beside the stool." width="300">
    </td>
  </tr>
</table>

Grid (Cartesian) and Grid (Cylinder) are under Advanced tools. They draw when the camera body has a live pose. The spacing is 1 m, out to 8 m on x and y, and from the floor to 8 m. Red numbers mark the meters. Origin is on in these shots, so the red, green, and blue arrows sit on the world origin by the stool. Cartesian draws the floor and the two upright planes. Cylinder draws rings and spokes on the floor and the upright axis. The middle shot is the cartesian grid with background contrast pulled down.

## What you can do

You can do the following from the two pages.

- Name each phone, then save stills and clips under `captures/<phone id>/`.
- Solve the lens from a checkerboard with 9 × 6 inner corners and 25 mm squares.
- Mark anchors in several phone views to align the camera with Motive.
- Turn Origin, Rigid bodies, Marker positions, and Stream on or off. Grid (Cartesian) and Grid (Cylinder) are under Advanced tools.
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

Open the printed `http://127.0.0.1:8731` address on the controlling computer. On the phone or headset, scan the desktop pairing QR code. Verify that the HTTPS address belongs to that computer before accepting its local certificate. On the phone, [choose a profile and start the camera](https://github.com/skim0119/XRKineScope/wiki/Phone-page#camera-profile) to start streaming. Use **Pair another device** when a picture is already visible.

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
| [Phone page](https://github.com/skim0119/XRKineScope/wiki/Phone-page#camera-profile) | Camera profile, capture, debug glances, checkerboard lens calibration |
| [VR arena](https://github.com/skim0119/XRKineScope/wiki/VR-arena) | Headset session, rigid-body origin, overlay controls |
| [Space sync](https://github.com/skim0119/XRKineScope/wiki/Space-sync) | Pairing picture clicks with Motive markers on the desktop |
| [Phone pose](https://github.com/skim0119/XRKineScope/wiki/Phone-pose) | Extrinsics math, body offset, live projection, VRPN |
| [Motion capture streams](https://github.com/skim0119/XRKineScope/wiki/Motion-capture-streams) | NatNet vs VRPN, Motive wiring, host discovery, overlay layers |
| [Ingest API](https://github.com/skim0119/XRKineScope/wiki/Ingest-API) | Measurement WebSocket schema and Python / C++ / Rust samples |
