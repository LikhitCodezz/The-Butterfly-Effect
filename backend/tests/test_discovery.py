"""Discovery engine: real runs, reproducibility, cancellation, persistence."""

from __future__ import annotations

import time

import pytest

from app.discovery.engine import DiscoveryManager, _signature, make_candidate
from app.simulation import create


def wait_for(manager: DiscoveryManager, job_id: str, timeout: float = 90.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = manager.get(job_id)
        if job and job["status"] in ("done", "cancelled", "error"):
            return job
        time.sleep(0.05)
    raise AssertionError("discovery job did not finish in time")


def step_in_chunks(exp, steps: int) -> None:
    remaining = steps
    while remaining > 0:
        take = min(500, remaining)
        exp.step(take)
        remaining -= take


def test_job_completes_and_archives_real_results(archive):
    manager = DiscoveryManager(archive)
    job = manager.start("life", "quick", runs=3, seed=11)
    assert job["status"] in ("queued", "running")
    data = wait_for(manager, job["id"])
    assert data["status"] == "done", data.get("error")
    assert data["runs_done"] == 3
    assert data["progress"] == 1.0
    assert data["results"]
    result = data["results"][0]
    assert 0 <= result["score"] <= 100
    assert result["breakdown"] and abs(sum(b["weight"] for b in result["breakdown"]) - 1.0) < 1e-6
    assert result["config"]["pattern"] == "random"
    assert result["preview"]["data"]
    assert data["archived"]
    saved = archive.get(data["archived"][0])
    assert saved["kind"] == "discovery"
    assert saved["experiment"] == "life"
    assert saved["score"] is not None


def test_discoveries_are_exactly_reproducible(archive):
    manager = DiscoveryManager(archive)
    data = wait_for(manager, manager.start("life", "quick", runs=2, seed=5)["id"])
    result = data["results"][0]
    exp = create("life", result["config"])
    step_in_chunks(exp, result["generation"])
    assert _signature(exp) == result["metrics"]["signature"]
    # and the archived copy carries everything needed to re-run it
    saved = archive.get(data["archived"][0])
    again = create(saved["experiment"], saved["config"])
    step_in_chunks(again, saved["generation"])
    assert _signature(again) == result["metrics"]["signature"]


def test_same_seed_produces_the_same_search(archive, tmp_path):
    a = DiscoveryManager(archive)
    b = DiscoveryManager(archive)
    seed = 1234
    job_a = wait_for(a, a.start("eca", "quick", runs=2, seed=seed)["id"])
    job_b = wait_for(b, b.start("eca", "quick", runs=2, seed=seed)["id"])
    assert [r["config"] for r in job_a["results"]] == [r["config"] for r in job_b["results"]]
    assert [r["score"] for r in job_a["results"]] == [r["score"] for r in job_b["results"]]


def test_cancellation_stops_a_running_search(archive):
    manager = DiscoveryManager(archive)
    job = manager.start("boids", "deep", runs=30, seed=3)
    time.sleep(0.35)
    assert manager.cancel(job["id"]) is True
    data = wait_for(manager, job["id"], timeout=30)
    assert data["status"] == "cancelled"
    assert data["runs_done"] < 30
    assert data["finished_at"] is not None


def test_cancel_after_finish_is_rejected(archive):
    manager = DiscoveryManager(archive)
    data = wait_for(manager, manager.start("eca", "quick", runs=2, seed=9)["id"])
    assert manager.cancel(data["id"]) is False


def test_unknown_experiment_and_budget_rejected(archive):
    manager = DiscoveryManager(archive)
    with pytest.raises(ValueError):
        manager.start("not_an_experiment", "quick", 2, 1)
    with pytest.raises(ValueError):
        manager.start("life", "enormous", 2, 1)


def test_candidates_are_valid_configurations():
    import numpy as np

    from app.simulation import EXPERIMENTS

    rng = np.random.default_rng(0)
    for exp_id, cls in EXPERIMENTS.items():
        config, steps, family = make_candidate(exp_id, rng, 0.5)
        exp = cls(config)
        assert exp.config["width"] if "width" in exp.config else True
        assert steps >= 0
        assert family


def test_job_results_shrink_to_a_readable_set(archive):
    manager = DiscoveryManager(archive)
    data = wait_for(manager, manager.start("brians_brain", "quick", runs=5, seed=4)["id"])
    assert len(data["results"]) <= 20
    scores = [r["score"] for r in data["results"]]
    assert scores == sorted(scores, reverse=True)
