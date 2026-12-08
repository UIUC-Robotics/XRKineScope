#!/usr/bin/env python3
"""Reconstruct a rod from Motive rigid bodies and send the posture to XRKineScope.

Uses the online fit in BR2-vision-based-smoothing. Install that package into
this interpreter (Python 3.9–3.11), then from the repository root:

    python3 script/reconstruction.py

The ingest address is script/config.ini. A URL on the command line overrides it.
Turn Stream on in the page. The posture arrives as rod/arm.
"""

from __future__ import annotations

import asyncio
import base64
import configparser
import curses
import json
import os
import re
import socket
import sys
import time
import urllib.parse
from dataclasses import dataclass, replace
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation

CONFIG_PATH = Path(__file__).with_name("config.ini")
STREAM = "rod/arm"


def forget_message() -> dict:
    return {"version": 1, "stream": STREAM, "forget": True}
MAX_FRAME = 8_000_000


class MeasurementError(Exception):
    pass


@dataclass
class Body:
    name: str
    arclength_m: float
    include: bool
    flip: bool = False


@dataclass
class Spec:
    url: str
    length_m: float
    radius_m: float
    density: float
    youngs_modulus: float
    n_elements: int
    tangent: np.ndarray
    normal: np.ndarray
    max_iterations: int
    relative_tolerance: float
    position_weight: float
    director_weight: float
    max_outer_iterations: int
    bodies: list[Body]


@dataclass(frozen=True)
class Pose:
    position: np.ndarray
    quaternion: np.ndarray

    @staticmethod
    def parse(position, quaternion) -> Pose:
        point = np.asarray(position, dtype=float)
        quat = np.asarray(quaternion, dtype=float)
        norm = float(np.linalg.norm(quat))
        if point.shape != (3,) or quat.shape != (4,) or norm < 1e-8:
            raise ValueError("pose")
        if not np.isfinite(point).all() or not np.isfinite(quat).all():
            raise ValueError("pose")
        return Pose(point.copy(), quat / norm)


@dataclass(frozen=True)
class Frame:
    stations: np.ndarray
    positions: np.ndarray
    directors: np.ndarray
    rotation: np.ndarray
    origin: np.ndarray
    clamp_s: float
    clamp: str


@dataclass
class App:
    path: Path
    spec: Spec
    url_override: str | None = None
    selected: str = ""
    poses: dict[str, Pose] | None = None
    note: str = "starting"
    running: bool = True
    dirty: bool = True
    connected: bool = False
    client: object | None = None
    client_url: str = ""
    rod: object | None = None
    guess: object | None = None
    guess_sig: tuple | None = None
    generation: int = 0
    done_token: object | None = None
    cleared: bool = False
    reopen: bool = False


def ordered(bodies: list[Body]) -> list[Body]:
    return sorted(bodies, key=lambda body: (body.arclength_m, body.name))


def material_basis(tangent: np.ndarray, normal: np.ndarray) -> np.ndarray:
    tangent_axis = np.asarray(tangent, dtype=float)
    normal_axis = np.asarray(normal, dtype=float)
    if tangent_axis.shape != (3,) or normal_axis.shape != (3,):
        raise ValueError("tangent and normal must be vectors")
    tangent_norm = float(np.linalg.norm(tangent_axis))
    normal_norm = float(np.linalg.norm(normal_axis))
    if (
        tangent_norm < 1e-8
        or normal_norm < 1e-8
        or not np.isfinite(tangent_axis).all()
        or not np.isfinite(normal_axis).all()
    ):
        raise ValueError("tangent and normal must be nonzero vectors")
    tangent_axis = tangent_axis / tangent_norm
    normal_axis = normal_axis / normal_norm
    if abs(float(np.dot(tangent_axis, normal_axis))) > 1e-4:
        raise ValueError("tangent and normal must be perpendicular")
    # Drop any leftover parallel part so the frame is orthonormal.
    normal_axis = normal_axis - tangent_axis * float(np.dot(tangent_axis, normal_axis))
    normal_axis = normal_axis / np.linalg.norm(normal_axis)
    # d1 is the normal, d3 is the tangent, d2 completes a right-handed frame.
    binormal = np.cross(tangent_axis, normal_axis)
    return np.column_stack([normal_axis, binormal, tangent_axis])


def body_rotation(pose: Pose, basis: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    rotation = Rotation.from_quat(pose.quaternion).as_matrix() @ basis
    return rotation, pose.position.copy()


def measure_frame(spec: Spec, poses: dict[str, Pose]) -> Frame:
    """Express the included bodies in the clamp body frame.

    The clamp is the included body with the smallest arclength. Stations passed
    to the fit are meters from that body. The rod base stays on the clamp pose.
    """
    rows = [body for body in ordered(spec.bodies) if body.include]
    if not rows:
        raise MeasurementError("no body included")
    missing = [body.name for body in rows if body.name not in poses]
    if missing:
        raise MeasurementError("waiting for " + ", ".join(missing))
    shift = rows[0].arclength_m
    stations = np.array([body.arclength_m - shift for body in rows], dtype=float)
    if stations.size > 1 and np.any(np.diff(stations) <= 0):
        raise MeasurementError("included bodies need distinct arclengths")
    if float(stations[-1]) > spec.length_m + 1e-9:
        raise MeasurementError(
            f"{rows[-1].name} is {stations[-1]:.3f} m from the clamp, past length_m {spec.length_m:.3f}"
        )
    basis = material_basis(spec.tangent, spec.normal)
    # Half-turn about the tangent: the red fin points the other way and the frame stays right-handed.
    turned = basis @ np.diag([-1.0, -1.0, 1.0])
    clamp_rotation, origin = body_rotation(poses[rows[0].name], turned if rows[0].flip else basis)
    positions = []
    directors = []
    for body in rows:
        rotation, point = body_rotation(poses[body.name], turned if body.flip else basis)
        positions.append(clamp_rotation.T @ (point - origin))
        # PyElastica directors map lab coordinates into the material frame.
        directors.append(rotation.T @ clamp_rotation)
    return Frame(
        stations,
        np.column_stack(positions),
        np.stack(directors, axis=2),
        clamp_rotation,
        origin,
        float(shift),
        rows[0].name,
    )


def matrix_to_quat(matrix: np.ndarray) -> np.ndarray:
    left, _, right = np.linalg.svd(matrix)
    rotation = left @ right
    if np.linalg.det(rotation) < 0:
        left = left.copy()
        left[:, -1] *= -1
        rotation = left @ right
    return Rotation.from_matrix(rotation).as_quat()


def posture_message(result, frame: Frame) -> dict:
    """Map the rod mesh back to Motive. The quaternion carries material axes into the lab."""
    position = np.asarray(result.position, dtype=float)
    director = np.asarray(result.director, dtype=float)
    count = position.shape[1]
    positions = []
    quaternions = []
    for index in range(count):
        point = frame.rotation @ position[:, index] + frame.origin
        element = min(index, director.shape[2] - 1)
        positions.append([float(value) for value in point])
        quat = matrix_to_quat(frame.rotation @ director[:, :, element].T)
        quaternions.append([float(value) for value in quat])
    stations = np.asarray(getattr(result, "position_s", []), dtype=float) + frame.clamp_s
    if stations.shape != (count,) or np.any(np.diff(stations) <= 0):
        span = float(position[2, -1] - position[2, 0]) if count > 1 else spec_span(frame)
        stations = np.linspace(frame.clamp_s, frame.clamp_s + max(span, count * 1e-6), count)
    return {
        "version": 1,
        "source": "reconstruction",
        "stream": STREAM,
        "kind": "posture",
        "frame": "mocap_world",
        "data": {
            "s_m": [float(value) for value in stations],
            "positions_m": positions,
            "quaternions_xyzw": quaternions,
        },
    }


def spec_span(frame: Frame) -> float:
    if frame.stations.size:
        return float(frame.stations[-1])
    return 0.0


def shift_body(bodies: list[Body], name: str, step: int) -> None:
    rows = ordered(bodies)
    index = next((i for i, body in enumerate(rows) if body.name == name), None)
    if index is None:
        return
    other = index + step
    if other < 0 or other >= len(rows):
        return
    moving, neighbor = rows[index], rows[other]
    moving.arclength_m, neighbor.arclength_m = neighbor.arclength_m, moving.arclength_m
    if moving.arclength_m == neighbor.arclength_m:
        moving.arclength_m = neighbor.arclength_m + step * 1e-3


def _vector(parser: configparser.ConfigParser, section: str, key: str) -> np.ndarray:
    parts = parser.get(section, key).replace(",", " ").split()
    if len(parts) != 3:
        raise ValueError(f"{section}.{key} must be three numbers")
    try:
        value = np.array([float(part) for part in parts], dtype=float)
    except ValueError as error:
        raise ValueError(f"{section}.{key} must be three numbers") from error
    if not np.isfinite(value).all() or float(np.linalg.norm(value)) < 1e-8:
        raise ValueError(f"{section}.{key} must be a nonzero vector")
    return value


def _number(parser: configparser.ConfigParser, section: str, key: str) -> float:
    try:
        value = float(parser.get(section, key))
    except (configparser.Error, ValueError) as error:
        raise ValueError(f"{section}.{key} must be a number") from error
    if not np.isfinite(value):
        raise ValueError(f"{section}.{key} must be finite")
    return value


def _body(name: str, value: str) -> Body:
    parts = [part.strip() for part in value.split(",")]
    if len(parts) not in (1, 2, 3):
        raise ValueError(f"{name} must be arclength, yes|no, flip")
    try:
        arclength = float(parts[0])
    except ValueError as error:
        raise ValueError(f"{name} arclength must be a number") from error
    if not np.isfinite(arclength) or arclength < 0:
        raise ValueError(f"{name} arclength must be >= 0")
    if len(parts) == 1:
        return Body(name, arclength, True, False)
    flag = parts[1].lower()
    if flag not in {"yes", "no", "true", "false", "1", "0", "on", "off"}:
        raise ValueError(f"{name} include must be yes or no")
    flip = False
    if len(parts) == 3:
        normal = parts[2].lower()
        if normal not in {"flip", "no"}:
            raise ValueError(f"{name} normal must be flip or no")
        flip = normal == "flip"
    return Body(name, arclength, flag in {"yes", "true", "1", "on"}, flip)


def load_config(path: Path) -> Spec:
    parser = configparser.ConfigParser(interpolation=None)
    parser.optionxform = str
    if not parser.read(path):
        raise ValueError(f"cannot read {path}")
    for section in ("ingest", "rod", "smoothing", "bodies"):
        if not parser.has_section(section):
            raise ValueError(f"config is missing [{section}]")
    bodies = [_body(name, value) for name, value in parser.items("bodies")]
    if not bodies:
        raise ValueError("config has no bodies")
    tangent = _vector(parser, "rod", "tangent")
    normal = _vector(parser, "rod", "normal")
    material_basis(tangent, normal)
    length = _number(parser, "rod", "length_m")
    radius = _number(parser, "rod", "radius_m")
    density = _number(parser, "rod", "density")
    youngs = _number(parser, "rod", "youngs_modulus")
    if min(length, radius, density, youngs) <= 0:
        raise ValueError("rod length, radius, density, and youngs_modulus must be positive")
    try:
        elements = int(parser.get("rod", "n_elements"))
    except (configparser.Error, ValueError) as error:
        raise ValueError("rod.n_elements must be an integer") from error
    if elements < 2:
        raise ValueError("rod.n_elements must be at least 2")
    iterations = int(_number(parser, "smoothing", "max_iterations"))
    outer = int(_number(parser, "smoothing", "max_outer_iterations"))
    if iterations < 1 or outer < 0:
        raise ValueError("smoothing iteration counts are out of range")
    tolerance = _number(parser, "smoothing", "relative_tolerance")
    position_weight = _number(parser, "smoothing", "position_weight")
    director_weight = _number(parser, "smoothing", "director_weight")
    if min(tolerance, position_weight, director_weight) <= 0:
        raise ValueError("smoothing weights and tolerance must be positive")
    return Spec(
        parser.get("ingest", "url").strip(),
        length,
        radius,
        density,
        youngs,
        elements,
        tangent,
        normal,
        iterations,
        tolerance,
        position_weight,
        director_weight,
        outer,
        bodies,
    )


def save_bodies(path: Path, bodies: list[Body]) -> None:
    text = path.read_text()
    for body in bodies:
        pattern = re.compile(rf"^([ \t]*{re.escape(body.name)}[ \t]*=[ \t]*).*$", re.M)
        value = f"{body.arclength_m:.6f}, {'yes' if body.include else 'no'}{', flip' if body.flip else ''}"
        text, count = pattern.subn(rf"\g<1>{value}", text, count=1)
        if count != 1:
            raise ValueError(f"config is missing {body.name}")
    path.write_text(text)


def make_rod(spec: Spec):
    try:
        from elastica.rod.cosserat_rod import CosseratRod
        import br2_vision.smoothing  # noqa: F401
    except ImportError as error:
        raise RuntimeError(
            "Install BR2-vision-based-smoothing into this Python (3.9–3.11), then run the script with that interpreter."
        ) from error
    return CosseratRod.straight_rod(
        spec.n_elements,
        np.zeros(3),
        np.array([0.0, 0.0, 1.0]),
        np.array([1.0, 0.0, 0.0]),
        spec.length_m,
        spec.radius_m,
        spec.density,
        youngs_modulus=spec.youngs_modulus,
    )


def solve(rod, frame: Frame, guess, spec: Spec):
    from br2_vision.smoothing import Observations, SmoothingOptions, reconstruct

    options = SmoothingOptions(
        max_iterations=spec.max_iterations,
        relative_tolerance=spec.relative_tolerance,
        position_weight=spec.position_weight,
        director_weight=spec.director_weight,
        max_outer_iterations=spec.max_outer_iterations,
    )
    observations = Observations(frame.stations, frame.positions, frame.stations, frame.directors)
    return reconstruct(rod, observations, options=options, initial_guess=guess)


def parse_scene(text: str) -> dict[str, Pose] | None:
    try:
        value = json.loads(text)
    except json.JSONDecodeError:
        return None
    if not isinstance(value, dict) or value.get("kind") != "scene":
        return None
    poses: dict[str, Pose] = {}
    samples = value.get("samples")
    if not isinstance(samples, list):
        return None
    for sample in samples:
        if not isinstance(sample, dict) or sample.get("kind") != "pose" or sample.get("frame") != "mocap_world":
            continue
        stream = sample.get("stream")
        data = sample.get("data")
        if not isinstance(stream, str) or not stream.startswith("vrpn/") or not isinstance(data, dict):
            continue
        try:
            poses[stream[5:]] = Pose.parse(data.get("position_m"), data.get("quaternion_xyzw"))
        except (TypeError, ValueError):
            continue
    return poses


def encode_frame(opcode: int, payload: bytes, mask: bytes) -> bytes:
    header = bytearray([0x80 | opcode])
    length = len(payload)
    if length < 126:
        header.append(0x80 | length)
    elif length < 65536:
        header.append(0x80 | 126)
        header += length.to_bytes(2, "big")
    else:
        header.append(0x80 | 127)
        header += length.to_bytes(8, "big")
    header += mask
    masked = bytes(byte ^ mask[index % 4] for index, byte in enumerate(payload))
    return bytes(header) + masked


def take_frames(buf: bytes) -> tuple[list[tuple[int, bytes, bool]], bytes]:
    frames = []
    index = 0
    size = len(buf)
    while size - index >= 2:
        first, second = buf[index], buf[index + 1]
        length = second & 0x7F
        cursor = index + 2
        if length == 126:
            if size - cursor < 2:
                break
            length = int.from_bytes(buf[cursor : cursor + 2], "big")
            cursor += 2
        elif length == 127:
            if size - cursor < 8:
                break
            length = int.from_bytes(buf[cursor : cursor + 8], "big")
            cursor += 8
        if length > MAX_FRAME:
            raise RuntimeError("websocket frame is too large")
        mask = b""
        if second & 0x80:
            if size - cursor < 4:
                break
            mask = buf[cursor : cursor + 4]
            cursor += 4
        if size - cursor < length:
            break
        payload = buf[cursor : cursor + length]
        if mask:
            payload = bytes(byte ^ mask[i % 4] for i, byte in enumerate(payload))
        frames.append((first & 0x0F, payload, bool(first & 0x80)))
        index = cursor + length
    return frames, buf[index:]


def split_url(url: str) -> tuple[str, int, str]:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "ws" or not parsed.hostname:
        raise ValueError("ingest url must look like ws://127.0.0.1:8733/v1/ingest")
    path = parsed.path or "/"
    if parsed.query:
        path += "?" + parsed.query
    return parsed.hostname, parsed.port or 80, path


class Client:
    def __init__(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
        self.reader = reader
        self.writer = writer
        self.buffer = b""
        self.queue: list[tuple[int, bytes, bool]] = []
        self.lock = asyncio.Lock()
        self.closed = False

    async def send(self, text: str) -> None:
        await self._write(encode_frame(0x1, text.encode(), os.urandom(4)))

    async def _write(self, data: bytes) -> None:
        async with self.lock:
            if self.closed:
                raise ConnectionError("closed")
            self.writer.write(data)
            await self.writer.drain()

    def close(self) -> None:
        if self.closed:
            return
        self.closed = True
        # abort unblocks a read or drain stuck on a dead peer. close() alone can leave them waiting.
        transport = self.writer.transport
        if transport is not None:
            transport.abort()
        else:
            self.writer.close()

    async def recv(self) -> str | None:
        parts: list[bytes] = []
        while not self.closed:
            frame = await self._frame()
            if frame is None:
                return None
            opcode, payload, fin = frame
            if opcode == 0x9:
                await self._write(encode_frame(0xA, payload, os.urandom(4)))
                continue
            if opcode == 0x8:
                return None
            if opcode not in (0x0, 0x1):
                continue
            parts = [payload] if opcode == 0x1 else [*parts, payload]
            if fin:
                return b"".join(parts).decode()
        return None

    async def _frame(self):
        while not self.queue and not self.closed:
            frames, self.buffer = take_frames(self.buffer)
            if frames:
                self.queue.extend(frames)
                break
            chunk = await self.reader.read(65536)
            if not chunk:
                return None
            self.buffer += chunk
        if not self.queue:
            return None
        return self.queue.pop(0)


async def open_ws(url: str) -> Client:
    host, port, path = split_url(url)
    reader, writer = await asyncio.wait_for(asyncio.open_connection(host, port), 5)
    sock = writer.get_extra_info("socket")
    if sock is not None:
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    key = base64.b64encode(os.urandom(16)).decode()
    writer.write(
        (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        ).encode()
    )
    await writer.drain()
    head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 5)
    if b" 101 " not in head.split(b"\r\n", 1)[0]:
        writer.close()
        raise RuntimeError(head.split(b"\r\n", 1)[0].decode(errors="replace"))
    return Client(reader, writer)


def snapshot_token(app: App):
    if app.poses is None:
        return None
    names = {body.name for body in app.spec.bodies}
    pose_part = tuple(
        (
            name,
            tuple(np.round(pose.position, 5)),
            tuple(np.round(pose.quaternion, 5)),
        )
        for name, pose in sorted(app.poses.items())
        if name in names
    )
    body_part = tuple(
        (body.name, round(body.arclength_m, 6), body.include, body.flip) for body in app.spec.bodies
    )
    return (app.generation, body_part, pose_part, app.connected)


def set_note(app: App, text: str) -> None:
    if app.note == text:
        return
    app.note = text
    app.dirty = True


def pose_label(app: App, body: Body, rows: list[Body]) -> str:
    if not body.include:
        return "off"
    if app.poses is None or body.name not in app.poses:
        return "waiting"
    included = [item for item in rows if item.include]
    if included and included[0].name == body.name:
        return "clamp"
    return "in"


def draw(stdscr, app: App) -> None:
    stdscr.erase()
    height, width = stdscr.getmaxyx()
    rows = ordered(app.spec.bodies)
    link = "connected" if app.connected else "connecting"
    lines = [
        f"reconstruction  {link}  {app.spec.url}",
        app.note,
        "",
        "     use f body          s (m)   pose",
    ]
    for index, body in enumerate(rows):
        mark = ">" if body.name == app.selected else " "
        used = "x" if body.include else " "
        fin = "f" if body.flip else " "
        lines.append(
            f"{mark} {index + 1:2} [{used}] {fin} {body.name:<12} {body.arclength_m:7.3f}  {pose_label(app, body, rows)}"
        )
    known = {body.name for body in rows}
    extras = [name for name in sorted(app.poses or {}) if name not in known]
    lines.append("")
    if extras:
        lines.append("also live: " + ", ".join(extras))
    lines.append("up/down select   J/K move   space include   f flip normal   w save   r reload   q quit")
    for index, line in enumerate(lines):
        if index >= height - 1 or width < 2:
            break
        try:
            stdscr.addnstr(index, 0, line, width - 1)
        except curses.error:
            break
    stdscr.refresh()


def on_key(app: App, key: int) -> None:
    rows = ordered(app.spec.bodies)
    names = [body.name for body in rows]
    if names and app.selected not in names:
        app.selected = names[0]
    index = names.index(app.selected) if app.selected in names else 0
    if key in (curses.KEY_UP, ord("k")) and index > 0:
        app.selected = names[index - 1]
    elif key in (curses.KEY_DOWN, ord("j")) and index + 1 < len(names):
        app.selected = names[index + 1]
    elif key == ord("J"):
        shift_body(app.spec.bodies, app.selected, 1)
    elif key == ord("K"):
        shift_body(app.spec.bodies, app.selected, -1)
    elif key == ord(" "):
        for body in app.spec.bodies:
            if body.name == app.selected:
                body.include = not body.include
    elif key == ord("f"):
        for body in app.spec.bodies:
            if body.name == app.selected:
                body.flip = not body.flip
    elif key == ord("w"):
        try:
            save_bodies(app.path, app.spec.bodies)
            set_note(app, f"saved {app.path.name}")
        except Exception as error:
            set_note(app, str(error))
    elif key == ord("r"):
        reload_config(app)
    elif key == ord("q"):
        app.running = False
    app.dirty = True


def reload_config(app: App) -> None:
    try:
        spec = load_config(app.path)
        if app.url_override:
            spec.url = app.url_override
        rod = make_rod(spec)
    except Exception as error:
        set_note(app, str(error).splitlines()[0][:200])
        return
    app.spec = spec
    app.rod = rod
    app.guess = None
    app.guess_sig = None
    app.generation += 1
    app.done_token = None
    names = {body.name for body in spec.bodies}
    if app.selected not in names:
        app.selected = ordered(spec.bodies)[0].name
    set_note(app, "reloaded")
    # Drop the link so the picture loses the previous rod and the next fit opens a fresh socket.
    app.reopen = True
    if app.client is not None:
        app.client.close()


def apply_override(app: App, spec: Spec) -> None:
    if app.url_override:
        spec.url = app.url_override


async def session(app: App) -> None:
    while app.running:
        client = None
        try:
            url = app.spec.url
            client = await open_ws(url)
            app.client = client
            app.client_url = url
            app.connected = True
            app.dirty = True
            await client.send(json.dumps({"role": "desktop"}))
            while app.running and not client.closed:
                text = await client.recv()
                if text is None:
                    break
                poses = parse_scene(text)
                if poses is None:
                    continue
                app.poses = poses
                app.dirty = True
        except asyncio.CancelledError:
            raise
        except Exception as error:
            if client is None or not client.closed:
                set_note(app, str(error).splitlines()[0][:200])
        finally:
            app.connected = False
            app.dirty = True
            if client is not None:
                client.close()
            if app.client is client:
                app.client = None
        if app.running and not app.reopen:
            await asyncio.sleep(1)
        app.reopen = False


async def fit_loop(app: App) -> None:
    while app.running:
        token = snapshot_token(app)
        if token is None or token == app.done_token or app.rod is None:
            await asyncio.sleep(0.05)
            continue
        generation, body_part, _poses, _connected = token
        spec = replace(
            app.spec,
            bodies=[Body(body.name, body.arclength_m, body.include, body.flip) for body in app.spec.bodies],
        )
        poses = {name: Pose(pose.position.copy(), pose.quaternion.copy()) for name, pose in app.poses.items()}
        guess = app.guess if app.guess_sig == body_part else None
        rod = app.rod
        try:
            frame = measure_frame(spec, poses)
        except MeasurementError as error:
            if generation != app.generation:
                continue
            set_note(app, str(error))
            await clear_rod(app)
            if generation == app.generation:
                app.done_token = token
            continue
        started = time.perf_counter()
        try:
            result = await asyncio.to_thread(solve, rod, frame, guess, spec)
        except Exception as error:
            if generation != app.generation:
                continue
            app.guess = None
            app.guess_sig = None
            set_note(app, str(error).splitlines()[0][:200])
            await clear_rod(app)
            if generation == app.generation:
                app.done_token = token
            continue
        if not app.running or generation != app.generation:
            continue
        app.guess = result
        app.guess_sig = body_part
        elapsed = (time.perf_counter() - started) * 1000
        cost = float(result.cost_history[-1])
        set_note(app, f"fit {elapsed:.0f} ms  {result.stop_reason}  cost {cost:.3g}")
        client = app.client
        if client is None or client.closed:
            if generation == app.generation:
                app.done_token = token
            continue
        try:
            await client.send(json.dumps(posture_message(result, frame)))
        except Exception as error:
            if generation == app.generation:
                set_note(app, str(error).splitlines()[0][:200])
        else:
            if generation == app.generation:
                app.cleared = False
        if generation == app.generation:
            app.done_token = token


async def clear_rod(app: App) -> None:
    if app.cleared:
        return
    client = app.client
    if client is None or client.closed:
        return
    try:
        await client.send(json.dumps(forget_message()))
    except Exception as error:
        set_note(app, str(error).splitlines()[0][:200])
        return
    app.cleared = True


async def keys(stdscr, app: App) -> None:
    while app.running:
        key = stdscr.getch()
        while key != -1:
            on_key(app, key)
            key = stdscr.getch()
        if app.dirty:
            draw(stdscr, app)
            app.dirty = False
        await asyncio.sleep(0.03)


async def run(stdscr, app: App) -> None:
    stdscr.nodelay(True)
    stdscr.keypad(True)
    try:
        curses.curs_set(0)
    except curses.error:
        pass
    tasks = [
        asyncio.create_task(session(app)),
        asyncio.create_task(fit_loop(app)),
        asyncio.create_task(keys(stdscr, app)),
    ]
    draw(stdscr, app)
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        app.running = False
        client = app.client
        if client is not None and not client.closed:
            try:
                await asyncio.wait_for(client.send(json.dumps(forget_message())), 0.4)
            except Exception:
                pass
            client.close()
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


def main() -> int:
    path = CONFIG_PATH
    if not path.exists():
        raise SystemExit(f"missing {path}")
    try:
        spec = load_config(path)
    except Exception as error:
        print(error)
        return 1
    override = sys.argv[1] if len(sys.argv) > 1 else None
    app = App(path, spec, override, ordered(spec.bodies)[0].name)
    apply_override(app, spec)
    if not sys.stdin.isatty():
        print("Run this in a terminal.")
        return 1
    try:
        app.rod = make_rod(spec)
    except Exception as error:
        app.note = str(error).splitlines()[0][:200]
    stdscr = curses.initscr()
    curses.noecho()
    curses.cbreak()
    try:
        asyncio.run(run(stdscr, app))
    finally:
        curses.nocbreak()
        stdscr.keypad(False)
        curses.echo()
        curses.endwin()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
