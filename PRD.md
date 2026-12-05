# XRKineScope — Product Requirements Document

**Version:** 0.2 / prototype specification  
**Status:** Proposed engineering baseline for Poteto  
**Product:** Real-time, motion-capture-registered camera visualization and synchronized experimental recording.  
**Primary target:** iPhone Safari on a laboratory LAN; Rust server on macOS (Apple Silicon) or Linux; OptiTrack Motive on Windows. No ROS 2, cloud service, headset, or native phone app required for the prototype.

## 1. Product vision

XRKineScope lets a researcher walk around a motion-capture volume using a phone as an ordinary camera while spatial measurements and reconstructed kinematics appear attached to real objects. The reference image shows a deformable rod with a registered, translucent colored ribbon/surface and repeated cross-sections along its curved centerline. The desired experience is a live version of that overlay, with photo/video capture and scientific data retained for offline analysis.

Two interfaces share one session: a minimal phone camera interface for the operator and a desktop browser console for the researcher configuring Motive, calibration, visual layers, and recording. Rust owns time alignment, calibration, pose estimation, ingestion and recording coordination. The phone owns camera capture, immediate preview and lightweight overlay composition. Never route the phone's own live view through a server video round trip.

## 2. Scope and priorities

| Priority | Requirements |
|---|---|
| P0 — prototype | iPhone local camera preview; remote desktop preview; CamViewer tracking with a mocap-only baseline and an evaluated Rust IMU-assisted UKF; two-stage calibration; VRPN rigid-body axes; NatNet marker cloud; unified external point/SE(3)/rod ingestion; phone photo/video; recording API; raw data and replayable calibration; diagnostics; simulation mode. |
| P1 — improve robustness | Timestamp refinement; rod ribbon/tube styling; pose-loss recovery and quality metrics. A basic rod overlay and exportable source data are P0. |
| P2 — later | Native Swift sensor provider if browser timing fails; multi-phone sessions; depth/occlusion; optional continuous optical calibration; hardware clock sync; additional mocap vendors. |

Not in scope: reconstructing rod twist from arbitrary unlabeled markers, replacing Motive, ROS integration, marker-free SLAM, photorealistic occlusion, guaranteed zero latency, or full camera-app parity on every iPhone. Do not infer distributed orientation from centerline alone. The external estimator supplies it.

## 3. System architecture and proposed stack

```text
OptiTrack Motive (Windows)               External Python / Rust producers
  VRPN: CamViewer + named bodies          points / SE(3) / SE(3) field
  NatNet: marker cloud                     WebSocket, same sample schema
             |                                      |
             +------------ Rust server -------------+
                           acquisition adapters
                           timestamp + frame graph
                           bounded history / estimator
                           calibration + scene registry
                           recording + replay
                         /                           \
       HTTPS / WSS / WebRTC                         HTTPS / WSS
 iPhone Safari: local video + overlay          Desktop browser: setup,
 IMU, photo, video, control                    preview, calibration, diagnostics
```

| Layer | Recommended implementation |
|---|---|
| Server | Rust stable, Tokio, Axum, rustls, serde, tracing; Cargo workspace with a small number of crates initially. |
| Geometry / filtering | nalgebra, quaternion/SE(3) operations, custom tested timestamp buffer and error-state filter. Avoid heap allocation in hot paths where practical. |
| Calibration | OpenCV 4.x via Rust `opencv` bindings, using its tested C++ algorithms; isolate dependency in calibration module. |
| Mocap | VRPN upstream C++ client through narrow C ABI/FFI if maintained Rust client is not suitable; native NatNet UDP parser using socket2 and versioned decoding. Use vendor packet fixtures. |
| Frontend | TypeScript + Vite + Svelte (or comparably small UI); local video element, WebGL2/Three.js or Canvas2D for simple layers. Rust WASM projection only if profiling or reuse justifies it. |
| Media | Browser getUserMedia, WebRTC for remote calibration/preview, MediaRecorder for local compressed recording; negotiate formats; FFmpeg for optional offline export. |
| External API | Versioned JSON WebSocket initially, REST control; Python client using `websockets`, Rust client using `tokio-tungstenite`. Binary codec only after profiling. |
| Storage | Session directory, JSON manifests and JSONL samples/events initially; optional Parquet conversion. |

Logical modules: `core` (types, transforms, time), `mocap`, `calibration`, `tracking`, `scene`, `server`, `recording`, `web`, `sdk/python`, `sdk/rust`. Do not create one service/crate per small module prematurely. Provide a single CLI/server executable and one desktop/phone web bundle. Rust-first is not Rust-only: use platform browser media APIs and a thin native dependency where it reduces risk.

## 4. Operator experience

**Phone:** connect using desktop-displayed QR code or URL; grant camera and optional motion permission with a user gesture; select rear main camera; fullscreen-like portrait/landscape view. A live video element always remains responsive, independently of the network/estimator. Controls: shutter, photo/video switch, record/stop, pause/resume in video mode, overlay toggle, discreet tracking/recording indicator. No coordinate or calibration forms during capture. Show brief warnings for tracking loss, insufficient storage or connection loss. Do not block clean camera capture if overlays are unavailable. Preserve screen orientation or explicitly transform overlay coordinates. Prevent unwanted zoom/camera switching during a calibrated session; report actual camera settings and invalidate incompatible calibration.

**Desktop:** connection panel (Motive IP, interface, NatNet version/address/port, VRPN host/port, camera ID); phone pairing; mirrored camera preview; guided calibration wizard; searchable rigid-body list where available plus manual name input; layer controls; optional XYZ marker table/3D scatter view; recording controls; diagnostics. Show the actual selected source, timestamp age, observed rates, tracking validity, reprojection error and current calibration profile. The desktop preview is a remote view of the same camera, not a screen recording; optionally mirror overlay/control status separately.

## 5. Calibration workflow (P0)

### Stage 0 — physical and network setup

Rigidly attach an asymmetric cluster of preferably 4–6 retroreflective markers to the phone, with no lens obstruction. Register the cluster as `CamViewer` in Motive. Its saved pivot and axes are arbitrary; do not assume the lens lies at its origin. Enable VRPN rigid-body streaming and NatNet labeled/unlabeled markers. Verify both systems share the same world convention, units, and physical origin; apply explicit conversion if not. Put phone on tripod, lock physical mount, rear lens, resolution, aspect ratio and zoom as far as browser supports. Pair phone and verify frame delivery. Camera/marker mount must not change between calibration and use.

### Stage 1 — intrinsic and distortion calibration

1. User enters checkerboard inner-corner dimensions and measured square size (meters); print flat, dimensionally verified target. Camera remains still; move and tilt the board throughout the image, including corners, various depths and angles.
2. Desktop receives full-resolution calibration snapshots from the phone (not a scaled remote preview). Freeze each selected frame, detect corners with OpenCV, refine subpixel if appropriate; auto-capture or manual accept; reject blurred, duplicate, clipped or low-diversity views.
3. Target 15–25 diverse accepted frames; solve intrinsics K (fx, fy, cx, cy) and radial/tangential distortion D. Report per-view and aggregate reprojection RMS, image coverage, rejected frames, and example corrected overlay. Proposed gate: RMS ≤ 1 px and no obvious systematic residual; do not pass simply because the number of views is sufficient. Offer recapture and remove bad views.
4. Save profile keyed by camera device/session identity, actual capture resolution, lens, zoom and orientation/crop mapping. Keep raw frames and calibration parameters. Render over original distorted video using forward distortion; do not undistort only one of video/overlay.

### Stage 2 — world-to-camera registration using anchors

1. Keep the phone and anchors stationary. Place preferably 8–12 distinguishable physical markers across the common camera/mocap field, distributed in x/y/depth; require at least 6 well-conditioned correspondences for acceptance. Prefer non-coplanar layout. Markers must have a visible RGB center corresponding to the tracked 3D center; if using colored rings/spheres, account for offsets and perspective bias. IR reflectors are not necessarily easy to see in RGB.
2. Desktop freezes a high-resolution frame and a matching stable mocap window (e.g. 0.5–1 s); stores median anchor XYZ values, IDs when available, stability, and CamViewer pose. Reject movement or tracking loss. Retain the exact frame/3D snapshot; no pairing to a changing list.
3. User clicks a marker in the frozen image. Within a local ROI, assist center estimation with selectable HSV/color segmentation, blob area/circularity, centroid or ellipse fitting. Show refined center and let user drag/override. Do not silently substitute a different blob.
4. User chooses the matching mocap marker from table/3D view. Show XYZ in meters and optionally mm, marker ID, distance to entered approximate XYZ, tolerance filter (initial configurable ±20 mm per axis or radial distance), sort and ambiguity warning. User can consult Motive manually; no assumed automatic identity mapping. Prevent duplicate assignments. Include undo, delete, add, and clear actions.
5. Solve robust PnP using 3D world points, 2D native-image pixels, K and D (solvePnPRansac with appropriate solver then refine). Check geometry conditioning, inliers, positive depths, per-anchor residuals and held-out points. Proposed gate: RMS ≤ 2 px on inliers, held-out median ≤ 3 px at 1080p, report any outliers; user explicitly accepts or recalibrates. Retain raw correspondences and residuals.
6. Compute fixed camera-body extrinsics from the contemporaneous CamViewer pose (see §6). Save calibration. Render anchors over the phone view and perform independent slow-motion validation at several new viewpoints. If overlay fails to stay aligned, diagnose timestamp offset, mount movement, axis convention, lens changes or calibration quality before enabling filtering.

### Stage 3 — timing and validation

Static calibration determines geometry, not sensor clock offsets. Run a separate short motion sequence: rotate/translate phone smoothly around stationary visible anchors or a tracked calibration target, compare observed image features with time-shifted projected mocap trajectories, optimize relative video/mocap time offset where observable. Use phone/server ping-pong clock fit and any available capture timestamps as initial estimates. Record confidence, residuals and estimated offset; flag timing as unverified if dynamic calibration cannot constrain it. Optional stationary IMU bias capture, then multi-axis rotations to estimate/validate body-to-IMU orientation and lever arm if fusion is enabled. No continuous recalibration required. Recalibrate after mount/lens/world change or failed validation; rigid-body tracking updates pose, not calibration.

## 6. Coordinate and timing contracts

Define T_A_B as the transform mapping coordinates from B to A; homogeneous column vectors. W = canonical Motive world (right-handed, meters, explicit configured up axis), B = CamViewer pivot frame, C = camera optical frame (x right, y down, z forward), I = IMU/device frame. Use SI, seconds or integer ns with explicit clock ID, normalized quaternion `[qx,qy,qz,qw]`. Validate VRPN versus NatNet position/orientation on a shared rigid body before overlaying both. Never silently assume identical axes or scale.

PnP returns T_C_W. At calibration time t0:

```text
T_W_C(t0) = inverse(T_C_W)
T_B_C     = inverse(T_W_B(t0)) * T_W_C(t0)
T_W_C(t)  = T_W_B(t) * T_B_C
p_C(t)    = inverse(T_W_C(t)) * p_W(t)
u,v       = project(K,D,p_C)
```

Apply image rotation/crop/letterbox transform after projecting into calibrated pixel coordinates. Suppress points behind camera or invalid depth. For body/rod local axes, transform each endpoint separately; do not simply rotate in screen coordinates. The offset T_B_C remains constant even if phone moves; rapid motion primarily increases timing/prediction error and rolling-shutter effects, not intrinsic extrinsic drift unless physical or optical configuration changes.

Every sample records source clock ID, source timestamp (optional if unavailable), server monotonic receive timestamp, sequence, estimated common timestamp, clock uncertainty/quality, frame and tracking status. Phone: `performance.now`/event timestamps, video frame callback metadata when supported; measure real availability, do not call presentation time exposure time. Fit clock offset/drift using periodic low-RTT exchanges. Preserve original timestamps, map to a server session timeline, monitor clock resets. VRPN/NatNet timestamp semantics must be verified for installed Motive; fallback reception time is explicitly approximate. Maintain bounded per-source histories for interpolation and delayed updates; SLERP for orientation. Prefer matching camera frame exposure time over latest-pose overlay; bounded prediction only when justified. For remote rendered geometry include timestamp and uncertainty; optionally send short pose/scene histories for local frame alignment.

## 7. Tracking and filtering

P0: use VRPN CamViewer as authoritative absolute SE(3), interpolate poses at target time, optionally use light velocity-aware filtering and bounded extrapolation; log raw and estimated pose. Measure end-to-end alignment before adding a complex filter. Do not smooth so aggressively that latency increases registration error.

P0 fusion evaluation: collect Safari DeviceMotion acceleration including gravity, linear acceleration if available, and rotation rates; convert units (deg/s to rad/s), verify device axes/sign, map I to B, record screen orientation, null fields and observed rates. Browser samples are not guaranteed raw or uniformly sampled. Enable a quaternion/error-state or manifold UKF with nominal state p, v, q, accelerometer bias and gyro bias; tangent-space covariance. Correct orientation and position using CamViewer measurements at their timestamps; handle gravity and IMU lever arm, out-of-sequence updates with buffered repropagation, innovation gating, uncertainty and relocalization. Avoid double gravity compensation or treating correlated browser orientation and raw motion as independent. Start with configurable baseline; enable fusion only if replay and live benchmarks improve alignment. Fall back to mocap-only when motion permission unavailable.

Tracking states: good, degraded/predicting, lost. Suggested starting thresholds: warn above 50 ms without a fresh pose, cap extrapolation at 100 ms; suppress stale registration rather than indefinitely freeze a plausible overlay. Tune based on observed rates and error. If CamViewer returns, recover without sudden unexplained jumps and log event. Raw camera/recording remain usable. No continuous lens/extrinsic estimator in P0.

## 8. Unified ingestion and scene API

One typed envelope for all adapters; no source-specific logic in renderer. VRPN named tracker `CamViewer@host` and other body names (default port 3883) via upstream client. Allow manually typed names; list using NatNet descriptions where available, without promising VRPN discovery. NatNet multicast defaults 239.255.42.99:1511 (configurable); decode labeled and unlabeled reconstructed markers, keep labels/IDs and validity where supplied, do not invent stable IDs for unlabeled points. Detect incompatible bitstream, show actionable error; use explicit Motive/NatNet version, capture fixtures. Optional NatNet body fallback, but select one authoritative camera source to avoid duplicate fusion. VRPN validity metadata may be limited; infer stale tracking from timestamps/updates and use explicit validity where available.

Proposed external data endpoint `wss://<server>:8443/v1/ingest` (persistent WebSocket, JSON messages; HTTPS same port for control/UI). Local loopback development may use `ws://` for non-browser clients. One producer registers stream ID/schema, clock mapping and coordinate frame. Require auth/pairing, max payload and rate, finite values, normalized quaternions, monotonic sequence per stream; allow timestamp jitter with bounded reordering. Unknown frames are rejected until explicitly registered. Duplicate sequence ignored/logged. Bounded latest-wins display queues, independent recorder queue with explicit gap events; never silently discard recording data. External producer declares static or dynamic stream semantics and TTL.

Example rod sample (world-referenced; two stations for illustration):

```json
{
  "version": 1,
  "source": "rod-estimator",
  "stream": "rod/main",
  "kind": "pose_field",
  "frame": "mocap_world",
  "clock_id": "producer-01",
  "timestamp_ns": "1234567890",
  "sequence": 42,
  "data": {
    "s_m": [0.0, 0.05],
    "positions_m": [[0.1,0.2,0.3],[0.12,0.22,0.34]],
    "quaternions_xyzw": [[0,0,0,1],[0,0,0,1]]
  }
}
```

Wire timestamps as decimal strings to avoid JavaScript precision loss; internally use integer ns. `point_cloud`: positions_m, optional IDs/colors; `pose`: position_m, quaternion_xyzw; `pose_field`: strictly increasing material coordinates, positions and quaternions of equal length; `imu`: acceleration, angular velocity, validity; internal camera frame metadata references media rather than base64 video. Envelope is stable; style is separate scene configuration, not mixed into measurement payload. Define frame registration as versioned static transform or timestamped parent transform, reject cycles. Default external frame is explicit W only when declared, not guessed.

SDK target (proposed, not existing APIs):

```python
async with XRKineScopeClient(url, token=token) as xr:
    await xr.register_stream("rod/main", kind="pose_field", frame="mocap_world")
    await xr.publish_pose_field("rod/main", s, p, q, timestamp_ns=t)
    await xr.start_recording(name="trial_001")
```

Rust SDK exposes equivalent async client and shared typed serde messages. Provide one publisher example for each geometry, replay and a simulated moving rod with no Motive hardware. No ROS dependency.

## 9. Visualization

Phone overlays local video with transparent canvas, no server video returned for primary view. Desktop subscribes to same scene and optional remote preview. P0 toggles: named body axis triads (RGB x/y/z, configurable length, labels), NatNet marker cloud (small points, optional IDs), external points/poses, rod centerline and distributed frame triads. P1 styling: build translucent oriented ribbon/cross-sections or tube from supplied R(s), p(s), configurable width/thickness, material spacing, opacity and color; sample/decimate independently of input rate; draw an oriented ribbon with vertices p ± w/2 R e1 (or chosen local director), join adjacent stations, optionally use second director for cross-section. Use proper perspective and distortion; no real-world occlusion until depth support. Make axes/points selectable from desktop but not require phone operator setup. Latest valid scene only; invalid or stale data indicated and hidden per layer TTL. Record style and camera transform revision for reproducibility.

## 10. Recording and remote control

Record locally on phone using camera stream MediaRecorder when supported; maintain quality independent of WebRTC preview bandwidth. Prefer negotiated 1080p30 (60 if sustained); report actual resolution, fps, bitrate/codec. Photo from native-resolution video frame or ImageCapture if supported; save clean and annotated versions when possible. Browser may not match native Camera still resolution, stabilization or compression. Avoid per-frame JPEG upload, CPU readback or composite encoding in the preview path. P0: save clean media plus timestamp/scene logs and support an offline annotated photo/video export with calibrated projection; if exact browser frame mapping cannot be established, mark export timing approximate. Live annotated recording via canvas capture/MediaRecorder is optional after profiling; never downgrade the only clean recording silently. Store video PTS mapping and capture timestamp metadata available; for frame-accurate export benchmark actual correspondence. Do not assume frame callbacks enumerate all encoded frames.

REST commands (desktop, phone and external clients share state):

```text
POST /v1/recordings/start     {name, request_id}
POST /v1/recordings/pause     {session_id, request_id}
POST /v1/recordings/resume    {session_id, request_id}
POST /v1/recordings/stop      {session_id, request_id}
GET  /v1/recordings/status
GET  /v1/sources
GET  /v1/calibrations
WS   /v1/events              status, ACKs, errors
WS   /v1/ingest              external measurements
```

State machine: IDLE → STARTING → RECORDING ↔ PAUSED → FINALIZING → IDLE; ERROR/recovery state; stop allowed from PAUSED. Commands idempotent by request_id; conflict returns explicit error. Server owns session ID, broadcasts requested common event time, waits for actual phone/recorder acknowledgments and logs achieved times/skew; never report recording before phone confirms. Pause stops persisted experimental media/data (or starts a new segment) while acquisition, live overlay and filter continue; log pause intervals and maintain original clock timeline. Optional Motive recording trigger is separate, not implicit. Phone photo capture creates a snapshot record independent of video state. Handle disconnect/refresh/storage errors, chunk upload retry, partial manifests; preserve recoverable local media, show incomplete status, no silent success. Browser foreground needed; screen lock/background may interrupt capture. Serve trusted HTTPS, local LAN only by default, role-based pairing token, bounded uploads and safe filenames; no cloud upload or audio by default.

Session layout:

```text
session_<id>/
  manifest.json           # versions, devices, settings, clock mapping, gaps
  calibration.json        # intrinsics, distortion, extrinsics, revisions
  calibration_inputs/    # images + anchor pairs
  media/                 # clean photos/video segments; annotated exports
  timestamps.jsonl       # video metadata / segment events / uncertainty
  streams/               # raw and normalized poses, points, IMU, external fields
  estimates.jsonl        # camera estimates / covariance / tracking quality
  scene.json             # layer settings
  events.jsonl           # recording commands, actual ACKs, failures
```

## 11. Performance, acceptance and testing

Targets below are engineering goals to measure on the chosen iPhone, Mac and laboratory LAN, not established results. Run on wired Mac/Motive and good Wi-Fi phone. Measure median/p95/p99, actual fps and drops; provide a desktop diagnostic page and benchmark output. Set budgets and degrade preview resolution/layer count before clean recording quality.

| Test | Proposed acceptance |
|---|---|
| Local preview | 1080p30 sustained if device supports; p95 overlay work < 8 ms at 30 fps; toggling layers does not stall local preview. Measure glass-to-glass baseline and overlay-added latency, not promise zero lag. |
| Data ingestion | Replay 240 Hz body stream, 120 Hz marker stream with 500 points and 60 Hz rod with 100 stations concurrently; no unreported drops or unbounded queues; record actual supported rates. |
| Calibration | Stage 1 RMS ≤ 1 px; stage 2 inlier RMS ≤ 2 px / held-out median ≤ 3 px; verify independent anchors and repeatable extrinsics. Thresholds tunable after hardware tests. |
| Moving camera | Define test at ~1–2 m distance, translation ≤0.25 m/s and rotation ≤30°/s; proposed median reprojection ≤5 px, p95 ≤15 px at 1080p against visible stationary targets. Measure fast-motion errors separately; no false precision. |
| Timing | Report clock offset, drift, source age and uncertainty; goal residual alignment ≤10 ms where observable; compare baseline and filter. If unmeasurable, label approximate and do not certify quantitative recording. |
| Recording | 10-min session, photo + start/pause/resume/stop from phone and remote API; playable clean media, logged time/ACKs, complete or explicitly marked gaps; test interrupted connection and storage failures. |
| Geometry | Unit tests for transform direction, quaternion signs, projection vs OpenCV, distorted/cropped/rotated image coordinates, rod directors and invalid inputs. |
| Compatibility | Real Motive VRPN/NatNet sample validation; target iPhone permission, media format, frame metadata, orientation, lens and WebRTC feature tests. |

Additional tests: synthetic PnP with noise/outliers, packet truncation/fuzz tests, jitter and clock drift replay, IMU bias and mocap occlusion simulation, stale layer tests, idempotent recording commands, restart/recovery and offline export. Separate real hardware tests from simulated passing results.

## 12. Implementation milestones and handoff

1. **Feasibility spike:** actual Motive version/bitstream and VRPN axis validation; iPhone HTTPS pairing, local camera, remote preview, IMU feature detection, local recording and timestamp instrumentation. Capture fixtures; record supported features and unknowns. Test lens/crop stability. Do not implement UKF first.
2. **End-to-end vertical slice:** Rust server, simulated + actual mocap, one common schema, phone preview + desktop console, named pose and cloud overlays with synthetic calibration; persistent scene and diagnostics.
3. **Calibration:** checkerboard capture/solver, anchor wizard, fixed T_B_C, static and dynamic validation; save/load calibration. Confirm moving camera overlay on physical targets.
4. **External geometry and capture:** Python/Rust SDK examples, rod centerline/triads, phone still/video, recording API, session logs, offline annotated export, interruption handling.
5. **Robustness:** baseline versus UKF on replay and live tests; improve synchronization, ribbon renderer, browser performance; determine whether native iOS sensor/media bridge is necessary.

Deliver repository with README, setup/trusted HTTPS instructions, sample Motive config, schema documentation, CLI `xrkinescope serve --config config.toml` and `xrkinescope demo`, test fixtures, reproducible simulation, benchmark instructions, and clear logs. Pin tested dependency versions. Keep proposed crate names and ports configurable. Do not claim device compatibility or scientific timing accuracy until measured.

### Poteto handoff and release demonstration

Use **XRKineScope** as the product and package name and `xrkinescope` as the shell command. Start with the camera check in `camera-check/`. It exercises synthetic projection, browser motion input and PNG capture. Physical calibration, live Motive registration, moving-camera accuracy and sustained video capture each need their own demonstration.

1. Pair a phone, choose the rear lens and give the operator the phone. From the desktop, capture checkerboard views, match anchors on a frozen frame and save the calibration. Show the pixel residual on an anchor excluded from the fit.
2. Type a real VRPN body label, toggle the NatNet cloud and publish an ordered rod field from a second process. Moving the phone around a stationary target must preserve alignment. Rotating a rod station about its tangent must visibly rotate its local axes even when its position stays fixed.
3. Replay the same motion with timestamp-aligned mocap alone and with the Rust UKF. Report median and p95 pixel error, valid-frame fraction and reacquisition time for both, including a short occlusion. Enable fusion by default only on sensor profiles where it improves moving alignment without degrading recovery. With motion permission denied, complete the same capture using mocap alone.
4. Without touching the desktop, take a photo and record a clip. Verify the saved image and playable clip on the phone, then open their annotated outputs from the session. Measure capture against the same phone, lens and video mode with overlays disabled. Proposed additional gates at 1080p30 are p95 added preview latency ≤ one frame and <1% missing expected video frames over ten minutes. Check encoded presentation timestamps for gaps and use a filmed changing frame counter to detect repeated frames. Report actual media dimensions, shutter feedback delay and save time.
5. Disconnect the desktop preview during recording, then restore it. Verify that the phone continues capturing, stale overlays clear, and the session reports any missing measurements. Deliver the test report with phone, browser, Motive version, camera mode and calibration revision so another lab member can repeat it.

## 13. Open decisions and risks

- Motive and NatNet versions, VRPN timestamp and tracking validity semantics, available marker categories and actual streaming rates are not yet known. Validate before committing parser support.
- Phone model/iOS version, camera control, stabilization/cropping, video timestamp metadata and IMU rate are unverified. Browser-first is a deliberate product choice, not a guarantee of native-equivalent capture. If native quality/timestamps are mandatory, use Swift AVFoundation/Core Motion as another provider with the same backend protocol.
- A tripod calibration can determine static T_B_C but not clock offset or body-to-IMU transform without additional observations. A rigid mount and fixed optical mode are assumptions. Dynamic validation is required; UKF cannot fix unknown timing or calibration.
- Real-world accuracy depends on anchor geometry, center measurement, optical model, network jitter, rolling shutter and camera movement. The numerical acceptance targets are proposed and require hardware validation.
- Poteto should prioritize the vertical slice and explicit measurements over speculative optimizations; external rod data is assumed to already contain a meaningful distributed SE(3) solution.

## 14. Technical references

- OptiTrack Motive streaming settings: https://docs.optitrack.com/motive-ui-panes/settings/settings-streaming
- OptiTrack NatNet versioned packet decoding: https://docs.optitrack.com/v3.3/developer-tools/natnet-sdk/natnet-4.0
- OptiTrack VRPN sample: https://docs.optitrack.com/v3.3/developer-tools/vrpn-sample
- OpenCV camera calibration and PnP: https://docs.opencv.org/4.x/d9/d0c/group__calib3d.html
- Browser camera access: https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia
- Browser motion permissions: https://developer.mozilla.org/en-US/docs/Web/API/DeviceMotionEvent/requestPermission_static
- Browser video frame timing: https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback
- WebKit media recording: https://webkit.org/blog/11353/

