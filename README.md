<div align="center">

# XRKineScope

[![CI](https://github.com/UIUC-Robotics/XRKineScope/actions/workflows/ci.yml/badge.svg)](https://github.com/UIUC-Robotics/XRKineScope/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![Wiki](https://img.shields.io/badge/docs-wiki-0A66C2)](https://github.com/UIUC-Robotics/XRKineScope/wiki)

</div>

XRKineScope (Xtended-Reality Kinematic Scope) overlays kinematic robotics data on a live phone screen using motion-capture tracking. Point a phone at an experiment in an OptiTrack volume to see measured axes, markers, rigid bodies, and robotics postures in real time. The phone captures stills and clips. It is best for debugging, data collection, and recording for presentation. Data moves over direct WebSockets (NatNet/VRPN into the workstation, ingest samples, phone pairing)—no ROS 2.

## Contributing

Ideas and contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## What you can do

XRKineScope works on workstation (personal labtop or desktop connected to mocap network), streams the projection of the data onto the phone camera screen or device screen. The goal is to assist data collection and diagnostics for general kinematic experiments and robotics. Demonstration includes soft-arm robotics posture projection.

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

The feature includes taking image or recording video.

> On the screen, there may be delay depending on the connection and the resolution of the cameras. During recording, data and video are fetched separately to the workstation and then rendered, so the **recorded video will look better quality** than what was seen on the screen.

The first two pictures are screenshots of the running pages. The camera picture is a saved clip. The grid pictures are the tracking volume with Grid (Cartesian) or Grid (Cylinder) on.

### Supporting data

Projection includes marker points (fetched through NatNet), rigid-body markers and orientation axes (fetched through VRPN), the origin of the motion-capture volume, and posture from the ingest stream. Other data types—especially mesh or general 3D assets—are not implemented yet; see [issue #20](https://github.com/UIUC-Robotics/XRKineScope/issues/20) if you want to help.

### Ingest stream

Motive covers markers and rigid bodies. For more generic projection, another program can send samples on a WebSocket, and the desktop **Stream** layer draws them on the phone picture. Supported kinds are point clouds, poses, and posture (a continuous SE3 rod: centerline plus director fins). An example of rod strain reconstruction, smoothing, and real-time posture projection is in `script/reconstruction.py`. Schema and language samples (Python, C++, Rust) are on the [Ingest API](https://github.com/UIUC-Robotics/XRKineScope/wiki/Ingest-API) wiki page.

```mermaid
flowchart LR
  subgraph mocap [Motion capture Volume]
    Dev1["Device 1<br>(phone, ipad, etc)"]
    Dev2[Device 2]
  end
  Motive[Motive]
  AppA[Custom program A]
  AppB[Custom program B]
  Server["XRKineScope<br>(Workstation)"]

  Motive -->|markers, rigid bodies, axes| Server
  AppA -->|points, poses, posture| Server
  AppB -->|points, poses, posture| Server
  Server -->|camera overlay| Dev1
  Server -->|camera overlay| Dev2
```

## How to setup

From the workstation, launch the program with:

```
npm install
npm run dev
```
Scan the QR code on the workstation with your phone or iPad to pair it. The code is reusable, so share it only with people who should be able to pair a device.

Phone camera calibration (lens, then pose sync to Motive):

- Attach a rigid-body marker to the camera and keep it fixed relative to the lens. If that relative orientation changes, the calibration is no longer valid and must be redone. 
- On the phone, pick or type a profile ID, turn on **Camera**, and allow access. **Take image**, **Record**, and **Calibration** are the controls; the live picture stays the raw camera.
- Tap **Calibration** and run the checkerboard pass: board is **10 × 7** squares (**9 × 6** inner corners), **25 mm** edge; **Collect** → **Confirm** or **Retake**; gather **at least four** views, then **Complete**. Details: [phone page](https://github.com/UIUC-Robotics/XRKineScope/wiki/Phone-page#checkerboard-lens-calibration).
- On the desktop, select the same camera ID. With Motive streaming markers and the camera body pose, aim at **at least five** anchors, click **Space sync**, click each anchor in the freeze, then **Calibrate**. Pick the Motive rigid body on the first accepted view. Move and add more views. Details: [Space sync](https://github.com/UIUC-Robotics/XRKineScope/wiki/Space-sync).

### Overlay jitter (phone EIS)

Phones often smooth the live picture with IMU-based hand-motion / EIS. That image path can disagree with the Motive-tracked rigid body on the phone, so overlays jitter under fast motion. Turning on a little smoothing for that rigid body in Motive can reduce the mismatch a bit. A proper fix is tracked in [issue #3](https://github.com/UIUC-Robotics/XRKineScope/issues/3).

### Debug calibration

One way to check the calibration is to turn on Grid (Cartesian) or Grid (Cylinder) under Advanced tools: if the lines sit on the floor and walls of the tracking volume as you move the phone, the pose is good.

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

Grid (Cartesian) and Grid (Cylinder) are under Advanced tools. They draw when the camera body has a live pose. The spacing is 1 m, out to 8 m on x and y, and from the floor to 8 m. Red numbers mark the meters.

On the phone (and the desktop phone picture), we provide a few debug glances. Double-tap to cycle them; another double-tap clears.

- **Phone motion** — live IMU text, plus the camera rigid-body pose when Motive has it.
- **Debug data** — fictitious streaming fixtures on screen (posture, rigid-body pose, and 3D points) for testing the draw path.
- **World fixtures** — origin, floor grid, and a sample rod in mocap world. Needs a saved lens, Space sync, and a live camera body; use this to check that projection is working.

## Remote control recording

To sync an experiment with a phone clip, another process can `POST` start/stop on the workstation HTTP API (same host as the desktop page). That asks the paired phone to record without using the UI. There is no separate resume call—stop, then start again for the next take. Endpoints and curl examples: [Remote recording](https://github.com/UIUC-Robotics/XRKineScope/wiki/Remote-recording).

## Device config and deps

We developed XRKineScope with the CSL Studio OptiTrack motion capture system in the Autonomy Arena, running Motive 3.4. Other motion capture systems should be able to supply overlay data by sending points or poses in the format described in the [WebSocket ingest API](https://github.com/UIUC-Robotics/XRKineScope/wiki/Ingest-API).

Phone HTTPS needs `openssl`, live NatNet/VRPN needs Python 3, and baking overlays onto clips needs `ffmpeg`. Motive addresses live in root `config.ini`. Lens and camera pose state live in root `cameras.json` and `calibration-cache.json`. Rod reconstruction uses `script/config.ini`. For NatNet, VRPN, and how Motive talks to the desktop, see [Motion capture streams](https://github.com/UIUC-Robotics/XRKineScope/wiki/Motion-capture-streams).

## Tests

CI uses Node.js 22. `.github/workflows/ci.yml` runs these commands on Ubuntu when you push the branch or open a pull request.

From the repository root:

```
npm test
npm run test:integration
npm run test:browser
```

`npm test` runs the web unit tests. The integration test starts the dev server and checks the camera socket, the marker socket, and the ingest socket. The browser test opens the phone page and the desktop page in Chromium. The integration test and the browser test keep calibration files in a temporary directory.

## Technical notes

| Wiki page | Contents |
| --- | --- |
| [Phone page](https://github.com/UIUC-Robotics/XRKineScope/wiki/Phone-page#camera-profile) | Camera profile, capture, debug glances, checkerboard lens calibration |
| [VR arena](https://github.com/UIUC-Robotics/XRKineScope/wiki/VR-arena) | Headset session, rigid-body origin, overlay controls |
| [Space sync](https://github.com/UIUC-Robotics/XRKineScope/wiki/Space-sync) | Pairing picture clicks with Motive markers on the desktop |
| [Phone pose](https://github.com/UIUC-Robotics/XRKineScope/wiki/Phone-pose) | Extrinsics math, body offset, live projection, VRPN |
| [Motion capture streams](https://github.com/UIUC-Robotics/XRKineScope/wiki/Motion-capture-streams) | NatNet vs VRPN, Motive wiring, host discovery, overlay layers |
| [Ingest API](https://github.com/UIUC-Robotics/XRKineScope/wiki/Ingest-API) | Measurement WebSocket schema and Python / C++ / Rust samples |
| [Remote recording](https://github.com/UIUC-Robotics/XRKineScope/wiki/Remote-recording) | HTTP start/stop of phone clips from an experiment script |
