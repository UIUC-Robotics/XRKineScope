# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

`PRD.md` sets the prototype stack.

The server is Rust stable with Tokio, Axum, rustls, serde, and tracing. One Cargo workspace holds a small set of crates and one executable, `xrkinescope`.

The browser UI is TypeScript, Vite, and Svelte, or another UI of similar size. The phone page uses a local video element. Simple layers use WebGL2, Three.js, or Canvas2D.

Calibration calls OpenCV 4.x through the Rust `opencv` crate. That dependency stays inside the calibration module. Motion capture uses a narrow C binding to the VRPN C++ client when no maintained Rust client fits. Marker clouds use a native NatNet UDP parser.

Phone media uses `getUserMedia`. The desktop preview uses WebRTC. Local video uses `MediaRecorder`. Offline export may use FFmpeg.

External producers publish timestamped measurements through a versioned JSON WebSocket on a configurable port. REST endpoints control recording. The Python client uses `websockets`. The Rust client uses `tokio-tungstenite`. Consider a binary codec if profiling shows JSON limits throughput.

A session is a directory of JSON manifests and JSONL samples. Parquet is optional.

The phone target is iPhone Safari on the laboratory network. The server target is macOS on Apple Silicon, or Linux. Motive runs on Windows. Crate names and ports stay configurable.

## Users

The primary user is a laboratory researcher in a motion-capture volume. The researcher holds an iPhone and uses it as a camera while measurements stay attached to real objects.

A desktop console in the same session configures Motive, calibration, visual layers, and recording. One person may do both jobs.

## Product Purpose

XRKineScope lets a researcher walk around a motion-capture volume, point an iPhone at an experiment, and take a photo or video while measured points and orientation axes stay aligned with the objects in view. The operator can frame the shot, switch between photo and video, and capture with one shutter control. Setup belongs on the desktop.

Each capture preserves clean media, timestamped measurements and the calibration used for the shot. The researcher can export an annotated photo or video afterward. If tracking drops during a take, the phone clears stale overlays, continues clean capture and records the gap.

## Positioning

The phone draws overlays over its local camera feed. A separate Rust server aligns sensor clocks, estimates camera pose, ingests measurements and coordinates recording. A remote preview lets the desktop researcher see the same shot without adding a network round trip to the phone view.

## Operating Context

1. **Pair and mount.** Open the desktop session URL or QR code on the laboratory network. Rigidly attach the marker cluster registered in Motive as `CamViewer`, select the rear lens and put the phone on a tripod.
2. **Calibrate the lens.** Keep the phone still while moving and tilting a flat checkerboard across the field of view. Use full-resolution snapshots to estimate intrinsics and lens distortion.
3. **Register the camera to the cluster.** Freeze a phone frame and its matching mocap samples. Click each shared anchor in the image, inspect or adjust the center suggested by color and circularity, then select its Motive XYZ from candidates within a configurable tolerance. Combining these matches with the simultaneous `CamViewer` pose gives the fixed offset and orientation between the cluster pivot and lens.
4. **Validate in motion.** Lift the phone from the tripod and pan past independent stationary anchors. Check projection error and estimate video-to-mocap time offset. During use, each fresh `CamViewer` pose updates the lens pose. Repeat calibration if the mount or optical configuration changes.

## Capabilities and Constraints

**P0 prototype**

- On the desktop, enter a VRPN rigid-body label to display its axes and toggle the NatNet marker cloud. Python and Rust producers can publish points, rigid poses and ordered rod poses through the same measurement pipeline. Each rod station supplies its position and orientation for rendering a centerline and local axes.
- Establish a timestamp-aligned mocap baseline, then evaluate a Rust unscented Kalman filter (UKF) that combines phone inertial measurements with absolute `CamViewer` poses. Compare pixel error, valid-frame fraction and recovery after occlusion on the same motion. Enable fusion by default on profiles where alignment improves and recovery holds up. Mocap-only capture remains available when motion permission is denied.
- Support phone and API recording controls, clean photo and video, offline annotated export, replayable calibration, raw samples, tracking diagnostics and simulation without Motive.

**P1** improves timestamp estimates, tracking recovery and quality metrics, and adds rod ribbon or tube styling. **P2** covers multiple phones, a native sensor provider, depth and occlusion, continuous optical calibration, hardware clock sync and additional mocap vendors.

### Proposed acceptance targets

| Operator outcome | How to judge it on the target hardware |
|---|---|
| The camera stays responsive while recording. | At 1080p30, target p95 added preview latency of at most one frame versus overlays disabled, and under 1% missing expected video frames over ten minutes. |
| Measurements stay attached as the operator moves. | At 1080p and roughly 1–2 m from visible targets, aim for median error ≤5 px and p95 ≤15 px during translation up to 0.25 m/s and rotation up to 30°/s. |
| A take survives a desktop preview disconnect. | Verify playable clean media on the phone, stale-overlay clearing, and explicit gaps in the session record. |

## Brand Commitments

The product and package name is **XRKineScope**. The repository folder is `XRScope`. The executable is `xrkinescope`.

## Evidence on Hand

The [camera check](README.md) exercises browser camera access, synthetic projection, motion input and PNG capture. The `core` module in `rust/core` holds calibration parameters, SE3, and nanosecond timestamps. Physical calibration, live Motive registration, UKF performance and sustained phone recording still need hardware validation. The [PRD](PRD.md) defines the release demonstration and detailed acceptance criteria.

## Product Principles

- Keep the shutter and recording state visible while the operator frames a shot.
- Preserve clean capture when tracking or connectivity degrades.
- Report timing uncertainty and measured registration error alongside the saved session.
- Preserve the orientation supplied by the external rod estimator at every station.
