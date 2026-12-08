import { create as createQr } from "qrcode";
import { useEffect, useReducer, useRef, useState, type MouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { unpackFrame, type CameraSummary } from "./cameras";
import {
  MIN_ANCHORS,
  MAX_TUNE_VIEWS,
  bitmapPoint,
  ringBox,
  initialPhase,
  parseCloud,
  parseExtrinsic,
  project,
  reduceAnchors,
  scaledLens,
  serializeExtrinsic,
  pairOffset,
  rigidBodyNames,
  FIT_UNCERTAINTY_PX,
  searchMarkers,
  settleAnchors,
  solveCameraPose,
  tuneOffset,
  type Extrinsic,
  type Anchor,
  type Lens,
  type Marker,
  type Phase,
  type Pixel,
  type RgbaImage,
  type Rigid,
  type TuneView,
} from "./anchors";
import { calibrationButtons } from "./calibrate";
import { paintOverlay, projectOverlay, rigidBodies, type BodyMark, type OverlayDraw } from "./picture";
import {
  AXIS_M,
  AXIS_MAX_M,
  AXIS_MIN_M,
  FIN_M,
  FIN_MAX_M,
  FIN_MIN_M,
  MARKER_MAX_PX,
  MARKER_MIN_PX,
  MARKER_PX,
  parseCameraLinks,
  parseNote,
  scrollGlyphs,
  type CameraLink,
  type CaptureCommand,
} from "./control";
import { undistortImageData } from "./detect";
import { parseCalibrationCache, type CalibrationCache } from "./session";
import { formatMocap, joinMotion } from "./motion";
import { bodyPoses, parseSceneMessage, poseForBody, type SceneSample } from "./scene";
import { applyContrast } from "./tone";
import "./styles.css";

const RING_MIN = 4;
const RING_MAX = 240;
const RING_STEP = 2;

type Glance = "off" | "imu" | "items" | "rig";

type Freeze = {
  image: RgbaImage;
  markers: readonly Marker[];
  bodies: readonly { readonly name: string; readonly pose: Rigid }[];
};

type BodyPick = {
  pose: Rigid;
  rms: number;
  names: readonly string[];
  selected: string | null;
  anchors: readonly Anchor[];
};

function DesktopApp() {
  const [frames, setFrames] = useState<ReadonlyMap<string, ArrayBuffer>>(() => new Map());
  const [links, setLinks] = useState<readonly CameraLink[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [saved, setSaved] = useState<readonly CameraSummary[]>([]);
  const [bitmap, setBitmap] = useState<RgbaImage | null>(null);
  const [cache, setCache] = useState<CalibrationCache | null>(null);
  const [cacheReady, setCacheReady] = useState(false);
  const [markers, setMarkers] = useState<readonly Marker[]>([]);
  const [samples, setSamples] = useState<readonly SceneSample[]>([]);
  const [showOrigin, setShowOrigin] = useState(true);
  const [showBodies, setShowBodies] = useState(true);
  const [showAxes, setShowAxes] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);
  const [showStream, setShowStream] = useState(true);
  const [gridCartesian, setGridCartesian] = useState(false);
  const [gridCylinder, setGridCylinder] = useState(false);
  const [dataOpacity, setDataOpacity] = useState(0.8);
  const [contrast, setContrast] = useState(1);
  const [freeze, setFreeze] = useState<Freeze | null>(null);
  const [sharpening, setSharpening] = useState(false);
  const [extrinsic, setExtrinsic] = useState<Extrinsic | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [phoneUrls, setPhoneUrls] = useState<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [phase, dispatch] = useReducer(reduceAnchors, initialPhase);
  const [radius, setRadius] = useState(24);
  const [aim, setAim] = useState<Pixel | null>(null);
  const [attempt, setAttempt] = useState<Rigid | null>(null);
  const [attemptAnchors, setAttemptAnchors] = useState<readonly Anchor[]>([]);
  const [bodyPick, setBodyPick] = useState<BodyPick | null>(null);
  const [matching, setMatching] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [layout, setLayout] = useState(0);
  const [glance, setGlance] = useState<Glance>("off");
  const [motions, setMotions] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [axisM, setAxisM] = useState(AXIS_M);
  const [finM, setFinM] = useState(FIN_M);
  const [markerPx, setMarkerPx] = useState(MARKER_PX);
  const pictureRef = useRef<HTMLCanvasElement | null>(null);
  const matchingRef = useRef(false);
  const searchRef = useRef(0);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const lastTap = useRef(0);
  const glanceRef = useRef<Glance>("off");
  const opacityRef = useRef(dataOpacity);
  opacityRef.current = dataOpacity;
  const contrastRef = useRef(contrast);
  contrastRef.current = contrast;
  const streamRef = useRef(showStream);
  streamRef.current = showStream;
  const gridCartesianRef = useRef(gridCartesian);
  gridCartesianRef.current = gridCartesian;
  const gridCylinderRef = useRef(gridCylinder);
  gridCylinderRef.current = gridCylinder;
  const originRef = useRef(showOrigin);
  originRef.current = showOrigin;
  const bodiesRef = useRef(showBodies);
  bodiesRef.current = showBodies;
  const axesRef = useRef(showAxes);
  axesRef.current = showAxes;
  const markersRef = useRef(showMarkers);
  markersRef.current = showMarkers;
  const axisRef = useRef(axisM);
  axisRef.current = axisM;
  const finRef = useRef(finM);
  finRef.current = finM;
  const markerRef = useRef(markerPx);
  markerRef.current = markerPx;
  const linkRef = useRef<WebSocket | null>(null);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selected;
  const sharpGenRef = useRef(0);
  const sharpCameraRef = useRef<string | null>(null);
  const takeSharpRef = useRef<(jpeg: ArrayBuffer) => void>(() => undefined);
  const freezeRef = useRef(freeze);
  freezeRef.current = freeze;
  const cacheRef = useRef(cache);
  cacheRef.current = cache;
  const cloudRef = useRef(markers);
  cloudRef.current = markers;
  const samplesRef = useRef(samples);
  samplesRef.current = samples;
  const circlesRef = useRef(0);
  circlesRef.current = phase.kind === "collecting" ? phase.pixels.length : 0;
  const shownFrame = selected ? (frames.get(selected) ?? null) : null;
  const recording = links.find((link) => link.id === selected)?.recording ?? false;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/host");
        if (!res.ok) return;
        const urls = phoneUrlsFrom(await readJson(res));
        if (!cancelled) setPhoneUrls(urls);
      } catch {
        // The picture can still arrive on the socket.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/cameras");
        const loaded = res.ok ? summariesFrom(await readJson(res)) : [];
        if (!cancelled) setSaved(loaded);
      } catch {
        if (!cancelled) setSaved([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    sharpGenRef.current = 0;
    sharpCameraRef.current = null;
    setSharpening(false);
    setFreeze(null);
    setAim(null);
    setAttempt(null);
    setAttemptAnchors([]);
    setBodyPick(null);
    setActionNotice(null);
    setBitmap(null);
    setStatus(null);
    searchRef.current += 1;
    matchingRef.current = false;
    setMatching(false);
    dispatch({ type: "reset" });
    if (!selected) {
      setCache(null);
      setCacheReady(true);
      setExtrinsic(null);
      return undefined;
    }
    let cancelled = false;
    setCache(null);
    setCacheReady(false);
    setExtrinsic(null);
    const query = `camera=${encodeURIComponent(selected)}`;
    void (async () => {
      try {
        const res = await fetch(`/api/calibration?${query}`);
        const loaded = res.ok ? cacheFrom(await readJson(res)) : null;
        if (cancelled) return;
        setCache(loaded);
        setCacheReady(true);
      } catch {
        if (cancelled) return;
        setCache(null);
        setCacheReady(true);
      }
    })();
    void (async () => {
      try {
        const res = await fetch(`/api/extrinsic?${query}`);
        if (!res.ok || cancelled) return;
        const loaded = extrinsicFrom(await readJson(res));
        if (!cancelled) setExtrinsic(loaded);
      } catch {
        if (!cancelled) setExtrinsic(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selected]);

  useEffect(() => {
    let alive = true;
    let socket: WebSocket | null = null;
    let retry = 0;
    const connect = () => {
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${location.host}/camera`);
      socket = ws;
      linkRef.current = ws;
      ws.binaryType = "arraybuffer";
      ws.onopen = () => {
        ws.send(JSON.stringify({ role: "desktop" }));
        ws.send(JSON.stringify(currentLook()));
      };
      ws.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
          const unpacked = unpackFrame(event.data);
          if (!unpacked) return;
          if (sharpCameraRef.current && unpacked.camera === sharpCameraRef.current) {
            sharpCameraRef.current = null;
            takeSharpRef.current(unpacked.jpeg);
            return;
          }
          setFrames((current) => {
            const next = new Map(current);
            next.set(unpacked.camera, unpacked.jpeg);
            return next;
          });
          return;
        }
        if (typeof event.data !== "string") return;
        const roster = parseCameraLinks(event.data);
        if (roster) {
          setLinks(roster);
          setSelected((current) => (current && roster.some((link) => link.id === current) ? current : (roster[0]?.id ?? null)));
          return;
        }
        const note = parseNote(event.data);
        if (!note) return;
        if (note.still && note.camera && note.camera === selectedRef.current && sharpGenRef.current !== 0) {
          sharpCameraRef.current = note.camera;
          return;
        }
        if (note.motion && note.camera) {
          const camera = note.camera;
          const text = note.motion;
          setMotions((current) => {
            const next = new Map(current);
            next.set(camera, text);
            return next;
          });
        }
        if (note.camera && note.camera !== selectedRef.current) return;
        if (typeof note.status === "string") setStatus(note.status);
      };
      ws.onclose = () => {
        if (!alive || socket !== ws) return;
        retry = window.setTimeout(connect, 500);
      };
    };
    connect();
    return () => {
      alive = false;
      window.clearTimeout(retry);
      if (linkRef.current === socket) linkRef.current = null;
      socket?.close();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    let socket: WebSocket | null = null;
    let retry = 0;
    const connect = () => {
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${location.host}/markers`);
      socket = ws;
      ws.onopen = () => {
        ws.send(JSON.stringify({ role: "desktop" }));
      };
      ws.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        let value: unknown;
        try {
          value = JSON.parse(event.data);
        } catch {
          return;
        }
        const cloud = parseCloud(value);
        if (!cloud) return;
        setMarkers(cloud);
      };
      ws.onclose = () => {
        if (!alive || socket !== ws) return;
        retry = window.setTimeout(connect, 500);
      };
    };
    connect();
    return () => {
      alive = false;
      window.clearTimeout(retry);
      socket?.close();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    let socket: WebSocket | null = null;
    let retry = 0;
    const connect = () => {
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${location.host}/v1/ingest`);
      socket = ws;
      ws.onopen = () => {
        ws.send(JSON.stringify({ role: "desktop" }));
      };
      ws.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        let value: unknown;
        try {
          value = JSON.parse(event.data);
        } catch {
          return;
        }
        const next = parseSceneMessage(value);
        if (next) setSamples(next);
      };
      ws.onclose = () => {
        if (!alive || socket !== ws) return;
        retry = window.setTimeout(connect, 500);
      };
    };
    connect();
    return () => {
      alive = false;
      window.clearTimeout(retry);
      socket?.close();
    };
  }, []);

  useEffect(() => {
    const jpeg = shownFrame;
    if (!jpeg || !cacheReady) return undefined;
    let cancelled = false;
    void (async () => {
      try {
        const raw = await decodeJpeg(jpeg);
        const image = cache ? await undistortImageData(raw, cache) : raw;
        if (cancelled) return;
        setBitmap({ width: image.width, height: image.height, rgba: new Uint8ClampedArray(image.data) });
      } catch {
        // Keep the picture already on screen.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [shownFrame, cache, cacheReady]);

  useEffect(() => {
    const canvas = pictureRef.current;
    const image = freeze?.image ?? bitmap;
    if (!canvas || !image) return;
    if (canvas.width !== image.width) canvas.width = image.width;
    if (canvas.height !== image.height) canvas.height = image.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const scene = projectOverlay(
      image.width,
      image.height,
      cache,
      extrinsic,
      freeze ? null : markers,
      freeze ? [] : samples,
      {
        debug: glance === "items",
        fixture: glance === "rig",
        stream: showStream,
        origin: showOrigin,
        bodies: showBodies,
        axes: showAxes,
        markers: showMarkers,
        gridCartesian,
        gridCylinder,
        axisM,
        finM,
      },
    );
    const failedBodies =
      showBodies && attempt && cache && freeze
        ? rigidBodies(scaledLens(cache, image.width, image.height), attempt, freeze.markers)
        : [];
    drawPicture(
      ctx,
      image,
      scene,
      guessLinks(image, cache, attempt, attemptAnchors),
      failedBodies.length > 0 ? failedBodies : scene.bodies,
      { opacity: dataOpacity, contrast, markerPx },
    );
  }, [bitmap, freeze, cache, extrinsic, markers, samples, showOrigin, showBodies, showAxes, showMarkers, showStream, gridCartesian, gridCylinder, attempt, attemptAnchors, dataOpacity, contrast, glance, axisM, finM, markerPx]);

  useEffect(() => {
    const onResize = () => setLayout((value) => value + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const ws = linkRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(currentLook()));
  }, [dataOpacity, contrast, glance, showStream, showOrigin, showBodies, showAxes, showMarkers, gridCartesian, gridCylinder, axisM, finM, markerPx]);

  function sendCommand(command: CaptureCommand) {
    const ws = linkRef.current;
    if (!selected || !ws || ws.readyState !== WebSocket.OPEN) {
      setStatus("The phone is not connected.");
      return;
    }
    ws.send(JSON.stringify({ command, camera: selected, ...currentLook() }));
  }

  function currentLook() {
    return {
      contrast: contrastRef.current,
      opacity: opacityRef.current,
      debug: glanceRef.current === "items",
      fixture: glanceRef.current === "rig",
      stream: streamRef.current,
      origin: originRef.current,
      bodies: bodiesRef.current,
      axes: axesRef.current,
      markers: markersRef.current,
      gridCartesian: gridCartesianRef.current,
      gridCylinder: gridCylinderRef.current,
      axisM: axisRef.current,
      finM: finRef.current,
      markerPx: markerRef.current,
    };
  }

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      const target = event.target;
      if (!(target instanceof Node) || !stage.contains(target)) return;
      if (target instanceof HTMLElement && target.closest("button, a, input, select, textarea, .wait")) return;
      event.preventDefault();
      const next = scrollGlyphs(
        axisRef.current,
        finRef.current,
        markerRef.current,
        event.deltaX,
        event.deltaY,
        event.shiftKey,
        event.altKey,
        event.deltaMode,
      );
      axisRef.current = next.axisM;
      finRef.current = next.finM;
      markerRef.current = next.markerPx;
      setAxisM(next.axisM);
      setFinM(next.finM);
      setMarkerPx(next.markerPx);
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, []);

  takeSharpRef.current = (jpeg) => {
    const generation = sharpGenRef.current;
    const previous = freezeRef.current;
    if (generation === 0 || !previous) return;
    void (async () => {
      try {
        const raw = await decodeJpeg(jpeg);
        if (sharpGenRef.current !== generation || circlesRef.current > 0) return;
        const lens = cacheRef.current;
        const image = lens ? await undistortImageData(raw, lens) : raw;
        if (sharpGenRef.current !== generation || circlesRef.current > 0) return;
        const grown = image.width / previous.image.width;
        if (grown > 1.05) {
          setRadius((current) => Math.min(RING_MAX, Math.max(RING_MIN, Math.round(current * grown))));
        }
        setFreeze({
          image: { width: image.width, height: image.height, rgba: new Uint8ClampedArray(image.data) },
          markers: cloudRef.current.map(copyMarker),
          bodies: bodyPoses(samplesRef.current),
        });
      } catch {
        // Keep the preview freeze.
      } finally {
        if (sharpGenRef.current === generation) {
          setSharpening(false);
          setStatus((current) => (current === "Sharper frame…" ? null : current));
        }
      }
    })();
  };

  function stopSharp() {
    sharpGenRef.current = 0;
    sharpCameraRef.current = null;
    setSharpening(false);
    setStatus((current) => (current === "Sharper frame…" ? null : current));
  }

  function spaceSync() {
    if (!bitmap) return;
    const generation = sharpGenRef.current + 1;
    sharpGenRef.current = generation;
    sharpCameraRef.current = null;
    setFreeze({
      image: { width: bitmap.width, height: bitmap.height, rgba: new Uint8ClampedArray(bitmap.rgba) },
      markers: markers.map(copyMarker),
      bodies: bodyPoses(samples),
    });
    setAim(null);
    clearAttempt();
    setBodyPick(null);
    setActionNotice(null);
    cancelSearch();
    dispatch({ type: "reset" });
    const ws = linkRef.current;
    if (!selected || !ws || ws.readyState !== WebSocket.OPEN) {
      sharpGenRef.current = 0;
      setSharpening(false);
      setStatus("The phone is not connected.");
      return;
    }
    setSharpening(true);
    setStatus("Sharper frame…");
    ws.send(JSON.stringify({ command: "sync", camera: selected, ...currentLook() }));
    window.setTimeout(() => {
      if (sharpGenRef.current !== generation) return;
      setSharpening(false);
      setStatus((current) => (current === "Sharper frame…" ? null : current));
    }, 2000);
  }

  function cancelPairing() {
    stopSharp();
    setFreeze(null);
    setAim(null);
    clearAttempt();
    setBodyPick(null);
    setActionNotice(null);
    cancelSearch();
    dispatch({ type: "reset" });
  }

  function cancelSearch() {
    searchRef.current += 1;
    matchingRef.current = false;
    setMatching(false);
    setStatus((current) => (current === "Matching circles…" ? null : current));
  }

  function clearAttempt() {
    setAttempt(null);
    setAttemptAnchors([]);
  }

  function pointOnPicture(event: MouseEvent<HTMLCanvasElement>): Pixel | null {
    if (!freeze || !cache || phase.kind !== "collecting") return null;
    const canvas = pictureRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return bitmapPoint(
      { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      freeze.image.width,
      freeze.image.height,
      event.clientX,
      event.clientY,
    );
  }

  // shortcut: two taps within 400 ms cycle motion, debug figures, world fixtures, then clear. Marker clicks keep the picture while pairing.
  function onCanvasClick(event: MouseEvent<HTMLCanvasElement>) {
    if (sharpening) return;
    if (clickable) {
      onPictureClick(event);
      return;
    }
    const now = performance.now();
    if (lastTap.current === 0 || now - lastTap.current > 400) {
      lastTap.current = now;
      return;
    }
    lastTap.current = 0;
    const next: Glance =
      glanceRef.current === "off"
        ? "imu"
        : glanceRef.current === "imu"
          ? "items"
          : glanceRef.current === "items"
            ? "rig"
            : "off";
    glanceRef.current = next;
    setGlance(next);
  }

  function onPictureClick(event: MouseEvent<HTMLCanvasElement>) {
    const point = pointOnPicture(event);
    if (!point) return;
    cancelSearch();
    clearAttempt();
    setBodyPick(null);
    setActionNotice(null);
    dispatch({ type: "snap", pixel: point });
  }

  function onPictureMove(event: MouseEvent<HTMLCanvasElement>) {
    setAim(pointOnPicture(event));
  }

  function calibrate() {
    if (matchingRef.current) return;
    if (!freeze || !cache || phase.kind !== "collecting" || phase.pixels.length < MIN_ANCHORS) return;
    matchingRef.current = true;
    setMatching(true);
    const generation = searchRef.current;
    const lens = scaledLens(cache, freeze.image.width, freeze.image.height);
    const pixels = phase.pixels;
    const cloud = freeze.markers;
    const frameBodies = freeze.bodies;
    const frameWidth = freeze.image.width;
    const frameHeight = freeze.image.height;
    const savedBody = extrinsic?.body ?? null;
    const priorViews = extrinsic?.views ?? [];
    const savedWidth = extrinsic?.width ?? null;
    const savedHeight = extrinsic?.height ?? null;
    clearAttempt();
    setBodyPick(null);
    setActionNotice(null);
    setStatus("Matching circles…");
    window.setTimeout(() => {
      void (async () => {
        try {
          if (searchRef.current !== generation) return;
          const found = searchMarkers(lens, pixels, cloud);
          if (found.kind === "none") {
            clearAttempt();
            setBodyPick(null);
            setActionNotice("No pose matches these circles to the marker cloud.");
            return;
          }
          if (found.kind === "ambiguous") {
            clearAttempt();
            setBodyPick(null);
            setActionNotice("These circles fit more than one set of markers. Click another.");
            return;
          }
          const settled = settleAnchors(lens, found.anchors);
          if (!settled) {
            const fit = solveCameraPose(lens, found.anchors);
            const pose = fit?.pose ?? found.pose;
            const rms = fit?.rms ?? found.rms;
            setAttempt(pose);
            setAttemptAnchors(found.anchors);
            setBodyPick(null);
            setActionNotice(poseOffsetNotice(lens, pose, rms, found.anchors));
            return;
          }
          const leftOut = pixels.length - settled.anchors.length;
          const kept = leftOut > 0 ? `Kept ${settled.anchors.length} of ${pixels.length} circles.` : "";
          if (savedBody) {
            if (savedWidth !== null && savedHeight !== null && (savedWidth !== frameWidth || savedHeight !== frameHeight)) {
              setActionNotice("Saved pose is for a different image size.");
              return;
            }
            const bodyAt = frameBodies.find((item) => item.name === savedBody)?.pose ?? poseForBody(samples, savedBody);
            await addView(lens, settled.anchors, savedBody, priorViews, bodyAt, frameWidth, frameHeight, kept);
            return;
          }
          const names = rigidBodyNames(cloud);
          if (names.length === 0) {
            setAttempt(settled.pose);
            setAttemptAnchors(settled.anchors);
            setBodyPick(null);
            setActionNotice(kept ? `${kept} No rigid body in this frame.` : "No rigid body in this frame.");
            return;
          }
          clearAttempt();
          setActionNotice(kept || null);
          setBodyPick({
            pose: settled.pose,
            rms: settled.rms,
            names,
            selected: names.length === 1 ? (names[0] ?? null) : null,
            anchors: settled.anchors,
          });
        } finally {
          if (searchRef.current === generation) {
            matchingRef.current = false;
            setMatching(false);
            setStatus((current) => (current === "Matching circles…" ? null : current));
          }
        }
      })();
    }, 0);
  }

  async function writeExtrinsic(
    pose: Rigid,
    rms: number,
    width: number,
    height: number,
    body: string,
    bodyAt: Rigid,
    views: readonly TuneView[],
  ): Promise<boolean> {
    if (!selected) return false;
    const generation = searchRef.current;
    const savedAt = new Date().toISOString();
    try {
      const res = await fetch(`/api/extrinsic?camera=${encodeURIComponent(selected)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(serializeExtrinsic(pose, rms, width, height, savedAt, body, bodyAt, views)),
      });
      if (res.status === 409) {
        setActionNotice("That rigid body is already on another camera.");
        return false;
      }
      if (!res.ok) {
        setActionNotice("Could not save the pose.");
        return false;
      }
    } catch {
      setActionNotice("Could not save the pose.");
      return false;
    }
    if (searchRef.current !== generation) return false;
    setExtrinsic({ pose, rms, width, height, savedAt, body, bodyAt, views });
    setSaved((current) => {
      const rest = current.filter((camera) => camera.id !== selected);
      return [...rest, { id: selected, body }];
    });
    return true;
  }

  async function addView(
    lens: Lens,
    anchors: readonly Anchor[],
    body: string,
    prior: readonly TuneView[],
    bodyAt: Rigid | null,
    width: number,
    height: number,
    kept: string,
  ) {
    if (!bodyAt) {
      setActionNotice("That body has no position and orientation in the stream yet.");
      return;
    }
    if (prior.length >= MAX_TUNE_VIEWS) {
      setActionNotice("30 views are already kept.");
      return;
    }
    const views = [...prior, { bodyAt: copyRigid(bodyAt), anchors }];
    const tuned = tuneOffset(lens, views);
    if (!tuned) {
      setActionNotice("No camera pose fits these views. The new circles were not added.");
      return;
    }
    const wrote = await writeExtrinsic(tuned.pose, tuned.rms, width, height, body, tuned.bodyAt, views);
    if (!wrote) return;
    stopSharp();
    setFreeze(null);
    setAim(null);
    clearAttempt();
    setBodyPick(null);
    dispatch({ type: "reset" });
    const note =
      prior.length === 0
        ? `Stored view 1. Earlier clicks were not kept. Off by ${tuned.rms.toFixed(1)} px.`
        : `${views.length} views. Off by ${tuned.rms.toFixed(1)} px.`;
    setActionNotice(kept ? `${kept} ${note}` : note);
  }

  async function dropView() {
    if (matchingRef.current) return;
    if (!selected || !cache || !extrinsic?.body || !extrinsic.bodyAt || extrinsic.views.length === 0) return;
    cancelSearch();
    setBodyPick(null);
    clearAttempt();
    if (!freeze || phase.kind !== "collecting") dispatch({ type: "reset" });
    if (extrinsic.views.length === 1) {
      try {
        const res = await fetch(`/api/extrinsic?camera=${encodeURIComponent(selected)}`, { method: "DELETE" });
        if (!res.ok) {
          setActionNotice("Could not drop the view.");
          return;
        }
      } catch {
        setActionNotice("Could not drop the view.");
        return;
      }
      setExtrinsic(null);
      setSaved((current) => current.map((camera) => (camera.id === selected ? { id: camera.id, body: null } : camera)));
      setActionNotice("Dropped the saved view.");
      return;
    }
    const views = extrinsic.views.slice(0, -1);
    const tuned = tuneOffset(scaledLens(cache, extrinsic.width, extrinsic.height), views);
    if (!tuned) {
      setActionNotice("No camera pose fits the remaining views.");
      return;
    }
    const wrote = await writeExtrinsic(
      tuned.pose,
      tuned.rms,
      extrinsic.width,
      extrinsic.height,
      extrinsic.body,
      tuned.bodyAt,
      views,
    );
    if (!wrote) return;
    setActionNotice(`${views.length} views. Off by ${tuned.rms.toFixed(1)} px.`);
  }

  async function confirmBody() {
    if (!freeze || !cache || !bodyPick || bodyPick.selected === null || !selected) return;
    const body = bodyPick.selected;
    if (saved.some((camera) => camera.id !== selected && camera.body === body)) {
      setActionNotice("That rigid body is already on another camera.");
      return;
    }
    const width = freeze.image.width;
    const height = freeze.image.height;
    const bodyAt = freeze.bodies.find((item) => item.name === body)?.pose ?? poseForBody(samples, body);
    if (!bodyAt) {
      setActionNotice("That body has no position and orientation in the stream yet.");
      return;
    }
    const lens = scaledLens(cache, width, height);
    const views = [{ bodyAt: copyRigid(bodyAt), anchors: bodyPick.anchors }];
    const tuned = tuneOffset(lens, views);
    const pose = tuned?.pose ?? bodyPick.pose;
    const rms = tuned?.rms ?? bodyPick.rms;
    const wrote = await writeExtrinsic(pose, rms, width, height, body, tuned?.bodyAt ?? copyRigid(bodyAt), views);
    if (!wrote) return;
    stopSharp();
    setFreeze(null);
    setAim(null);
    clearAttempt();
    setBodyPick(null);
    setActionNotice(null);
    dispatch({ type: "reset" });
  }

  const shown = freeze?.image ?? bitmap;
  const shownMarkers = freeze && freeze.markers.length > 0 ? freeze.markers : markers;
  const sizeMismatch =
    extrinsic !== null && shown !== null && (extrinsic.width !== shown.width || extrinsic.height !== shown.height);
  const clickable = freeze !== null && cache !== null && phase.kind === "collecting" && !sharpening;
  const buttons = calibrationButtons({
    frozen: freeze !== null,
    lens: cache !== null,
    circles: phase.kind === "collecting" ? phase.pixels.length : 0,
    picking: bodyPick !== null,
    bodyChosen: bodyPick !== null && bodyPick.selected !== null,
    views: extrinsic?.views.length ?? 0,
    matching,
  });

  useEffect(() => {
    if (!clickable) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable='true']")) return;
      const shrink = event.code === "BracketLeft";
      const grow = event.code === "BracketRight";
      if (!shrink && !grow) return;
      event.preventDefault();
      setRadius((current) => Math.min(RING_MAX, Math.max(RING_MIN, current + (grow ? RING_STEP : -RING_STEP))));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clickable]);

  const rings = markerRings(clickable ? pictureRef.current : null, freeze, phase, aim, radius, layout);

  return (
    <div className="console">
      <div className="stage" ref={stageRef}>
        {shown ? (
          <canvas
            ref={pictureRef}
            className={clickable ? "fill aim" : "fill"}
            aria-label="Phone picture"
            style={{ touchAction: "none" }}
            onClick={onCanvasClick}
            onMouseMove={clickable ? onPictureMove : undefined}
            onMouseLeave={clickable ? () => setAim(null) : undefined}
          />
        ) : null}
        {glance === "imu" ? (
          <pre className="motion">
            {motionGlanceText(
              selected ? motions.get(selected) : undefined,
              extrinsic?.body ?? (selected ? saved.find((camera) => camera.id === selected)?.body ?? null : null),
              samples,
            )}
          </pre>
        ) : null}
        {rings.map((ring) => (
          <div
            key={ring.key}
            className="reticle"
            style={{ left: ring.left, top: ring.top, width: ring.size, height: ring.size, borderColor: ring.color }}
            aria-hidden="true"
          />
        ))}
        {shown ? null : (
          <div className={phoneUrls.length > 0 ? "wait links" : "wait"}>
            {phoneUrls.length > 0 ? (
              phoneUrls.map((url, index) => (
                <PhoneUrl key={url} url={url} place={placeLabel(index, phoneUrls.length)} />
              ))
            ) : (
              <p>Waiting for the phone picture.</p>
            )}
          </div>
        )}
        <div className="bar">
          <button type="button" onClick={() => sendCommand("photo")}>
            Take image
          </button>
          <button
            type="button"
            className={recording ? "capture stop" : "capture record"}
            onClick={() => sendCommand("record")}
          >
            <span className="capture-mark" aria-hidden="true" />
            {recording ? "Stop" : "Record"}
          </button>
          {status ? <p className="status">{status}</p> : null}
        </div>
        {panelOpen ? null : (
          <button
            type="button"
            className="panel"
            aria-expanded={false}
            aria-controls="side-panel"
            onClick={() => setPanelOpen(true)}
          >
            <PanelGlyph open={false} />
            Show panel
          </button>
        )}
      </div>
      <aside id="side-panel" className={panelOpen ? "aside" : "aside shut"} aria-label="Markers">
        <button
          type="button"
          className="panel"
          aria-expanded={true}
          aria-controls="side-panel"
          onClick={() => setPanelOpen(false)}
        >
          <PanelGlyph open />
          Hide panel
        </button>
        <button type="button" disabled>
          VR arena (WIP)
        </button>
        {shown && <details>
          <summary>Pair another device</summary>
          {phoneUrls.map((url, index) => <PhoneUrl key={url} url={url} place={placeLabel(index, phoneUrls.length)} />)}
        </details>}
        <p className="count">Cameras</p>
        {links.length === 0 ? (
          <p className="status">No camera connected.</p>
        ) : (
          <select
            aria-label="Cameras"
            value={links.some((link) => link.id === selected) ? (selected ?? "") : links[0].id}
            onChange={(event) => setSelected(event.target.value)}
          >
            {links.map((link) => (
              <option key={link.id} value={link.id}>
                {cameraLabel(link.id, saved)}
              </option>
            ))}
          </select>
        )}
        <div className="actions">
          <button type="button" onClick={spaceSync} disabled={bitmap === null}>
            Space sync
          </button>
          <button
            type="button"
            onClick={() => {
              setActionNotice(null);
              clearAttempt();
              setBodyPick(null);
              cancelSearch();
              dispatch({ type: "undo" });
            }}
            disabled={!buttons.undo}
          >
            Undo
          </button>
          <button
            type="button"
            onClick={() => {
              setActionNotice(null);
              clearAttempt();
              setBodyPick(null);
              cancelSearch();
              dispatch({ type: "reset" });
            }}
            disabled={!buttons.reset}
          >
            Reset
          </button>
          <button type="button" onClick={cancelPairing} disabled={!buttons.cancel}>
            Cancel
          </button>
          <button type="button" onClick={() => void calibrate()} disabled={!buttons.calibrate}>
            Calibrate
          </button>
          <button type="button" onClick={() => void dropView()} disabled={!buttons.dropView}>
            Drop view
          </button>
          {bodyPick ? (
            <button type="button" onClick={() => void confirmBody()} disabled={!buttons.ok}>
              OK
            </button>
          ) : null}
        </div>
        <p className="count">Circles {phase.pixels.length}</p>
        {clickable ? <p className="count">Radius {radius}</p> : null}
        {cacheReady && cache === null && shown ? <p className="status">No calibration yet.</p> : null}
        {sizeMismatch ? <p className="status">Saved pose is for a different image size.</p> : null}
        {phase.kind === "collecting" && phase.notice ? <p className="status">{phase.notice}</p> : null}
        {actionNotice ? <p className="status">{actionNotice}</p> : null}
        {extrinsic?.body && !bodyPick ? <p className="count">Camera body {extrinsic.body}</p> : null}
        {extrinsic && extrinsic.views.length > 0 ? <p className="count">Views {extrinsic.views.length}</p> : null}
        <div className="layers">
          <label className="tune">
            <span>
              Data opacity
              <span>{Math.round(dataOpacity * 100)}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={dataOpacity}
              onChange={(event) => setDataOpacity(event.target.valueAsNumber)}
            />
          </label>
          <label className="tune">
            <span>
              Background contrast
              <span>{Math.round(contrast * 100)}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={2}
              step={0.01}
              value={contrast}
              onChange={(event) => setContrast(event.target.valueAsNumber)}
            />
          </label>
          <label className="tune">
            <span>
              Arrows
              <span>{Math.round(axisM * 100)} cm</span>
            </span>
            <input
              type="range"
              min={AXIS_MIN_M}
              max={AXIS_MAX_M}
              step="any"
              value={axisM}
              onChange={(event) => setAxisM(event.target.valueAsNumber)}
            />
          </label>
          <label className="tune">
            <span>
              Fins
              <span>{(finM * 100).toFixed(1)} cm</span>
            </span>
            <input
              type="range"
              min={FIN_MIN_M}
              max={FIN_MAX_M}
              step="any"
              value={finM}
              onChange={(event) => setFinM(event.target.valueAsNumber)}
            />
          </label>
          <label className="tune">
            <span>
              Markers
              <span>{Math.round(markerPx)} px</span>
            </span>
            <input
              type="range"
              min={MARKER_MIN_PX}
              max={MARKER_MAX_PX}
              step="any"
              value={markerPx}
              onChange={(event) => setMarkerPx(event.target.valueAsNumber)}
            />
          </label>
          <label>
            Origin
            <input type="checkbox" role="switch" checked={showOrigin} onChange={(event) => setShowOrigin(event.target.checked)} />
          </label>
          <label>
            Rigid body markers
            <input type="checkbox" role="switch" checked={showBodies} onChange={(event) => setShowBodies(event.target.checked)} />
          </label>
          <label>
            Orientation axes
            <input type="checkbox" role="switch" checked={showAxes} onChange={(event) => setShowAxes(event.target.checked)} />
          </label>
          <label>
            Marker positions
            <input type="checkbox" role="switch" checked={showMarkers} onChange={(event) => setShowMarkers(event.target.checked)} />
          </label>
          <label>
            Stream
            <input type="checkbox" role="switch" checked={showStream} onChange={(event) => setShowStream(event.target.checked)} />
          </label>
          <details className="advanced">
            <summary>Advanced tools</summary>
            <label>
              Grid (Cartesian)
              <input
                type="checkbox"
                role="switch"
                checked={gridCartesian}
                onChange={(event) => setGridCartesian(event.target.checked)}
              />
            </label>
            <label>
              Grid (Cylinder)
              <input
                type="checkbox"
                role="switch"
                checked={gridCylinder}
                onChange={(event) => setGridCylinder(event.target.checked)}
              />
            </label>
          </details>
          {glance === "imu" ? <p className="count">Phone motion</p> : null}
          {glance === "items" ? <p className="count">Debug figures</p> : null}
          {glance === "rig" ? <p className="count">World fixtures</p> : null}
        </div>
        {freeze && bodyPick ? (
          <>
            <p className="count">Camera rigid body</p>
            <p className="status">Pick the body on the phone, then OK.</p>
            <ul className="markers">
              {bodyPick.names.map((name) => (
                <li key={name}>
                  <button
                    type="button"
                    className={name === bodyPick.selected ? "marker on" : "marker"}
                    aria-pressed={name === bodyPick.selected}
                    onClick={() => setBodyPick({ ...bodyPick, selected: name })}
                  >
                    <span>{name}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {freeze && !bodyPick ? (
          <>
            <p className="count">Markers in millimeters</p>
            {shownMarkers.length === 0 ? <p className="status">No markers in this frame.</p> : null}
            <ul className="markers">
              {shownMarkers.map((marker) => (
                <li key={marker.id}>
                  <span>{marker.id}</span> <span>{millimeters(marker.position)}</span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </aside>
    </div>
  );
}

function PanelGlyph({ open }: { open: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <rect x="1.5" y="2.5" width="15" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M11.25 2.5v13" stroke="currentColor" strokeWidth="1.4" />
      {open ? <rect x="11.25" y="4.1" width="3.6" height="9.8" rx="0.6" fill="currentColor" /> : null}
    </svg>
  );
}

function drawPicture(
  ctx: CanvasRenderingContext2D,
  image: RgbaImage,
  scene: OverlayDraw,
  links: readonly { id: string; from: Pixel; to: Pixel }[],
  bodies: readonly BodyMark[],
  look: { opacity: number; contrast: number; markerPx: number },
) {
  const pixels = new Uint8ClampedArray(image.rgba);
  applyContrast(pixels, look.contrast);
  ctx.putImageData(new ImageData(pixels, image.width, image.height), 0, 0);
  paintOverlay(ctx, image.width, image.height, { ...scene, bodies }, look.opacity, look.markerPx);
  ctx.save();
  ctx.globalAlpha = look.opacity;
  drawGuess(ctx, image, links);
  ctx.restore();
}

function guessLinks(
  image: RgbaImage,
  cache: CalibrationCache | null,
  pose: Rigid | null,
  anchors: readonly Anchor[],
): readonly { id: string; from: Pixel; to: Pixel }[] {
  if (!cache || !pose || anchors.length === 0) return [];
  const lens = scaledLens(cache, image.width, image.height);
  const links: { id: string; from: Pixel; to: Pixel }[] = [];
  for (const anchor of anchors) {
    const to = project(lens, pose, anchor.marker.position);
    if (to) links.push({ id: anchor.marker.id, from: anchor.pixel, to });
  }
  return links;
}

function drawGuess(
  ctx: CanvasRenderingContext2D,
  image: RgbaImage,
  links: readonly { id: string; from: Pixel; to: Pixel }[],
) {
  if (links.length === 0) return;
  const px = 1 / shownScale(ctx.canvas, image.width, image.height);
  ctx.lineCap = "round";
  ctx.strokeStyle = "#ff9a3c";
  ctx.fillStyle = "#ff9a3c";
  ctx.lineWidth = 2 * px;
  ctx.font = `${13 * px}px sans-serif`;
  for (const link of links) {
    ctx.beginPath();
    ctx.moveTo(link.from.u, link.from.v);
    ctx.lineTo(link.to.u, link.to.v);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(link.to.u, link.to.v, 5 * px, 0, Math.PI * 2);
    ctx.fill();
    const dx = link.to.u - link.from.u;
    const dy = link.to.v - link.from.v;
    const span = Math.hypot(dx, dy) || 1;
    ctx.fillText(link.id, link.to.u + (dx / span) * 12 * px, link.to.v + (dy / span) * 12 * px);
  }
}

function shownScale(canvas: HTMLCanvasElement, width: number, height: number): number {
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / width, rect.height / height);
  return scale > 0 && Number.isFinite(scale) ? scale : 1;
}

function markerRings(
  canvas: HTMLCanvasElement | null,
  freeze: Freeze | null,
  phase: Phase,
  aim: Pixel | null,
  radius: number,
  layout: number,
): { key: string; left: number; top: number; size: number; color: string }[] {
  if (!canvas || !freeze || !Number.isFinite(layout)) return [];
  const placed: { key: string; pixel: Pixel; color: string }[] = [];
  if (aim) placed.push({ key: "aim", pixel: aim, color: "#f4f4f6" });
  for (const [index, pixel] of phase.pixels.entries()) {
    placed.push({ key: `circle-${index}`, pixel, color: "#3ddc84" });
  }
  const rings: { key: string; left: number; top: number; size: number; color: string }[] = [];
  for (const ring of placed) {
    const box = placeReticle(canvas, freeze.image.width, freeze.image.height, ring.pixel, radius);
    if (box) rings.push({ key: ring.key, ...box, color: ring.color });
  }
  return rings;
}

function placeReticle(
  canvas: HTMLCanvasElement,
  imageWidth: number,
  imageHeight: number,
  pixel: Pixel,
  radius: number,
): { left: number; top: number; size: number } | null {
  const stage = canvas.parentElement;
  if (!stage) return null;
  const canvasRect = canvas.getBoundingClientRect();
  const stageRect = stage.getBoundingClientRect();
  const box = ringBox(
    { left: canvasRect.left, top: canvasRect.top, width: canvasRect.width, height: canvasRect.height },
    { left: stageRect.left, top: stageRect.top },
    imageWidth,
    imageHeight,
    pixel,
    radius,
  );
  if (!box) return null;
  return { left: box.left, top: box.top, size: Math.max(box.size, 1) };
}

function copyMarker(marker: Marker): Marker {
  const position: Marker["position"] = [marker.position[0], marker.position[1], marker.position[2]];
  return { id: marker.id, position };
}

function copyRigid(pose: Rigid): Rigid {
  return {
    rotation: { x: pose.rotation.x, y: pose.rotation.y, z: pose.rotation.z, w: pose.rotation.w },
    translation: [pose.translation[0], pose.translation[1], pose.translation[2]],
  };
}

function poseOffsetNotice(lens: Lens, pose: Rigid, rms: number, anchors: readonly Anchor[]): string {
  const offsets = pairOffset(lens, pose, anchors);
  let worstId = "";
  let worst = -1;
  let behind = "";
  for (const row of offsets) {
    if (row.pixels === null) {
      behind = row.id;
      continue;
    }
    if (row.pixels > worst) {
      worst = row.pixels;
      worstId = row.id;
    }
  }
  const distance = `Off by ${rms.toFixed(1)} px.`;
  const where = " Colored figures are the Motive rigid bodies. Orange lines run from your clicks to that pose.";
  const limit = `It has to be within ${FIT_UNCERTAINTY_PX}.`;
  if (behind) return `${distance} ${behind} is behind the camera.${where} ${limit}`;
  if (worstId) return `${distance} Worst is ${worstId} at ${worst.toFixed(1)} px.${where} ${limit}`;
  return `${distance}${where} ${limit}`;
}

function millimeters(position: Marker["position"]): string {
  return `${Math.round(position[0] * 1000)} ${Math.round(position[1] * 1000)} ${Math.round(position[2] * 1000)}`;
}

async function decodeJpeg(jpeg: ArrayBuffer): Promise<ImageData> {
  const bitmap = await createImageBitmap(new Blob([jpeg], { type: "image/jpeg" }));
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Could not read the frame.");
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

async function readJson(res: Response): Promise<unknown> {
  const value: unknown = await res.json();
  return value;
}

function cameraLabel(id: string, cameras: readonly CameraSummary[]): string {
  return cameras.find((camera) => camera.id === id)?.body ?? id;
}

function motionGlanceText(
  imu: string | undefined,
  body: string | null,
  samples: readonly SceneSample[],
): string {
  const pose = body ? poseForBody(samples, body) : null;
  const mocap =
    body && pose
      ? formatMocap({
          name: body,
          position: pose.translation,
          quaternion: [pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w],
        })
      : null;
  return joinMotion(imu ?? null, mocap) ?? "No motion from the phone.";
}

function summariesFrom(value: unknown): CameraSummary[] {
  if (!isRecord(value) || !Array.isArray(value.cameras)) return [];
  const cameras: CameraSummary[] = [];
  for (const item of value.cameras) {
    if (!isRecord(item) || typeof item.id !== "string") return [];
    cameras.push({ id: item.id, body: typeof item.body === "string" ? item.body : null });
  }
  return cameras;
}

function cacheFrom(value: unknown): CalibrationCache | null {
  if (!isRecord(value)) return null;
  return parseCalibrationCache(value.cache);
}

function extrinsicFrom(value: unknown): Extrinsic | null {
  if (!isRecord(value)) return null;
  return parseExtrinsic(value.extrinsic);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function PhoneUrl({ url, place }: { url: string; place: string | null }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    paintDotQr(canvas, url);
  }, [url]);
  return (
    <div className="phone-url">
      {place ? <p className="place">{place}</p> : null}
      <p className="device-label">For Camera Device</p>
      <canvas ref={canvasRef} role="img" aria-label={`QR code for ${url}`} />
      <p>{url}</p>
    </div>
  );
}

function paintDotQr(canvas: HTMLCanvasElement, url: string) {
  try {
    const qr = createQr(url, { errorCorrectionLevel: "M" });
    const modules = qr.modules;
    const cells = modules.size;
    const scale = 5;
    const margin = 2;
    const edge = (cells + margin * 2) * scale;
    canvas.width = edge;
    canvas.height = edge;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#09090D";
    ctx.fillRect(0, 0, edge, edge);
    ctx.fillStyle = "#EDE9F5";
    const radius = scale * 0.42;
    for (let row = 0; row < cells; row++) {
      for (let col = 0; col < cells; col++) {
        if (!modules.get(row, col)) continue;
        const x = (col + margin) * scale + scale / 2;
        const y = (row + margin) * scale + scale / 2;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } catch {
    // Leave the previous canvas if encoding fails.
  }
}

function placeLabel(index: number, count: number): string | null {
  if (count < 2) return null;
  if (index === 0) return "Top";
  if (index === count - 1) return "Bottom";
  return null;
}

function phoneUrlsFrom(value: unknown): string[] {
  if (!isRecord(value) || !Array.isArray(value.addresses) || typeof value.invite !== "string" || typeof value.httpsPort !== "number") return [];
  const urls: string[] = [];
  for (const address of value.addresses) {
    if (typeof address === "string" && address.length > 0) urls.push(`https://${address}:${value.httpsPort}/pair/${value.invite}`);
  }
  return urls;
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<DesktopApp />);
