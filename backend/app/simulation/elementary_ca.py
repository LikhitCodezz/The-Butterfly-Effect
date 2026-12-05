"""Elementary cellular automata - all 256 Wolfram rules in one dimension."""

from __future__ import annotations

import numpy as np

from ..metrics.core import pattern_entropy, value_entropy
from .base import FRAME_ROWS, Experiment, downsample, pack_rows, preview_payload


class ElementaryCA(Experiment):
    ID = "eca"
    NAME = "Elementary Cellular Automata"
    TAGLINE = "Every rule is a universe."
    SYNOPSIS = (
        "A single row of cells updates from three neighbours, and each rule number "
        "from 0 to 255 draws a different world: blank, periodic, nested or "
        "computationally universal."
    )
    CATEGORY = "Cellular automata"
    COMPLEXITY = "Introductory"
    ACCENT = "mint"
    PALETTE = "spectral"
    MEDIA = "grid"
    INTERACTIVE = True
    STRUCTURAL = frozenset({"width", "init"})
    SPEED = {"default": 24, "min": 1, "max": 200, "unit": "rows/s", "label": "Rows / sec"}

    CONTROLS = [
        {"key": "rule", "label": "Wolfram rule", "type": "int", "min": 0, "max": 255, "step": 1,
         "default": 30, "group": "sim", "restart": True,
         "help": "Eight possible neighbourhoods, one bit each: the rule number is those bits read as binary."},
        {"key": "width", "label": "Row width", "type": "int", "min": 96, "max": 640, "step": 32,
         "default": 384, "group": "sim", "restart": True, "help": "Number of cells in each generation."},
        {"key": "init", "label": "Initial row", "type": "choice", "default": "single", "group": "sim", "restart": True,
         "options": [
             {"value": "single", "label": "Single cell"},
             {"value": "random", "label": "Random row"},
             {"value": "block", "label": "Centre block"},
             {"value": "alternating", "label": "Alternating"},
         ],
         "help": "Rule 30 from one cell is the classic chaotic triangle. Random rows expose different transients."},
        {"key": "density", "label": "Row density", "type": "float", "min": 0.05, "max": 0.95, "step": 0.01,
         "default": 0.5, "group": "sim", "help": "Used by the random initial row."},
        {"key": "wrap", "label": "Wrap edges", "type": "bool", "default": False, "group": "sim",
         "help": "Off (standard): cells beyond the edge are treated as dead. On: the row is a ring."},
        {"key": "seed", "label": "Random seed", "type": "seed", "default": 7, "group": "sim",
         "help": "Reproduces the random initial row."},
    ]

    def init_state(self) -> None:
        w = self.config["width"]
        rng = self.rng(self.config["seed"])
        row = np.zeros(w, dtype=np.uint8)
        mode = self.config["init"]
        if mode == "single":
            row[w // 2] = 1
        elif mode == "random":
            row = (rng.random(w) < self.config["density"]).astype(np.uint8)
        elif mode == "block":
            row[max(0, w // 2 - 3):w // 2 + 4] = 1
        else:
            row[::2] = 1
        self.row = row
        self.rule_table = np.array([(self.config["rule"] >> i) & 1 for i in range(8)], dtype=np.uint8)
        self._pending: list[np.ndarray] = [row.copy()]
        self._history: list[np.ndarray] = [row.copy()]
        self._changes = 0

    def randomize(self) -> None:
        self.config["seed"] = int(np.random.default_rng().integers(0, 2**31 - 1))
        self.config["init"] = "random"
        self.reset()

    def on_config(self, changed: list[str]) -> None:
        if "rule" in changed:
            self.rule_table = np.array([(self.config["rule"] >> i) & 1 for i in range(8)], dtype=np.uint8)

    def advance(self) -> None:
        row = self.row
        if self.config["wrap"]:
            left = np.roll(row, 1)
            right = np.roll(row, -1)
        else:
            left = np.concatenate(([0], row[:-1]))
            right = np.concatenate((row[1:], [0]))
        idx = (left.astype(np.uint16) << 2) | (row.astype(np.uint16) << 1) | right.astype(np.uint16)
        nxt = self.rule_table[idx]
        self._changes = int(np.count_nonzero(nxt != row))
        self.row = nxt
        self._pending.append(nxt.copy())
        self._history.append(nxt.copy())
        if len(self._history) > 512:
            del self._history[: len(self._history) - 512]

    def clear(self) -> bool:
        self.row = np.zeros_like(self.row)
        self._pending = [self.row.copy()]
        self._history = [self.row.copy()]
        self._changes = 0
        return True

    def paint(self, nx: float, ny: float, brush: int = 2, value: int | None = None) -> bool:
        w = self.config["width"]
        x = int(nx * w)
        r = max(0, int(brush))
        self.row[max(0, x - r):min(w, x + r + 1)] = 1
        self._pending.append(self.row.copy())
        self._history.append(self.row.copy())
        return True

    def frame_kind(self) -> int:
        return FRAME_ROWS

    def frame(self) -> tuple[int, bytes, int]:
        rows = self._pending
        self._pending = []
        if not rows:
            rows = [self.row]
        return FRAME_ROWS, pack_rows(np.asarray(rows, dtype=np.uint8)), 0

    def stats(self) -> dict:
        return {
            "generation": self.generation,
            "population": int(self.row.sum()),
            "changed": self._changes,
            "density": round(float(self.row.mean()), 4),
            "step_ms": round(self.last_step_ms, 3),
        }

    def metrics(self) -> dict:
        window = np.asarray(self._history[-64:], dtype=np.uint8)
        return {
            "population": int(self.row.sum()),
            "density": round(float(self.row.mean()), 5),
            "activity": round(self._changes / max(1, self.row.size), 5),
            "entropy": round(value_entropy(window, bins=8), 4),
            "complexity": round(pattern_entropy(window, bool(self.config["wrap"])), 4),
        }

    def render_spec(self) -> dict:
        return {"mode": "rows", "width": int(self.config["width"]), "height": None,
                "interactive": True, "brushable": False}

    def preview(self, size: int = 72) -> dict:
        rows = np.asarray(self._history[-size:], dtype=np.float32)
        if rows.shape[0] < size:
            pad = np.zeros((size - rows.shape[0], rows.shape[1]), dtype=np.float32)
            rows = np.vstack([pad, rows])
        small = downsample(rows, size)
        h, w = small.shape
        return preview_payload("grid", (np.clip(small, 0, 1) * 255).astype(np.uint8), {"w": int(w), "h": int(h), "binary": True})

    def serialize_state(self) -> dict[str, np.ndarray]:
        return {"row": self.row, "history": np.asarray(self._history[-512:], dtype=np.uint8)}

    def load_state(self, arrays: dict[str, np.ndarray]) -> None:
        self.row = np.asarray(arrays["row"], dtype=np.uint8)
        self.config["width"] = int(self.row.size)
        self._history = [np.asarray(r, dtype=np.uint8) for r in np.asarray(arrays["history"])]
        self._pending = []
        self._changes = 0

    def perturb(self, amount: float = 0.0) -> None:
        w = self.config["width"]
        self.row[w // 2] = 1 - self.row[w // 2]
        self._pending.append(self.row.copy())
        self._history.append(self.row.copy())
