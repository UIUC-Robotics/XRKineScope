import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

import numpy as np
from scipy.spatial.transform import Rotation

import reconstruction as rec


def spec_with(bodies):
    base = rec.load_config(Path(__file__).with_name("config.ini"))
    base.bodies = bodies
    return base


def pose(position, rotation):
    return rec.Pose(np.asarray(position, dtype=float), np.asarray(rotation.as_quat(), dtype=float))


class ConfigTest(unittest.TestCase):
    def test_forget_names_the_rod_stream(self):
        self.assertEqual(rec.forget_message(), {"version": 1, "stream": "rod/arm", "forget": True})


    def test_repo_config_lists_the_arm_bodies(self):
        spec = rec.load_config(Path(__file__).with_name("config.ini"))
        self.assertEqual(
            [body.name for body in spec.bodies],
            ["arm_base", "arm_L1", "arm_L2", "arm_L3", "arm_L4", "arm_tip"],
        )
        np.testing.assert_allclose(
            [body.arclength_m for body in spec.bodies],
            [0.0, 0.06121, 0.12810, 0.18235, 0.26203, 0.27],
        )
        self.assertAlmostEqual(spec.length_m, 0.27)
        self.assertEqual([body.name for body in spec.bodies if body.include], ["arm_base", "arm_L2", "arm_tip"])
        np.testing.assert_allclose(spec.tangent, [0, 0, -1])
        np.testing.assert_allclose(spec.normal, [1, 0, 0])

    def test_menu_moves_and_toggles_without_writing(self):
        spec = rec.load_config(Path(__file__).with_name("config.ini"))
        app = rec.App(Path(__file__).with_name("config.ini"), spec, selected="arm_L2")
        rec.on_key(app, ord("J"))
        self.assertEqual(
            [body.name for body in rec.ordered(spec.bodies)],
            ["arm_base", "arm_L1", "arm_L3", "arm_L2", "arm_L4", "arm_tip"],
        )
        rec.on_key(app, ord(" "))
        self.assertFalse(next(body.include for body in spec.bodies if body.name == "arm_L2"))
        self.assertTrue(next(body.include for body in spec.bodies if body.name == "arm_base"))
        rec.on_key(app, ord("f"))
        self.assertTrue(next(body.flip for body in spec.bodies if body.name == "arm_L2"))
        self.assertFalse(next(body.flip for body in spec.bodies if body.name == "arm_base"))

    def test_move_exchanges_arclength_and_save_roundtrip(self):
        spec = rec.load_config(Path(__file__).with_name("config.ini"))
        rec.shift_body(spec.bodies, "arm_L2", 1)
        ordered = rec.ordered(spec.bodies)
        self.assertEqual(
            [body.name for body in ordered],
            ["arm_base", "arm_L1", "arm_L3", "arm_L2", "arm_L4", "arm_tip"],
        )
        np.testing.assert_allclose(
            [body.arclength_m for body in ordered],
            [0.0, 0.06121, 0.12810, 0.18235, 0.26203, 0.27],
        )
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "config.ini"
            path.write_text(Path(__file__).with_name("config.ini").read_text())
            rec.save_bodies(path, spec.bodies)
            loaded = rec.load_config(path)
            self.assertEqual(
                [(body.name, body.arclength_m) for body in rec.ordered(loaded.bodies)],
                [(body.name, body.arclength_m) for body in ordered],
            )
            self.assertIn("length_m = 0.27", path.read_text())
            next(body for body in spec.bodies if body.name == "arm_L2").flip = True
            rec.save_bodies(path, spec.bodies)
            self.assertTrue(next(body.flip for body in rec.load_config(path).bodies if body.name == "arm_L2"))
            self.assertFalse(next(body.flip for body in rec.load_config(path).bodies if body.name == "arm_base"))

    def test_reload_applies_the_file_and_drops_the_link(self):
        class Link:
            def __init__(self):
                self.closed = False

            def close(self):
                self.closed = True

        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "config.ini"
            path.write_text(Path(__file__).with_name("config.ini").read_text())
            spec = rec.load_config(path)
            app = rec.App(path, spec, selected="arm_L2", client=Link(), guess=object(), guess_sig=("old",))
            text = path.read_text().replace("arm_L2 = 0.128100, yes", "arm_L2 = 0.140000, no")
            path.write_text(text.replace("youngs_modulus = 1e5", "youngs_modulus = 2e5"))
            rec.reload_config(app)
            body = next(item for item in app.spec.bodies if item.name == "arm_L2")
            self.assertEqual(app.note, "reloaded")
            self.assertIsNone(app.guess)
            self.assertIsNone(app.guess_sig)
            self.assertEqual(app.generation, 1)
            self.assertTrue(app.reopen)
            self.assertTrue(app.client.closed)
            self.assertFalse(body.include)
            self.assertAlmostEqual(body.arclength_m, 0.14)
            self.assertAlmostEqual(app.spec.youngs_modulus, 2e5)
            self.assertEqual(app.rod.n_elems, 32)


class MeasureTest(unittest.TestCase):
    def test_tip_along_the_clamp_axis_lands_on_the_rod(self):
        turn = Rotation.from_euler("z", 90, degrees=True)
        origin = np.array([1.0, 2.0, 3.0])
        clamp = pose(origin, turn)
        tip = pose(origin + turn.apply([0.0, 0.0, 0.3]), turn * Rotation.from_euler("x", 90, degrees=True))
        spec = spec_with([
            rec.Body("arm_base", 0.0, True),
            rec.Body("arm_L2", 0.15, False),
            rec.Body("arm_tip", 0.3, True),
        ])
        spec.length_m = 0.3
        spec.tangent = np.array([0.0, 0.0, 1.0])
        spec.normal = np.array([1.0, 0.0, 0.0])
        frame = rec.measure_frame(spec, {"arm_base": clamp, "arm_tip": tip})
        self.assertEqual(frame.clamp, "arm_base")
        np.testing.assert_allclose(frame.positions[:, 0], 0, atol=1e-8)
        np.testing.assert_allclose(frame.positions[:, 1], [0, 0, 0.3], atol=1e-8)
        np.testing.assert_allclose(frame.directors[:, :, 0], np.eye(3), atol=1e-8)
        np.testing.assert_allclose(
            frame.directors[:, :, 1],
            Rotation.from_euler("x", -90, degrees=True).as_matrix(),
            atol=1e-8,
        )
        director = np.repeat(np.eye(3)[:, :, None], 2, axis=2)
        director[:, :, 1] = frame.directors[:, :, 1]
        result = SimpleNamespace(
            position=np.column_stack([[0.0, 0.0, 0.0], [0.0, 0.0, 0.15], [0.0, 0.0, 0.3]]),
            director=director,
            position_s=np.array([0.0, 0.15, 0.3]),
        )
        message = rec.posture_message(result, frame)
        data = message["data"]
        self.assertEqual(message["stream"], "rod/arm")
        self.assertEqual(message["kind"], "posture")
        np.testing.assert_allclose(data["positions_m"][0], origin, atol=1e-8)
        np.testing.assert_allclose(data["positions_m"][2], tip.position, atol=1e-8)
        self.assertGreater(abs(np.dot(data["quaternions_xyzw"][0], clamp.quaternion)), 1 - 1e-6)
        self.assertGreater(abs(np.dot(data["quaternions_xyzw"][2], tip.quaternion)), 1 - 1e-6)
        self.assertEqual(data["s_m"], [0.0, 0.15, 0.3])

    def test_missing_and_overlong_bodies(self):
        spec = spec_with([rec.Body("arm_base", 0.0, True), rec.Body("arm_tip", 0.5, True)])
        identity = pose([0, 0, 0], Rotation.identity())
        with self.assertRaises(rec.MeasurementError):
            rec.measure_frame(spec, {"arm_base": identity})
        with self.assertRaises(rec.MeasurementError):
            rec.measure_frame(spec, {"arm_base": identity, "arm_tip": identity})

    def test_body_line_can_flip_the_normal(self):
        kept = rec._body("arm_L2", "0.128100, yes")
        self.assertFalse(kept.flip)
        self.assertTrue(rec._body("arm_L2", "0.128100, yes, flip").flip)
        straight = rec._body("arm_L2", "0.128100, no, no")
        self.assertFalse(straight.include)
        self.assertFalse(straight.flip)
        with self.assertRaises(ValueError):
            rec._body("arm_L2", "0.128100, yes, backwards")

    def test_flip_turns_the_normal_about_the_tangent(self):
        spec = spec_with([
            rec.Body("arm_base", 0.0, True),
            rec.Body("arm_tip", 0.2, True, True),
        ])
        spec.length_m = 0.3
        spec.tangent = np.array([0.0, 0.0, 1.0])
        spec.normal = np.array([1.0, 0.0, 0.0])
        frame = rec.measure_frame(spec, {
            "arm_base": pose([0, 0, 0], Rotation.identity()),
            "arm_tip": pose([0, 0, 0.2], Rotation.identity()),
        })
        np.testing.assert_allclose(frame.positions[:, 1], [0, 0, 0.2], atol=1e-8)
        np.testing.assert_allclose(frame.directors[:, :, 0], np.eye(3), atol=1e-8)
        np.testing.assert_allclose(frame.directors[:, :, 1], np.diag([-1.0, -1.0, 1.0]), atol=1e-8)

    def test_vector_normal_sets_the_red_fin(self):
        spec = spec_with([rec.Body("arm_base", 0.0, True)])
        spec.tangent = np.array([0.0, 0.0, 2.0])
        spec.normal = np.array([1.0, 1.0, 0.0])
        frame = rec.measure_frame(spec, {"arm_base": pose([0, 0, 0], Rotation.identity())})
        side = np.sqrt(0.5)
        np.testing.assert_allclose(frame.rotation[:, 0], [side, side, 0], atol=1e-8)
        np.testing.assert_allclose(frame.rotation[:, 1], [-side, side, 0], atol=1e-8)
        np.testing.assert_allclose(frame.rotation[:, 2], [0, 0, 1], atol=1e-8)
        with self.assertRaises(ValueError):
            rec.material_basis(np.array([0.0, 0.0, 1.0]), np.array([0.0, 0.0, 1.0]))


class SocketTest(unittest.TestCase):
    def test_masked_frame_roundtrip(self):
        payload = b"x" * 200
        encoded = rec.encode_frame(0x1, payload, b"\x01\x02\x03\x04")
        frames, rest = rec.take_frames(encoded[:10])
        self.assertEqual(frames, [])
        self.assertEqual(rest, encoded[:10])
        frames, rest = rec.take_frames(encoded)
        self.assertEqual(rest, b"")
        self.assertEqual(frames, [(0x1, payload, True)])

    def test_scene_and_client_text(self):
        async def run():
            received = []

            async def handler(reader, writer):
                await reader.readuntil(b"\r\n\r\n")
                writer.write(b"HTTP/1.1 101 Switching Protocols\r\n\r\n")
                scene = json.dumps({
                    "kind": "scene",
                    "samples": [{
                        "version": 1,
                        "source": "vrpn",
                        "stream": "vrpn/arm_L2",
                        "kind": "pose",
                        "frame": "mocap_world",
                        "data": {"position_m": [1, 2, 3], "quaternion_xyzw": [0, 0, 0, 1]},
                    }],
                }).encode()
                writer.write(bytes([0x81, 126]) + len(scene).to_bytes(2, "big") + scene)
                await writer.drain()
                buffer = b""
                while not received:
                    frames, buffer = rec.take_frames(buffer)
                    if frames:
                        received.append(frames[0][1])
                        break
                    chunk = await reader.read(4096)
                    if not chunk:
                        break
                    buffer += chunk
                writer.close()

            server = await asyncio.start_server(handler, "127.0.0.1", 0)
            port = server.sockets[0].getsockname()[1]
            client = await rec.open_ws(f"ws://127.0.0.1:{port}/v1/ingest")
            text = await client.recv()
            await client.send('{"role":"desktop"}')
            for _ in range(20):
                if received:
                    break
                await asyncio.sleep(0.01)
            client.close()
            server.close()
            await server.wait_closed()
            poses = rec.parse_scene(text)
            self.assertEqual(list(poses), ["arm_L2"])
            np.testing.assert_allclose(poses["arm_L2"].position, [1, 2, 3])
            self.assertIn(b"desktop", received[0])

        asyncio.run(run())

    def test_close_unblocks_a_waiting_read(self):
        async def run():
            async def handler(reader, writer):
                await reader.readuntil(b"\r\n\r\n")
                writer.write(b"HTTP/1.1 101 Switching Protocols\r\n\r\n")
                await writer.drain()
                try:
                    await reader.read()
                finally:
                    writer.close()

            server = await asyncio.start_server(handler, "127.0.0.1", 0)
            port = server.sockets[0].getsockname()[1]
            client = await rec.open_ws(f"ws://127.0.0.1:{port}/v1/ingest")
            waiting = asyncio.create_task(client.recv())
            await asyncio.sleep(0.05)
            client.close()
            try:
                await asyncio.wait_for(waiting, 1)
            except asyncio.TimeoutError:
                self.fail("close left the read blocked")
            except Exception:
                pass
            self.assertTrue(waiting.done())
            server.close()
            await server.wait_closed()

        asyncio.run(run())


if __name__ == "__main__":
    unittest.main()
