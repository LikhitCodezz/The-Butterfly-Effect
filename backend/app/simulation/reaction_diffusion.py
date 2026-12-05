"""Gray-Scott reaction-diffusion - two chemicals, endless organic pattern."""

from __future__ import annotations

import numpy as np

from ..metrics.core import connected_components, spatial_complexity, value_entropy
from .base import FRAME_U8, Experiment, downsample, preview_payload


class ReactionDiffusion(Experiment):
    ID = "reaction_diffusion"
    NAME = "Reaction-Diffusion"
    TAGLINE = "Chemistry that grows its own anatomy."
    SYNOPSIS = (
        "Two virtual chemicals diffuse at different rates while one catalyses the "
        "other's decay. Nothing tells the system what shape to make, yet corals, "
        "worms, spots and mazes appear."
    )
    CATEGORY = "Continuous fields"
    COMPLEXITY = "Intermediate"
    ACCENT = "magenta"
    PALETTE = "bioluminescence"
    MEDIA = "grid"
    INTERACTIVE = True
    STRUCTURAL = frozenset({"width", "height"})
    SPEED = {"default": 24, "min": 1, "max": 90, "unit": "steps/s", "label": "Steps / sec"}

    CONTROLS = [
        {"key": "width", "label": "Field width", "type": "int", "min": 96, "max": 288, "step": 32,
         "default": 192, "group": "sim", "restart": True, "help": "Samples across the chemical field."},
        {"key": "height", "label": "Field height", "type": "int", "min": 96, "max": 288, "step": 32,
         "default": 192, "group": "sim", "restart": True, "help": "Samples down the field."},
        {"key": "feed", "label": "Feed rate (f)", "type": "float", "min": 0.005, "max": 0.11, "step": 0.0005,
         "default": 0.0545, "group": "sim", "help": "How quickly chemical A is replenished. Shifts the system between pattern families."},
        {"key": "kill", "label": "Kill rate (k)", "type": "float", "min": 0.03, "max": 0.075, "step": 0.0001,
         "default": 0.062, "group": "sim", "help": "How quickly B is removed. Together with f it selects spots, stripes, worms or chaos."},
        {"key": "dA", "label": "Diffusion A", "type": "float", "min": 0.2, "max": 1.4, "step": 0.02,
         "default": 1.0, "group": "advanced", "help": "Spread rate of A. Must stay above dB/2 for stable patterns."},
        {"key": "dB", "label": "Diffusion B", "type": "float", "min": 0.15, "max": 0.9, "step": 0.01,
         "default": 0.5, "group": "advanced", "help": "Spread rate of the activator. Slower diffusion sharpens structures."},
        {"key": "dt", "label": "Time step", "type": "float", "min": 0.2, "max": 1.4, "step": 0.05,
         "default": 1.0, "group": "advanced", "help": "Integration step. Above ~1.4 the explicit scheme can become unstable."},
        {"key": "seed_mode", "label": "Seeding", "type": "choice", "default": "blobs", "group": "sim", "restart": True,
         "options": [
             {"value": "blobs", "label": "Random droplets"},
             {"value": "center", "label": "Single seed"},
             {"value": "ring", "label": "Ring of seeds"},
             {"value": "noise", "label": "Fine noise"},
         ],
         "help": "Symmetry breaking: a perfectly uniform field would never pattern. The seed decides where structure begins."},
        {"key": "seed", "label": "Random seed", "type": "seed", "default": 2024, "group": "sim",
         "help": "Reproduces the droplet placement exactly."},
    ]

    def init_state(self) -> None:
        h, w = self.config["height"], self.config["width"]
        rng = self.rng(self.config["seed"])
        self.A = np.ones((h, w), dtype=np.float32)
        self.B = np.zeros((h, w), dtype=np.float32)
        mode = self.config["seed_mode"]
        if mode == "center":
            cy, cx = h // 2, w // 2
            self.B[cy - 6:cy + 6, cx - 6:cx + 6] = 1.0
            self.A[cy - 6:cy + 6, cx - 6:cx + 6] = 0.35
        elif mode == "ring":
            for angle in np.linspace(0, 2 * np.pi, 7, endpoint=False):
                cy = int(h / 2 + np.sin(angle) * h * 0.28)
                cx = int(w / 2 + np.cos(angle) * w * 0.28)
                self._drop(cy, cx, max(4, h // 26))
        elif mode == "noise":
            mask = rng.random((h, w)) < 0.06
            self.B[mask] = 0.9
            self.A[mask] = 0.4
        else:
            count = 9 + int(self.config["seed"] % 5)
            for _ in range(count):
                cy = int(rng.integers(h // 10, h - h // 10))
                cx = int(rng.integers(w // 10, w - w // 10))
                self._drop(cy, cx, int(rng.integers(max(3, h // 40), max(6, h // 14))))
        self._prevB = self.B.copy()
        self._change = 0.0

    def _drop(self, cy: int, cx: int, radius: int) -> None:
        h, w = self.B.shape
        y0, y1 = max(0, cy - radius), min(h, cy + radius)
        x0, x1 = max(0, cx - radius), min(w, cx + radius)
        if y0 >= y1 or x0 >= x1:
            return
        yy, xx = np.mgrid[y0:y1, x0:x1]
        mask = (yy - cy) ** 2 + (xx - cx) ** 2 <= radius * radius
        self.B[y0:y1, x0:x1][mask] = 1.0
        self.A[y0:y1, x0:x1][mask] = 0.45

    def randomize(self) -> None:
        self.config["seed"] = int(np.random.default_rng().integers(0, 2**31 - 1))
        self.reset()

    def on_config(self, changed: list[str]) -> None:
        if "seed" in changed or "seed_mode" in changed:
            self.reset()

    @staticmethod
    def _laplacian(field: np.ndarray) -> np.ndarray:
        """Karl Sims' 9-point isotropic Laplacian with wrap-around edges."""
        out = -field
        out += 0.2 * (
            np.roll(field, 1, 0) + np.roll(field, -1, 0)
            + np.roll(field, 1, 1) + np.roll(field, -1, 1)
        )
        out += 0.05 * (
            np.roll(np.roll(field, 1, 0), 1, 1) + np.roll(np.roll(field, 1, 0), -1, 1)
            + np.roll(np.roll(field, -1, 0), 1, 1) + np.roll(np.roll(field, -1, 0), -1, 1)
        )
        return out

    def advance(self) -> None:
        cfg = self.config
        f, k, dt = cfg["feed"], cfg["kill"], cfg["dt"]
        A, B = self.A, self.B
        reaction = A * B * B
        lapA = self._laplacian(A)
        lapB = self._laplacian(B)
        newA = A + (cfg["dA"] * lapA - reaction + f * (1.0 - A)) * dt
        newB = B + (cfg["dB"] * lapB + reaction - (f + k) * B) * dt
        np.clip(newA, 0.0, 1.0, out=A)
        np.clip(newB, 0.0, 1.0, out=B)
        self._change = float(np.abs(B - self._prevB).mean())
        np.copyto(self._prevB, B)

    def clear(self) -> bool:
        self.A.fill(1.0)
        self.B.fill(0.0)
        np.copyto(self._prevB, self.B)
        self._change = 0.0
        return True

    def paint(self, nx: float, ny: float, brush: int = 6, value: int | None = None) -> bool:
        h, w = self.B.shape
        cx, cy = int(nx * w), int(ny * h)
        radius = max(2, int(brush))
        y0, y1 = max(0, cy - radius), min(h, cy + radius + 1)
        x0, x1 = max(0, cx - radius), min(w, cx + radius + 1)
        if y0 >= y1 or x0 >= x1:
            return False
        yy, xx = np.mgrid[y0:y1, x0:x1]
        mask = (yy - cy) ** 2 + (xx - cx) ** 2 <= radius * radius
        self.B[y0:y1, x0:x1][mask] = 1.0
        self.A[y0:y1, x0:x1][mask] = 0.35
        return True

    def _render_u8(self) -> np.ndarray:
        return np.clip(self.B * 560.0, 0, 255).astype(np.uint8)

    def frame_kind(self) -> int:
        return FRAME_U8

    def frame(self) -> tuple[int, bytes, int]:
        return FRAME_U8, self._render_u8().tobytes(), 0

    def stats(self) -> dict:
        return {
            "generation": self.generation,
            "population": round(float(self.B.mean()), 4),
            "coverage": round(float((self.B > 0.2).mean()), 4),
            "changed": round(self._change, 6),
            "step_ms": round(self.last_step_ms, 3),
        }

    def metrics(self) -> dict:
        mask = (self.B > 0.2).astype(np.uint8)
        comp = connected_components(mask)
        return {
            "population": round(float(self.B.mean() * 100), 3),
            "density": round(float((self.B > 0.2).mean()), 4),
            "activity": round(self._change * 1000, 4),
            "entropy": round(value_entropy(self.B, bins=32), 4),
            "components": comp["count"],
            "complexity": round(spatial_complexity(self.B), 4),
        }

    def render_spec(self) -> dict:
        h, w = self.B.shape
        return {"mode": "u8", "width": int(w), "height": int(h), "smooth": True,
                "interactive": True, "brushable": True, "gain": 560}

    def preview(self, size: int = 72) -> dict:
        small = downsample(self.B, size)
        return preview_payload("grid", np.clip(small * 560.0, 0, 255).astype(np.uint8),
                               {"w": int(small.shape[1]), "h": int(small.shape[0]), "field": True})

    def serialize_state(self) -> dict[str, np.ndarray]:
        return {"A": self.A, "B": self.B}

    def load_state(self, arrays: dict[str, np.ndarray]) -> None:
        self.A = np.asarray(arrays["A"], dtype=np.float32)
        self.B = np.asarray(arrays["B"], dtype=np.float32)
        self._prevB = self.B.copy()
        self.config["height"], self.config["width"] = map(int, self.B.shape)

    def perturb(self, amount: float = 0.002) -> None:
        h, w = self.B.shape
        self.B[h // 2, w // 2] = min(1.0, self.B[h // 2, w // 2] + amount)
