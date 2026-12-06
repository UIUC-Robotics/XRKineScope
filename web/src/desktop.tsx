import { toCanvas } from "qrcode";
import { useEffect, useReducer, useRef, useState, type MouseEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  MIN_ANCHORS,
  bitmapPoint,
  ringBox,
  initialPhase,
  originAxes,
  cameraAt,
  parseCloud,
  parseExtrinsic,
  project,
  reduceAnchors,
  scaledLens,
  serializeExtrinsic,
  pairOffset,
  rigidBodyName,
  rigidBodyNames,
  solveCameraPose,
  type Extrinsic,
  type Anchor,
  type Lens,
  type Marker,
  type Phase,
  type Pixel,
  type RgbaImage,
  type Rigid,
} from "./anchors";
import { unpackFrame, type CameraSummary } from "./cameras";
import { parseCameraLinks, parseNote, type CameraLink, type CaptureCommand } from "./control";
import { undistortImageData } from "./detect";
import { parseCalibrationCache, type CalibrationCache } from "./session";
import { debugFigures, parseSceneMessage, projectSent, vrpnBodies, type SceneSample, type SentDraw } from "./scene";
import { applyContrast } from "./tone";
import "./styles.css";

const RING_MIN = 4;
const RING_MAX = 240;
const RING_STEP = 2;

type Glance = "off" | "imu" | "items";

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
  const [showMarkers, setShowMarkers] = useState(true);
  const [showStream, setShowStream] = useState(true);
  const [dataOpacity, setDataOpacity] = useState(1);
  const [contrast, setContrast] = useState(1);
  const [freeze, setFreeze] = useState<Freeze | null>(null);
  const [extrinsic, setExtrinsic] = useState<Extrinsic | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [phoneUrls, setPhoneUrls] = useState<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [phase, dispatch] = useReducer(reduceAnchors, initialPhase);
  const [radius, setRadius] = useState(24);
  const [aim, setAim] = useState<Pixel | null>(null);
  const [attempt, setAttempt] = useState<Rigid | null>(null);
  const [bodyPick, setBodyPick] = useState<BodyPick | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);
  const [layout, setLayout] = useState(0);
  const [glance, setGlance] = useState<Glance>("off");
  const [motions, setMotions] = useState<ReadonlyMap<string, string>>(() => new Map());
  const pictureRef = useRef<HTMLCanvasElement | null>(null);
  const lastTap = useRef(0);
  const glanceRef = useRef<Glance>("off");
  const opacityRef = useRef(dataOpacity);
  opacityRef.current = dataOpacity;
  const contrastRef = useRef(contrast);
  contrastRef.current = contrast;
  const streamRef = useRef(showStream);
  streamRef.current = showStream;
  const linkRef = useRef<WebSocket | null>(null);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selected;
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
    setFreeze(null);
    setAim(null);
    setAttempt(null);
    setBodyPick(null);
    setActionNotice(null);
    setBitmap(null);
    setStatus(null);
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
    const scene = sceneFor(
      image,
      cache,
      extrinsic,
      freeze ? null : markers,
      glance === "items" && showStream ? [...(freeze ? [] : samples), ...debugFigures()] : freeze ? [] : samples,
      { origin: showOrigin, bodies: showBodies, markers: showMarkers, external: showStream },
      glance === "items",
    );
    const failedBodies =
      showBodies && attempt && cache && freeze
        ? rigidBodies(scaledLens(cache, image.width, image.height), attempt, freeze.markers)
        : [];
    drawPicture(
      ctx,
      image,
      scene,
      guessLinks(image, cache, attempt, phase),
      failedBodies.length > 0 ? failedBodies : scene.bodies,
      { opacity: dataOpacity, contrast },
    );
  }, [bitmap, freeze, cache, extrinsic, markers, samples, showOrigin, showBodies, showMarkers, showStream, attempt, phase, dataOpacity, contrast, glance]);

  useEffect(() => {
    const onResize = () => setLayout((value) => value + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const ws = linkRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(currentLook()));
  }, [dataOpacity, contrast, glance, showStream]);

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
      stream: streamRef.current,
    };
  }

  function spaceSync() {
    if (!bitmap) return;
    setFreeze({
      image: { width: bitmap.width, height: bitmap.height, rgba: new Uint8ClampedArray(bitmap.rgba) },
      markers: markers.map(copyMarker),
      bodies: vrpnBodies(samples),
    });
    setAim(null);
    setAttempt(null);
    setBodyPick(null);
    setActionNotice(null);
    dispatch({ type: "reset" });
  }

  function cancelPairing() {
    setFreeze(null);
    setAim(null);
    setAttempt(null);
    setBodyPick(null);
    setActionNotice(null);
    dispatch({ type: "reset" });
  }

  function pointOnPicture(event: MouseEvent<HTMLCanvasElement>): Pixel | null {
    if (!freeze || !cache || phase.kind !== "collecting" || bodyPick) return null;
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

  // shortcut: two taps within 400 ms cycle motion, debug figures, then clear. Marker clicks keep the picture while pairing.
  function onCanvasClick(event: MouseEvent<HTMLCanvasElement>) {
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
    const next: Glance = glanceRef.current === "off" ? "imu" : glanceRef.current === "imu" ? "items" : "off";
    glanceRef.current = next;
    setGlance(next);
  }

  function onPictureClick(event: MouseEvent<HTMLCanvasElement>) {
    const point = pointOnPicture(event);
    if (!point) return;
    setAttempt(null);
    setBodyPick(null);
    setActionNotice(null);
    dispatch({ type: "snap", pixel: point });
  }

  function onPictureMove(event: MouseEvent<HTMLCanvasElement>) {
    setAim(pointOnPicture(event));
  }

  async function calibrate() {
    if (!freeze || !cache || phase.kind !== "collecting" || phase.pending !== null || phase.anchors.length < MIN_ANCHORS) {
      return;
    }
    const lens = scaledLens(cache, freeze.image.width, freeze.image.height);
    const solved = solveCameraPose(lens, phase.anchors);
    if (!solved) {
      setAttempt(null);
      setBodyPick(null);
      setActionNotice("No camera pose fits these pairs.");
      return;
    }
    if (solved.rms > 5) {
      setAttempt(solved.pose);
      setBodyPick(null);
      setActionNotice(poseOffsetNotice(lens, solved.pose, solved.rms, phase.anchors));
      return;
    }
    const names = rigidBodyNames(freeze.markers);
    if (names.length === 0) {
      setAttempt(solved.pose);
      setBodyPick(null);
      setActionNotice("No rigid body in this frame.");
      return;
    }
    setAttempt(null);
    setActionNotice(null);
    setBodyPick({ pose: solved.pose, rms: solved.rms, names, selected: names.length === 1 ? names[0] : null });
  }

  async function confirmBody() {
    if (!freeze || !bodyPick || bodyPick.selected === null || !selected) return;
    const body = bodyPick.selected;
    if (saved.some((camera) => camera.id !== selected && camera.body === body)) {
      setActionNotice("That rigid body is already on another camera.");
      return;
    }
    const savedAt = new Date().toISOString();
    const width = freeze.image.width;
    const height = freeze.image.height;
    const pose = bodyPick.pose;
    const rms = bodyPick.rms;
    const bodyAt = freeze.bodies.find((item) => item.name === body)?.pose ?? null;
    try {
      const res = await fetch(`/api/extrinsic?camera=${encodeURIComponent(selected)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(serializeExtrinsic(pose, rms, width, height, savedAt, body, bodyAt)),
      });
      if (res.status === 409) {
        setActionNotice("That rigid body is already on another camera.");
        return;
      }
      if (!res.ok) {
        setActionNotice("Could not save the pose.");
        return;
      }
    } catch {
      setActionNotice("Could not save the pose.");
      return;
    }
    setExtrinsic({ pose, rms, width, height, savedAt, body, bodyAt });
    setSaved((current) => {
      const rest = current.filter((camera) => camera.id !== selected);
      return [...rest, { id: selected, body }];
    });
    setFreeze(null);
    setAim(null);
    setAttempt(null);
    setBodyPick(null);
    setActionNotice(bodyAt ? null : "No pose for that body in the frozen frame. The overlay stays put.");
    dispatch({ type: "solved", pose, rms });
  }

  const shown = freeze?.image ?? bitmap;
  const shownMarkers = freeze && freeze.markers.length > 0 ? freeze.markers : markers;
  const used = new Set(phase.anchors.map((anchor) => anchor.marker.id));
  const canCalibrate =
    freeze !== null &&
    cache !== null &&
    phase.kind === "collecting" &&
    phase.pending === null &&
    phase.anchors.length >= MIN_ANCHORS;
  const sizeMismatch =
    extrinsic !== null && shown !== null && (extrinsic.width !== shown.width || extrinsic.height !== shown.height);
  const clickable = freeze !== null && cache !== null && phase.kind === "collecting" && bodyPick === null;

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
      <div className="stage">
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
          <pre className="motion">{(selected && motions.get(selected)) || "No motion from the phone."}</pre>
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
          <button type="button" onClick={() => sendCommand("record")}>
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
        <a href="/vr.html">VR arena</a>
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
              setAttempt(null);
              setBodyPick(null);
              dispatch({ type: "undo" });
            }}
            disabled={freeze === null}
          >
            Undo
          </button>
          <button
            type="button"
            onClick={() => {
              setActionNotice(null);
              setAttempt(null);
              setBodyPick(null);
              dispatch({ type: "reset" });
            }}
            disabled={freeze === null}
          >
            Reset
          </button>
          <button type="button" onClick={cancelPairing} disabled={freeze === null}>
            Cancel
          </button>
          <button type="button" onClick={() => void calibrate()} disabled={!canCalibrate}>
            Calibrate
          </button>
          {bodyPick ? (
            <button type="button" onClick={() => void confirmBody()} disabled={bodyPick.selected === null}>
              OK
            </button>
          ) : null}
        </div>
        <p className="count">Anchors {phase.anchors.length}</p>
        {clickable ? <p className="count">Radius {radius}</p> : null}
        {cacheReady && cache === null && shown ? <p className="status">No calibration yet.</p> : null}
        {sizeMismatch ? <p className="status">Saved pose is for a different image size.</p> : null}
        {phase.kind === "collecting" && phase.notice ? <p className="status">{phase.notice}</p> : null}
        {actionNotice ? <p className="status">{actionNotice}</p> : null}
        {extrinsic?.body && !bodyPick ? <p className="count">Camera body {extrinsic.body}</p> : null}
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
          <label>
            Origin
            <input type="checkbox" role="switch" checked={showOrigin} onChange={(event) => setShowOrigin(event.target.checked)} />
          </label>
          <label>
            Rigid bodies
            <input type="checkbox" role="switch" checked={showBodies} onChange={(event) => setShowBodies(event.target.checked)} />
          </label>
          <label>
            Marker positions
            <input type="checkbox" role="switch" checked={showMarkers} onChange={(event) => setShowMarkers(event.target.checked)} />
          </label>
          <label>
            Stream
            <input type="checkbox" role="switch" checked={showStream} onChange={(event) => setShowStream(event.target.checked)} />
          </label>
          {glance === "imu" ? <p className="count">Phone motion</p> : null}
          {glance === "items" ? <p className="count">Debug figures</p> : null}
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
            {shownMarkers.length === 0 ? <p className="status">No markers to select.</p> : null}
            <ul className="markers">
              {shownMarkers.map((marker) => (
                <li key={marker.id}>
                  <button
                    type="button"
                    className="marker"
                    disabled={phase.kind !== "collecting" || used.has(marker.id)}
                    onClick={() => {
                      setActionNotice(null);
                      setAttempt(null);
                      setBodyPick(null);
                      dispatch({ type: "pick", marker });
                    }}
                  >
                    <span>{marker.id}</span>
                    {" "}
                    <span>{millimeters(marker.position)}</span>
                  </button>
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

const AXIS_COLOR = { x: "#ff5a5a", y: "#3ddc84", z: "#6ab7ff" } as const;

const BODY_COLOR = ["#6ab7ff", "#3ddc84", "#ff5a5a", "#d28bff", "#f2e38a", "#7ee0d6"] as const;

const STAND_IN: Rigid = { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0, 0, 0] };

function sceneFor(
  image: RgbaImage | null,
  cache: CalibrationCache | null,
  extrinsic: Extrinsic | null,
  markers: readonly Marker[] | null,
  samples: readonly SceneSample[],
  layers: { origin: boolean; bodies: boolean; markers: boolean; external: boolean },
  debug: boolean,
): { dots: readonly Pixel[]; axes: ReturnType<typeof originAxes>; bodies: readonly BodyMark[]; sent: SentDraw } {
  const empty = { dots: [], axes: null, bodies: [], sent: { dots: [], lines: [], triads: [], fins: [] } };
  if (!image) return empty;
  const fitted = extrinsic && extrinsic.width === image.width && extrinsic.height === image.height ? extrinsic.pose : null;
  const lens = cache ? scaledLens(cache, image.width, image.height) : debug ? standInLens(image.width, image.height) : null;
  if (!lens || (!fitted && !debug)) return empty;
  const pose = fitted ? followBody(fitted, extrinsic, samples) : STAND_IN;
  const dots: Pixel[] = [];
  if (layers.markers && markers) {
    for (const marker of markers) {
      if (rigidBodyName(marker.id)) continue;
      const pixel = project(lens, pose, marker.position);
      if (pixel) dots.push(pixel);
    }
  }
  return {
    dots,
    axes: layers.origin ? originAxes(lens, pose) : null,
    bodies: layers.bodies && markers ? rigidBodies(lens, pose, markers) : [],
    sent: projectSent(lens, pose, samples, layers),
  };
}

function followBody(saved: Rigid, extrinsic: Extrinsic | null, samples: readonly SceneSample[]): Rigid {
  if (!extrinsic?.body || !extrinsic.bodyAt) return saved;
  const live = vrpnBodies(samples).find((item) => item.name === extrinsic.body);
  // shortcut: newest VRPN pose, not the pose at this preview frame. Match timestamps when the overlay is measured.
  return cameraAt(saved, extrinsic.bodyAt, live?.pose ?? extrinsic.bodyAt);
}

function standInLens(width: number, height: number): Lens {
  const focal = Math.max(width, height);
  return { fx: focal, fy: focal, cx: width / 2, cy: height / 2, k1: 0, k2: 0, p1: 0, p2: 0, k3: 0 };
}

type BodyMark = { readonly name: string; readonly dots: readonly Pixel[] };

function rigidBodies(lens: Lens, pose: Rigid, markers: readonly Marker[]): BodyMark[] {
  const groups = new Map<string, Pixel[]>();
  for (const marker of markers) {
    const name = rigidBodyName(marker.id);
    if (!name) continue;
    const pixel = project(lens, pose, marker.position);
    if (!pixel) continue;
    const dots = groups.get(name);
    if (dots) dots.push(pixel);
    else groups.set(name, [pixel]);
  }
  const bodies: BodyMark[] = [];
  for (const [name, dots] of groups) bodies.push({ name, dots });
  return bodies;
}

function drawPicture(
  ctx: CanvasRenderingContext2D,
  image: RgbaImage,
  scene: { dots: readonly Pixel[]; axes: ReturnType<typeof originAxes>; bodies: readonly BodyMark[]; sent: SentDraw },
  links: readonly { id: string; from: Pixel; to: Pixel }[],
  bodies: readonly BodyMark[],
  look: { opacity: number; contrast: number },
) {
  const pixels = new Uint8ClampedArray(image.rgba);
  applyContrast(pixels, look.contrast);
  ctx.putImageData(new ImageData(pixels, image.width, image.height), 0, 0);
  ctx.save();
  ctx.globalAlpha = look.opacity;
  for (const pixel of scene.dots) fillDot(ctx, pixel);
  drawBodies(ctx, image, bodies);
  drawGuess(ctx, image, links);
  drawSent(ctx, image, scene.sent);
  if (!scene.axes || scene.axes.arrows.length === 0) {
    ctx.restore();
    return;
  }
  const px = 1 / shownScale(ctx.canvas, image.width, image.height);
  const line = 2.5 * px;
  ctx.beginPath();
  ctx.fillStyle = "#ffffff";
  ctx.arc(scene.axes.origin.u, scene.axes.origin.v, 3 * px, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.font = `${14 * px}px sans-serif`;
  for (const arrow of scene.axes.arrows) {
    const color = AXIS_COLOR[arrow.name];
    strokeArrow(ctx, color, scene.axes.origin, arrow.tip, line);
    const angle = Math.atan2(arrow.tip.v - scene.axes.origin.v, arrow.tip.u - scene.axes.origin.u);
    ctx.fillStyle = color;
    ctx.fillText(arrow.name, arrow.tip.u + Math.cos(angle) * line * 8, arrow.tip.v + Math.sin(angle) * line * 8);
  }
  ctx.restore();
}

function drawSent(ctx: CanvasRenderingContext2D, image: RgbaImage, sent: SentDraw) {
  if (sent.dots.length === 0 && sent.lines.length === 0 && sent.triads.length === 0 && sent.fins.length === 0) return;
  const px = 1 / shownScale(ctx.canvas, image.width, image.height);
  const line = 2.5 * px;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const fin of sent.fins) fillFin(ctx, fin);
  ctx.strokeStyle = "#e6e6e6";
  ctx.lineWidth = line;
  for (const points of sent.lines) strokePath(ctx, points);
  for (const fin of sent.fins) {
    strokePath(ctx, fin.ribbon, "#ffffff", px, true);
    ctx.strokeStyle = AXIS_COLOR[fin.name];
    ctx.lineWidth = 2 * px;
    ctx.beginPath();
    for (const rib of fin.ribs) {
      ctx.moveTo(rib.origin.u, rib.origin.v);
      ctx.lineTo(rib.tip.u, rib.tip.v);
    }
    ctx.stroke();
  }
  for (const pixel of sent.dots) fillDot(ctx, pixel);
  for (const triad of sent.triads) {
    for (const arrow of triad.arrows) strokeArrow(ctx, AXIS_COLOR[arrow.name], triad.origin, arrow.tip, line);
  }
}

function fillFin(ctx: CanvasRenderingContext2D, fin: SentDraw["fins"][number]) {
  if (fin.ribbon.length < 3) return;
  trace(ctx, fin.ribbon, true);
  ctx.save();
  ctx.globalAlpha *= 0.3;
  ctx.fillStyle = AXIS_COLOR[fin.name];
  ctx.fill();
  ctx.restore();
}

function strokePath(ctx: CanvasRenderingContext2D, points: readonly Pixel[], color?: string, width?: number, close = false) {
  if (color) ctx.strokeStyle = color;
  if (width !== undefined) ctx.lineWidth = width;
  trace(ctx, points, close);
  ctx.stroke();
}

function trace(ctx: CanvasRenderingContext2D, points: readonly Pixel[], close: boolean) {
  const first = points[0];
  if (!first) return;
  ctx.beginPath();
  ctx.moveTo(first.u, first.v);
  for (const point of points.slice(1)) ctx.lineTo(point.u, point.v);
  if (close) ctx.closePath();
}

function drawBodies(ctx: CanvasRenderingContext2D, image: RgbaImage, bodies: readonly BodyMark[]) {
  if (bodies.length === 0) return;
  const px = 1 / shownScale(ctx.canvas, image.width, image.height);
  ctx.lineCap = "round";
  ctx.lineWidth = 2 * px;
  for (let index = 0; index < bodies.length; index += 1) {
    const body = bodies[index];
    if (!body || body.dots.length === 0) continue;
    const color = BODY_COLOR[index % BODY_COLOR.length] ?? "#6ab7ff";
    let u = 0;
    let v = 0;
    for (const dot of body.dots) {
      u += dot.u;
      v += dot.v;
    }
    u /= body.dots.length;
    v /= body.dots.length;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const dot of body.dots) {
      ctx.moveTo(u, v);
      ctx.lineTo(dot.u, dot.v);
    }
    ctx.stroke();
    for (const dot of body.dots) {
      ctx.beginPath();
      ctx.arc(dot.u, dot.v, 4 * px, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function guessLinks(
  image: RgbaImage,
  cache: CalibrationCache | null,
  pose: Rigid | null,
  phase: Phase,
): readonly { id: string; from: Pixel; to: Pixel }[] {
  if (!cache || !pose || phase.kind !== "collecting") return [];
  const lens = scaledLens(cache, image.width, image.height);
  const links: { id: string; from: Pixel; to: Pixel }[] = [];
  for (const anchor of phase.anchors) {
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

function strokeArrow(ctx: CanvasRenderingContext2D, color: string, from: Pixel, to: Pixel, line: number) {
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
  for (const [index, anchor] of phase.anchors.entries()) {
    placed.push({ key: `anchor-${index}`, pixel: anchor.pixel, color: "#3ddc84" });
  }
  if (phase.kind === "collecting" && phase.pending) placed.push({ key: "pending", pixel: phase.pending, color: "#f0c14a" });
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

function fillDot(ctx: CanvasRenderingContext2D, pixel: Pixel) {
  ctx.beginPath();
  ctx.fillStyle = "#eceae4";
  ctx.arc(pixel.u, pixel.v, 3, 0, Math.PI * 2);
  ctx.fill();
}

function copyMarker(marker: Marker): Marker {
  const position: Marker["position"] = [marker.position[0], marker.position[1], marker.position[2]];
  return { id: marker.id, position };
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
  if (behind) return `${distance} ${behind} is behind the camera.${where} It has to be within 5.`;
  if (worstId) return `${distance} Worst is ${worstId} at ${worst.toFixed(1)} px.${where} It has to be within 5.`;
  return `${distance}${where} It has to be within 5.`;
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
    void toCanvas(canvas, url, { scale: 5 }).catch(() => undefined);
  }, [url]);
  return (
    <div className="phone-url">
      {place ? <p className="place">{place}</p> : null}
      <p>{url}</p>
      <canvas ref={canvasRef} role="img" aria-label={`QR code for ${url}`} />
    </div>
  );
}

function placeLabel(index: number, count: number): string | null {
  if (count < 2) return null;
  if (index === 0) return "Top";
  if (index === count - 1) return "Bottom";
  return null;
}

function phoneUrlsFrom(value: unknown): string[] {
  if (!isRecord(value) || !Array.isArray(value.addresses) || typeof value.httpsPort !== "number") return [];
  const urls: string[] = [];
  for (const address of value.addresses) {
    if (typeof address === "string" && address.length > 0) urls.push(`https://${address}:${value.httpsPort}/`);
  }
  return urls;
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<DesktopApp />);
