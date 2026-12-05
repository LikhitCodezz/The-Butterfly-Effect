"""Bundled local content: presets, explanations, glossary, daily selection."""

from __future__ import annotations

import datetime as _dt
import json
from functools import lru_cache
from pathlib import Path

from .simulation import ORDER


def project_root() -> Path:
    return Path(__file__).resolve().parents[2]


@lru_cache(maxsize=1)
def presets() -> dict:
    path = project_root() / "data" / "presets" / "presets.json"
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


@lru_cache(maxsize=1)
def explanations() -> dict:
    path = project_root() / "data" / "explanations" / "explanations.json"
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def presets_for(experiment: str) -> list[dict]:
    return presets().get(experiment, [])


def lab_demos() -> list[dict]:
    return presets().get("lab_demos", [])


def explanation_for(experiment: str) -> dict:
    exp = explanations().get("experiments", {}).get(experiment, {})
    simple = exp.get("simple") or exp.get("intuitive", "")
    deeper = exp.get("deeper") or exp.get("how", "")
    math = exp.get("math", "")
    return {
        **exp,
        "levels": {
            "simple": simple,
            "deeper": deeper,
            "math": math,
            # Legacy keys remain for older clients and archive exports.
            "intuitive": simple,
            "how": deeper,
        },
        "what": exp.get("what", ""),
        "why": exp.get("why", ""),
        "try": exp.get("try_text", exp.get("try", "")),
        "notice": exp.get("notice", ""),
        "guided_steps": exp.get("guided_steps", []),
        "controls": exp.get("controls", {}),
        "glossary_terms": exp.get("glossary_terms", []),
        "related": exp.get("related", []),
        "facts": exp.get("facts", []),
    }


def daily(date: str | None = None) -> dict:
    if date:
        try:
            day = _dt.date.fromisoformat(date)
        except ValueError:
            day = _dt.date.today()
    else:
        day = _dt.date.today()
    seed = int(day.strftime("%Y%m%d"))
    experiments = list(ORDER)
    exp_id = experiments[seed % len(experiments)]
    items = presets_for(exp_id) or [{
        "id": f"{exp_id}-default", "name": "Default configuration",
        "description": "", "config": {}, "expected": "",
    }]
    preset = items[seed % len(items)]
    observations = explanations().get("daily_observations", {}).get(exp_id, [])
    facts = explanations().get("experiments", {}).get(exp_id, {}).get("facts", [])
    return {
        "date": day.isoformat(),
        "experiment": exp_id,
        "preset": preset,
        "observation": observations[seed % len(observations)] if observations else "",
        "why": facts[seed % len(facts)] if facts else "",
        "seed": seed,
    }


def validate_presets() -> list[str]:
    """Return a list of problems; used by the test-suite and startup check."""
    from .simulation import EXPERIMENTS
    from .simulation.base import ConfigError, normalize_controls

    problems: list[str] = []
    data = presets()
    for exp_id, cls in EXPERIMENTS.items():
        for preset in data.get(exp_id, []):
            try:
                normalize_controls(cls.CONTROLS, preset.get("config") or {})
            except ConfigError as exc:
                problems.append(f"{exp_id}/{preset.get('id')}: {exc}")
            if not preset.get("name"):
                problems.append(f"{exp_id}/{preset.get('id')}: missing name")
    for demo in data.get("lab_demos", []):
        exp_id = demo.get("experiment")
        if exp_id not in EXPERIMENTS:
            problems.append(f"lab demo {demo.get('id')}: unknown experiment")
            continue
        try:
            normalize_controls(EXPERIMENTS[exp_id].CONTROLS, demo.get("config") or {})
        except ConfigError as exc:
            problems.append(f"lab demo {demo.get('id')}: {exc}")
    return problems
