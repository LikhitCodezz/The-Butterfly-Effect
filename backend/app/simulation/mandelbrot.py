"""The Mandelbrot and Julia sets - escape-time fractals.

The deep-zoom renderer lives in a browser Web Worker because that is where an
interactive, tile-by-tile render belongs. This module is the mathematical
reference implementation: it validates the same equations, supplies the
statistics shown in the observatory and generates real previews.
"""

from __future__ import annotations

import math

import numpy as np

from ..metrics.core import value_entropy
from .base import FRAME_NONE, Experiment, preview_payload

ESCAPE_RADIUS = 2.0


def escape_time(c: np.ndarray, z0: np.ndarray, max_iter: int) -> tuple[np.ndarray, np.ndarray]:
    """Smooth escape-time iteration for an array of complex parameters.

    Returns (mu, escaped): mu is the continuous iteration count (max_iter for
    points that never escape), escaped is a boolean mask.
    """
    z = np.asarray(z0, dtype=np.complex128).copy()
    c = np.asarray(c, dtype=np.complex128)
    out = np.full(c.shape, float(max_iter), dtype=np.float64)
    alive = np.ones(c.shape, dtype=bool)
    escaped = np.zeros(c.shape, dtype=bool)
    z = np.where(alive, z, 0)
    for i in range(max_iter):
        if not alive.any():
            break
        z[alive] = z[alive] * z[alive] + c[alive]
        mag = np.abs(z)
        hit = alive & (mag > ESCAPE_RADIUS)
        if hit.any():
            m = mag[hit]
            with np.errstate(divide="ignore", invalid="ignore"):
                mu = i + 1 - np.log2(np.log(m) / np.log(ESCAPE_RADIUS))
            out[hit] = np.where(np.isfinite(mu), mu, i + 1)
            escaped[hit] = True
            alive &= ~hit
    return out, escaped


class Mandelbrot(Experiment):
    ID = "mandelbrot"
    NAME = "Mandelbrot Set"
    TAGLINE = "The edge of forever, one iteration at a time."
    SYNOPSIS = (
        "Iterate z -> z squared plus c and ask which starting values stay bounded. "
        "The boundary of that answer has infinite detail at every scale, and the "
        "same arithmetic can draw an endless family of Julia sets."
    )
    CATEGORY = "Fractals"
    COMPLEXITY = "Intermediate"
    ACCENT = "spectral"
    PALETTE = "spectral"
    MEDIA = "gpu"
    STATIC = True
    INTERACTIVE = False
    SPEED = {"default": 0, "min": 0, "max": 0, "unit": "", "label": "Static"}

    CONTROLS = [
        {"key": "mode", "label": "Set", "type": "choice", "default": "mandelbrot", "group": "sim",
         "options": [{"value": "mandelbrot", "label": "Mandelbrot"}, {"value": "julia", "label": "Julia"}],
         "help": "Mandelbrot iterates z^2 + c from z=0. Julia fixes c and iterates from each pixel."},
        {"key": "center_x", "label": "Centre X", "type": "float", "min": -2.2, "max": 1.0, "step": 0.000001,
         "default": -0.6, "group": "advanced", "help": "Real coordinate at the centre of the view."},
        {"key": "center_y", "label": "Centre Y", "type": "float", "min": -1.6, "max": 1.6, "step": 0.000001,
         "default": 0.0, "group": "advanced", "help": "Imaginary coordinate at the centre of the view."},
        {"key": "span", "label": "View span", "type": "float", "min": 0.0000002, "max": 4.0, "step": 0.000001,
         "default": 3.0, "group": "advanced", "help": "Width of the view in the complex plane. Smaller values zoom in."},
        {"key": "max_iter", "label": "Max iterations", "type": "int", "min": 32, "max": 3000, "step": 32,
         "default": 420, "group": "sim", "help": "Higher values resolve finer boundary detail but cost more time."},
        {"key": "julia_x", "label": "Julia c (real)", "type": "float", "min": -2.0, "max": 1.0, "step": 0.001,
         "default": -0.8, "group": "sim", "help": "Real part of the Julia constant."},
        {"key": "julia_y", "label": "Julia c (imag)", "type": "float", "min": -1.4, "max": 1.4, "step": 0.001,
         "default": 0.156, "group": "sim", "help": "Imaginary part of the Julia constant."},
    ]

    def init_state(self) -> None:
        self._cache_key = None
        self._cache_metrics: dict = {}
        self._cache_grid: np.ndarray | None = None

    def advance(self) -> None:  # static image; nothing evolves
        return

    def step(self, n: int = 1) -> None:
        return

    def _view(self, height: int, width: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        cfg = self.config
        span = float(cfg["span"])
        aspect = height / max(1, width)
        xs = cfg["center_x"] + (np.arange(width) + 0.5 - width / 2.0) / width * span
        ys = cfg["center_y"] + (height / 2.0 - (np.arange(height) + 0.5)) / height * span * aspect
        cx, cy = np.meshgrid(xs, ys)
        c = cx + 1j * cy
        if cfg["mode"] == "julia":
            # Julia: z0 is the pixel, c is the fixed constant
            return np.full_like(c, cfg["julia_x"] + 1j * cfg["julia_y"]), c
        return c, np.zeros_like(c)

    def sample(self, height: int = 96, width: int = 128, max_iter: int | None = None) -> np.ndarray:
        max_iter = int(max_iter or min(800, self.config["max_iter"]))
        c, z0 = self._view(height, width)
        mu, _ = escape_time(c, z0, max_iter)
        return mu

    def metrics(self) -> dict:
        cfg = self.config
        key = (
            cfg["mode"], round(cfg["center_x"], 9), round(cfg["center_y"], 9),
            round(cfg["span"], 12), int(cfg["max_iter"]),
            round(cfg["julia_x"], 6), round(cfg["julia_y"], 6),
        )
        if key == self._cache_key:
            return self._cache_metrics
        max_iter = int(min(700, cfg["max_iter"]))
        mu = self.sample(84, 112, max_iter)
        interior = float(np.count_nonzero(mu >= max_iter) / mu.size)
        escaped = mu < max_iter
        slow = float(np.count_nonzero((mu > max_iter * 0.18) & escaped) / mu.size)
        norm = np.clip(mu / max_iter, 0, 1)
        metrics = {
            "interior": round(interior, 4),
            "boundary": round(slow, 4),
            "density": round(float(escaped.mean()), 4),
            "entropy": round(value_entropy(norm, bins=32), 4),
            "detail": round(min(1.0, slow * 2.2 + interior * 0.25), 4),
            "iterations": max_iter,
        }
        self._cache_key = key
        self._cache_metrics = metrics
        self._cache_grid = mu
        return metrics

    def stats(self) -> dict:
        cfg = self.config
        return {
            "generation": 0,
            "mode": cfg["mode"],
            "center": [cfg["center_x"], cfg["center_y"]],
            "span": cfg["span"],
            "max_iter": cfg["max_iter"],
            "pixel_size": cfg["span"] / 1200,
            "metrics": self.metrics(),
        }

    def frame_kind(self) -> int:
        return FRAME_NONE

    def frame(self) -> tuple[int, bytes, int]:
        return FRAME_NONE, b"", 0

    def render_spec(self) -> dict:
        cfg = self.config
        span = float(cfg["span"])
        return {
            "mode": "mandelbrot",
            "view": {
                "mode": cfg["mode"],
                "centerX": cfg["center_x"], "centerY": cfg["center_y"],
                "span": span, "spanY": span * 0.75, "maxIter": cfg["max_iter"],
                "juliaX": cfg["julia_x"], "juliaY": cfg["julia_y"],
            },
            "interactive": True,
        }

    def preview(self, size: int = 72) -> dict:
        max_iter = int(min(300, self.config["max_iter"]))
        mu = self.sample(size, size, max_iter)
        norm = np.log1p(np.clip(mu, 0, max_iter)) / math.log1p(max_iter)
        arr = np.clip(norm * 255, 0, 255).astype(np.uint8)
        arr[mu >= max_iter] = 0
        return preview_payload("escape", arr, {"w": size, "h": size, "maxIter": max_iter})

    def serialize_state(self) -> dict[str, np.ndarray]:
        return {}

    def load_state(self, arrays: dict[str, np.ndarray]) -> None:
        return
