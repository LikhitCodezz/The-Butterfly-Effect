"""Deterministic Butterfly comparisons with recorded checkpoints.

Both systems are created from the same configuration and seed. Only the chosen
intervention is applied to the right-hand copy. Nothing here estimates chaos:
the verdict is derived from the measured divergence trajectory.
"""

from __future__ import annotations

import base64
import threading
from dataclasses import dataclass

import numpy as np

from .randomness import Randomness
from .simulation import create
from .simulation.base import preview_payload

COMPARABLE = ("life", "brians_brain", "langtons_ant", "eca", "reaction_diffusion", "boids", "lorenz")

INTERVENTIONS: dict[str, list[dict]] = {
    "life": [
        {"type": "toggle_cell", "label": "Toggle one cell", "description": "Flip the state of a single central cell.", "magnitude": 1, "unit": "cell"},
        {"type": "cluster", "label": "Toggle a 3×3 cluster", "description": "Flip nine adjacent cells at once.", "magnitude": 9, "unit": "cells"},
        {"type": "remove_cell", "label": "Remove a living cell", "description": "Turn the nearest living cell near the centre off.", "magnitude": 1, "unit": "cell"},
        {"type": "add_cell", "label": "Add a cell", "description": "Turn the nearest empty central cell on.", "magnitude": 1, "unit": "cell"},
    ],
    "brians_brain": [
        {"type": "toggle_cell", "label": "Toggle one cell", "description": "Change one cell’s state at the centre.", "magnitude": 1, "unit": "cell"},
        {"type": "cluster", "label": "Toggle a 3×3 cluster", "description": "Inject a small excitable patch.", "magnitude": 9, "unit": "cells"},
    ],
    "eca": [
        {"type": "toggle_cell", "label": "Change one initial cell", "description": "Flip one bit in the first row.", "magnitude": 1, "unit": "bit"},
        {"type": "cluster", "label": "Change a small region", "description": "Flip five adjacent initial bits.", "magnitude": 5, "unit": "bits"},
    ],
    "langtons_ant": [
        {"type": "starting_position", "label": "Move the starting cell", "description": "Shift the ant one cell away from its original position.", "magnitude": 1, "unit": "cell"},
        {"type": "direction", "label": "Turn the initial direction", "description": "Rotate the ant 90° before it starts.", "magnitude": 90, "unit": "degrees"},
        {"type": "toggle_cell", "label": "Toggle a board cell", "description": "Flip one cell under the starting position.", "magnitude": 1, "unit": "cell"},
    ],
    "reaction_diffusion": [
        {"type": "inject", "label": "Inject chemical B", "description": "Add a soft Gaussian concentration at the centre.", "magnitude": 0.02, "unit": "concentration", "min": 0.0001, "max": 0.2, "step": 0.0001},
        {"type": "region", "label": "Change a small region", "description": "Add concentration over a 9×9 square.", "magnitude": 0.02, "unit": "concentration", "min": 0.0001, "max": 0.2, "step": 0.0001},
    ],
    "boids": [
        {"type": "position", "label": "Shift one agent", "description": "Move one agent slightly at initialisation.", "magnitude": 0.02, "unit": "world units", "min": 1e-5, "max": 0.2, "step": 1e-5},
        {"type": "velocity", "label": "Nudge one velocity", "description": "Add a small velocity to one agent.", "magnitude": 0.002, "unit": "velocity", "min": 1e-6, "max": 0.05, "step": 1e-6},
    ],
    "lorenz": [
        {"type": "x", "label": "Change x", "description": "Offset the initial x coordinate.", "magnitude": 1e-6, "unit": "coordinate", "min": 1e-9, "max": 0.1, "step": 1e-6},
        {"type": "y", "label": "Change y", "description": "Offset the initial y coordinate.", "magnitude": 1e-6, "unit": "coordinate", "min": 1e-9, "max": 0.1, "step": 1e-6},
        {"type": "z", "label": "Change z", "description": "Offset the initial z coordinate.", "magnitude": 1e-6, "unit": "coordinate", "min": 1e-9, "max": 0.1, "step": 1e-6},
    ],
}

GRID_IDS = {"life", "brians_brain", "langtons_ant"}
TINY = {"life": 0.002, "brians_brain": 0.002, "langtons_ant": 0.002, "eca": 0.004,
        "reaction_diffusion": 0.0002, "boids": 1e-4, "lorenz": 0.01}
UNITS = {"life": "fraction of cells", "brians_brain": "fraction of cells",
         "langtons_ant": "fraction of cells", "eca": "fraction of newest rows",
         "reaction_diffusion": "mean |ΔB|", "boids": "mean displacement",
         "lorenz": "phase-space distance"}


def interventions_for(experiment: str) -> dict:
    return {"experiment": experiment, "items": INTERVENTIONS.get(experiment, []),
            "units": UNITS.get(experiment, "difference")}


def divergence(experiment: str, left, right) -> float:
    if experiment == "life" or experiment == "brians_brain" or experiment == "langtons_ant":
        a = np.asarray(left.serialize_state()["grid"])
        b = np.asarray(right.serialize_state()["grid"])
        if a.shape != b.shape or a.size == 0:
            return 0.0
        return float(np.count_nonzero(a != b) / a.size)
    if experiment == "eca":
        a = np.asarray(left.serialize_state()["row"], dtype=np.int16)
        b = np.asarray(right.serialize_state()["row"], dtype=np.int16)
        n = min(a.size, b.size)
        return float(np.count_nonzero(a[:n] != b[:n]) / max(1, n))
    if experiment == "reaction_diffusion":
        a = np.asarray(left.serialize_state()["B"], dtype=np.float64)
        b = np.asarray(right.serialize_state()["B"], dtype=np.float64)
        return float(np.mean(np.abs(a - b))) if a.shape == b.shape and a.size else 0.0
    if experiment == "boids":
        a = np.asarray(left.serialize_state()["pos"], dtype=np.float64)
        b = np.asarray(right.serialize_state()["pos"], dtype=np.float64)
        n = min(len(a), len(b))
        return float(np.mean(np.linalg.norm(a[:n] - b[:n], axis=1))) if n else 0.0
    if experiment == "lorenz":
        a = np.asarray(left.serialize_state()["pos"], dtype=np.float64)
        b = np.asarray(right.serialize_state()["pos"], dtype=np.float64)
        return float(np.linalg.norm(a - b))
    return 0.0


def _diff_preview(experiment: str, left, right) -> dict | None:
    if experiment in GRID_IDS:
        a = np.asarray(left.serialize_state()["grid"])
        b = np.asarray(right.serialize_state()["grid"])
        if a.shape != b.shape or a.size == 0:
            return None
        diff = (a != b).astype(np.uint8)
        packed = np.packbits(diff.ravel()).tobytes()
        return preview_payload("grid", diff, {"w": int(diff.shape[1]), "h": int(diff.shape[0]),
                                              "binary": True, "packed": True,
                                              "data": base64.b64encode(packed).decode("ascii")})
    if experiment == "reaction_diffusion":
        a = np.asarray(left.serialize_state()["B"], dtype=np.float32)
        b = np.asarray(right.serialize_state()["B"], dtype=np.float32)
        if a.shape != b.shape or a.size == 0:
            return None
        diff = np.abs(a - b)
        scale = max(1e-6, float(diff.max()))
        field = np.clip(diff / scale * 255.0, 0, 255).astype(np.uint8)
        return preview_payload("grid", field, {"w": int(field.shape[1]), "h": int(field.shape[0]), "field": True})
    return None


def _grid_state(sim) -> np.ndarray:
    return np.asarray(sim.serialize_state().get("grid"))


def apply_intervention(experiment: str, sim, kind: str, magnitude: float, cell: list[int] | None = None) -> dict:
    """Apply one controlled change to `sim` and describe it in real values."""
    state = sim.serialize_state()
    detail = {"type": kind, "magnitude": magnitude, "unit": "cell", "location": None,
              "before": None, "after": None, "delta": None, "cells_changed": 0}

    if experiment in GRID_IDS:
        grid = np.asarray(state["grid"]).copy()
        h, w = grid.shape
        y = int(cell[0]) if cell else h // 2
        x = int(cell[1]) if cell else w // 2
        y = min(h - 1, max(0, y))
        x = min(w - 1, max(0, x))
        if kind == "cluster" or kind == "region":
            r = 1 if kind == "cluster" else 2
            y0, y1 = max(0, y - r), min(h, y + r + 1)
            x0, x1 = max(0, x - r), min(w, x + r + 1)
            before = int(np.count_nonzero(grid[y0:y1, x0:x1]))
            if experiment == "langtons_ant":
                grid[y0:y1, x0:x1] = 1
            else:
                grid[y0:y1, x0:x1] = 1 - grid[y0:y1, x0:x1]
            after = int(np.count_nonzero(grid[y0:y1, x0:x1]))
            detail.update(cells_changed=int((y1 - y0) * (x1 - x0)), location={"x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0},
                          before=before, after=after, delta=after - before)
        elif kind == "remove_cell":
            live = np.argwhere(grid > 0)
            if len(live):
                idx = np.argmin(np.abs(live[:, 0] - y) + np.abs(live[:, 1] - x))
                y, x = int(live[idx][0]), int(live[idx][1])
                grid[y, x] = 0
                detail.update(cells_changed=1, location={"x": x, "y": y, "w": 1, "h": 1}, before=1, after=0, delta=-1)
            detail["location"] = {"x": x, "y": y, "w": 1, "h": 1}
        elif kind == "add_cell":
            if grid[y, x] != 0:
                empty = np.argwhere(grid == 0)
                if len(empty):
                    idx = np.argmin(np.abs(empty[:, 0] - y) + np.abs(empty[:, 1] - x))
                    y, x = int(empty[idx][0]), int(empty[idx][1])
            before = int(grid[y, x])
            grid[y, x] = 1
            detail.update(cells_changed=1, location={"x": x, "y": y, "w": 1, "h": 1}, before=before, after=1, delta=1 - before)
        else:  # toggle_cell
            before = int(grid[y, x])
            grid[y, x] = 1 - grid[y, x]
            detail.update(cells_changed=1, location={"x": x, "y": y, "w": 1, "h": 1}, before=before, after=int(grid[y, x]), delta=int(grid[y, x]) - before)
        state["grid"] = grid
        if "prev" in state:
            state["prev"] = grid.copy()
        sim.load_state(state)
        if experiment == "langtons_ant" and sim.ants:
            ay, ax, _ = sim.ants[0]
            sim.visited[ay, ax] = True
        return detail

    if experiment == "eca":
        row = np.asarray(state["row"], dtype=np.uint8).copy()
        w = row.size
        if kind == "cluster":
            start = max(0, w // 2 - 2)
            stop = min(w, start + 5)
            before = int(row[start:stop].sum())
            row[start:stop] = 1 - row[start:stop]
            detail.update(cells_changed=stop - start, before=before, after=int(row[start:stop].sum()),
                          location={"x": start, "y": 0, "w": stop - start, "h": 1})
        else:
            x = w // 2
            before = int(row[x])
            row[x] = 1 - row[x]
            detail.update(cells_changed=1, before=before, after=int(row[x]), location={"x": x, "y": 0, "w": 1, "h": 1})
        state["row"] = row
        history = np.asarray(state["history"]).copy() if state.get("history") is not None else None
        if history is not None and history.size:
            history[-1] = row
            state["history"] = history
        sim.load_state(state)
        return detail

    if experiment == "reaction_diffusion":
        b = np.asarray(state["B"], dtype=np.float32).copy()
        h, w = b.shape
        cy, cx = h // 2, w // 2
        amount = float(magnitude)
        if kind == "region":
            r = 4
            y0, y1 = max(0, cy - r), min(h, cy + r + 1)
            x0, x1 = max(0, cx - r), min(w, cx + r + 1)
            before = float(b[y0:y1, x0:x1].mean())
            b[y0:y1, x0:x1] = np.clip(b[y0:y1, x0:x1] + amount, 0, 1)
            after = float(b[y0:y1, x0:x1].mean())
            detail.update(cells_changed=int((y1 - y0) * (x1 - x0)), before=round(before, 8), after=round(after, 8),
                          delta=round(after - before, 8), location={"x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0})
        else:
            yy, xx = np.mgrid[0:h, 0:w]
            sigma = max(2.0, min(h, w) / 24.0)
            gauss = np.exp(-(((yy - cy) ** 2 + (xx - cx) ** 2) / (2 * sigma * sigma))).astype(np.float32)
            before = float(b[cy, cx])
            b = np.clip(b + gauss * amount, 0, 1)
            detail.update(cells_changed=int(np.count_nonzero(gauss > 0.05)), before=round(before, 8),
                          after=round(float(b[cy, cx]), 8), delta=round(float(b[cy, cx]) - before, 8),
                          location={"x": cx - int(sigma), "y": cy - int(sigma), "w": int(sigma * 2), "h": int(sigma * 2)})
        state["B"] = b
        sim.load_state(state)
        return detail

    if experiment == "boids":
        pos = np.asarray(state["pos"], dtype=np.float32).copy()
        vel = np.asarray(state["vel"], dtype=np.float32).copy()
        if kind == "velocity":
            before = [float(vel[0, 0]), float(vel[0, 1])]
            vel[0] += np.array([float(magnitude), 0.0], dtype=np.float32)
            detail.update(before=[round(v, 8) for v in before], after=[round(float(vel[0, 0]), 8), round(float(vel[0, 1]), 8)],
                          delta=round(float(magnitude), 8), unit="velocity")
        else:
            before = [float(pos[0, 0]), float(pos[0, 1])]
            pos[0, 0] += float(magnitude)
            detail.update(before=[round(v, 8) for v in before], after=[round(float(pos[0, 0]), 8), round(float(pos[0, 1]), 8)],
                          delta=round(float(magnitude), 8), unit="world units")
        detail["cells_changed"] = 1
        detail["location"] = {"agent": 0}
        state["pos"], state["vel"] = pos, vel
        sim.load_state(state)
        return detail

    if experiment == "lorenz":
        pos = np.asarray(state["pos"], dtype=np.float64).copy()
        twin = np.asarray(state["twin"], dtype=np.float64).copy()
        axis = {"x": 0, "y": 1, "z": 2}.get(kind, 0)
        before = float(pos[axis])
        pos[axis] += float(magnitude)
        twin = pos + np.array([1e-6, 0.0, 0.0])
        detail.update(before=round(before, 12), after=round(float(pos[axis]), 12),
                      delta=round(float(magnitude), 12), unit="coordinate",
                      location={"axis": "xyz"[axis]})
        state["pos"], state["twin"] = pos, twin
        sim.load_state(state)
        return detail

    raise ValueError(f"Unsupported intervention for '{experiment}'")


def classify(experiment: str, initial: float, series: list[float]) -> tuple[str, str]:
    end = series[-1] if series else initial
    peak = max(series) if series else initial
    tiny = TINY.get(experiment, 0.001)
    if peak <= tiny:
        return "stable", "The difference stayed smaller than the measurement floor. This outcome absorbed the change."
    if end <= tiny and end < initial * 0.75:
        return "convergent", "The two systems returned to effectively the same state. The perturbation was healed."
    ratio = end / max(initial, 1e-12)
    if end > max(tiny * 5, initial * 5):
        return "divergent", f"The difference grew by a factor of {ratio:,.0f} over the recorded interval."
    if peak > max(tiny * 3, initial * 3):
        return "complex", "The difference spread into new structure without a simple explosive trend."
    return "persistent", "A visible difference survived, but it did not grow dramatically in this interval."


@dataclass
class RunSpec:
    experiment: str
    config: dict
    seed: int
    intervention: dict
    steps: int
    checkpoints: int


def _record(left, right, experiment: str, value: float, include_diff: bool = True) -> dict:
    return {
        "generation": int(left.generation),
        "divergence": float(value),
        "left": left.preview(96),
        "right": right.preview(96),
        "diff": _diff_preview(experiment, left, right) if include_diff else None,
        "metrics": _clean(left.metrics()),
        "right_metrics": _clean(right.metrics()),
    }


def _clean(obj):
    if isinstance(obj, dict):
        return {k: _clean(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_clean(v) for v in obj]
    if isinstance(obj, (np.floating, float)):
        return float(obj)
    if isinstance(obj, (np.integer, int)) and not isinstance(obj, bool):
        return int(obj)
    return obj


def run(spec: RunSpec) -> dict:
    if spec.experiment not in COMPARABLE:
        raise ValueError("This experiment has no time-evolving comparison.")
    if spec.intervention.get("type") not in {item["type"] for item in INTERVENTIONS[spec.experiment]}:
        raise ValueError("That intervention is not supported for this experiment.")
    steps = max(1, min(int(spec.steps), 4000))
    checkpoints = max(2, min(int(spec.checkpoints), 10))
    rng = Randomness(spec.seed)

    left = create(spec.experiment, spec.config)
    right = create(spec.experiment, spec.config)
    baseline = _record(left, right, spec.experiment, 0.0)
    before_preview = left.preview(96)

    intervention = apply_intervention(
        spec.experiment, right, spec.intervention["type"],
        float(spec.intervention.get("magnitude", 0)), spec.intervention.get("cell"),
    )
    initial = divergence(spec.experiment, left, right)
    series = [initial]
    generations = [0]
    checkpoint_index = [0]
    samples = [_record(left, right, spec.experiment, initial)]
    targets = sorted({round(i * steps / (checkpoints - 1)) for i in range(checkpoints)})

    for gen in range(1, steps + 1):
        left.step(1)
        right.step(1)
        value = divergence(spec.experiment, left, right)
        series.append(value)
        generations.append(gen)
        if gen in targets:
            checkpoint_index.append(gen)
            samples.append(_record(left, right, spec.experiment, value))

    verdict, summary = classify(spec.experiment, initial, series)
    final = series[-1]
    peak = max(series)
    intervention["display"] = _intervention_text(spec.experiment, intervention, spec.seed, rng)
    return {
        "experiment": spec.experiment,
        "seed": spec.seed,
        "config": left.config,
        "steps": steps,
        "intervention": intervention,
        "unit": UNITS.get(spec.experiment, "difference"),
        "baseline": baseline,
        "baseline_preview": before_preview,
        "checkpoints": samples,
        "checkpoint_generations": checkpoint_index,
        "series": {"generation": generations, "divergence": series},
        "initial": initial,
        "final": final,
        "peak": peak,
        "growth": final / initial if initial > 0 else 0.0,
        "verdict": verdict,
        "summary": summary,
        "caveat": "The difference map compares states. On grids without tagged ancestry it does not claim a causal path.",
        "reproduction": {
            "experiment": spec.experiment,
            "config": left.config,
            "seed": spec.seed,
            "intervention": {k: spec.intervention.get(k) for k in ("type", "magnitude", "cell")},
            "steps": steps,
            "checkpoints": checkpoints,
        },
    }


def _intervention_text(experiment: str, detail: dict, seed: int, rng: Randomness) -> str:
    if detail.get("before") is not None and detail.get("after") is not None:
        return f"{detail['before']} → {detail['after']} (Δ {detail.get('delta')})"
    return f"{detail.get('type')} · seed {seed}"


# -- curated outcomes --------------------------------------------------------
OUTCOME_SPECS = [
    {
        "id": "vanishing-cell",
        "eyebrow": "STABLE / ABSORBED",
        "title": "The cell that vanished",
        "experiment": "life",
        "description": "A glider is left untouched. One extra cell far from it is switched on, then the two boards evolve together.",
        "config": {"width": 96, "height": 96, "pattern": "glider", "seed": 1337, "wrap": True},
        "intervention": {"type": "toggle_cell", "cell": [10, 10]},
        "seed": 1337, "steps": 90, "checkpoints": 6,
    },
    {
        "id": "unstable-soup",
        "eyebrow": "DIVERGENT",
        "title": "One cell in the soup",
        "experiment": "life",
        "description": "A dense random soup is perturbed by one cell. The difference finds neighbours and keeps spreading.",
        "config": {"width": 96, "height": 96, "pattern": "random", "density": 0.32, "seed": 20260411, "wrap": True},
        "intervention": {"type": "toggle_cell"},
        "seed": 20260411, "steps": 110, "checkpoints": 6,
    },
    {
        "id": "persistent-bit",
        "eyebrow": "PERSISTENT",
        "title": "A bit that will not die",
        "experiment": "eca",
        "description": "Rule 90 copies a single flipped bit into an interference pattern. The difference survives without exploding.",
        "config": {"width": 192, "rule": 90, "init": "single", "seed": 7, "wrap": False},
        "intervention": {"type": "toggle_cell"},
        "seed": 7, "steps": 80, "checkpoints": 6,
    },
    {
        "id": "chemical-seed",
        "eyebrow": "STRUCTURAL",
        "title": "A different chemistry",
        "experiment": "reaction_diffusion",
        "description": "A tiny concentration of chemical B is added at the centre. The same rule can settle into a different spot pattern.",
        "config": {"width": 96, "height": 96, "feed": 0.0545, "kill": 0.062, "seed_mode": "blobs", "seed": 2024},
        "intervention": {"type": "inject", "magnitude": 0.02},
        "seed": 2024, "steps": 340, "checkpoints": 6,
    },
    {
        "id": "millionth",
        "eyebrow": "DIVERGENT",
        "title": "One millionth away",
        "experiment": "lorenz",
        "description": "The classic Lorenz test: two trajectories separated by 0.000001 in x. Watch the gap stay invisible, then open.",
        "config": {"x0": 1.0, "y0": 1.0, "z0": 1.05, "dt": 0.01, "sigma": 10.0, "rho": 28.0, "beta": 2.6667, "seed": 3},
        "intervention": {"type": "x", "magnitude": 0.000001},
        "seed": 3, "steps": 1600, "checkpoints": 7,
    },
]

_outcome_cache: dict | None = None
_outcome_lock = threading.Lock()


def outcomes() -> dict:
    global _outcome_cache
    if _outcome_cache is not None:
        return _outcome_cache
    with _outcome_lock:
        if _outcome_cache is not None:
            return _outcome_cache
        items = []
        for spec in OUTCOME_SPECS:
            try:
                result = run(RunSpec(spec["experiment"], spec["config"], spec["seed"],
                                     spec["intervention"], spec["steps"], spec["checkpoints"]))
            except Exception as exc:  # keep the gallery useful even if one case fails
                items.append({"id": spec["id"], "title": spec["title"], "error": str(exc)})
                continue
            items.append({
                "id": spec["id"],
                "title": spec["title"],
                "eyebrow": spec["eyebrow"],
                "description": spec["description"],
                "experiment": spec["experiment"],
                "verdict": result["verdict"],
                "summary": result["summary"],
                "initial": result["initial"],
                "final": result["final"],
                "growth": result["growth"],
                "unit": result["unit"],
                "seed": spec["seed"],
                "config": result["config"],
                "intervention": result["intervention"],
                "steps": spec["steps"],
                "checkpoints": spec["checkpoints"],
                "preview": result["checkpoints"][-1]["left"],
                "diff": result["checkpoints"][-1]["diff"],
                "reproduction": result["reproduction"],
            })
        _outcome_cache = {"items": items, "count": len(items)}
        return _outcome_cache


def compare(payload: dict) -> dict:
    experiment = str(payload.get("experiment") or "")
    intervention = dict(payload.get("intervention") or {"type": "toggle_cell"})
    intervention.setdefault("magnitude", 0)
    spec = RunSpec(
        experiment=experiment,
        config=dict(payload.get("config") or {}),
        seed=int(payload.get("seed") if payload.get("seed") is not None else 0) & 0x7FFFFFFF,
        intervention=intervention,
        steps=int(payload.get("steps") or 120),
        checkpoints=int(payload.get("checkpoints") or 6),
    )
    if not spec.config.get("seed") and spec.experiment in {"life", "brians_brain", "langtons_ant", "eca", "reaction_diffusion", "boids"}:
        spec.config["seed"] = spec.seed
    return run(spec)
