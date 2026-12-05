"""The butterfly comparison must be real, measured and reproducible."""

from __future__ import annotations

import pytest

from app import butterfly

PAYLOAD = {
    "experiment": "life",
    "config": {"width": 96, "height": 96, "pattern": "random", "density": 0.32, "seed": 20260411},
    "seed": 20260411,
    "intervention": {"type": "toggle_cell"},
    "steps": 110,
    "checkpoints": 6,
}


def test_life_comparison_is_measured_and_reproducible():
    first = butterfly.compare(PAYLOAD)
    second = butterfly.compare(PAYLOAD)

    assert first["initial"] == pytest.approx(1 / (96 * 96))
    assert first["final"] > first["initial"]
    assert first["growth"] == pytest.approx(first["final"] / first["initial"])
    assert len(first["series"]["divergence"]) == 111
    assert len(first["checkpoints"]) == 6
    assert first["checkpoints"][-1]["generation"] == 110
    assert first["checkpoints"][-1]["diff"]["packed"] is True
    assert first["reproduction"]["seed"] == 20260411
    assert first["reproduction"]["steps"] == 110

    assert first["series"] == second["series"]
    assert [c["divergence"] for c in first["checkpoints"]] == [
        c["divergence"] for c in second["checkpoints"]
    ]


def test_comparison_rejects_unknown_interventions():
    payload = dict(PAYLOAD)
    payload["intervention"] = {"type": "not_a_real_intervention"}
    with pytest.raises(ValueError, match="not supported"):
        butterfly.compare(payload)


def test_every_checkpoint_has_a_matching_generation():
    result = butterfly.compare(PAYLOAD)
    assert [c["generation"] for c in result["checkpoints"]] == result["checkpoint_generations"]


def test_compare_endpoint_returns_a_real_run(client):
    response = client.post("/api/butterfly/compare", json=PAYLOAD)
    assert response.status_code == 200
    body = response.json()
    assert body["experiment"] == "life"
    assert body["verdict"] in {"stable", "convergent", "persistent", "complex", "divergent"}
    assert body["checkpoints"][0]["left"]["data"]
    assert body["unit"] == "fraction of cells"


def test_compare_endpoint_rejects_non_comparable_experiment(client):
    response = client.post(
        "/api/butterfly/compare",
        json={"experiment": "mandelbrot", "intervention": {"type": "toggle_cell"}},
    )
    assert response.status_code == 400


def test_interventions_and_random_picker_are_real(client):
    response = client.get("/api/butterfly/interventions?experiment=lorenz")
    assert response.status_code == 200
    assert {item["type"] for item in response.json()["items"]} == {"x", "y", "z"}

    picked = client.post("/api/random", json={"seed": 12345})
    assert picked.status_code == 200
    body = picked.json()
    assert body["experiment"] in set(butterfly.COMPARABLE)
    assert body["seed"] == 12345
    assert body["config"]
