"""Experiment registry and preview cache."""

from __future__ import annotations

import threading

from .base import Experiment
from .boids import Boids
from .brians_brain import BriansBrain
from .elementary_ca import ElementaryCA
from .game_of_life import GameOfLife
from .langtons_ant import LangtonsAnt
from .lorenz import Lorenz
from .mandelbrot import Mandelbrot
from .reaction_diffusion import ReactionDiffusion

EXPERIMENTS: dict[str, type[Experiment]] = {
    cls.ID: cls for cls in (
        GameOfLife, BriansBrain, LangtonsAnt, ElementaryCA,
        ReactionDiffusion, Boids, Mandelbrot, Lorenz,
    )
}

ORDER = ["life", "brians_brain", "langtons_ant", "eca",
         "reaction_diffusion", "boids", "mandelbrot", "lorenz"]

_preview_cache: dict[str, dict] = {}
_preview_lock = threading.Lock()


def get_class(experiment_id: str) -> type[Experiment]:
    try:
        return EXPERIMENTS[experiment_id]
    except KeyError:
        raise KeyError(f"Unknown experiment '{experiment_id}'") from None


def create(experiment_id: str, config: dict | None = None) -> Experiment:
    return get_class(experiment_id)(config)


PREVIEW_CONFIGS: dict[str, tuple[dict, int]] = {
    "life": ({"width": 96, "height": 96, "pattern": "random", "density": 0.36}, 55),
    "brians_brain": ({"width": 96, "height": 96, "density": 0.2}, 45),
    "langtons_ant": ({"width": 128, "height": 128}, 16000),
    "eca": ({"width": 192, "rule": 30, "init": "single"}, 80),
    "reaction_diffusion": ({"width": 104, "height": 104, "feed": 0.0545, "kill": 0.062}, 340),
    "boids": ({"count": 200, "seed": 11}, 110),
    "mandelbrot": ({"span": 3.0, "max_iter": 320}, 0),
    "lorenz": ({}, 0),
}


def preview_for(experiment_id: str) -> dict:
    with _preview_lock:
        if experiment_id in _preview_cache:
            return _preview_cache[experiment_id]
    cls = get_class(experiment_id)
    override, steps = PREVIEW_CONFIGS.get(experiment_id, ({}, 0))
    exp = cls({**cls_defaults(cls), **override})
    if steps:
        exp.step(steps)
    data = exp.preview(72)
    data["accent"] = cls.ACCENT
    data["palette"] = cls.PALETTE
    with _preview_lock:
        _preview_cache[experiment_id] = data
    return data


def cls_defaults(cls: type[Experiment]) -> dict:
    return {spec["key"]: spec.get("default") for spec in cls.CONTROLS}


def catalogue(include_previews: bool = True) -> list[dict]:
    items = []
    for exp_id in ORDER:
        cls = EXPERIMENTS[exp_id]
        item = {
            "id": cls.ID,
            "name": cls.NAME,
            "tagline": cls.TAGLINE,
            "synopsis": cls.SYNOPSIS,
            "category": cls.CATEGORY,
            "complexity": cls.COMPLEXITY,
            "accent": cls.ACCENT,
            "palette": cls.PALETTE,
            "media": cls.MEDIA,
            "interactive": cls.INTERACTIVE,
            "static": getattr(cls, "STATIC", False),
            "speed": getattr(cls, "SPEED", {}),
            "controls": cls.CONTROLS,
            "defaults": cls_defaults(cls),
        }
        if include_previews:
            try:
                item["preview"] = preview_for(exp_id)
            except Exception as exc:  # preview failure must not break the catalogue
                item["preview"] = {"kind": "none", "error": str(exc)}
        items.append(item)
    return items
