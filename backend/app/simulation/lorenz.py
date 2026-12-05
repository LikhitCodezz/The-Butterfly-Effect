"""The Lorenz system - deterministic chaos in three dimensions.

Integrated with classical fourth-order Runge-Kutta. A shadow trajectory is
carried alongside the primary one to estimate a finite-time Lyapunov exponent,
which is what the observatory reports as 'sensitivity'.
"""

from __future__ import annotations

import math

import numpy as np

from .base import FRAME_TRAIL, Experiment, preview_payload


class Lorenz(Experiment):
    ID = "lorenz"
    NAME = "Lorenz Attractor"
    TAGLINE = "A butterfly made of arithmetic."
    SYNOPSIS = (
        "Three coupled equations describe a simplified convection cell. The motion "
        "never repeats and never escapes, and two trajectories that start a "
        "millionth apart end up on opposite wings."
    )
    CATEGORY = "Dynamical systems"
    COMPLEXITY = "Advanced"
    ACCENT = "amber"
    PALETTE = "ember"
    MEDIA = "curve"
    INTERACTIVE = False
    SPEED = {"default": 900, "min": 30, "max": 4000, "unit": "steps/s", "label": "Integration steps / sec"}

    CONTROLS = [
        {"key": "sigma", "label": "Sigma (\u03c3)", "type": "float", "min": 0.5, "max": 30.0, "step": 0.1,
         "default": 10.0, "group": "sim", "help": "Prandtl number: the ratio of fluid viscosity to thermal diffusivity."},
        {"key": "rho", "label": "Rho (\u03c1)", "type": "float", "min": 0.5, "max": 240.0, "step": 0.1,
         "default": 28.0, "group": "sim", "help": "Rayleigh number: the heating that drives convection. 28 gives the classic butterfly."},
        {"key": "beta", "label": "Beta (\u03b2)", "type": "float", "min": 0.1, "max": 6.0, "step": 0.01,
         "default": 2.6667, "group": "sim", "help": "Geometric factor of the convection cell. 8/3 is Lorenz's original value."},
        {"key": "dt", "label": "Time step", "type": "float", "min": 0.001, "max": 0.02, "step": 0.001,
         "default": 0.005, "group": "advanced", "help": "RK4 step size. Smaller steps are more accurate but advance time more slowly."},
        {"key": "x0", "label": "Initial x", "type": "float", "min": -30.0, "max": 30.0, "step": 0.1,
         "default": 1.0, "group": "advanced", "help": "Starting x. Nearly identical values diverge completely."},
        {"key": "y0", "label": "Initial y", "type": "float", "min": -30.0, "max": 30.0, "step": 0.1,
         "default": 1.0, "group": "advanced", "help": "Starting y."},
        {"key": "z0", "label": "Initial z", "type": "float", "min": -30.0, "max": 60.0, "step": 0.1,
         "default": 1.05, "group": "advanced", "help": "Starting z."},
    ]

    # -- lifecycle ---------------------------------------------------------
    def init_state(self) -> None:
        cfg = self.config
        self.pos = np.array([cfg["x0"], cfg["y0"], cfg["z0"]], dtype=np.float64)
        self.twin = self.pos + np.array([1e-6, 0.0, 0.0])
        self.t = 0.0
        self.elapsed = 0.0
        self.lyap_sum = 0.0
        self.max_points = 24000
        self._trail = np.empty((self.max_points, 3), dtype=np.float32)
        self._head = 0
        self._count = 0
        self._pending: list[np.ndarray] = []
        self._need_full = True
        warmup = 2200
        for _ in range(warmup):
            self._integrate(record=True)
            self.t += cfg["dt"]
        self.generation = 0

    def reset(self) -> None:
        self.generation = 0
        self.init_state()

    def randomize(self) -> None:
        rng = np.random.default_rng()
        self.config["x0"] = float(rng.uniform(-15, 15))
        self.config["y0"] = float(rng.uniform(-15, 15))
        self.config["z0"] = float(rng.uniform(0, 40))
        self.reset()

    def on_config(self, changed: list[str]) -> None:
        if set(changed) & {"x0", "y0", "z0", "sigma", "rho", "beta", "dt"}:
            self.reset()

    def _deriv(self, s: np.ndarray) -> np.ndarray:
        sigma, rho, beta = self.config["sigma"], self.config["rho"], self.config["beta"]
        x, y, z = s
        return np.array([sigma * (y - x), x * (rho - z) - y, x * y - beta * z], dtype=np.float64)

    def _rk4(self, s: np.ndarray) -> np.ndarray:
        dt = self.config["dt"]
        k1 = self._deriv(s)
        k2 = self._deriv(s + 0.5 * dt * k1)
        k3 = self._deriv(s + 0.5 * dt * k2)
        k4 = self._deriv(s + dt * k3)
        return s + dt / 6.0 * (k1 + 2 * k2 + 2 * k3 + k4)

    def _integrate(self, record: bool = False) -> np.ndarray:
        nxt = self._rk4(self.pos)
        if not np.all(np.isfinite(nxt)):  # blow-up guard for extreme parameters
            self.pos = np.array([1.0, 1.0, 1.0])
            self.twin = self.pos + np.array([1e-6, 0.0, 0.0])
            return self.pos
        self.pos = nxt
        self.twin = self._rk4(self.twin)
        sep = float(np.linalg.norm(self.twin - self.pos))
        if sep > 1e-3:
            self.lyap_sum += math.log(sep / 1e-6)
            self.twin = self.pos + (self.twin - self.pos) * (1e-6 / sep)
        self.elapsed += self.config["dt"]
        if record:
            self._push(self.pos)
        return self.pos

    def _push(self, p: np.ndarray) -> None:
        self._trail[self._head] = p.astype(np.float32)
        self._head = (self._head + 1) % self.max_points
        self._count = min(self.max_points, self._count + 1)

    def advance(self) -> None:
        self._integrate()
        self.t += self.config["dt"]

    def step(self, n: int = 1) -> None:
        import time

        n = max(1, min(int(n), 500))
        t0 = time.perf_counter()
        batch = np.empty((n, 3), dtype=np.float32)
        for i in range(n):
            p = self._integrate()
            batch[i] = p
            self._push(p)
            self.t += self.config["dt"]
            self.generation += 1
        self._pending.append(batch)
        self.last_step_ms = (time.perf_counter() - t0) * 1000.0

    def clear(self) -> bool:
        self._count = 0
        self._head = 0
        self._pending.clear()
        self._need_full = True
        self._trail.fill(0)
        return True

    def perturb(self, amount: float = 1e-6) -> None:
        self.pos = self.pos + np.array([amount, 0.0, 0.0])
        self.twin = self.pos + np.array([1e-6, 0.0, 0.0])
        self.lyap_sum = 0.0
        self.elapsed = 0.0
        self._need_full = True

    # -- data out ----------------------------------------------------------
    def trail(self) -> np.ndarray:
        if self._count < self.max_points:
            return self._trail[: self._count].copy()
        return np.concatenate([self._trail[self._head:], self._trail[: self._head]])

    def frame_kind(self) -> int:
        return FRAME_TRAIL

    def frame(self) -> tuple[int, bytes, int]:
        if self._need_full:
            self._need_full = False
            self._pending.clear()
            return FRAME_TRAIL, self.trail().tobytes(), 1
        if not self._pending:
            return FRAME_TRAIL, b"", 0
        payload = np.concatenate(self._pending, axis=0).astype(np.float32)
        self._pending.clear()
        return FRAME_TRAIL, payload.tobytes(), 0

    def stats(self) -> dict:
        speed = float(np.linalg.norm(self._deriv(self.pos)))
        return {
            "generation": self.generation,
            "t": round(self.t, 3),
            "position": [round(float(v), 3) for v in self.pos],
            "speed": round(speed, 3),
            "trail": int(self._count),
            "step_ms": round(self.last_step_ms, 3),
        }

    def metrics(self) -> dict:
        cfg = self.config
        d = float(np.linalg.norm(self.pos))
        lyap = self.lyap_sum / max(1e-6, self.elapsed) if self.elapsed > 0 else 0.0
        return {
            "speed": round(float(np.linalg.norm(self._deriv(self.pos))), 3),
            "radius": round(d, 3),
            "sensitivity": round(float(max(-5.0, min(10.0, lyap))), 4),
            "activity": round(float(np.linalg.norm(self.pos - self.twin) * 1e6), 4),
            "entropy": round(float(min(1.0, abs(self.pos[1]) / max(1.0, cfg["rho"]))), 4),
        }

    def render_spec(self) -> dict:
        return {
            "mode": "trail",
            "interactive": False,
            "speed": self.config["dt"],
            "extent": float(max(20.0, abs(self.config["rho"]) * 1.4)),
        }

    def preview(self, size: int = 72) -> dict:
        pts = self.trail()
        step = max(1, pts.shape[0] // 600)
        return preview_payload("trail", pts[::step].astype(np.float32), {"n": int(pts[::step].shape[0])})

    def serialize_state(self) -> dict[str, np.ndarray]:
        return {
            "pos": self.pos, "twin": self.twin,
            "t": np.array([self.t]), "elapsed": np.array([self.elapsed]),
            "lyap": np.array([self.lyap_sum]),
            "trail": self.trail(),
        }

    def load_state(self, arrays: dict[str, np.ndarray]) -> None:
        self.pos = np.asarray(arrays["pos"], dtype=np.float64)
        self.twin = np.asarray(arrays["twin"], dtype=np.float64)
        self.t = float(np.asarray(arrays["t"]).ravel()[0])
        self.elapsed = float(np.asarray(arrays["elapsed"]).ravel()[0])
        self.lyap_sum = float(np.asarray(arrays["lyap"]).ravel()[0])
        trail = np.asarray(arrays["trail"], dtype=np.float32)
        self._trail = np.empty((self.max_points, 3), dtype=np.float32)
        self._count = min(self.max_points, trail.shape[0])
        self._trail[: self._count] = trail[-self._count:]
        self._head = self._count % self.max_points
        self._need_full = True
