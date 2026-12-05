"""Boids - Craig Reynolds' three-rule flocking model, vectorised with NumPy."""

from __future__ import annotations

import numpy as np

from ..metrics.core import value_entropy
from .base import FRAME_BOIDS, Experiment, preview_payload


class Boids(Experiment):
    ID = "boids"
    NAME = "Boids"
    TAGLINE = "Three urges, one flock."
    SYNOPSIS = (
        "Each agent steers away from crowding, matches its neighbours' heading and "
        "drifts toward their average position. No leader exists, yet the group "
        "turns, splits and reforms as one body."
    )
    CATEGORY = "Agent systems"
    COMPLEXITY = "Intermediate"
    ACCENT = "cyan"
    PALETTE = "deep_ocean"
    MEDIA = "agents"
    INTERACTIVE = False
    STRUCTURAL = frozenset({"count"})
    SEP_ACC = 0.0008
    ALIGN_ACC = 0.0007
    COH_ACC = 0.00045
    SPEED = {"default": 60, "min": 5, "max": 120, "unit": "steps/s", "label": "Steps / sec"}

    CONTROLS = [
        {"key": "count", "label": "Flock size", "type": "int", "min": 40, "max": 900, "step": 20,
         "default": 420, "group": "sim", "restart": True, "help": "Number of agents. Cost grows with the square of this number."},
        {"key": "perception", "label": "Perception radius", "type": "float", "min": 0.02, "max": 0.22, "step": 0.005,
         "default": 0.085, "group": "sim", "help": "Distance within which an agent can see neighbours."},
        {"key": "separation", "label": "Separation weight", "type": "float", "min": 0.0, "max": 3.0, "step": 0.05,
         "default": 1.55, "group": "sim", "help": "How strongly agents avoid crowding."},
        {"key": "alignment", "label": "Alignment weight", "type": "float", "min": 0.0, "max": 3.0, "step": 0.05,
         "default": 1.4, "group": "sim", "help": "How strongly agents match their neighbours' velocity."},
        {"key": "cohesion", "label": "Cohesion weight", "type": "float", "min": 0.0, "max": 3.0, "step": 0.05,
         "default": 0.95, "group": "sim", "help": "How strongly agents pull toward the local centre."},
        {"key": "max_speed", "label": "Max speed", "type": "float", "min": 0.0015, "max": 0.008, "step": 0.0005,
         "default": 0.0032, "group": "advanced", "help": "Speed cap per step, in world units."},
        {"key": "predator", "label": "Predator", "type": "bool", "default": False, "group": "sim",
         "help": "Adds one chasing agent. The flock empties a bubble around it and reforms behind."},
        {"key": "obstacles", "label": "Obstacles", "type": "int", "min": 0, "max": 6, "step": 1,
         "default": 0, "group": "sim", "help": "Number of circular obstacles agents steer around."},
        {"key": "wrap", "label": "Wrap world", "type": "bool", "default": True, "group": "sim",
         "help": "Toroidal space: agents leaving one edge appear on the other."},
        {"key": "seed", "label": "Random seed", "type": "seed", "default": 11, "group": "sim",
         "help": "Reproduces starting positions and velocities."},
    ]

    def init_state(self) -> None:
        n = self.config["count"]
        rng = self.rng(self.config["seed"])
        self.pos = rng.random((n, 2), dtype=np.float32)
        angle = rng.random(n, dtype=np.float32) * (2 * np.pi)
        speed = self.config["max_speed"] * (0.45 + 0.35 * rng.random(n, dtype=np.float32))
        self.vel = np.stack([np.cos(angle) * speed, np.sin(angle) * speed], axis=1).astype(np.float32)
        self.predator_pos = np.array([[0.5, 0.5]], dtype=np.float32)
        if self.config["predator"]:
            self.predator_pos = rng.random((1, 2), dtype=np.float32) * 0.4 + 0.1
        obs_rng = np.random.default_rng(self.config["seed"] + 991)
        count = self.config["obstacles"]
        self.obstacles = np.stack(
            [obs_rng.uniform(0.12, 0.88, count), obs_rng.uniform(0.12, 0.88, count),
             obs_rng.uniform(0.035, 0.075, count)], axis=1
        ).astype(np.float32) if count else np.zeros((0, 3), dtype=np.float32)
        self._change = 0.0

    def randomize(self) -> None:
        self.config["seed"] = int(np.random.default_rng().integers(0, 2**31 - 1))
        self.reset()

    def on_config(self, changed: list[str]) -> None:
        if "seed" in changed or "predator" in changed or "obstacles" in changed:
            self.reset()

    # -- simulation --------------------------------------------------------
    def advance(self) -> None:
        cfg = self.config
        pos, vel = self.pos, self.vel
        n = pos.shape[0]
        perception = float(cfg["perception"])
        max_speed = float(cfg["max_speed"])
        min_speed = max_speed * 0.35

        px, py = pos[:, 0], pos[:, 1]
        dx = px[None, :] - px[:, None]                # vectors *to* neighbours
        dy = py[None, :] - py[:, None]
        if cfg["wrap"]:
            dx -= np.rint(dx)
            dy -= np.rint(dy)
        dist2 = dx * dx + dy * dy
        np.fill_diagonal(dist2, np.inf)
        np.sqrt(dist2, out=dist2)
        dist = dist2
        mask = (dist < perception).astype(np.float32)
        counts = mask.sum(axis=1)
        inv = 1.0 / np.maximum(counts, 1.0)

        # alignment: average neighbour velocity minus own
        align = np.empty_like(vel)
        align[:, 0] = (mask @ vel[:, 0]) * inv - vel[:, 0]
        align[:, 1] = (mask @ vel[:, 1]) * inv - vel[:, 1]

        # cohesion: vector to the local centroid
        cohesion = np.empty_like(vel)
        cohesion[:, 0] = (mask @ px) * inv - px
        cohesion[:, 1] = (mask @ py) * inv - py

        # separation: inverse-distance push away from close neighbours
        sep_radius = perception * 0.45
        weight = np.maximum(0.0, 1.0 - dist / max(sep_radius, 1e-6)) * mask
        wsum = weight.sum(axis=1)
        winv = 1.0 / np.maximum(wsum, 1e-6)
        separation = np.empty_like(vel)
        separation[:, 0] = (weight @ px) * winv - px
        separation[:, 1] = (weight @ py) * winv - py

        def unit(v: np.ndarray) -> np.ndarray:
            norm = np.sqrt(v[:, 0] * v[:, 0] + v[:, 1] * v[:, 1])
            return v / np.maximum(norm, 1e-9)[:, None]

        accel = (
            -unit(separation) * cfg["separation"] * self.SEP_ACC
            + unit(align) * cfg["alignment"] * self.ALIGN_ACC
            + unit(cohesion) * cfg["cohesion"] * self.COH_ACC
        ).astype(np.float32)

        # predator: flee if close, otherwise drift toward flock centre
        if cfg["predator"]:
            pdelta = pos - self.predator_pos
            if cfg["wrap"]:
                pdelta -= np.rint(pdelta)
            pd = np.linalg.norm(pdelta, axis=1, keepdims=True)
            flee = pdelta / np.maximum(pd, 1e-6) * np.clip(1.0 - pd / 0.18, 0, 1) ** 2
            accel += flee * 0.010
            target = pos.mean(axis=0, keepdims=True) * 0.25 + pos[np.argmin(pd[:, 0])] * 0.75
            to_target = target - self.predator_pos
            if cfg["wrap"]:
                to_target -= np.rint(to_target)
            self.predator_pos = (self.predator_pos + unit(to_target) * max_speed * 0.82) % 1.0 if cfg["wrap"] \
                else np.clip(self.predator_pos + unit(to_target) * max_speed * 0.82, 0.0, 1.0)

        # obstacles
        if len(self.obstacles):
            for ox, oy, orad in self.obstacles:
                away = pos - np.array([ox, oy], dtype=np.float32)
                if cfg["wrap"]:
                    away -= np.rint(away)
                d = np.linalg.norm(away, axis=1, keepdims=True)
                push = np.clip(1.0 - d / (orad + 0.06), 0, 1) ** 2
                accel += away / np.maximum(d, 1e-6) * push * 0.016

        # soft walls when the world is not a torus
        if not cfg["wrap"]:
            margin = 0.06
            for axis in range(2):
                accel[:, axis] += np.where(pos[:, axis] < margin, (margin - pos[:, axis]) * 0.9, 0.0)
                accel[:, axis] -= np.where(pos[:, axis] > 1 - margin, (pos[:, axis] - (1 - margin)) * 0.9, 0.0)

        vel += accel
        speed = np.sqrt(vel[:, 0] * vel[:, 0] + vel[:, 1] * vel[:, 1])
        # steer toward a comfortable cruise speed, never randomly
        scale = np.clip(speed, min_speed, max_speed) / np.maximum(speed, 1e-9)
        vel *= scale[:, None]
        pos += vel
        if cfg["wrap"]:
            np.mod(pos, 1.0, out=pos)
        else:
            np.clip(pos, 0.0, 1.0, out=pos)
        self._change = float(np.sqrt(accel[:, 0] ** 2 + accel[:, 1] ** 2).mean())

    def clear(self) -> bool:
        self.init_state()
        return True

    def perturb(self, amount: float = 0.0004) -> None:
        self.vel[0, 0] += amount
        self.pos[0, 0] = (self.pos[0, 0] + amount) % 1.0

    def _render_points(self) -> np.ndarray:
        pts = np.concatenate([self.pos, self.vel], axis=1).astype(np.float32)
        if len(self.obstacles):
            obs = np.zeros((len(self.obstacles), 4), dtype=np.float32)
            obs[:, 0:2] = self.obstacles[:, 0:2]
            obs[:, 2] = -1.0
            obs[:, 3] = self.obstacles[:, 2]
            pts = np.concatenate([pts, obs], axis=0)
        if self.config["predator"]:
            pred = np.array([[self.predator_pos[0, 0], self.predator_pos[0, 1], -2.0, 0.0]], dtype=np.float32)
            pts = np.concatenate([pts, pred], axis=0)
        return pts

    def frame_kind(self) -> int:
        return FRAME_BOIDS

    def frame(self) -> tuple[int, bytes, int]:
        return FRAME_BOIDS, self._render_points().tobytes(), 0

    def stats(self) -> dict:
        speed = np.linalg.norm(self.vel, axis=1)
        centroid = self.pos.mean(axis=0)
        return {
            "generation": self.generation,
            "population": int(self.pos.shape[0]),
            "avg_speed": round(float(speed.mean()), 5),
            "centroid": [round(float(centroid[0]), 3), round(float(centroid[1]), 3)],
            "step_ms": round(self.last_step_ms, 3),
        }

    def metrics(self) -> dict:
        speed = np.linalg.norm(self.vel, axis=1)
        mean_vel = self.vel.mean(axis=0)
        order = float(np.linalg.norm(mean_vel) / max(1e-9, speed.mean()))
        spread = float(self.pos.std(axis=0).mean())
        centre = self.pos.mean(axis=0)
        delta = self.pos - centre
        if self.config["wrap"]:
            delta -= np.rint(delta)
        radius = float(np.linalg.norm(delta, axis=1).mean())
        return {
            "population": int(self.pos.shape[0]),
            "avg_speed": round(float(speed.mean()), 5),
            "polarization": round(min(1.0, order), 4),
            "spread": round(spread, 4),
            "radius": round(radius, 4),
            "activity": round(self._change * 1000, 3),
            "entropy": round(value_entropy(speed, bins=16), 4),
        }

    def render_spec(self) -> dict:
        return {
            "mode": "boids",
            "width": 1000, "height": 1000,
            "predator": bool(self.config["predator"]),
            "obstacles": int(len(self.obstacles)),
            "obstacle_data": self.obstacles.tolist(),
            "wrap": bool(self.config["wrap"]),
            "max_speed": float(self.config["max_speed"]),
            "perception": float(self.config["perception"]),
            "interactive": False,
        }

    def preview(self, size: int = 72) -> dict:
        step = max(1, self.pos.shape[0] // 400)
        pts = np.concatenate([self.pos[::step], np.linalg.norm(self.vel[::step], axis=1, keepdims=True) * 200], axis=1)
        return preview_payload("points", pts.astype(np.float32), {"n": int(pts.shape[0])})

    def serialize_state(self) -> dict[str, np.ndarray]:
        return {"pos": self.pos, "vel": self.vel, "predator": self.predator_pos, "obstacles": self.obstacles}

    def load_state(self, arrays: dict[str, np.ndarray]) -> None:
        self.pos = np.asarray(arrays["pos"], dtype=np.float32)
        self.vel = np.asarray(arrays["vel"], dtype=np.float32)
        self.predator_pos = np.asarray(arrays["predator"], dtype=np.float32)
        self.obstacles = np.asarray(arrays["obstacles"], dtype=np.float32)
        self.config["count"] = int(self.pos.shape[0])
