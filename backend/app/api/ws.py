"""WebSocket simulation streams.

Two endpoints:
  /ws/sim  - one experiment, binary frames + JSON stats
  /ws/lab  - two nearly identical experiments, divergence measured each tick
"""

from __future__ import annotations

import asyncio
import json
import math
import time
import uuid
from dataclasses import dataclass, field

import numpy as np
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..simulation import EXPERIMENTS, create
from ..simulation.base import ConfigError, Experiment, encode_frame

router = APIRouter()

SESSIONS: dict[str, "SimSession"] = {}
LAB_SESSIONS: dict[str, "LabSession"] = {}

MAX_FRAME_FPS = 60.0
DEFAULT_EPSILON = {
    "life": 1.0,
    "brians_brain": 1.0,
    "langtons_ant": 1.0,
    "eca": 1.0,
    "reaction_diffusion": 0.002,
    "boids": 0.0004,
    "lorenz": 1e-6,
}
DIVERGENCE_SCALE = {
    "life": 1.0, "brians_brain": 1.0, "langtons_ant": 1.0, "eca": 1.0,
    "reaction_diffusion": 0.25, "boids": 0.25, "lorenz": 20.0,
}


class Channel:
    """Serialises websocket sends from the reader and writer coroutines."""

    def __init__(self, ws: WebSocket):
        self.ws = ws
        self.lock = asyncio.Lock()
        self.closed = False

    async def json(self, payload: dict) -> None:
        if self.closed:
            return
        async with self.lock:
            try:
                await self.ws.send_json(payload)
            except Exception:
                self.closed = True

    async def bytes(self, payload: bytes) -> None:
        if self.closed:
            return
        async with self.lock:
            try:
                await self.ws.send_bytes(payload)
            except Exception:
                self.closed = True


@dataclass
class SimSession:
    id: str
    exp: Experiment
    running: bool
    speed: float
    session_kind: str = "sim"
    frames: int = 0
    fps: float = 0.0
    last_tick: float = field(default_factory=time.perf_counter)
    last_send: float = 0.0
    last_stats: float = 0.0
    acc: float = 0.0
    dirty: bool = True
    created_at: float = field(default_factory=time.time)
    source: dict | None = None

    def clamp_speed(self, value: float) -> float:
        spec = getattr(self.exp, "SPEED", {}) or {}
        lo = float(spec.get("min", 1) or 1)
        hi = float(spec.get("max", 120) or 120)
        try:
            v = float(value)
        except (TypeError, ValueError):
            return self.speed
        return max(lo, min(hi, v))


@dataclass
class LabSession:
    id: str
    experiment: str
    left: Experiment
    right: Experiment
    epsilon: float
    running: bool
    speed: float
    initial_divergence: float
    frames: int = 0
    fps: float = 0.0
    last_tick: float = field(default_factory=time.perf_counter)
    last_send: float = 0.0
    last_stats: float = 0.0
    acc: float = 0.0
    dirty: bool = True
    created_at: float = field(default_factory=time.time)


# -- helpers ----------------------------------------------------------------

def _meta_payload(exp: Experiment, session_id: str, running: bool, speed: float,
                  reset: bool = False, source: dict | None = None) -> dict:
    return {
        "type": "meta",
        "session_id": session_id,
        "experiment": exp.ID,
        "name": exp.NAME,
        "generation": exp.generation,
        "config": exp.config,
        "render": exp.render_spec(),
        "stats": exp.stats(),
        "metrics": exp.metrics(),
        "describe": exp.describe(),
        "running": running,
        "speed": speed,
        "reset": reset,
        "source": source,
    }


def _stats_payload(st: SimSession) -> dict:
    return {
        "type": "stats",
        "running": st.running,
        "speed": st.speed,
        "generation": st.exp.generation,
        "stats": st.exp.stats(),
        "metrics": st.exp.metrics(),
        "fps": round(st.fps, 1),
        "step_ms": round(st.exp.last_step_ms, 3),
    }


async def _send_frame(ch: Channel, exp: Experiment, extra_flags: int = 0) -> bool:
    kind, payload, flags = exp.frame()
    if not payload:
        return False
    await ch.bytes(encode_frame(kind, exp.generation, payload, flags | extra_flags))
    return True


def _speedspec(exp: Experiment) -> dict:
    spec = getattr(exp, "SPEED", {}) or {}
    return {"default": spec.get("default", 12), "min": spec.get("min", 1),
            "max": spec.get("max", 120), "unit": spec.get("unit", "gen/s"),
            "label": spec.get("label", "Speed")}


# -- simulation endpoint ----------------------------------------------------

@router.websocket("/ws/sim")
async def ws_sim(ws: WebSocket):
    await ws.accept()
    ch = Channel(ws)
    sid: str | None = None
    try:
        try:
            init = await asyncio.wait_for(ws.receive_json(), timeout=20.0)
        except Exception:
            await ch.json({"type": "error", "message": "No initialisation message received."})
            await ws.close()
            return
        if init.get("type") != "init":
            await ch.json({"type": "error", "message": "Expected an init message."})
            await ws.close()
            return

        archive = ws.app.state.archive
        source = None
        try:
            if init.get("archive_id"):
                item = archive.get(str(init["archive_id"]))
                if not item:
                    raise ConfigError("That archived item no longer exists.")
                config = {**item.get("config", {}), **(init.get("config") or {})}
                exp = create(item["experiment"], config)
                state = archive.read_snapshot(item["id"])
                if state:
                    exp.load_state(state)
                    exp.generation = int(item.get("generation") or 0)
                source = {"kind": item["kind"], "id": item["id"], "title": item["title"]}
            else:
                exp_id = str(init.get("experiment") or "")
                exp = create(exp_id, init.get("config") or {})
        except KeyError as exc:
            await ch.json({"type": "error", "message": str(exc).strip("'\"")})
            await ws.close()
            return
        except ConfigError as exc:
            await ch.json({"type": "error", "message": str(exc)})
            await ws.close()
            return

        sid = uuid.uuid4().hex[:12]
        speed = init.get("speed")
        st = SimSession(
            id=sid,
            exp=exp,
            running=bool(init.get("autoplay", True)) and not exp.STATIC,
            speed=0.0,
            source=source,
        )
        st.speed = st.clamp_speed(speed if speed is not None else _speedspec(exp)["default"])
        SESSIONS[sid] = st

        meta = _meta_payload(exp, sid, st.running, st.speed, reset=True, source=source)
        meta["speedSpec"] = _speedspec(exp)
        meta["kind"] = "sim"
        await ch.json(meta)
        await _send_frame(ch, exp)
        st.last_send = time.perf_counter()

        async def receive_loop():
            while True:
                raw = await ws.receive_text()
                try:
                    msg = json.loads(raw)
                except json.JSONDecodeError:
                    await ch.json({"type": "error", "message": "Malformed command."})
                    continue
                await _handle_command(ch, st, msg)

        receiver = asyncio.create_task(receive_loop())
        try:
            await _run_loop(ch, st)
        finally:
            receiver.cancel()
    except WebSocketDisconnect:
        pass
    except Exception as exc:  # keep the client informed instead of dying silently
        await ch.json({"type": "error", "message": f"Simulation stream failed: {exc}"})
    finally:
        if sid:
            SESSIONS.pop(sid, None)
        try:
            await ws.close()
        except Exception:
            pass


async def _handle_command(ch: Channel, st: SimSession, msg: dict) -> None:
    kind = msg.get("type")
    exp = st.exp
    try:
        if kind == "run":
            st.running = True
            st.last_tick = time.perf_counter()
            st.acc = 0.0
        elif kind == "pause":
            st.running = False
            await ch.json(_stats_payload(st))
        elif kind == "step":
            n = int(msg.get("n", 1) or 1)
            exp.step(max(1, min(n, 50)))
            st.dirty = True
        elif kind == "reset":
            exp.reset()
            st.acc = 0.0
            st.dirty = True
            await ch.json(_meta_payload(exp, st.id, st.running, st.speed, reset=True, source=st.source))
        elif kind == "config":
            patch = msg.get("patch") or {}
            if not isinstance(patch, dict):
                raise ConfigError("Configuration patch must be an object.")
            result = exp.apply(patch)
            st.acc = 0.0
            st.dirty = True
            meta = _meta_payload(exp, st.id, st.running, st.speed,
                                 reset=result["reset"], source=st.source)
            meta["changed"] = result["changed"]
            meta["speedSpec"] = _speedspec(exp)
            await ch.json(meta)
        elif kind == "randomize":
            exp.randomize()
            st.acc = 0.0
            st.dirty = True
            await ch.json(_meta_payload(exp, st.id, st.running, st.speed, reset=True, source=st.source))
        elif kind == "clear":
            exp.clear()
            st.dirty = True
            await ch.json(_meta_payload(exp, st.id, st.running, st.speed, reset=True, source=st.source))
        elif kind == "speed":
            st.speed = st.clamp_speed(msg.get("value", st.speed))
            await ch.json(_stats_payload(st))
        elif kind == "paint":
            changed = exp.paint(float(msg.get("x", 0)), float(msg.get("y", 0)),
                                int(msg.get("brush", 2)), msg.get("value"))
            if changed:
                st.dirty = True
        elif kind == "ping":
            await ch.json({"type": "pong", "t": time.time()})
    except ConfigError as exc:
        await ch.json({"type": "error", "message": str(exc)})
    except Exception as exc:
        await ch.json({"type": "error", "message": f"Command failed: {exc}"})


async def _run_loop(ch: Channel, st: SimSession) -> None:
    frames_window = 0
    window_start = time.perf_counter()
    while not ch.closed:
        now = time.perf_counter()
        dt = min(0.25, now - st.last_tick)
        st.last_tick = now
        if st.running and not st.exp.STATIC:
            st.acc += dt * st.speed
            steps = int(st.acc)
            if steps > 0:
                steps = min(steps, 400)
                st.acc -= steps
                st.exp.step(steps)
                st.dirty = True
        if st.dirty and (now - st.last_send) >= 1.0 / MAX_FRAME_FPS:
            sent = await _send_frame(ch, st.exp)
            st.last_send = now
            st.dirty = False
            if sent:
                frames_window += 1
        if now - st.last_stats >= 0.28:
            fps = frames_window / max(1e-6, now - window_start)
            st.fps = fps
            frames_window = 0
            window_start = now
            st.last_stats = now
            await ch.json(_stats_payload(st))
        await asyncio.sleep(0.0035)


# -- butterfly lab ----------------------------------------------------------

def _divergence(exp_id: str, a: Experiment, b: Experiment) -> float:
    try:
        if exp_id in ("life", "brians_brain", "langtons_ant"):
            ga, gb = a.grid, b.grid  # type: ignore[attr-defined]
            return float(np.count_nonzero(ga != gb) / max(1, ga.size))
        if exp_id == "eca":
            return float(np.count_nonzero(a.row != b.row) / max(1, a.row.size))  # type: ignore[attr-defined]
        if exp_id == "reaction_diffusion":
            return float(np.abs(a.B - b.B).mean())  # type: ignore[attr-defined]
        if exp_id == "boids":
            d = a.pos - b.pos  # type: ignore[attr-defined]
            if a.config.get("wrap"):
                d -= np.rint(d)
            return float(np.linalg.norm(d, axis=1).mean())
        if exp_id == "lorenz":
            return float(np.linalg.norm(a.pos - b.pos))  # type: ignore[attr-defined]
    except Exception:
        return 0.0
    return 0.0


def _lab_stats(st: LabSession) -> dict:
    div = _divergence(st.experiment, st.left, st.right)
    scale = DIVERGENCE_SCALE.get(st.experiment, 1.0)
    similarity = max(0.0, 1.0 - div / scale) if scale > 0 else 0.0
    return {
        "type": "stats",
        "running": st.running,
        "speed": st.speed,
        "generation": st.left.generation,
        "divergence": div,
        "similarity": similarity,
        "initial_divergence": st.initial_divergence,
        "left": st.left.stats(),
        "right": st.right.stats(),
        "left_metrics": st.left.metrics(),
        "right_metrics": st.right.metrics(),
        "fps": round(st.fps, 1),
        "epsilon": st.epsilon,
    }


@router.websocket("/ws/lab")
async def ws_lab(ws: WebSocket):
    await ws.accept()
    ch = Channel(ws)
    st = None
    try:
        try:
            init = await asyncio.wait_for(ws.receive_json(), timeout=20.0)
        except Exception:
            await ch.json({"type": "error", "message": "No initialisation message received."})
            await ws.close()
            return
        exp_id = str(init.get("experiment") or "")
        if exp_id not in EXPERIMENTS:
            await ch.json({"type": "error", "message": f"Unknown experiment '{exp_id}'"})
            await ws.close()
            return
        if exp_id not in DEFAULT_EPSILON:
            await ch.json({"type": "error", "message": "This experiment has no time evolution to compare."})
            await ws.close()
            return
        config = init.get("config") or {}
        try:
            left = create(exp_id, config)
            right = create(exp_id, config)
            epsilon = float(init.get("epsilon") or DEFAULT_EPSILON[exp_id])
            if epsilon <= 0:
                epsilon = DEFAULT_EPSILON[exp_id]
            right.perturb(epsilon)
        except ConfigError as exc:
            await ch.json({"type": "error", "message": str(exc)})
            await ws.close()
            return
        sid = uuid.uuid4().hex[:12]
        st = LabSession(
            id=sid, experiment=exp_id, left=left, right=right, epsilon=epsilon,
            running=bool(init.get("autoplay", True)), speed=0.0,
            initial_divergence=_divergence(exp_id, left, right),
        )
        st.speed = max(1.0, min(4000.0, float(init.get("speed") or _speedspec(left)["default"])))
        LAB_SESSIONS[sid] = st

        left_meta = _meta_payload(left, sid, st.running, st.speed, reset=True)
        meta = {
            "type": "meta",
            "kind": "lab",
            "session_id": sid,
            "experiment": exp_id,
            "name": left.NAME,
            "config": left.config,
            "render": left.render_spec(),
            "describe": left.describe(),
            "epsilon": epsilon,
            "default_epsilon": DEFAULT_EPSILON[exp_id],
            "initial_divergence": st.initial_divergence,
            "generation": left.generation,
            "stats": left.stats(),
            "metrics": left.metrics(),
            "speedSpec": _speedspec(left),
            "running": st.running,
            "reset": True,
        }
        await ch.json(meta)
        await _send_frame(ch, left, 0)
        await _send_frame(ch, right, 2)
        st.last_send = time.perf_counter()

        async def receive_loop():
            while True:
                raw = await ws.receive_text()
                try:
                    msg = json.loads(raw)
                except json.JSONDecodeError:
                    await ch.json({"type": "error", "message": "Malformed command."})
                    continue
                await _handle_lab_command(ch, st, msg)

        receiver = asyncio.create_task(receive_loop())
        try:
            await _run_lab_loop(ch, st)
        finally:
            receiver.cancel()
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        await ch.json({"type": "error", "message": f"Comparison stream failed: {exc}"})
    finally:
        if st:
            LAB_SESSIONS.pop(st.id, None)
        try:
            await ws.close()
        except Exception:
            pass


async def _handle_lab_command(ch: Channel, st: LabSession, msg: dict) -> None:
    kind = msg.get("type")
    try:
        if kind == "run":
            st.running = True
            st.last_tick = time.perf_counter()
            st.acc = 0.0
        elif kind == "pause":
            st.running = False
            await ch.json(_lab_stats(st))
        elif kind == "step":
            st.left.step(1)
            st.right.step(1)
            st.dirty = True
        elif kind == "speed":
            st.speed = max(1.0, min(4000.0, float(msg.get("value", st.speed))))
        elif kind == "reset":
            st.left.reset()
            st.right.reset()
            st.right.perturb(st.epsilon)
            st.initial_divergence = _divergence(st.experiment, st.left, st.right)
            st.acc = 0.0
            st.dirty = True
            meta = _meta_payload(st.left, st.id, st.running, st.speed, reset=True)
            meta.update({"kind": "lab", "epsilon": st.epsilon,
                         "initial_divergence": st.initial_divergence})
            await ch.json(meta)
        elif kind == "config":
            patch = msg.get("patch") or {}
            st.left.apply(patch)
            st.right.apply(patch)
            st.right.perturb(st.epsilon)
            st.initial_divergence = _divergence(st.experiment, st.left, st.right)
            st.acc = 0.0
            st.dirty = True
            meta = _meta_payload(st.left, st.id, st.running, st.speed, reset=True)
            meta.update({"kind": "lab", "epsilon": st.epsilon,
                         "initial_divergence": st.initial_divergence})
            await ch.json(meta)
        elif kind == "epsilon":
            st.epsilon = float(msg.get("value", st.epsilon))
            st.left.reset()
            st.right.reset()
            st.right.perturb(st.epsilon)
            st.initial_divergence = _divergence(st.experiment, st.left, st.right)
            st.dirty = True
        elif kind == "ping":
            await ch.json({"type": "pong", "t": time.time()})
    except (ConfigError, ValueError) as exc:
        await ch.json({"type": "error", "message": str(exc)})


async def _run_lab_loop(ch: Channel, st: LabSession) -> None:
    frames_window = 0
    window_start = time.perf_counter()
    while not ch.closed:
        now = time.perf_counter()
        dt = min(0.25, now - st.last_tick)
        st.last_tick = now
        if st.running:
            st.acc += dt * st.speed
            steps = int(st.acc)
            if steps > 0:
                steps = min(steps, 300)
                st.acc -= steps
                st.left.step(steps)
                st.right.step(steps)
                st.dirty = True
        if st.dirty and (now - st.last_send) >= 1.0 / MAX_FRAME_FPS:
            await _send_frame(ch, st.left, 0)
            await _send_frame(ch, st.right, 2)
            st.last_send = now
            st.dirty = False
            frames_window += 1
        if now - st.last_stats >= 0.25:
            fps = frames_window / max(1e-6, now - window_start)
            st.fps = fps
            frames_window = 0
            window_start = now
            st.last_stats = now
            await ch.json(_lab_stats(st))
        await asyncio.sleep(0.0035)


def get_session(session_id: str) -> SimSession | None:
    return SESSIONS.get(session_id)


def session_meta(session_id: str) -> dict | None:
    st = SESSIONS.get(session_id)
    if not st:
        return None
    return _meta_payload(st.exp, st.id, st.running, st.speed, reset=False, source=st.source)
