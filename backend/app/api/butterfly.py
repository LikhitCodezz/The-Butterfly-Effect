"""Butterfly comparison, curated outcomes and the random experiment picker."""

from __future__ import annotations

from fastapi import APIRouter, Body, HTTPException

from .. import butterfly as engine
from .. import content
from ..randomness import Randomness, new_seed
from ..simulation import EXPERIMENTS
from starlette.concurrency import run_in_threadpool

router = APIRouter(prefix="/api")


@router.get("/butterfly/interventions")
def interventions(experiment: str = "life"):
    if experiment not in engine.COMPARABLE:
        raise HTTPException(400, "This experiment has no time-evolving comparison.")
    return engine.interventions_for(experiment)


@router.get("/butterfly/outcomes")
async def outcomes():
    try:
        return await run_in_threadpool(engine.outcomes)
    except Exception as exc:  # keep the API honest when a curated run fails
        raise HTTPException(500, f"Could not build the outcome gallery: {exc}") from exc


@router.post("/butterfly/compare")
async def compare(payload: dict = Body(...)):
    experiment = str(payload.get("experiment") or "")
    if experiment not in engine.COMPARABLE:
        raise HTTPException(400, "This experiment has no time-evolving comparison.")
    try:
        return await run_in_threadpool(engine.compare, payload)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(500, f"The comparison could not run: {exc}") from exc


@router.post("/random")
async def random_experiment(payload: dict | None = Body(default=None)):
    """Pick a real preset from the bundled library and record its seed."""
    payload = payload or {}
    seed = int(payload.get("seed") or new_seed()) & 0x7FFFFFFF
    rng = Randomness(seed).stream("initial")
    presets = content.presets()
    choices = []
    for experiment in EXPERIMENTS:
        if experiment == "mandelbrot":
            continue
        for preset in presets.get(experiment, []):
            if preset.get("config"):
                choices.append((experiment, preset))
    if not choices:
        raise HTTPException(500, "The preset library is empty.")
    experiment, preset = choices[int(rng.integers(0, len(choices)))]
    config = dict(preset.get("config") or {})
    if any(spec.get("key") == "seed" for spec in EXPERIMENTS[experiment].CONTROLS):
        config["seed"] = seed
    return {
        "experiment": experiment,
        "name": EXPERIMENTS[experiment].NAME,
        "title": preset.get("name", "Random discovery"),
        "config": config,
        "seed": seed,
        "preset": preset.get("id"),
        "mode": "reproducible",
    }
