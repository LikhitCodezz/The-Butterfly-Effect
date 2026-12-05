"""Conway's Game of Life - a two-state outer-totalistic cellular automaton."""

from __future__ import annotations

import numpy as np

from ..metrics import core as metrics
from ..metrics.core import connected_components, pattern_entropy
from . import patterns
from .base import FRAME_BITS, Experiment, downsample, pack_bits, preview_payload

NEIGHBOUR_OFFSETS = (
    (-1, -1), (-1, 0), (-1, 1),
    (0, -1), (0, 1),
    (1, -1), (1, 0), (1, 1),
)


class GameOfLife(Experiment):
    ID = "life"
    NAME = "Conway's Game of Life"
    TAGLINE = "Four rules, endless architecture."
    SYNOPSIS = (
        "A grid of cells lives or dies by counting its eight neighbours. From that "
        "single habit come gliders, oscillators, guns and entire self-sustaining worlds."
    )
    CATEGORY = "Cellular automata"
    COMPLEXITY = "Introductory"
    ACCENT = "cyan"
    PALETTE = "aurora"
    MEDIA = "grid"
    INTERACTIVE = True
    STRUCTURAL = frozenset({"width", "height"})
    SPEED = {"default": 12, "min": 1, "max": 120, "unit": "gen/s", "label": "Generations / sec"}

    CONTROLS = [
        {"key": "width", "label": "Grid width", "type": "int", "min": 64, "max": 320, "step": 16,
         "default": 168, "group": "sim", "restart": True, "help": "Cells across. Larger worlds allow bigger structures but cost more per generation."},
        {"key": "height", "label": "Grid height", "type": "int", "min": 64, "max": 320, "step": 16,
         "default": 168, "group": "sim", "restart": True, "help": "Cells down."},
        {"key": "wrap", "label": "Toroidal edges", "type": "bool", "default": True, "group": "sim",
         "help": "When on, gliders leaving one edge reappear on the opposite side. When off, the universe has hard walls."},
        {"key": "pattern", "label": "Seed pattern", "type": "choice", "default": "random", "group": "sim", "restart": True,
         "options": [
             {"value": "random", "label": "Random soup"},
             {"value": "empty", "label": "Empty canvas"},
             {"value": "glider", "label": "Glider"},
             {"value": "lwss", "label": "Lightweight spaceship"},
             {"value": "pulsar", "label": "Pulsar"},
             {"value": "pentadecathlon", "label": "Pentadecathlon"},
             {"value": "gosper_gun", "label": "Gosper glider gun"},
             {"value": "r_pentomino", "label": "R-pentomino"},
             {"value": "diehard", "label": "Diehard"},
             {"value": "acorn", "label": "Acorn"},
             {"value": "glider_fleet", "label": "Glider fleet"},
             {"value": "beacon", "label": "Beacon"},
         ],
         "help": "A specific pattern is stamped near the centre. Random soup samples every cell independently."},
        {"key": "density", "label": "Soup density", "type": "float", "min": 0.05, "max": 0.85, "step": 0.01,
         "default": 0.34, "group": "sim", "help": "Probability that a cell starts alive when the pattern is a random soup."},
        {"key": "seed", "label": "Random seed", "type": "seed", "default": 1337, "group": "sim",
         "help": "Any initial soup can be reproduced exactly from this integer."},
    ]

    # -- lifecycle ---------------------------------------------------------
    def init_state(self) -> None:
        cfg = self.config
        h, w = cfg["height"], cfg["width"]
        self.grid = np.zeros((h, w), dtype=np.uint8)
        pattern = cfg["pattern"]
        if pattern == "random":
            rng = self.rng(cfg["seed"])
            self.grid = (rng.random((h, w)) < cfg["density"]).astype(np.uint8)
        elif pattern == "empty":
            pass
        elif pattern == "glider_fleet":
            patterns.glider_fleet(self.grid)
        else:
            cells = patterns.PATTERNS.get(pattern)
            if cells:
                top, left = patterns.centered_origin(cells, (h, w))
                patterns.stamp(self.grid, cells, top, left)
        self._prev = self.grid.copy()
        self._changes = 0

    def randomize(self) -> None:
        self.config["seed"] = int(np.random.default_rng().integers(0, 2**31 - 1))
        self.config["pattern"] = "random"
        self.reset()

    def on_config(self, changed: list[str]) -> None:
        if "seed" in changed or "density" in changed or "pattern" in changed:
            self.reset()

    # -- simulation --------------------------------------------------------
    def advance(self) -> None:
        g = self.grid
        if self.config["wrap"]:
            p = np.pad(g, 1, mode="wrap")
        else:
            p = np.pad(g, 1, mode="constant")
        n = (
            p[:-2, :-2] + p[:-2, 1:-1] + p[:-2, 2:]
            + p[1:-1, :-2] + p[1:-1, 2:]
            + p[2:, :-2] + p[2:, 1:-1] + p[2:, 2:]
        )
        nxt = ((n == 3) | ((g == 1) & (n == 2))).astype(np.uint8)
        self._changes = int(np.count_nonzero(nxt != g))
        self._prev = g
        self.grid = nxt

    def clear(self) -> bool:
        self.grid.fill(0)
        self._prev = self.grid.copy()
        self._changes = 0
        return True

    def paint(self, nx: float, ny: float, brush: int = 2, value: int | None = None) -> bool:
        h, w = self.grid.shape
        x, y = int(nx * w), int(ny * h)
        r = max(0, int(brush))
        val = 1 if value is None else int(value)
        x0, x1 = max(0, x - r), min(w, x + r + 1)
        y0, y1 = max(0, y - r), min(h, y + r + 1)
        if x0 >= x1 or y0 >= y1:
            return False
        self.grid[y0:y1, x0:x1] = val
        return True

    # -- data out ----------------------------------------------------------
    def frame_kind(self) -> int:
        return FRAME_BITS

    def frame(self) -> tuple[int, bytes, int]:
        return FRAME_BITS, pack_bits(self.grid), 0

    def stats(self) -> dict:
        return {
            "generation": self.generation,
            "population": int(self.grid.sum()),
            "changed": self._changes,
            "step_ms": round(self.last_step_ms, 3),
        }

    def metrics(self) -> dict:
        g = self.grid
        comp = connected_components(g)
        return {
            "population": int(g.sum()),
            "density": round(float(g.mean()), 5),
            "activity": round(self._changes / max(1, g.size), 5),
            "entropy": round(pattern_entropy(g, bool(self.config["wrap"])), 4),
            "components": comp["count"],
            "largest": comp["largest"],
            "complexity": round(metrics.spatial_complexity(g), 4),
        }

    def render_spec(self) -> dict:
        h, w = self.grid.shape
        return {
            "mode": "bits", "width": int(w), "height": int(h),
            "wrap": bool(self.config["wrap"]), "interactive": True,
            "brushable": True,
        }

    def preview(self, size: int = 72) -> dict:
        small = downsample(self.grid * 255, size)
        h, w = small.shape
        return preview_payload("grid", small.astype(np.uint8), {"w": int(w), "h": int(h), "binary": True})

    def serialize_state(self) -> dict[str, np.ndarray]:
        return {"grid": self.grid, "prev": self._prev}

    def load_state(self, arrays: dict[str, np.ndarray]) -> None:
        grid = np.asarray(arrays["grid"], dtype=np.uint8)
        self.grid = grid
        prev = arrays.get("prev")
        self._prev = np.asarray(prev if prev is not None else grid, dtype=np.uint8).copy()
        self.config["width"], self.config["height"] = int(grid.shape[1]), int(grid.shape[0])

    def perturb(self, amount: float = 0.0) -> None:
        """Flip a single cell near the centre - the classic butterfly nudge."""
        h, w = self.grid.shape
        y, x = h // 2, w // 2
        self.grid[y, x] = 1 - self.grid[y, x]
        # guarantee a visible difference even on a sparse board
        if self.grid.sum() < 3:
            self.grid[h // 2, min(w - 1, x + 1)] = 1
        self._prev = self.grid.copy()
