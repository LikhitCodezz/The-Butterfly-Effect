"""Shared experiment abstraction for The Butterfly Engine.

Every experiment is a self-contained numerical model with:
  * a declarative control specification (used to build the real UI),
  * its own initialisation, update rule, frame encoder and metrics,
  * deterministic initialisation from an integer seed.

The transport is deliberately dumb: experiments emit a compact binary frame
(one header + payload) that the browser renders without any knowledge of the
underlying physics.
"""

from __future__ import annotations

import base64
import math
import struct
import time
from typing import Any, ClassVar, Iterable

import numpy as np

# --- frame kinds -----------------------------------------------------------
FRAME_BITS = 1   # packed 1-bit rows, shape (h, w)
FRAME_U8 = 2     # one uint8 per cell, shape (h, w)
FRAME_BOIDS = 3  # float32 points (n, 4): x, y, vx, vy  (normalised 0..1 space)
FRAME_TRAIL = 4  # float32 points (m, 3): x, y, z
FRAME_ROWS = 5   # packed 1-bit rows for elementary automata, chronologically
FRAME_NONE = 6   # no streamed frame (client-rendered, e.g. Mandelbrot)

FRAME_NAMES = {
    FRAME_BITS: "bits",
    FRAME_U8: "u8",
    FRAME_BOIDS: "boids",
    FRAME_TRAIL: "trail",
    FRAME_ROWS: "rows",
    FRAME_NONE: "none",
}

HEADER = struct.Struct("<BBHIII")


class ConfigError(ValueError):
    """Raised when a requested configuration is not valid."""


def encode_frame(kind: int, generation: int, payload: bytes, flags: int = 0) -> bytes:
    """16 byte header: kind, flags, reserved, generation, payload length, reserved."""
    return HEADER.pack(kind, flags, 0, int(generation) & 0xFFFFFFFF, len(payload), 0) + payload


def pack_bits(grid: np.ndarray) -> bytes:
    """Pack a 2-D boolean/uint8 grid into row-major bits (rows padded to bytes)."""
    arr = np.ascontiguousarray((grid != 0).astype(np.uint8))
    h, w = arr.shape
    if w % 8:
        arr = np.pad(arr, ((0, 0), (0, 8 - (w % 8))), mode="constant")
    return np.packbits(arr, axis=1).tobytes()


def pack_rows(rows: np.ndarray) -> bytes:
    """Pack (n, w) rows of bits (rows padded to whole bytes)."""
    arr = np.ascontiguousarray((rows != 0).astype(np.uint8))
    n, w = arr.shape
    if w % 8:
        arr = np.pad(arr, ((0, 0), (0, 8 - (w % 8))), mode="constant")
    return np.packbits(arr, axis=1).tobytes()


def b64_array(arr: np.ndarray) -> str:
    return base64.b64encode(np.ascontiguousarray(arr).tobytes()).decode("ascii")


def preview_payload(kind: str, array: np.ndarray, meta: dict | None = None) -> dict:
    """Compact preview used by cards, galleries and the archive.

    Previews are downsampled *real* simulation data, rendered by the same
    palette code as the live view. Nothing here is an illustration.
    """
    out = {"kind": kind, "data": b64_array(array)}
    if meta:
        out.update(meta)
    return out


def _option_values(spec: dict) -> list:
    return [o["value"] if isinstance(o, dict) else o for o in spec.get("options", [])]


def normalize_controls(controls: Iterable[dict], config: dict | None) -> dict:
    """Validate + clamp a configuration against a control specification."""
    supplied = dict(config or {})
    out: dict[str, Any] = {}
    for spec in controls:
        key = spec["key"]
        kind = spec["type"]
        value = supplied.get(key, spec.get("default"))
        if kind in ("int", "float"):
            try:
                num = float(value)
            except (TypeError, ValueError):
                raise ConfigError(f"'{spec['label']}' must be a number") from None
            if not math.isfinite(num):
                raise ConfigError(f"'{spec['label']}' must be finite")
            lo, hi = spec.get("min"), spec.get("max")
            if lo is not None:
                num = max(float(lo), num)
            if hi is not None:
                num = min(float(hi), num)
            out[key] = int(round(num)) if kind == "int" else float(num)
        elif kind == "bool":
            if isinstance(value, bool):
                out[key] = value
            else:
                out[key] = str(value).strip().lower() in ("1", "true", "yes", "on")
        elif kind == "choice":
            options = _option_values(spec)
            if value not in options:
                raise ConfigError(
                    f"'{spec['label']}' must be one of {', '.join(map(str, options))}"
                )
            out[key] = value
        elif kind == "seed":
            try:
                out[key] = int(value) & 0xFFFFFFFF
            except (TypeError, ValueError):
                raise ConfigError(f"'{spec['label']}' must be an integer seed") from None
        else:  # text
            out[key] = str(value)[:64]
    return out


def default_config(controls: Iterable[dict]) -> dict:
    return {spec["key"]: spec.get("default") for spec in controls}


class Experiment:
    """Base class for all simulations."""

    ID: ClassVar[str] = "base"
    NAME: ClassVar[str] = "Base"
    TAGLINE: ClassVar[str] = ""
    SYNOPSIS: ClassVar[str] = ""
    CATEGORY: ClassVar[str] = "Cellular automata"
    COMPLEXITY: ClassVar[str] = "Introductory"
    ACCENT: ClassVar[str] = "cyan"
    PALETTE: ClassVar[str] = "aurora"
    MEDIA: ClassVar[str] = "grid"          # grid | agents | curve | gpu
    CONTROLS: ClassVar[list[dict]] = []
    STRUCTURAL: ClassVar[frozenset[str]] = frozenset()
    #: keys that invalidate the accumulated display history but not the config
    FRAME_SIZE: ClassVar[tuple[int, int] | None] = None
    INTERACTIVE: ClassVar[bool] = False
    STATIC: ClassVar[bool] = False
    SPEED: ClassVar[dict] = {"default": 12, "min": 1, "max": 120, "unit": "gen/s", "label": "Generations / sec"}

    def __init__(self, config: dict | None = None):
        self.config = normalize_controls(self.CONTROLS, config)
        self.generation = 0
        self.last_step_ms = 0.0
        self.created_at = time.time()
        self._prev_change = 0.0
        self.reset()

    # -- lifecycle ---------------------------------------------------------
    def reset(self) -> None:
        self.generation = 0
        self.init_state()

    def init_state(self) -> None:  # pragma: no cover - abstract
        raise NotImplementedError

    def advance(self) -> None:  # pragma: no cover - abstract
        raise NotImplementedError

    def step(self, n: int = 1) -> None:
        n = max(1, min(int(n), 500))
        t0 = time.perf_counter()
        for _ in range(n):
            self.advance()
            self.generation += 1
        self.last_step_ms = (time.perf_counter() - t0) * 1000.0

    def on_config(self, changed: list[str]) -> None:
        """Hook for parameters that can change without a rebuild."""

    def apply(self, patch: dict) -> dict:
        merged = {**self.config, **patch}
        new_config = normalize_controls(self.CONTROLS, merged)
        changed = [k for k in new_config if new_config[k] != self.config[k]]
        structural = any(k in self.STRUCTURAL for k in changed)
        self.config = new_config
        if structural:
            self.reset()
        else:
            self.on_config(changed)
        return {"reset": structural, "changed": changed}

    def randomize(self) -> None:
        self.config["seed"] = int(np.random.default_rng().integers(0, 2**31 - 1))

    # -- interaction -------------------------------------------------------
    def paint(self, nx: float, ny: float, brush: int = 2, value: int | None = None) -> bool:
        return False

    def clear(self) -> bool:
        """Empty the board where that concept makes sense."""
        return False

    # -- data out ----------------------------------------------------------
    def frame(self) -> tuple[int, bytes, int]:
        raise NotImplementedError

    def stats(self) -> dict:
        return {"generation": self.generation}

    def metrics(self) -> dict:
        return {}

    def preview(self, size: int = 72) -> dict:
        raise NotImplementedError

    def serialize_state(self) -> dict[str, np.ndarray]:
        return {}

    def load_state(self, arrays: dict[str, np.ndarray]) -> None:
        raise NotImplementedError

    # -- metadata ----------------------------------------------------------
    def render_spec(self) -> dict:
        return {"mode": FRAME_NAMES.get(self.frame_kind(), "none")}

    def frame_kind(self) -> int:
        return FRAME_NONE

    def describe(self) -> dict:
        return {
            "id": self.ID,
            "name": self.NAME,
            "tagline": self.TAGLINE,
            "synopsis": self.SYNOPSIS,
            "category": self.CATEGORY,
            "complexity": self.COMPLEXITY,
            "accent": self.ACCENT,
            "palette": self.PALETTE,
            "media": self.MEDIA,
            "interactive": self.INTERACTIVE,
            "static": self.STATIC,
            "speed": self.SPEED,
            "controls": self.CONTROLS,
            "config": self.config,
            "render": self.render_spec(),
        }

    def meta(self) -> dict:
        return {
            "id": self.ID,
            "name": self.NAME,
            "generation": self.generation,
            "config": self.config,
            "render": self.render_spec(),
            "stats": self.stats(),
            "metrics": self.metrics(),
        }

    # -- helpers -----------------------------------------------------------
    @staticmethod
    def rng(seed: int) -> np.random.Generator:
        return np.random.default_rng(int(seed) & 0xFFFFFFFF)

    def _result(self) -> int:
        return self.generation


def scale_to_u8(field: np.ndarray, lo: float | None = None, hi: float | None = None) -> np.ndarray:
    lo = float(field.min()) if lo is None else lo
    hi = float(field.max()) if hi is None else hi
    if not math.isfinite(lo) or not math.isfinite(hi) or hi - lo < 1e-9:
        return np.zeros(field.shape, dtype=np.uint8)
    return np.clip((field - lo) / (hi - lo) * 255.0, 0, 255).astype(np.uint8)


def downsample(grid: np.ndarray, size: int) -> np.ndarray:
    """Area-average downsample a 2-D array to at most `size` on the long edge."""
    h, w = grid.shape
    factor = max(1, int(math.ceil(max(h, w) / size)))
    if factor == 1:
        return grid.astype(np.float32)
    ph, pw = (-h) % factor, (-w) % factor
    if ph or pw:
        grid = np.pad(grid, ((0, ph), (0, pw)), mode="edge")
    hh, ww = grid.shape[0] // factor, grid.shape[1] // factor
    return grid.astype(np.float32).reshape(hh, factor, ww, factor).mean(axis=(1, 3))
