"""The discovery engine.

Generates valid configurations, runs them for real, measures behaviour and
ranks candidates with an explicitly decomposed *exploratory interest score*.
Nothing is fabricated: every archived discovery is reproduced from the config
and seed stored with it, and its metrics are recomputed from the run.
"""

from __future__ import annotations

import hashlib
import math
import threading
import time
import uuid
import zlib
from dataclasses import dataclass, field

import numpy as np

from ..metrics.core import periodicity
from ..simulation import EXPERIMENTS, create
from ..simulation.mandelbrot import escape_time

BASE_STEPS = {
    "life": 260,
    "brians_brain": 220,
    "langtons_ant": 5000,
    "eca": 170,
    "reaction_diffusion": 640,
    "boids": 220,
    "mandelbrot": 0,
    "lorenz": 2600,
}

BUDGETS = {
    "quick": {"runs": 8, "scale": 0.65, "label": "Quick scan"},
    "standard": {"runs": 14, "scale": 1.0, "label": "Standard sweep"},
    "deep": {"runs": 26, "scale": 1.6, "label": "Deep sweep"},
}

GRID_EXPERIMENTS = {"life", "brians_brain", "langtons_ant", "eca", "reaction_diffusion"}


def _clamp(v: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return max(lo, min(hi, float(v)))


def _band(v: float, lo: float, hi: float) -> float:
    """Triangular membership: 1 at the middle of [lo, hi], 0 outside."""
    if v is None or not math.isfinite(v) or hi <= lo:
        return 0.0
    mid = (lo + hi) / 2
    half = (hi - lo) / 2
    return _clamp(1.0 - abs(v - mid) / half)


def _high(v: float, lo: float, hi: float) -> float:
    if v is None or not math.isfinite(v) or hi <= lo:
        return 0.0
    return _clamp((v - lo) / (hi - lo))


def _low(v: float, lo: float, hi: float) -> float:
    return 1.0 - _high(v, lo, hi)


def _signature(exp) -> str:
    h = hashlib.blake2b(digest_size=8)
    for key in sorted(exp.serialize_state()):
        if key == "trail":
            continue
        arr = np.ascontiguousarray(exp.serialize_state()[key])
        h.update(key.encode())
        h.update(arr.tobytes())
    return h.hexdigest()


def _state_hash(exp) -> int:
    state = exp.serialize_state()
    for key in ("grid", "row"):
        if key in state:
            return zlib.crc32(np.ascontiguousarray(state[key]).tobytes())
    return 0


# -- candidate generation ---------------------------------------------------

def _mandelbrot_boundary_point(rng: np.random.Generator) -> tuple[float, float]:
    for _ in range(60):
        cx = float(rng.uniform(-1.95, 0.5))
        cy = float(rng.uniform(-1.15, 1.15))
        span = 0.03
        xs = cx + (np.arange(5) - 2) / 5 * span
        ys = cy + (np.arange(5) - 2) / 5 * span
        c = xs[None, :] + 1j * ys[:, None]
        _, escaped = escape_time(c, np.zeros_like(c), 160)
        frac = float(escaped.mean())
        if 0.1 < frac < 0.9:
            return cx, cy
    return -0.7436, 0.1318


def make_candidate(exp_id: str, rng: np.random.Generator, scale: float = 1.0):
    if exp_id == "life":
        density = float(rng.uniform(0.12, 0.6))
        config = {"width": 96, "height": 96, "wrap": bool(rng.random() < 0.8),
                  "pattern": "random", "density": density,
                  "seed": int(rng.integers(0, 2**31 - 1))}
        return config, int(BASE_STEPS[exp_id] * scale), f"d{round(density, 1)}"
    if exp_id == "brians_brain":
        density = float(rng.uniform(0.02, 0.4))
        config = {"width": 96, "height": 96, "wrap": bool(rng.random() < 0.85),
                  "density": density, "seed": int(rng.integers(0, 2**31 - 1))}
        return config, int(BASE_STEPS[exp_id] * scale), f"d{round(density, 1)}"
    if exp_id == "langtons_ant":
        ants = int(rng.integers(1, 6))
        initial = str(rng.choice(["empty", "random", "blocks"]))
        config = {"width": 160, "height": 160, "ants": ants, "wrap": True,
                  "initial": initial, "density": float(rng.uniform(0.05, 0.25)),
                  "seed": int(rng.integers(0, 2**31 - 1))}
        return config, int(BASE_STEPS[exp_id] * scale), f"a{ants}-{initial}"
    if exp_id == "eca":
        rule = int(rng.integers(0, 256))
        init = str(rng.choice(["single", "random", "block", "alternating"]))
        config = {"rule": rule, "width": 320, "init": init,
                  "density": float(rng.uniform(0.2, 0.85)),
                  "wrap": bool(rng.random() < 0.3),
                  "seed": int(rng.integers(0, 2**31 - 1))}
        return config, int(BASE_STEPS[exp_id] * scale), f"r{rule}-{init}"
    if exp_id == "reaction_diffusion":
        feed = float(rng.uniform(0.012, 0.085))
        kill = float(rng.uniform(0.048, 0.068))
        mode = str(rng.choice(["blobs", "center", "ring", "noise"]))
        config = {"width": 112, "height": 112, "feed": round(feed, 5), "kill": round(kill, 5),
                  "dA": 1.0, "dB": 0.5, "dt": 1.0, "seed_mode": mode,
                  "seed": int(rng.integers(0, 2**31 - 1))}
        return config, int(BASE_STEPS[exp_id] * scale), f"f{feed:.3f}k{kill:.3f}-{mode}"
    if exp_id == "boids":
        count = int(rng.integers(150, 340))
        config = {
            "count": count,
            "perception": float(rng.uniform(0.06, 0.14)),
            "separation": float(rng.uniform(0.4, 2.2)),
            "alignment": float(rng.uniform(0.4, 2.4)),
            "cohesion": float(rng.uniform(0.2, 1.8)),
            "predator": bool(rng.random() < 0.18),
            "obstacles": int(rng.integers(0, 4)),
            "wrap": True,
            "seed": int(rng.integers(0, 2**31 - 1)),
        }
        return config, int(BASE_STEPS[exp_id] * scale), f"b{count}-{'p' if config['predator'] else 'n'}"
    if exp_id == "lorenz":
        rho = float(rng.uniform(5, 180))
        config = {
            "sigma": float(rng.uniform(4, 20)),
            "rho": rho,
            "beta": float(rng.uniform(1, 4)),
            "dt": 0.005,
            "x0": float(rng.uniform(-12, 12)),
            "y0": float(rng.uniform(-12, 12)),
            "z0": float(rng.uniform(0, 35)),
        }
        return config, int(BASE_STEPS[exp_id] * scale), f"rho{int(rho // 20) * 20}"
    if exp_id == "mandelbrot":
        cx, cy = _mandelbrot_boundary_point(rng)
        if rng.random() < 0.25:
            config = {"mode": "julia", "center_x": 0.0, "center_y": 0.0, "span": 3.2,
                      "max_iter": 450, "julia_x": round(cx, 5), "julia_y": round(cy, 5)}
            return config, 0, f"julia-{cx:.1f}"
        span = float(10 ** rng.uniform(-3.2, -0.4))
        config = {"mode": "mandelbrot", "center_x": round(cx, 6), "center_y": round(cy, 6),
                  "span": span, "max_iter": 420, "julia_x": -0.8, "julia_y": 0.156}
        return config, 0, f"m{span:.2f}"
    raise ValueError(f"Unknown experiment '{exp_id}'")


# -- scoring ---------------------------------------------------------------

WEIGHTS = {
    "life": {"structure": 0.22, "activity": 0.20, "density": 0.16,
             "components": 0.18, "survival": 0.10, "period": 0.14},
    "brians_brain": {"structure": 0.30, "activity": 0.22, "density": 0.20,
                     "components": 0.18, "survival": 0.10},
    "langtons_ant": {"explored": 0.30, "density": 0.20, "components": 0.25,
                     "persistence": 0.25},
    "eca": {"structure": 0.28, "complexity": 0.24, "density": 0.20,
            "activity": 0.16, "persistence": 0.12},
    "reaction_diffusion": {"complexity": 0.28, "entropy": 0.18, "coverage": 0.28,
                           "components": 0.16, "activity": 0.10},
    "boids": {"polarization": 0.45, "radius": 0.20, "spread": 0.20, "entropy": 0.15},
    "lorenz": {"sensitivity": 0.45, "radius": 0.20, "speed": 0.20, "entropy": 0.15},
    "mandelbrot": {"detail": 0.45, "boundary": 0.25, "interior": 0.15, "entropy": 0.15},
}

LABELS = {
    "structure": "Structural entropy", "activity": "Sustained activity",
    "density": "Population balance", "components": "Spatial fragmentation",
    "survival": "Long-term survival", "period": "Detected periodicity",
    "explored": "Explored area", "persistence": "Trail persistence",
    "complexity": "Spatial complexity", "coverage": "Pattern coverage",
    "entropy": "Value entropy", "polarization": "Flock polarisation",
    "radius": "Flock extent", "spread": "Spatial spread",
    "sensitivity": "Sensitivity (Lyapunov)", "speed": "Orbital speed",
    "detail": "Boundary detail", "boundary": "Boundary fraction",
    "interior": "Interior balance",
}


def score_candidate(exp_id: str, agg: dict, final: dict, period: int | None, exp) -> tuple[float, list[dict]]:
    parts: dict[str, float] = {}
    cfg = exp.config

    if exp_id == "life":
        parts["structure"] = _clamp(agg.get("entropy", 0))
        parts["activity"] = _band(agg.get("activity", 0), 0.002, 0.25)
        parts["density"] = _band(agg.get("density", 0), 0.02, 0.55)
        comp = agg.get("components", 0)
        parts["components"] = _high(math.log10(1 + max(0, comp)) / 1.8, 0, 1)
        parts["survival"] = 1.0 if agg.get("population", 0) > 0 else 0.0
        parts["period"] = 1.0 if period else 0.0
    elif exp_id == "brians_brain":
        parts["structure"] = _clamp(agg.get("entropy", 0))
        parts["activity"] = _band(agg.get("activity", 0), 0.005, 0.35)
        parts["density"] = _band(agg.get("density", 0), 0.02, 0.3)
        parts["components"] = _high(math.log10(1 + max(0, agg.get("components", 0))) / 1.8, 0, 1)
        parts["survival"] = 1.0 if agg.get("population", 0) > 0 else 0.0
    elif exp_id == "langtons_ant":
        parts["explored"] = _high(agg.get("explored", 0) / 25600.0, 0.01, 0.6)
        parts["density"] = _band(agg.get("density", 0), 0.03, 0.55)
        parts["components"] = _high(math.log10(1 + max(0, agg.get("components", 0))) / 2.0, 0, 1)
        parts["persistence"] = _high(exp.generation * cfg.get("ants", 1), 2000, 20000)
    elif exp_id == "eca":
        parts["structure"] = _clamp(agg.get("entropy", 0))
        parts["complexity"] = _clamp(agg.get("complexity", 0))
        parts["density"] = _band(agg.get("density", 0), 0.15, 0.85)
        parts["activity"] = _band(agg.get("activity", 0), 0.02, 0.5)
        parts["persistence"] = 1.0 if agg.get("population", 0) > 0 else 0.0
    elif exp_id == "reaction_diffusion":
        parts["complexity"] = _clamp(agg.get("complexity", 0))
        parts["entropy"] = _clamp(agg.get("entropy", 0))
        parts["coverage"] = _band(agg.get("density", 0), 0.03, 0.55)
        parts["components"] = _high(math.log10(1 + max(0, agg.get("components", 0))) / 2.0, 0, 1)
        parts["activity"] = _band(agg.get("activity", 0), 0.02, 2.5)
    elif exp_id == "boids":
        parts["polarization"] = _clamp(agg.get("polarization", 0))
        parts["radius"] = _band(agg.get("radius", 0), 0.08, 0.48)
        parts["spread"] = _band(agg.get("spread", 0), 0.05, 0.42)
        parts["entropy"] = _clamp(agg.get("entropy", 0))
    elif exp_id == "lorenz":
        parts["sensitivity"] = _high(agg.get("sensitivity", 0), -0.02, 0.6)
        parts["radius"] = _band(agg.get("radius", 0), 4, 70)
        parts["speed"] = _band(agg.get("speed", 0), 8, 400)
        parts["entropy"] = _clamp(agg.get("entropy", 0))
    elif exp_id == "mandelbrot":
        parts["detail"] = _clamp(final.get("detail", 0))
        parts["boundary"] = _clamp(final.get("boundary", 0))
        parts["interior"] = _band(final.get("interior", 0), 0.02, 0.75)
        parts["entropy"] = _clamp(final.get("entropy", 0))
    else:
        parts["structure"] = 0.0

    weights = WEIGHTS[exp_id]
    total = sum(parts.get(k, 0.0) * w for k, w in weights.items())
    total = total / max(1e-9, sum(weights.values()))
    breakdown = [
        {"key": k, "label": LABELS.get(k, k), "value": round(_clamp(parts.get(k, 0.0)), 4),
         "weight": weights[k]}
        for k in weights
    ]
    return round(total * 100, 2), breakdown


def describe(exp_id: str, exp, final: dict, agg: dict, period: int | None) -> tuple[str, str]:
    cfg = exp.config
    gen = exp.generation
    if exp_id == "life":
        pop = int(agg.get("population", 0))
        if pop == 0:
            return "Extinction", f"The soup died out inside {gen} generations."
        if period:
            return f"Period-{period} oscillator", (
                f"A configuration repeats exactly every {period} generations after {gen} steps, "
                f"with {pop} live cells."
            )
        comps = int(agg.get("components", 0))
        if comps > 80:
            return "Fragmented archipelago", (
                f"{comps} disconnected islands survived {gen} generations with {pop} live cells."
            )
        if comps > 24:
            return "Clustered islands", (
                f"{comps} connected groups survived {gen} generations with {pop} live cells."
            )
        if agg.get("density", 0) > 0.45:
            return "Saturated lattice", (
                f"The board filled to {agg.get('density', 0):.0%} density and kept churning."
            )
        return "Active ecosystem", (
            f"{pop} cells remained active after {gen} generations in {comps} connected groups."
        )
    if exp_id == "brians_brain":
        firing = int(agg.get("population", 0))
        if firing == 0:
            return "Quiescent field", "All activity decayed to the ready state."
        if agg.get("refractory", 0) > firing * 2:
            return "Travelling wave field", (
                f"{firing} firing cells trail {int(agg.get('refractory', 0))} refractory cells: "
                "a wave front moving through the grid."
            )
        return "Sparse spark field", f"{firing} cells were firing after {gen} generations."
    if exp_id == "langtons_ant":
        steps = exp.generation * int(cfg.get("ants", 1))
        density = agg.get("density", 0)
        if steps >= 10000 and density > 0.03:
            return "Highway established", (
                f"After {steps} ant steps the trail has condensed into a repeating diagonal highway."
            )
        if density > 0.35:
            return "Dense trail", f"The ants painted {density:.0%} of the world in {steps} steps."
        return "Chaotic exploration", (
            f"{steps} steps produced a dense, still-disordered trail across "
            f"{int(agg.get('explored', 0))} cells."
        )
    if exp_id == "eca":
        rule = cfg.get("rule", 0)
        entropy = agg.get("entropy", 0)
        flavour = "chaotic" if entropy > 0.72 else "structured" if entropy > 0.3 else "uniform"
        return f"Rule {rule} \u00b7 {flavour}", (
            f"Rule {rule} from a {cfg.get('init', 'single')} start produced {gen} rows with "
            f"normalised entropy {entropy:.2f} and complexity {agg.get('complexity', 0):.2f}."
        )
    if exp_id == "reaction_diffusion":
        f, k = cfg.get("feed", 0), cfg.get("kill", 0)
        cov = agg.get("density", 0)
        shape = "labyrinth" if cov > 0.4 else "spots" if cov > 0.1 else "sparse filaments"
        return f"{shape.capitalize()} \u00b7 f={f:.4f} k={k:.4f}", (
            f"With feed {f:.4f} and kill {k:.4f}, chemical B covered {cov:.0%} of the field "
            f"in {agg.get('components', 0):.0f} connected regions."
        )
    if exp_id == "boids":
        pol = agg.get("polarization", 0)
        if pol > 0.7:
            return "Polarised murmuration", (
                f"{int(agg.get('population', 0))} agents aligned to {pol:.0%} common heading "
                f"across a radius of {agg.get('radius', 0):.2f} world units."
            )
        if pol < 0.3:
            return "Loose swarm", f"Agents stayed local: global polarisation was only {pol:.0%}."
        return "Emerging flock", f"Partial alignment ({pol:.0%}) formed without any leader."
    if exp_id == "lorenz":
        lyap = agg.get("sensitivity", 0)
        if lyap > 0.25:
            return "Strange attractor", (
                f"Finite-time Lyapunov estimate {lyap:.2f}: nearby trajectories separate "
                f"exponentially within the {gen}-step window."
            )
        if lyap > 0.02:
            return "Weakly chaotic orbit", f"Sensitivity estimate {lyap:.2f} over {gen} steps."
        return "Periodic orbit", (
            f"Sensitivity estimate {lyap:.3f}: this parameter set settles into a "
            "repeating orbit or fixed point."
        )
    if exp_id == "mandelbrot":
        detail = final.get("detail", 0)
        interior = final.get("interior", 0)
        if detail > 0.6:
            return "High-detail boundary", (
                f"{final.get('boundary', 0):.0%} of the sampled view lies close to the escape "
                f"boundary; {interior:.0%} is interior."
            )
        if interior > 0.7:
            return "Interior basin", f"{interior:.0%} of the sampled view stays bounded."
        return "Escape field", f"Most of the sampled view escapes; detail score {detail:.2f}."
    return "Discovery", "A valid configuration from the search."


# -- job model --------------------------------------------------------------

@dataclass
class Job:
    id: str
    experiment: str
    budget: str
    seed: int
    runs_total: int
    runs_done: int = 0
    status: str = "queued"
    progress: float = 0.0
    created_at: float = field(default_factory=time.time)
    started_at: float | None = None
    finished_at: float | None = None
    error: str | None = None
    results: list[dict] = field(default_factory=list)
    archived: list[str] = field(default_factory=list)
    events: list[dict] = field(default_factory=list)
    cancel: threading.Event = field(default_factory=threading.Event)
    run_steps: int = 0

    def log(self, message: str, **extra) -> None:
        self.events.append({"t": round(time.time() - self.created_at, 2), "message": message, **extra})
        self.events = self.events[-40:]

    def to_dict(self, include_results: bool = True) -> dict:
        data = {
            "id": self.id,
            "experiment": self.experiment,
            "budget": self.budget,
            "seed": self.seed,
            "runs_total": self.runs_total,
            "runs_done": self.runs_done,
            "status": self.status,
            "progress": round(self.progress, 4),
            "created_at": self.created_at,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "error": self.error,
            "archived": self.archived,
            "events": self.events[-12:],
            "elapsed": round((self.finished_at or time.time()) - (self.started_at or self.created_at), 2),
            "run_steps": self.run_steps,
        }
        if include_results:
            data["results"] = self.results
        return data


class DiscoveryManager:
    def __init__(self, archive):
        self.archive = archive
        self.jobs: dict[str, Job] = {}
        self._lock = threading.Lock()

    def start(self, experiment: str, budget: str = "standard", runs: int | None = None,
              seed: int | None = None) -> dict:
        if experiment not in EXPERIMENTS:
            raise ValueError(f"Unknown experiment '{experiment}'")
        if budget not in BUDGETS:
            raise ValueError("budget must be quick, standard or deep")
        spec = BUDGETS[budget]
        total = int(runs if runs is not None else spec["runs"])
        total = max(2, min(40, total))
        seed = int(seed if seed is not None else np.random.default_rng().integers(0, 2**31 - 1))
        job = Job(
            id=uuid.uuid4().hex[:10],
            experiment=experiment,
            budget=budget,
            seed=seed,
            runs_total=total,
        )
        job.run_steps = int(BASE_STEPS[experiment] * spec["scale"])
        with self._lock:
            self._prune()
            self.jobs[job.id] = job
        thread = threading.Thread(target=self._run, args=(job, spec["scale"]), daemon=True,
                                  name=f"discovery-{job.id}")
        thread.start()
        return job.to_dict(include_results=False)

    def _prune(self) -> None:
        cutoff = time.time() - 3600
        for key in [k for k, j in self.jobs.items() if j.created_at < cutoff and j.status in ("done", "cancelled", "error")]:
            self.jobs.pop(key, None)

    def get(self, job_id: str) -> dict | None:
        job = self.jobs.get(job_id)
        return job.to_dict() if job else None

    def cancel(self, job_id: str) -> bool:
        job = self.jobs.get(job_id)
        if not job or job.status in ("done", "cancelled", "error"):
            return False
        job.cancel.set()
        job.log("Cancellation requested")
        return True

    # -- worker ------------------------------------------------------------
    def _run(self, job: Job, scale: float) -> None:
        job.status = "running"
        job.started_at = time.time()
        job.log("Search started", seed=job.seed)
        rng = np.random.default_rng(job.seed)
        cls = EXPERIMENTS[job.experiment]
        collected: list[dict] = []
        try:
            for index in range(job.runs_total):
                if job.cancel.is_set():
                    job.status = "cancelled"
                    job.log("Search cancelled", run=index)
                    break
                config, steps, family = make_candidate(job.experiment, rng, scale)
                t0 = time.perf_counter()
                exp = cls(config)
                series: dict[str, list[float]] = {}
                hashes: list[int] = []
                checkpoints = 8 if job.experiment != "mandelbrot" else 1
                per = max(1, steps // checkpoints) if steps else 0
                for _ in range(checkpoints):
                    if job.cancel.is_set():
                        break
                    if per:
                        self._advance(exp, per, job.cancel)
                    m = exp.metrics()
                    for key, value in m.items():
                        if isinstance(value, (int, float)) and math.isfinite(float(value)):
                            series.setdefault(key, []).append(float(value))
                if job.cancel.is_set():
                    job.status = "cancelled"
                    job.log("Search cancelled", run=index)
                    break
                if job.experiment in GRID_EXPERIMENTS:
                    for _ in range(36):
                        self._advance(exp, 1, job.cancel)
                        hashes.append(_state_hash(exp))
                period = periodicity(hashes) if hashes else None
                final = exp.metrics()
                agg = {
                    key: float(np.mean(values[len(values) // 2:] or values))
                    for key, values in series.items() if values
                }
                score, breakdown = score_candidate(job.experiment, agg, final, period, exp)
                title, detail = describe(job.experiment, exp, final, agg, period)
                result = {
                    "id": f"{job.id}-{index:02d}",
                    "index": index,
                    "title": title,
                    "detail": detail,
                    "score": score,
                    "breakdown": breakdown,
                    "config": exp.config,
                    "seed": config.get("seed"),
                    "generation": exp.generation,
                    "metrics": {**{k: round(float(v), 5) for k, v in final.items()
                                   if isinstance(v, (int, float))},
                                "period": period,
                                "signature": _signature(exp)},
                    "agg": {k: round(v, 5) for k, v in agg.items()},
                    "series": series,
                    "preview": exp.preview(64),
                    "family": family,
                    "experiment": job.experiment,
                    "elapsed_ms": round((time.perf_counter() - t0) * 1000, 1),
                }
                collected.append(result)
                job.results = _distinct(collected, 20)
                job.runs_done = index + 1
                job.progress = job.runs_done / job.runs_total
                job.log(f"{title} \u00b7 interest {score:.0f}", run=index, score=score)
        except Exception as exc:  # pragma: no cover - defensive
            job.status = "error"
            job.error = f"{type(exc).__name__}: {exc}"
            job.log("Search failed", error=job.error)
        finally:
            if job.status == "running":
                if job.results:
                    try:
                        self._archive(job)
                    except Exception as exc:  # pragma: no cover
                        job.log("Archiving failed", error=str(exc))
                job.status = "done"
            job.finished_at = time.time()
            job.progress = 1.0 if job.status == "done" else job.progress

    def _advance(self, exp, steps: int, cancel: threading.Event) -> None:
        remaining = steps
        chunk = max(1, min(24, steps))
        while remaining > 0 and not cancel.is_set():
            take = min(chunk, remaining)
            exp.step(take)
            remaining -= take

    def _archive(self, job: Job) -> None:
        keep = self.results_to_archive()
        for result in job.results[:keep]:
            try:
                item = self.archive.add({
                    "kind": "discovery",
                    "experiment": job.experiment,
                    "title": result["title"],
                    "description": result["detail"],
                    "config": result["config"],
                    "seed": result["seed"],
                    "generation": result["generation"],
                    "metrics": {
                        **result["metrics"],
                        "interest": result["score"],
                        "breakdown": result["breakdown"],
                        "aggregate": result["agg"],
                    },
                    "preview": result["preview"],
                    "tags": [job.id, job.budget, "auto"],
                    "score": result["score"],
                })
                job.archived.append(item["id"])
            except Exception as exc:  # pragma: no cover
                job.log("Archive write failed", error=str(exc))
        job.log(f"Archived {len(job.archived)} discoveries")

    @staticmethod
    def results_to_archive() -> int:
        return 4


def _distinct(results: list[dict], limit: int) -> list[dict]:
    """Keep high-scoring candidates but avoid near-duplicate families."""
    ordered = sorted(results, key=lambda r: r["score"], reverse=True)
    chosen: list[dict] = []
    families: dict[str, int] = {}
    for item in ordered:
        family = item.get("family", "")
        seen = families.get(family, 0)
        allowed = 2 if family else limit
        if seen >= allowed:
            continue
        families[family] = seen + 1
        chosen.append(item)
        if len(chosen) >= limit:
            break
    if len(chosen) < min(limit, len(ordered)):
        for item in ordered:
            if item not in chosen:
                chosen.append(item)
            if len(chosen) >= limit:
                break
    return chosen
