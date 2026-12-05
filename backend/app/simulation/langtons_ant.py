"""Langton's Ant - a turmite whose local rules build a global highway."""

from __future__ import annotations

import numpy as np

from ..metrics.core import connected_components, pattern_entropy
from .base import FRAME_U8, Experiment, downsample, preview_payload

# 0 = up, 1 = right, 2 = down, 3 = left
DIRECTIONS = ((-1, 0), (0, 1), (1, 0), (0, -1))


class LangtonsAnt(Experiment):
    ID = "langtons_ant"
    NAME = "Langton's Ant"
    TAGLINE = "Two rules, one highway."
    SYNOPSIS = (
        "An ant walks a square grid, turning right on white and left on black, "
        "flipping each cell it leaves. After ~10,000 steps of apparent chaos it "
        "builds a diagonal highway and never stops."
    )
    CATEGORY = "Agents on a grid"
    COMPLEXITY = "Introductory"
    ACCENT = "amber"
    PALETTE = "ember"
    MEDIA = "grid"
    INTERACTIVE = True
    STRUCTURAL = frozenset({"width", "height"})
    SPEED = {"default": 240, "min": 1, "max": 4000, "unit": "steps/s", "label": "Ant steps / sec"}

    CONTROLS = [
        {"key": "width", "label": "World width", "type": "int", "min": 96, "max": 480, "step": 16,
         "default": 240, "group": "sim", "restart": True, "help": "Cells across."},
        {"key": "height", "label": "World height", "type": "int", "min": 96, "max": 480, "step": 16,
         "default": 240, "group": "sim", "restart": True, "help": "Cells down."},
        {"key": "ants", "label": "Ants", "type": "int", "min": 1, "max": 12, "step": 1,
         "default": 1, "group": "sim", "restart": True, "help": "More ants interact through the trail they share."},
        {"key": "wrap", "label": "Infinite plane", "type": "bool", "default": True, "group": "sim",
         "help": "On: the world repeats forever. Off: ants are confined by the walls."},
        {"key": "initial", "label": "Initial board", "type": "choice", "default": "empty", "group": "sim", "restart": True,
         "options": [
             {"value": "empty", "label": "All white"},
             {"value": "random", "label": "Random noise"},
             {"value": "blocks", "label": "Scattered blocks"},
         ],
         "help": "The classic highway emerges from an all-white board. Noise changes the transient, not the eventual pattern."},
        {"key": "density", "label": "Noise density", "type": "float", "min": 0.02, "max": 0.5, "step": 0.01,
         "default": 0.12, "group": "sim", "help": "Used only by the random and block initial boards."},
        {"key": "seed", "label": "Random seed", "type": "seed", "default": 9, "group": "sim",
         "help": "Reproducible noise and ant placement."},
    ]

    def init_state(self) -> None:
        h, w = self.config["height"], self.config["width"]
        rng = self.rng(self.config["seed"])
        grid = np.zeros((h, w), dtype=np.uint8)
        initial = self.config["initial"]
        if initial == "random":
            grid = (rng.random((h, w)) < self.config["density"]).astype(np.uint8)
        elif initial == "blocks":
            for _ in range(int(6 + self.config["density"] * 40)):
                cy, cx = int(rng.integers(0, h)), int(rng.integers(0, w))
                size = int(rng.integers(2, 7))
                grid[max(0, cy - size):cy + size, max(0, cx - size):cx + size] = 1
        self.grid = grid
        self.visited = np.zeros((h, w), dtype=bool)
        self.steps = 0
        n = self.config["ants"]
        self.ants = [
            [int(h // 2 + (i % 3) - 1), int(w // 2 + (i // 3) - 1), int(i % 4)]
            for i in range(n)
        ]
        for y, x, _ in self.ants:
            self.visited[y, x] = True

    def randomize(self) -> None:
        self.config["seed"] = int(np.random.default_rng().integers(0, 2**31 - 1))
        self.config["initial"] = "random"
        self.reset()

    def on_config(self, changed: list[str]) -> None:
        if "seed" in changed or "ant" in "".join(changed):
            self.reset()

    def advance(self) -> None:
        h, w = self.grid.shape
        wrap = self.config["wrap"]
        for ant in self.ants:
            y, x, d = ant
            if self.grid[y, x]:
                d = (d - 1) % 4
            else:
                d = (d + 1) % 4
            self.grid[y, x] = 1 - self.grid[y, x]
            self.visited[y, x] = True
            dy, dx = DIRECTIONS[d]
            ny, nx = y + dy, x + dx
            if wrap:
                ny %= h
                nx %= w
            else:
                ny = min(h - 1, max(0, ny))
                nx = min(w - 1, max(0, nx))
            ant[0], ant[1], ant[2] = ny, nx, d
        self.steps += len(self.ants)

    def clear(self) -> bool:
        self.grid.fill(0)
        self.visited.fill(False)
        self.steps = 0
        for ant in self.ants:
            self.visited[ant[0], ant[1]] = True
        return True

    def paint(self, nx: float, ny: float, brush: int = 2, value: int | None = None) -> bool:
        h, w = self.grid.shape
        x, y = int(nx * w), int(ny * h)
        r = max(0, int(brush))
        x0, x1 = max(0, x - r), min(w, x + r + 1)
        y0, y1 = max(0, y - r), min(h, y + r + 1)
        self.grid[y0:y1, x0:x1] = 1 if value is None else int(value)
        return True

    def display_grid(self) -> np.ndarray:
        display = self.grid.copy()
        for y, x, d in self.ants:
            display[y, x] = 2 + (d % 2)
        return display

    def frame_kind(self) -> int:
        return FRAME_U8

    def frame(self) -> tuple[int, bytes, int]:
        return FRAME_U8, self.display_grid().tobytes(), 0

    def stats(self) -> dict:
        return {
            "generation": self.generation,
            "steps": self.steps,
            "population": int(self.grid.sum()),
            "explored": int(self.visited.sum()),
            "explored_fraction": round(float(self.visited.mean()), 5),
            "ants": len(self.ants),
            "step_ms": round(self.last_step_ms, 3),
        }

    def metrics(self) -> dict:
        g = self.grid
        comp = connected_components(g)
        return {
            "population": int(g.sum()),
            "density": round(float(g.mean()), 5),
            "explored": int(self.visited.sum()),
            "activity": round(len(self.ants) / g.size, 6),
            "entropy": round(pattern_entropy(g, True), 4),
            "components": comp["count"],
            "steps": self.steps,
        }

    def render_spec(self) -> dict:
        h, w = self.grid.shape
        return {"mode": "u8", "width": int(w), "height": int(h),
                "paletteStates": 4, "wrap": bool(self.config["wrap"]),
                "interactive": True, "brushable": True, "ants": len(self.ants)}

    def preview(self, size: int = 72) -> dict:
        small = downsample(self.display_grid().astype(np.float32), size)
        h, w = small.shape
        return preview_payload("grid", np.rint(small).astype(np.uint8), {"w": int(w), "h": int(h), "states": 4})

    def serialize_state(self) -> dict[str, np.ndarray]:
        return {
            "grid": self.grid,
            "visited": self.visited,
            "ants": np.asarray(self.ants, dtype=np.int32),
            "steps": np.asarray([self.steps], dtype=np.int64),
        }

    def load_state(self, arrays: dict[str, np.ndarray]) -> None:
        self.grid = np.asarray(arrays["grid"], dtype=np.uint8)
        self.visited = np.asarray(arrays["visited"], dtype=bool)
        self.ants = np.asarray(arrays["ants"], dtype=np.int32).tolist()
        self.steps = int(np.asarray(arrays["steps"]).ravel()[0])
        self.config["height"], self.config["width"] = map(int, self.grid.shape)

    def perturb(self, amount: float = 0.0) -> None:
        if self.ants:
            h, w = self.grid.shape
            self.ants[0][1] = (self.ants[0][1] + 1) % w
            self.ants[0][0] = (self.ants[0][0] + 1) % h
