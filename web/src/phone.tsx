import { useEffect, useReducer, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { parseCameraId } from "./cameras";
import {
  cameraRequests,
  frameFits,
  isPermissionError,
  PREVIEW_IDLE_MS,
  PREVIEW_LONG_SIDE,
  previewDue,
  recordBits,
  sameFrameShape,
  SYNC_JPEG_QUALITY,
  SYNC_LONG_SIDE,
} from "./camera";
import { phoneReconnectMs } from "./link";
import { AXIS_M, FIN_M, MARKER_PX, parseCommand, parseLook, type CaptureCommand, type PictureLook } from "./control";
import { parseCloud, parseExtrinsic, projectDistorted, type Extrinsic, type Marker } from "./anchors";
import { formatMocap, formatMotion, joinMotion, motionSample } from "./motion";
import {
  DEBUG_CAPTION,
  DEBUG_POSE_AXIS_M,
  debugFigures,
  parseSceneMessage,
  poseForBody,
  projectSent,
  type SceneSample,
  type SentDraw,
} from "./scene";
import { overlayPixelScale, paintOverlay, projectDebugTags, projectOverlay, type OverlayDraw } from "./picture";
import { applyContrast } from "./tone";
import { detectBoard, solveLens, undistortImageData } from "./detect";
import {
  DEFAULT_BOARD,
  initialSession,
  parseCalibrationCache,
  reduceSession,
  type CalibrationCache,
  type FrameHit,
  type Point,
  type Session,
  type SessionEvent,
} from "./session";
import "./styles.css";

type Glance = "off" | "imu" | "items" | "rig";

function glanceFromLook(look: PictureLook): Glance {
  if (look.debug) return "items";
  if (look.fixture) return "rig";
  return "off";
}

function shownGlance(local: Glance, remote: Glance): Glance {
  return local !== "off" ? local : remote;
}

type AppEvent = SessionEvent | { type: "load-failed"; notice: string };
type Review = { jpeg: ArrayBuffer; hit: FrameHit | null };
type FrameStamp = { mediaTime: number; date: number };
type TakeUpload = {
  takeId: string;
  startedDate: number;
  width: number;
  height: number;
  frameRate: number | null;
  frames: FrameStamp[];
};

function reduceApp(session: Session, event: AppEvent): Session {
  if (event.type === "load-failed") {
    if (session.kind !== "ready") return session;
    return { kind: "ready", cache: null, notice: event.notice };
  }
  return reduceSession(session, event);
}

function PhoneApp() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const stillRef = useRef<HTMLCanvasElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const frameWatch = useRef<number | null>(null);
  const linkRef = useRef<WebSocket | null>(null);
  const [cameraName, setCameraName] = useState(readStoredCamera);
  const [committed, setCommitted] = useState(readStoredCamera);
  const [knownCameras, setKnownCameras] = useState<string[]>([]);
  const cameraId = parseCameraId(committed);
  const cameraRef = useRef(cameraId ?? "");
  cameraRef.current = cameraId ?? "";
  const commands = useRef<(command: CaptureCommand) => void>(() => undefined);
  const syncShot = useRef<() => void>(() => undefined);
  const [session, dispatch] = useReducer(reduceApp, initialSession);
  const cacheRef = useRef(session.cache);
  cacheRef.current = session.cache;
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [loadSettled, setLoadSettled] = useState(false);
  const [finding, setFinding] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [glance, setGlance] = useState<Glance>("off");
  const [lookGlance, setLookGlance] = useState<Glance>("off");
  const [figureOpacity, setFigureOpacity] = useState(0.8);
  const [streamOn, setStreamOn] = useState(true);
  const [axisM, setAxisM] = useState(AXIS_M);
  const [finM, setFinM] = useState(FIN_M);
  const [markerPx, setMarkerPx] = useState(MARKER_PX);
  const lookRef = useRef<PictureLook>({
    contrast: 1,
    opacity: 0.8,
    debug: false,
    fixture: false,
    stream: true,
    origin: true,
    bodies: true,
    axes: true,
    markers: true,
    gridCartesian: false,
    gridCylinder: false,
    axisM: AXIS_M,
    finM: FIN_M,
    markerPx: MARKER_PX,
  });
  const markersRef = useRef<readonly Marker[]>([]);
  const samplesRef = useRef<readonly SceneSample[]>([]);
  const extrinsicRef = useRef<Extrinsic | null>(null);
  const [motion, setMotion] = useState<string | null>(null);
  const [inVolume, setInVolume] = useState(false);
  const itemsRef = useRef<HTMLCanvasElement | null>(null);
  const dataRef = useRef<HTMLCanvasElement | null>(null);
  const motionRef = useRef({
    glance: "off" as Glance,
    listening: false,
    count: 0,
    lastPaint: 0,
    flush: 0,
    lastTap: 0,
    sent: "",
    lines: "Listening. No motion samples yet.",
    addListener: () => {},
    publish: () => {},
  });
  const sessionKind = useRef(session.kind);
  sessionKind.current = session.kind;

  function refreshVolume() {
    const next = bodyInVolume(extrinsicRef.current, samplesRef.current);
    setInVolume((current) => (current === next ? current : next));
  }

  function refreshMotionGlance() {
    const state = motionRef.current;
    if (state.glance !== "imu") return;
    setMotion(motionWithMocap(state.lines, extrinsicRef.current, samplesRef.current));
  }

  useEffect(() => {
    const state = motionRef.current;
    const paint = () => {
      state.flush = 0;
      state.lastPaint = performance.now();
      if (state.glance === "imu") setMotion(motionWithMocap(state.lines, extrinsicRef.current, samplesRef.current));
      const ws = linkRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || state.lines === state.sent) return;
      state.sent = state.lines;
      ws.send(JSON.stringify({ motion: state.lines }));
    };
    state.publish = paint;
    const onEvent = (event: DeviceMotionEvent) => {
      state.count += 1;
      state.lines = formatMotion(motionSample(event), state.count);
      const wait = 200 - (performance.now() - state.lastPaint);
      if (wait > 0) {
        if (state.flush === 0) state.flush = window.setTimeout(paint, wait);
        return;
      }
      window.clearTimeout(state.flush);
      paint();
    };
    state.addListener = () => {
      if (state.listening) return;
      window.addEventListener("devicemotion", onEvent);
      state.listening = true;
    };
    return () => {
      window.clearTimeout(state.flush);
      state.flush = 0;
      window.removeEventListener("devicemotion", onEvent);
      state.listening = false;
    };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    return () => {
      const handle = frameWatch.current;
      if (handle !== null && video && typeof video.cancelVideoFrameCallback === "function") {
        video.cancelVideoFrameCallback(handle);
      }
      stopTracks(video, streamRef);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/cameras");
        const ids = res.ok ? cameraIdsFrom(await readJson(res)) : [];
        if (!cancelled) setKnownCameras(ids);
      } catch {
        if (!cancelled) setKnownCameras([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!cameraId) {
      dispatch({ type: "loaded", cache: null });
      extrinsicRef.current = null;
      setInVolume(false);
      setLoadSettled(false);
      return undefined;
    }
    dispatch({ type: "loaded", cache: null });
    extrinsicRef.current = null;
    setInVolume(false);
    setLoadSettled(false);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(calibrationUrl(cameraId), { signal: controller.signal });
        if (!res.ok) throw new Error("Could not load the saved calibration.");
        const cache = cacheFromBody(await readJson(res));
        if (!cancelled) dispatch({ type: "loaded", cache });
        const poseRes = await fetch(`/api/extrinsic?camera=${encodeURIComponent(cameraId)}`, { signal: controller.signal });
        const poseBody = poseRes.ok ? await readJson(poseRes) : null;
        const wrapped =
          poseBody && typeof poseBody === "object" && poseBody !== null && "extrinsic" in poseBody
            ? poseBody.extrinsic
            : null;
        if (!cancelled) {
          extrinsicRef.current = parseExtrinsic(wrapped);
          refreshVolume();
          refreshMotionGlance();
        }
      } catch {
        if (!cancelled) dispatch({ type: "load-failed", notice: "Could not load the saved calibration." });
      } finally {
        window.clearTimeout(timer);
        if (!cancelled) setLoadSettled(true);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [cameraId]);

  useEffect(() => {
    if (!playing || !cameraRef.current) return undefined;
    let alive = true;
    let sending = false;
    let named = false;
    let socket: WebSocket | null = null;
    let retry = 0;
    let restoreTimer = 0;
    let mutedTrack: MediaStreamTrack | null = null;
    samplesRef.current = [];
    setInVolume(false);

    const connect = () => {
      named = false;
      const ws = new WebSocket(socketUrl());
      socket = ws;
      linkRef.current = ws;
      ws.onopen = () => {
        ws.send(JSON.stringify({ role: "phone", camera: cameraRef.current }));
        named = true;
        const recorder = recorderRef.current;
        ws.send(JSON.stringify({ recording: recorder !== null && recorder.state !== "inactive" }));
      };
      ws.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        const command = parseCommand(event.data);
        if (command) {
          if (command.look) holdLook(command.look);
          commands.current(command.command);
          return;
        }
        const look = parseLook(event.data);
        if (look) {
          holdLook(look);
          return;
        }
        let value: unknown;
        try {
          value = JSON.parse(event.data);
        } catch {
          return;
        }
        const cloud = parseCloud(value);
        if (cloud) {
          markersRef.current = cloud;
          return;
        }
        if (isRecord(value) && value.kind === "extrinsic" && value.camera === cameraRef.current) {
          extrinsicRef.current = parseExtrinsic(value.extrinsic);
          refreshVolume();
          refreshMotionGlance();
          return;
        }
        const scene = parseSceneMessage(value);
        if (scene) {
          samplesRef.current = scene;
          refreshVolume();
          refreshMotionGlance();
        }
      };
      ws.onclose = (event) => {
        if (!alive || socket !== ws) return;
        const delay = phoneReconnectMs(event.code);
        if (delay === null) {
          alive = false;
          window.clearTimeout(retry);
          window.clearTimeout(restoreTimer);
          stopTracks(videoRef.current, streamRef);
          setPlaying(false);
          return;
        }
        retry = window.setTimeout(connect, delay);
      };
    };
    connect();

    // shortcut: main-thread JPEG, 20 fps idle and 10 fps while recording. WebRTC when the desktop should match the clip.
    const preview = document.createElement("canvas");
    const stillCanvas = document.createElement("canvas");
    let sentAt = 0;
    let hold = false;
    let waitTimer = 0;
    // shortcut: one sharper still for Space sync. The live preview stays small.
    const sendStill = () => {
      if (!alive || hold) return;
      hold = true;
      const pump = () => {
        const ws = socket;
        const video = videoRef.current;
        if (!alive || !ws || ws.readyState !== WebSocket.OPEN || !video) {
          hold = false;
          return;
        }
        void captureJpeg(video, SYNC_JPEG_QUALITY, SYNC_LONG_SIDE, stillCanvas)
          .then((blob) => {
            if (!blob || !alive || ws.readyState !== WebSocket.OPEN) return;
            return blob.arrayBuffer().then((bytes) => {
              if (!alive || ws.readyState !== WebSocket.OPEN) return;
              ws.send(JSON.stringify({ still: true }));
              ws.send(bytes);
            });
          })
          .finally(() => {
            hold = false;
          });
      };
      if (!sending) {
        pump();
        return;
      }
      waitTimer = window.setInterval(() => {
        if (!alive) {
          window.clearInterval(waitTimer);
          hold = false;
          return;
        }
        if (sending) return;
        window.clearInterval(waitTimer);
        pump();
      }, 20);
    };
    syncShot.current = sendStill;
    const timer = window.setInterval(() => {
      if (!alive || sending || hold || document.hidden) return;
      const recorder = recorderRef.current;
      const recording = recorder !== null && recorder.state !== "inactive";
      if (!previewDue(recording, performance.now() - sentAt)) return;
      const ws = socket;
      const video = videoRef.current;
      if (!named || !ws || ws.readyState !== WebSocket.OPEN || !video || video.videoWidth === 0) return;
      sending = true;
      sentAt = performance.now();
      void captureJpeg(video, 0.7, PREVIEW_LONG_SIDE, preview)
        .then((blob) => {
          if (!blob || !alive || ws.readyState !== WebSocket.OPEN) return;
          return blob.arrayBuffer().then((bytes) => {
            if (alive && ws.readyState === WebSocket.OPEN) ws.send(bytes);
          });
        })
        .finally(() => {
          sending = false;
        });
    }, PREVIEW_IDLE_MS);

    const rebuild = (stream: MediaStream) => {
      // shortcut: after the phone sleeps, iOS keeps the frames and paints the camera layer small. Detach and restore the same stream so the layer is built again.
      if (!alive || streamRef.current === null) return;
      const video = videoRef.current;
      if (!video) return;
      streamRef.current = stream;
      video.srcObject = null;
      window.clearTimeout(restoreTimer);
      restoreTimer = window.setTimeout(() => {
        if (!alive || streamRef.current !== stream) return;
        const current = videoRef.current;
        if (!current) return;
        current.srcObject = stream;
        void current.play().catch(() => undefined);
      }, 100);
    };
    const onUnmute = () => {
      mutedTrack?.removeEventListener("unmute", onUnmute);
      mutedTrack = null;
      const stream = videoRef.current?.srcObject;
      if (!(stream instanceof MediaStream)) return;
      rebuild(stream);
    };
    const dropUnmute = () => {
      mutedTrack?.removeEventListener("unmute", onUnmute);
      mutedTrack = null;
    };
    const restoreVisible = () => {
      const video = videoRef.current;
      const stream = video?.srcObject;
      if (!(stream instanceof MediaStream)) return;
      const live = stream.getVideoTracks().find((track) => track.readyState === "live");
      if (!live) return;
      dropUnmute();
      if (live.muted) {
        mutedTrack = live;
        live.addEventListener("unmute", onUnmute);
        return;
      }
      rebuild(stream);
    };
    const release = () => {
      alive = false;
      window.clearTimeout(retry);
      window.clearTimeout(restoreTimer);
      dropUnmute();
      const recorder = recorderRef.current;
      if (recorder?.state === "recording") recorder.stop();
      stopTracks(videoRef.current, streamRef);
      socket?.close();
      setPlaying(false);
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) release();
      else restoreVisible();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") restoreVisible();
    };
    window.addEventListener("pagehide", release);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.removeEventListener("pagehide", release);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibility);
      dropUnmute();
      alive = false;
      window.clearInterval(timer);
      window.clearInterval(waitTimer);
      syncShot.current = () => undefined;
      window.clearTimeout(retry);
      window.clearTimeout(restoreTimer);
      if (linkRef.current === socket) linkRef.current = null;
      socket?.close();
    };
  }, [playing]);

  useEffect(() => {
    const canvas = stillRef.current;
    if (!review || !canvas) return undefined;
    let cancelled = false;
    const cols = session.kind === "capturing" ? session.board.innerCols : 0;
    const rows = session.kind === "capturing" ? session.board.innerRows : 0;
    const corners = review.hit?.corners ?? null;
    void createImageBitmap(new Blob([review.jpeg], { type: "image/jpeg" }))
      .then((bitmap) => {
        if (cancelled) {
          bitmap.close();
          return;
        }
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d");
        ctx?.drawImage(bitmap, 0, 0);
        bitmap.close();
        if (ctx && corners && corners.length === cols * rows) strokeGrid(ctx, corners, cols, rows);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [review, session]);

  useEffect(() => {
    if (!playing) return undefined;
    const video = videoRef.current;
    const canvas = dataRef.current;
    if (!video || !canvas) return undefined;
    let frame = 0;
    let alive = true;
    const paint = () => {
      if (!alive) return;
      const look = lookRef.current;
      const filter = look.contrast === 1 ? "" : `contrast(${look.contrast})`;
      if (video.style.filter !== filter) video.style.filter = filter;
      const opacity = String(look.opacity);
      if (canvas.style.opacity !== opacity) canvas.style.opacity = opacity;
      paintMeasured(
        canvas,
        video,
        cacheRef.current,
        extrinsicRef.current,
        markersRef.current,
        samplesRef.current,
        { ...look, opacity: 1, fixture: shownGlance(motionRef.current.glance, glanceFromLook(look)) === "rig" },
      );
      frame = requestAnimationFrame(paint);
    };
    frame = requestAnimationFrame(paint);
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      video.style.filter = "";
    };
  }, [playing]);

  useEffect(() => {
    if (shownGlance(glance, lookGlance) !== "items") return undefined;
    const video = videoRef.current;
    const canvas = itemsRef.current;
    if (!video || !canvas) return undefined;
    const paint = () => {
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (width === 0 || height === 0) return;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      canvas.style.opacity = String(figureOpacity);
      if (!streamOn) {
        canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }
      paintDebug(canvas, 1, axisM, finM, markerPx);
    };
    paint();
    video.addEventListener("resize", paint);
    return () => video.removeEventListener("resize", paint);
  }, [glance, lookGlance, figureOpacity, streamOn, axisM, finM, markerPx]);

  useEffect(() => {
    if (session.kind !== "solving") return undefined;
    const { views, board } = session;
    let cancelled = false;
    void solveLens(views, board)
      .then(async (cache) => {
        const res = await fetch(calibrationUrl(cameraRef.current), {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(cache),
        });
        if (!res.ok) throw new Error("Could not save the calibration.");
        await res.arrayBuffer();
        return cache;
      })
      .then((cache) => {
        if (!cancelled) dispatch({ type: "saved", cache });
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        const notice = caught instanceof Error ? caught.message : "The lens did not solve.";
        dispatch({ type: "solve-failed", notice });
      });
    return () => {
      cancelled = true;
    };
  }, [session]);

  async function openCamera() {
    const id = commitName(cameraName);
    if (!id) {
      if (cameraName.length === 0) setStatus("Enter an ID before calibration.");
      return;
    }
    setError(null);
    const video = videoRef.current;
    if (!video) return;
    let lastError: unknown = null;
    for (const request of cameraRequests) {
      let stream: MediaStream;
      try {
        // shortcut: ideal 60 is dropped when that size has no 60 fps mode, pick a 60 fps size once the lens matches it.
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { ...request.video, frameRate: { ideal: 60 } },
        });
      } catch (caught) {
        lastError = caught;
        if (isPermissionError(caught)) {
          setError(errorText(caught));
          return;
        }
        continue;
      }
      stopTracks(video, streamRef);
      streamRef.current = stream;
      video.srcObject = stream;
      video.muted = true;
      try {
        await video.play();
      } catch (caught) {
        stopTracks(video, streamRef);
        setError(errorText(caught));
        return;
      }
      const size = await videoSize(video);
      if (frameFits(size.width, size.height, request)) {
        setPlaying(true);
        if (size.width > 0 && size.height > 0) {
          const fps = stream.getVideoTracks()[0]?.getSettings().frameRate;
          const rate = typeof fps === "number" && fps > 0 ? ` at ${Math.round(fps)} fps` : "";
          setStatus(`${size.width}×${size.height}${rate}`);
        }
        return;
      }
      stopTracks(video, streamRef);
    }
    setError(errorText(lastError ?? "The camera request failed."));
  }

  function closeCamera() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      stopFrameWatch();
      recorder.stop();
    }
    const video = videoRef.current;
    stopTracks(video, streamRef);
    if (video) video.srcObject = null;
    setReview(null);
    setPlaying(false);
    setStatus("Camera off.");
    if (session.kind === "capturing") dispatch({ type: "leave" });
  }

  async function takeImage() {
    const video = videoRef.current;
    const cache = session.cache;
    if (!video || !cache) {
      if (!cache) tell({ status: "No calibration yet." });
      return;
    }
    if (!sameFrameShape(video.videoWidth, video.videoHeight, cache.width, cache.height)) {
      tell({ status: "Calibrate again at this frame size." });
      return;
    }
    const image = videoImage(video);
    if (!image) {
      tell({ status: "Could not save the image." });
      return;
    }
    try {
      const straight = await undistortImageData(image, cache);
      const look = savedLook();
      applyContrast(straight.data, look.contrast);
      const overlay = projectOverlay(
        straight.width,
        straight.height,
        cache,
        extrinsicRef.current,
        markersRef.current,
        samplesRef.current,
        look,
      );
      const blob = await imageJpeg(straight, 0.92, overlay, look.opacity, look.markerPx, liveGlyphPx());
      if (!blob) {
        tell({ status: "Could not save the image." });
        return;
      }
      const res = await fetch(captureUrl("photos", cameraRef.current), {
        method: "POST",
        headers: { "content-type": "image/jpeg" },
        body: blob,
      });
      tell({ status: res.ok ? "Saved." : "Could not save the image." });
    } catch (caught) {
      tell({ status: errorText(caught) });
    }
  }

  function isRecording(): boolean {
    const current = recorderRef.current;
    return current !== null && current.state !== "inactive";
  }

  function stopRecord() {
    const current = recorderRef.current;
    if (!current || current.state === "inactive") return;
    stopFrameWatch();
    current.stop();
  }

  async function startRecord() {
    if (isRecording()) return;
    const video = videoRef.current;
    const cache = session.cache;
    if (!video || !cache) {
      if (!cache) tell({ status: "No calibration yet." });
      return;
    }
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (width === 0 || height === 0) return;
    if (!sameFrameShape(width, height, cache.width, cache.height)) {
      tell({ status: "Calibrate again at this frame size." });
      return;
    }
    const stream = video.srcObject;
    const track = stream instanceof MediaStream ? stream.getVideoTracks()[0] : undefined;
    if (!track) {
      tell({ status: "Could not record the camera." });
      return;
    }
    const reported = track.getSettings().frameRate;
    const frameRate = typeof reported === "number" && reported > 0 ? reported : null;
    const stamps: FrameStamp[] = [];
    const takeId = crypto.randomUUID();
    const startedDate = Date.now();
    let recorder: MediaRecorder;
    try {
      recorder = openRecorder(new MediaStream([track]), preferredMime(), recordBits(width, height, frameRate ?? 30));
    } catch (caught) {
      tell({ status: errorText(caught) });
      return;
    }
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.onstop = () => {
      stopFrameWatch();
      recorderRef.current = null;
      tell({ recording: false });
      const blob = new Blob(chunks, { type: recorder.mimeType || "application/octet-stream" });
      void postClip(blob, { takeId, startedDate, width, height, frameRate, frames: stamps });
    };
    recorderRef.current = recorder;
    try {
      recorder.start();
    } catch (caught) {
      recorderRef.current = null;
      tell({ status: errorText(caught) });
      return;
    }
    watchFrames(video, stamps);
    tell({ recording: true, date: startedDate, takeId });
  }

  async function toggleRecord() {
    if (isRecording()) stopRecord();
    else await startRecord();
  }

  function watchFrames(video: HTMLVideoElement, stamps: FrameStamp[]) {
    if (typeof video.requestVideoFrameCallback !== "function") return;
    const onFrame: VideoFrameRequestCallback = (_now, metadata) => {
      if (recorderRef.current === null || recorderRef.current.state === "inactive") return;
      stamps.push({ mediaTime: metadata.mediaTime, date: Date.now() });
      frameWatch.current = video.requestVideoFrameCallback(onFrame);
    };
    frameWatch.current = video.requestVideoFrameCallback(onFrame);
  }

  function stopFrameWatch() {
    const video = videoRef.current;
    const handle = frameWatch.current;
    if (handle !== null && video && typeof video.cancelVideoFrameCallback === "function") {
      video.cancelVideoFrameCallback(handle);
    }
    frameWatch.current = null;
  }

  function tell(note: { status?: string; recording?: boolean; date?: number; takeId?: string }) {
    if (typeof note.status === "string") setStatus(note.status);
    if (typeof note.recording === "boolean") setRecording(note.recording);
    const ws = linkRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(note));
  }

  async function postClip(blob: Blob, take: TakeUpload) {
    if (blob.size === 0) {
      tell({ status: "Could not save the clip." });
      return;
    }
    try {
      const res = await fetch(captureUrl("clips", cameraRef.current), {
        method: "POST",
        headers: { "content-type": blob.type || "application/octet-stream" },
        body: blob,
      });
      const saved = res.ok ? fileFrom(await readJson(res)) : null;
      if (!saved) {
        tell({ status: "Could not save the clip." });
        return;
      }
      const look = savedLook();
      const noted = await fetch("/api/takes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ file: saved, ...take, camera: cameraRef.current, ...look, glyphPx: liveGlyphPx() }),
      });
      if (!noted.ok) throw new Error("Clip uploaded, but recording finalization failed.");
      const body = await readJson(noted);
      const data = isRecord(body) && typeof body.data === "string" ? body.data : null;
      const baked = isRecord(body) ? body.look : null;
      tell({
        status:
          baked === false
            ? "Could not apply the picture look."
            : data
              ? "Saved clip with data."
              : "Saved the camera clip.",
      });
    } catch (caught) {
      tell({ status: errorText(caught) });
    }
  }

  function begin() {
    if (!cameraId) {
      setStatus("Enter an ID before calibration.");
      return;
    }
    if (session.kind !== "ready" || !loadSettled) return;
    setReview(null);
    setStatus(null);
    dispatch({ type: "start", board: session.cache?.board ?? DEFAULT_BOARD });
  }

  async function collect() {
    if (session.kind !== "capturing" || review || finding) return;
    const video = videoRef.current;
    const board = session.board;
    if (!video) return;
    setFinding(true);
    setStatus(null);
    try {
      const blob = await captureJpeg(video, 0.92);
      if (!blob) {
        setStatus("Could not read the frame.");
        return;
      }
      const jpeg = await blob.arrayBuffer();
      const hit = await detectBoard(jpeg, board);
      if (sessionKind.current !== "capturing") return;
      setReview({ jpeg, hit });
      setStatus(hit ? null : "No checkerboard in this frame.");
    } catch {
      if (sessionKind.current === "capturing") setStatus("Detection failed.");
    } finally {
      setFinding(false);
    }
  }

  function confirm() {
    if (!review?.hit || session.kind !== "capturing") return;
    setStatus(null);
    dispatch({ type: "accept", hit: review.hit });
    setReview(null);
  }

  function retake() {
    setStatus(null);
    setReview(null);
  }

  function undo() {
    setStatus(null);
    dispatch({ type: "undo" });
  }

  function reset() {
    setReview(null);
    setStatus(null);
    dispatch({ type: "reset" });
  }

  function complete() {
    setReview(null);
    setStatus(null);
    dispatch({ type: "stop" });
  }

  function holdLook(look: PictureLook) {
    lookRef.current = look;
    setLookGlance(glanceFromLook(look));
    setFigureOpacity(look.opacity);
    setStreamOn(look.stream);
    setAxisM(look.axisM);
    setFinM(look.finM);
    setMarkerPx(look.markerPx);
  }

  function liveGlyphPx(): number {
    const canvas = dataRef.current;
    if (!canvas || canvas.width === 0 || canvas.height === 0) return 1;
    return overlayPixelScale(canvas, canvas.width, canvas.height);
  }

  function savedLook(): PictureLook {
    const look = lookRef.current;
    const mode = shownGlance(motionRef.current.glance, glanceFromLook(look));
    return {
      contrast: look.contrast,
      opacity: look.opacity,
      debug: mode === "items" && look.stream,
      fixture: mode === "rig",
      stream: look.stream,
      origin: look.origin,
      bodies: look.bodies,
      axes: look.axes,
      markers: look.markers,
      gridCartesian: look.gridCartesian,
      gridCylinder: look.gridCylinder,
      axisM: look.axisM,
      finM: look.finM,
      markerPx: look.markerPx,
    };
  }

  commands.current = (command) => {
    if (command === "photo") void takeImage();
    else if (command === "record_start") void startRecord();
    else if (command === "record_stop") stopRecord();
    else if (command === "sync") syncShot.current();
    else void toggleRecord();
  };

  function commitName(next: string): string | null {
    setCameraName(next);
    const id = parseCameraId(next);
    setCommitted(id ?? "");
    if (!id) return null;
    cameraRef.current = id;
    setStatus((current) => (current === "Enter an ID before calibration." ? null : current));
    try {
      localStorage.setItem("xrk-camera", id);
    } catch {
      // This visit can still use the id.
    }
    return id;
  }

  const draftId = parseCameraId(cameraName);

  // shortcut: two taps within 400 ms cycle motion, debug figures, world fixtures, then clear. iOS often skips dblclick on a playing video.
  function onPictureClick(event: ReactMouseEvent) {
    if (!playing) return;
    const target = event.target;
    if (target instanceof Element && target.closest(".bar, .name, button, input, select, label")) return;
    const state = motionRef.current;
    const now = performance.now();
    if (state.lastTap === 0 || now - state.lastTap > 400) {
      state.lastTap = now;
      return;
    }
    state.lastTap = 0;
    const next: Glance =
      state.glance === "off" ? "imu" : state.glance === "imu" ? "items" : state.glance === "items" ? "rig" : "off";
    state.glance = next;
    setGlance(next);
    if (next !== "imu") {
      setMotion(null);
      return;
    }
    setMotion(motionWithMocap(state.lines, extrinsicRef.current, samplesRef.current));
    if (state.listening) return;
    void enableMotion();
  }

  async function enableMotion() {
    const state = motionRef.current;
    try {
      const request = motionPermission();
      if (request) {
        const result = await request();
        if (result !== "granted") {
          state.lines = "Motion permission denied.";
          state.publish();
          return;
        }
      }
      state.addListener();
      state.publish();
    } catch (caught) {
      state.lines = `Motion permission failed: ${errorText(caught)}`;
      state.publish();
    }
  }

  return (
    <div className="stage" onClick={onPictureClick}>
      <form
        className="name"
        onSubmit={(event) => {
          event.preventDefault();
          commitName(cameraName);
        }}
      >
        {playing && cameraId ? (
          <p className="camera">{cameraId}</p>
        ) : (
          <div className="identity">
            {knownCameras.length > 0 ? (
              <label>
                Existing
                <select
                  aria-label="Existing IDs"
                  value={knownCameras.includes(cameraName) ? cameraName : ""}
                  onChange={(event) => {
                    if (event.target.value) commitName(event.target.value);
                  }}
                >
                  <option value="">Choose</option>
                  {knownCameras.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label>
              ID
              <input
                value={cameraName}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                maxLength={64}
                aria-label="Phone ID"
                onChange={(event) => setCameraName(event.target.value)}
                onBlur={(event) => {
                  const next = event.target.value;
                  // Blur runs before the button click. Commit on a later turn so that click still lands.
                  window.setTimeout(() => commitName(next), 0);
                }}
              />
            </label>
          </div>
        )}
        {!playing && cameraName.length > 0 && !draftId ? (
          <p className="status">Use letters, numbers, - and _.</p>
        ) : null}
        {motion ? <pre className="motion">{motion}</pre> : null}
      </form>
      {playing ? (
        <span
          className={inVolume ? "volume-dot on" : "volume-dot"}
          role="status"
          aria-label={inVolume ? "Camera rigid body in volume" : "Camera rigid body out of volume"}
        />
      ) : null}
      <label className="camera-toggle">
        <CameraGlyph />
        <input
          type="checkbox"
          role="switch"
          aria-label="Camera"
          checked={playing}
          disabled={review !== null}
          onChange={(event) => {
            if (event.target.checked) void openCamera();
            else closeCamera();
          }}
        />
      </label>
      <div className="camera-layer">
        <video ref={videoRef} className="fill" playsInline muted autoPlay />
      </div>
      {playing ? <canvas ref={dataRef} className="figures" role="img" aria-label="Measured data" /> : null}
      {review ? <canvas ref={stillRef} className="still" aria-label="Collected frame" /> : null}
      {shownGlance(glance, lookGlance) === "items" ? (
        <canvas ref={itemsRef} className="figures" role="img" aria-label="Debug figures" />
      ) : null}
      <div className="bar phone">
        {review ? (
          <>
            <button type="button" disabled={review.hit === null} onClick={confirm}>
              Confirm
            </button>
            <button type="button" onClick={retake}>
              Retake
            </button>
          </>
        ) : session.kind === "solving" ? (
          <p className="status">Solving.</p>
        ) : session.kind === "capturing" ? (
          <>
            <button type="button" disabled={finding} onClick={() => void collect()}>
              Collect
            </button>
            <button type="button" disabled={finding || session.views.length === 0} onClick={undo}>
              Undo
            </button>
            <button type="button" disabled={finding || session.views.length === 0} onClick={reset}>
              Reset
            </button>
            <button type="button" disabled={finding} onClick={complete}>
              Complete
            </button>
          </>
        ) : playing ? (
          <>
            <button type="button" onClick={() => void takeImage()}>
              Take image
            </button>
            <button
              type="button"
              className={recording ? "capture stop" : "capture record"}
              onClick={toggleRecord}
            >
              <span className="capture-mark" aria-hidden="true" />
              {recording ? "Stop" : "Record"}
            </button>
            <button type="button" disabled={!loadSettled} onClick={begin}>
              Calibration
            </button>
          </>
        ) : null}
        {session.kind === "capturing" ? <p className="count">Kept views {session.views.length}</p> : null}
        {"notice" in session && session.notice ? <p className="status">{session.notice}</p> : null}
        {error ? <p className="status">{error}</p> : null}
        {status ? <p className="status">{status}</p> : null}
        {finding ? <p className="status">Finding corners.</p> : null}
      </div>
    </div>
  );
}

async function readJson(res: Response): Promise<unknown> {
  const value: unknown = await res.json();
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fileFrom(value: unknown): string | null {
  if (!isRecord(value) || typeof value.file !== "string") return null;
  return value.file;
}

function cacheFromBody(value: unknown): CalibrationCache | null {
  if (!isRecord(value) || !("cache" in value)) return null;
  return parseCalibrationCache(value.cache);
}

function motionPermission(): (() => Promise<string>) | null {
  if (typeof DeviceMotionEvent === "undefined") return null;
  const request: unknown = Reflect.get(DeviceMotionEvent, "requestPermission");
  if (typeof request !== "function") return null;
  return () => {
    const result: unknown = request.call(DeviceMotionEvent);
    if (!(result instanceof Promise)) return Promise.resolve("denied");
    return result.then((value: unknown) => (typeof value === "string" ? value : "denied"));
  };
}

function CameraGlyph() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M8.2 7.2 9.4 5.6h5.2l1.2 1.6H19a1.6 1.6 0 0 1 1.6 1.6v9.2A1.6 1.6 0 0 1 19 19.6H5A1.6 1.6 0 0 1 3.4 18V8.8A1.6 1.6 0 0 1 5 7.2h3.2Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="13.2" r="3.1" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

function socketUrl(): string {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${location.host}/camera`;
}

function videoImage(video: HTMLVideoElement): ImageData | null {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (width === 0 || height === 0) return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

function imageJpeg(
  image: ImageData,
  quality: number,
  overlay: OverlayDraw,
  opacity: number,
  markerPx: number,
  pixelScale: number,
): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.resolve(null);
  ctx.putImageData(image, 0, 0);
  paintOverlay(ctx, image.width, image.height, overlay, opacity, markerPx, pixelScale);
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality);
  });
}

function videoSize(video: HTMLVideoElement): Promise<{ width: number; height: number }> {
  if (video.videoWidth > 0 && video.videoHeight > 0) {
    return Promise.resolve({ width: video.videoWidth, height: video.videoHeight });
  }
  return new Promise((resolve) => {
    const finish = () => resolve({ width: video.videoWidth, height: video.videoHeight });
    video.addEventListener("loadedmetadata", finish, { once: true });
    window.setTimeout(finish, 400);
  });
}

function captureJpeg(
  video: HTMLVideoElement,
  quality: number,
  longSide?: number,
  canvas = document.createElement("canvas"),
): Promise<Blob | null> {
  let width = video.videoWidth;
  let height = video.videoHeight;
  if (width === 0 || height === 0) return Promise.resolve(null);
  if (longSide && Math.max(width, height) > longSide) {
    const scale = longSide / Math.max(width, height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.resolve(null);
  ctx.drawImage(video, 0, 0, width, height);
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality);
  });
}

function strokeGrid(ctx: CanvasRenderingContext2D, corners: Point[], cols: number, rows: number) {
  const at = (index: number) => corners[index] ?? null;
  const short = Math.min(ctx.canvas.width, ctx.canvas.height) || 480;
  const scale = short / 480;
  ctx.strokeStyle = "#3ddc84";
  ctx.fillStyle = "#3ddc84";
  ctx.lineWidth = 1.0 * scale;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const point = at(row * cols + col);
      if (!point) return;
      if (col === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
  }
  for (let col = 0; col < cols; col += 1) {
    for (let row = 0; row < rows; row += 1) {
      const point = at(row * cols + col);
      if (!point) return;
      if (row === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
  }
  ctx.stroke();
  for (const point of corners) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, 2.0 * scale, 0, Math.PI * 2);
    ctx.fill();
  }
}

function openRecorder(stream: MediaStream, mime: string | null, bits: number): MediaRecorder {
  const high: MediaRecorderOptions = { videoBitsPerSecond: bits, bitsPerSecond: bits };
  try {
    return new MediaRecorder(stream, mime ? { mimeType: mime, ...high } : high);
  } catch {
    return mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
  }
}

function preferredMime(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  const types = ["video/mp4", "video/webm;codecs=vp9", "video/webm"];
  for (const type of types) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return null;
}

function stopTracks(video: HTMLVideoElement | null, held?: { current: MediaStream | null } | null) {
  const extra = held?.current ?? null;
  if (held) held.current = null;
  const current = video?.srcObject;
  if (current instanceof MediaStream) stopStream(current);
  if (extra && extra !== current) stopStream(extra);
}

function stopStream(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (error instanceof Error) return error.name;
  return "The camera request failed.";
}

function motionWithMocap(imu: string, extrinsic: Extrinsic | null, samples: readonly SceneSample[]): string {
  const body = extrinsic?.body ?? null;
  if (!body) return imu;
  const pose = poseForBody(samples, body);
  if (!pose) return imu;
  const mocap = formatMocap({
    name: body,
    position: pose.translation,
    quaternion: [pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w],
  });
  return joinMotion(imu, mocap) ?? imu;
}

function bodyInVolume(extrinsic: Extrinsic | null, samples: readonly SceneSample[]): boolean {
  const body = extrinsic?.body ?? null;
  return body !== null && poseForBody(samples, body) !== null;
}

function readStoredCamera(): string {
  try {
    return parseCameraId(localStorage.getItem("xrk-camera")) ?? "";
  } catch {
    return "";
  }
}

function cameraIdsFrom(value: unknown): string[] {
  if (!isRecord(value) || !Array.isArray(value.cameras)) return [];
  const ids: string[] = [];
  for (const item of value.cameras) {
    if (!isRecord(item)) return [];
    const id = parseCameraId(item.id);
    if (!id) return [];
    ids.push(id);
  }
  return ids;
}

function calibrationUrl(camera: string): string {
  return `/api/calibration?camera=${encodeURIComponent(camera)}`;
}

function captureUrl(kind: "photos" | "clips", camera: string): string {
  return `/api/${kind}?camera=${encodeURIComponent(camera)}`;
}

function paintMeasured(
  canvas: HTMLCanvasElement,
  video: HTMLVideoElement,
  cache: CalibrationCache | null,
  extrinsic: Extrinsic | null,
  markers: readonly Marker[],
  samples: readonly SceneSample[],
  look: PictureLook,
) {
  const width = video.videoWidth;
  const height = video.videoHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx || width === 0 || height === 0) return;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  ctx.clearRect(0, 0, width, height);
  const overlay = projectOverlay(
    width,
    height,
    cache,
    extrinsic,
    markers,
    samples,
    {
      debug: false,
      fixture: look.fixture,
      stream: look.stream,
      origin: look.origin,
      bodies: look.bodies,
      axes: look.axes,
      markers: look.markers,
      gridCartesian: look.gridCartesian,
      gridCylinder: look.gridCylinder,
      axisM: look.axisM,
      finM: look.finM,
    },
    projectDistorted,
  );
  paintOverlay(ctx, width, height, overlay, look.opacity, look.markerPx);
}

const DEBUG_AXIS = { x: "#ff5a5a", y: "#3ddc84", z: "#6ab7ff" } as const;

function paintDebug(canvas: HTMLCanvasElement, opacity: number, axisM: number, finM: number, markerPx: number, px = overlayPixelScale(canvas, canvas.width, canvas.height)) {
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width === 0 || canvas.height === 0) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawDebug(ctx, opacity, px, axisM, finM, markerPx);
}

function drawDebug(ctx: CanvasRenderingContext2D, opacity: number, px: number, _axisM: number, _finM: number, markerPx: number) {
  const canvas = ctx.canvas;
  const focal = Math.max(canvas.width, canvas.height);
  const lens = { fx: focal, fy: focal, cx: canvas.width / 2, cy: canvas.height / 2, k1: 0, k2: 0, p1: 0, p2: 0, k3: 0 };
  const pose = { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0, 0, 0] as const };
  const sent = projectSent(lens, pose, debugFigures(), { bodies: true, external: true }, undefined, DEBUG_POSE_AXIS_M, DEBUG_POSE_AXIS_M);
  const tags = projectDebugTags(lens, pose);
  const line = 2.5 * px;
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const fin of sent.fins) fillRibbon(ctx, fin.ribbon, DEBUG_AXIS[fin.name]);
  ctx.strokeStyle = "#e6e6e6";
  ctx.lineWidth = line;
  for (const points of sent.lines) {
    tracePixels(ctx, points, false);
    ctx.stroke();
  }
  for (const fin of sent.fins) {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = px;
    tracePixels(ctx, fin.ribbon, true);
    ctx.stroke();
  }
  ctx.fillStyle = "#000000";
  for (const pixel of sent.stations) {
    ctx.beginPath();
    ctx.arc(pixel.u, pixel.v, markerPx * px, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "#eceae4";
  for (const pixel of sent.dots) {
    ctx.beginPath();
    ctx.arc(pixel.u, pixel.v, markerPx * px, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const triad of sent.triads) {
    for (const arrow of triad.arrows) strokeDebugArrow(ctx, DEBUG_AXIS[arrow.name], triad.origin, arrow.tip, line);
  }
  ctx.font = `${14 * px}px sans-serif`;
  ctx.lineWidth = Math.max(1, px);
  ctx.strokeStyle = "#1a1c20";
  ctx.fillStyle = "#eceae4";
  ctx.strokeText(DEBUG_CAPTION, 12 * px, 22 * px);
  ctx.fillText(DEBUG_CAPTION, 12 * px, 22 * px);
  ctx.font = `${12 * px}px sans-serif`;
  for (const tag of tags) {
    strokeDebugArrow(ctx, "#eceae4", tag.tip, tag.at, line * 0.7);
    ctx.strokeStyle = "#1a1c20";
    ctx.fillStyle = "#eceae4";
    ctx.strokeText(tag.text, tag.at.u + 4 * px, tag.at.v);
    ctx.fillText(tag.text, tag.at.u + 4 * px, tag.at.v);
  }
  ctx.restore();
}

function fillRibbon(ctx: CanvasRenderingContext2D, points: SentDraw["dots"], color: string) {
  if (points.length < 3) return;
  tracePixels(ctx, points, true);
  ctx.fillStyle = color;
  ctx.fill();
}

function tracePixels(ctx: CanvasRenderingContext2D, points: readonly { u: number; v: number }[], close: boolean) {
  const first = points[0];
  if (!first) return;
  ctx.beginPath();
  ctx.moveTo(first.u, first.v);
  for (const point of points.slice(1)) ctx.lineTo(point.u, point.v);
  if (close) ctx.closePath();
}

function strokeDebugArrow(
  ctx: CanvasRenderingContext2D,
  color: string,
  from: { u: number; v: number },
  to: { u: number; v: number },
  line: number,
) {
  const angle = Math.atan2(to.v - from.v, to.u - from.u);
  const head = line * 6;
  ctx.lineWidth = line;
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(from.u, from.v);
  ctx.lineTo(to.u, to.v);
  ctx.moveTo(to.u, to.v);
  ctx.lineTo(to.u - head * Math.cos(angle - 0.45), to.v - head * Math.sin(angle - 0.45));
  ctx.moveTo(to.u, to.v);
  ctx.lineTo(to.u - head * Math.cos(angle + 0.45), to.v - head * Math.sin(angle + 0.45));
  ctx.stroke();
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<PhoneApp />);
