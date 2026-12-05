"""Brian's Brain - a three-state cellular automaton with a refractory period."""

from __future__ import annotations

import numpy as np

from ..metrics.core import connected_components, value_entropy
from .base import FRAME_U8, Experiment, downsample, pack_bits, preview_payload

READY, FIRING, REFRACTORY = 0, 1, 2


class BriansBrain(Experiment):
    ID = "brians_brain"
    NAME = "Brian's Brain"
    TAGLINE = "Firing cells leave ghosts behind."
    SYNOPSIS = (
        "Cells are ready, firing, or recovering. A ready cell fires when exactly two "
        "neighbours fire. The refractory pause turns sparks into travelling waves."
    )
    CATEGORY = "Cellular automata"
    COMPLEXITY = "Introductory"
    ACCENT = "violet"
    PALETTE = "plasma"
    MEDIA = "grid"
    INTERACTIVE = True
    STRUCTURAL = frozenset({"width", "height"})
    SPEED = {"default": 16, "min": 1, "max": 120, "unit": "gen/s", "label": "Generations / sec"}

    CONTROLS = [
        {"key": "width", "label": "Grid width", "type": "int", "min": 64, "max": 320, "step": 16,
         "default": 168, "group": "sim", "restart": True, "help": "Cells across the universe."},
        {"key": "height", "label": "Grid height", "type": "int", "min": 64, "max": 320, "step": 16,
         "default": 168, "group": "sim", "restart": True, "help": "Cells down the universe."},
        {"key": "wrap", "label": "Toroidal edges", "type": "bool", "default": True, "group": "sim",
         "help": "Wrap activity around the edges instead of stopping it at the wall."},
        {"key": "density", "label": "Spark density", "type": "float", "min": 0.0, "max": 0.6, "step": 0.01,
         "default": 0.18, "group": "sim", "help": "Share of cells that begin in the firing state."},
        {"key": "seed", "label": "Random seed", "type": "seed", "default": 42, "group": "sim",
         "help": "Reproduces the same initial spark field."},
    ]

    def init_state(self) -> None:
        h, w = self.config["height"], self.config["width"]
        rng = self.rng(self.config["seed"])
        grid = np.zeros((h, w), dtype=np.uint8)
        grid[rng.random((h, w)) < self.config["density"]] = FIRING
        self.grid = grid
        self._changes = 0

    def randomize(self) -> None:
        self.config["seed"] = int(np.random.default_rng().integers(0, 2**31 - 1))
        self.reset()

    def on_config(self, changed: list[str]) -> None:
        if "seed" in changed or "density" in changed:
            self.reset()

    def advance(self) -> None:
        g = self.grid
        firing = (g == FIRING).astype(np.uint8)
        if self.config["wrap"]:
            p = np.pad(firing, 1, mode="wrap")
        else:
            p = np.pad(firing, 1, mode="constant")
        n = (
            p[:-2, :-2] + p[:-2, 1:-1] + p[:-2, 2:]
            + p[1:-1, :-2] + p[1:-1, 2:]
            + p[2:, :-2] + p[2:, 1:-1] + p[2:, 2:]
        )
        nxt = np.zeros_like(g)
        nxt[g == FIRING] = REFRACTORY
        nxt[(g == READY) & (n == 2)] = FIRING
        self._changes = int(np.count_nonzero(nxt != g))
        self.grid = nxt

    def clear(self) -> bool:
        self.grid.fill(0)
        self._changes = 0
        return True

    def paint(self, nx: float, ny: float, brush: int = 2, value: int | None = None) -> bool:
        h, w = self.grid.shape
        x, y = int(nx * w), int(ny * h)
        r = max(0, int(brush))
        val = FIRING if value is None else int(value)
        x0, x1 = max(0, x - r), min(w, x + r + 1)
        y0, y1 = max(0, y - r), min(h, y + r + 1)
        self.grid[y0:y1, x0:x1] = val
        return True

    def frame_kind(self) -> int:
        return FRAME_U8

    def frame(self) -> tuple[int, bytes, int]:
        return FRAME_U8, self.grid.tobytes(), 0

    def stats(self) -> dict:
        return {
            "generation": self.generation,
            "population": int(np.count_nonzero(self.grid == FIRING)),
            "refractory": int(np.count_nonzero(self.grid == REFRACTORY)),
            "changed": self._changes,
            "step_ms": round(self.last_step_ms, 3),
        }

    def metrics(self) -> dict:
        g = self.grid
        firing = int(np.count_nonzero(g == FIRING))
        refractory = int(np.count_nonzero(g == REFRACTORY))
        comp = connected_components((g == FIRING).astype(np.uint8))
        return {
            "population": firing,
            "density": round(firing / g.size, 5),
            "activity": round(self._changes / g.size, 5),
            "entropy": round(value_entropy(g, bins=3), 4),
            "components": comp["count"],
            "refractory": refractory,
        }

    def render_spec(self) -> dict:
        h, w = self.grid.shape
        return {"mode": "u8", "width": int(w), "height": int(h),
                "paletteStates": 3, "wrap": bool(self.config["wrap"]),
                "interactive": True, "brushable": True}

    def preview(self, size: int = 72) -> dict:
        small = downsample(self.grid.astype(np.float32), size)
        h, w = small.shape
        return preview_payload("grid", np.rint(small).astype(np.uint8), {"w": int(w), "h": int(h), "states": 3})

    def serialize_state(self) -> dict[str, np.ndarray]:
        return {"grid": self.grid}

    def load_state(self, arrays: dict[str, np.ndarray]) -> None:
        grid = np.asarray(arrays["grid"], dtype=np.uint8)
        self.grid = grid
        self.config["height"], self.config["width"] = int(grid.shape[0]), int(grid.shape[1])

    def perturb(self, amount: float = 0.0) -> None:
        h, w = self.grid.shape
        self.grid[h // 2, w // 2] = FIRING
        self.grid[h // 2, min(w - 1, w // 2 + 1)] = READY
