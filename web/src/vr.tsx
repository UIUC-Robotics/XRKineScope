import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { parseCloud, rigidBodyNames, type Marker } from "./anchors";
import { arenaSegments, type ArenaLayers, type XrPose } from "./arena";
import { AXIS_M, AXIS_MAX_M, AXIS_MIN_M, FIN_M, MARKER_MAX_PX, MARKER_MIN_PX, scrollGlyphs } from "./control";
import { parseSceneMessage, type SceneSample } from "./scene";
import { startArenaSession } from "./vr-session";
import "./styles.css";

const POINT_PX = 8;

const BODY_KEY = "xrk-vr-body";

function VrApp() {
  const [markers, setMarkers] = useState<readonly Marker[]>([]);
  const [samples, setSamples] = useState<readonly SceneSample[]>([]);
  const [showOrigin, setShowOrigin] = useState(true);
  const [showBodies, setShowBodies] = useState(true);
  const [showAxes, setShowAxes] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);
  const [showSent, setShowSent] = useState(true);
  const [axisM, setAxisM] = useState(AXIS_M);
  const [pointPx, setPointPx] = useState(POINT_PX);
  const [selected, setSelected] = useState<string | null>(null);
  const [vrSupported, setVrSupported] = useState<boolean | null>(() => (navigator.xr ? null : false));
  const [enterError, setEnterError] = useState<string | null>(null);
  const order = useRef<string[]>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const names = useMemo(() => rememberNames(order, bodyNames(markers, samples)), [markers, samples]);
  const nameKey = names.join("\n");
  const layers: ArenaLayers = { origin: showOrigin, bodies: showBodies, axes: showAxes, markers: showMarkers, sent: showSent };
  const segments = useMemo(
    () => arenaSegments(markers, samples, layers, axisM),
    [markers, samples, showOrigin, showBodies, showAxes, showMarkers, showSent, axisM],
  );
  const pose = selected ? poseFor(samples, selected) : null;
  const segmentsRef = useRef(segments);
  const bodyRef = useRef<XrPose | null>(pose);
  const pointRef = useRef(pointPx);
  const axisRef = useRef(axisM);
  segmentsRef.current = segments;
  bodyRef.current = pose;
  pointRef.current = pointPx;
  axisRef.current = axisM;

  useDesktopSocket("/markers", (value) => {
    const cloud = parseCloud(value);
    if (cloud) setMarkers(cloud);
  });
  useDesktopSocket("/v1/ingest", (value) => {
    const next = parseSceneMessage(value);
    if (next) setSamples(next);
  });

  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, select, button")) return;
      event.preventDefault();
      const next = scrollGlyphs(axisRef.current, FIN_M, pointRef.current, event.deltaX, event.deltaY, event.shiftKey, false, event.deltaMode);
      axisRef.current = next.axisM;
      pointRef.current = next.markerPx;
      setAxisM(next.axisM);
      setPointPx(next.markerPx);
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    const xr = navigator.xr;
    if (!xr) {
      setVrSupported(false);
      return;
    }
    let alive = true;
    void xr.isSessionSupported("immersive-vr").then((supported) => {
      if (alive) setVrSupported(supported);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const list = nameKey.length === 0 ? [] : nameKey.split("\n");
    setSelected((current) => {
      if (current && list.includes(current)) return current;
      const stored = storedBody();
      if (stored && list.includes(stored)) return stored;
      return null;
    });
  }, [nameKey]);

  function choose(name: string) {
    if (name.length === 0) return;
    setSelected(name);
    try {
      localStorage.setItem(BODY_KEY, name);
    } catch {
      return;
    }
  }

  async function enter() {
    const xr = navigator.xr;
    const canvas = canvasRef.current;
    if (!xr || !canvas || selected === null || pose === null) return;
    setEnterError(null);
    try {
      const session = await xr.requestSession("immersive-vr", { optionalFeatures: ["local-floor"] });
      startArenaSession(session, canvas, () => segmentsRef.current, () => bodyRef.current, () => {
        setEnterError("The VR session did not start.");
      }, () => pointRef.current);
    } catch {
      setEnterError("The VR session did not start.");
    }
  }

  const ready = vrSupported === true && selected !== null && pose !== null;

  return (
    <main className="arena">
      <h1>VR arena</h1>
      <label>
        Rigid body
        <select value={selected ?? ""} onChange={(event) => choose(event.target.value)}>
          {selected === null ? <option value=""></option> : null}
          {names.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className="layers">
        <label>
          <input type="checkbox" checked={showOrigin} onChange={(event) => setShowOrigin(event.target.checked)} />
          Origin
        </label>
        <label>
          <input type="checkbox" checked={showBodies} onChange={(event) => setShowBodies(event.target.checked)} />
          Rigid body markers
        </label>
        <label>
          <input type="checkbox" checked={showAxes} onChange={(event) => setShowAxes(event.target.checked)} />
          Orientation axes
        </label>
        <label>
          <input type="checkbox" checked={showMarkers} onChange={(event) => setShowMarkers(event.target.checked)} />
          Marker positions
        </label>
        <label>
          <input type="checkbox" checked={showSent} onChange={(event) => setShowSent(event.target.checked)} />
          Stream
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
            Markers
            <span>{Math.round(pointPx)} px</span>
          </span>
          <input
            type="range"
            min={MARKER_MIN_PX}
            max={MARKER_MAX_PX}
            step="any"
            value={pointPx}
            onChange={(event) => setPointPx(event.target.valueAsNumber)}
          />
        </label>
      </div>
      <div className="actions">
        <button type="button" onClick={() => void enter()} disabled={!ready}>
          Enter arena
        </button>
      </div>
      {names.length === 0 ? <p className="status">No rigid body yet.</p> : null}
      {selected && !pose ? <p className="status">Waiting for {selected}.</p> : null}
      {vrSupported === false ? <p className="status">This browser has no VR session.</p> : null}
      {enterError ? <p className="status">{enterError}</p> : null}
      <canvas ref={canvasRef} className="arena-canvas" width={16} height={16} />
    </main>
  );
}

function useDesktopSocket(path: string, onValue: (value: unknown) => void): void {
  const onValueRef = useRef(onValue);
  onValueRef.current = onValue;
  useEffect(() => {
    let alive = true;
    let socket: WebSocket | null = null;
    let retry = 0;
    const connect = () => {
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${location.host}${path}`);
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
        onValueRef.current(value);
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
  }, [path]);
}

function bodyNames(markers: readonly Marker[], samples: readonly SceneSample[]): readonly string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const name of rigidBodyNames(markers)) {
    seen.add(name);
    names.push(name);
  }
  for (const sample of samples) {
    if (!sample.stream.startsWith("vrpn/")) continue;
    const name = sample.stream.slice("vrpn/".length);
    if (name.length === 0 || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

function rememberNames(order: { current: string[] }, incoming: readonly string[]): readonly string[] {
  const present = new Set(incoming);
  const next: string[] = [];
  for (const name of order.current) {
    if (present.has(name)) next.push(name);
  }
  for (const name of incoming) {
    if (!next.includes(name)) next.push(name);
  }
  order.current = next;
  return next;
}

function poseFor(samples: readonly SceneSample[], name: string): XrPose | null {
  let pose: XrPose | null = null;
  for (const sample of samples) {
    if (sample.kind !== "pose" || sample.frame !== "mocap_world") continue;
    if (trackedName(sample) !== name) continue;
    pose = { position: sample.position, rotation: sample.rotation };
  }
  return pose;
}

function trackedName(sample: SceneSample): string | null {
  if (sample.kind !== "pose") return null;
  if (sample.stream.startsWith("vrpn/")) {
    const name = sample.stream.slice("vrpn/".length);
    return name.length > 0 ? name : null;
  }
  if (sample.source === "vrpn" && sample.stream.length > 0) return sample.stream;
  return null;
}

function storedBody(): string | null {
  try {
    const value = localStorage.getItem(BODY_KEY);
    return value && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<VrApp />);
