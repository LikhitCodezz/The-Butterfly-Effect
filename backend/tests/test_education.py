"""Educational content must be complete, local and consistent for every world."""

from __future__ import annotations

REQUIRED_GLOSSARY = {
    "Emergence", "Complexity", "Chaos", "Determinism", "Randomness", "Entropy",
    "Attractor", "Cellular automaton", "Initial conditions",
    "Sensitivity to initial conditions", "Diffusion", "Reaction", "Population",
    "Velocity", "Acceleration", "Fractal", "Iteration", "Neighbourhood",
    "State", "Generation", "Numerical integration", "Phase space", "Divergence",
    "Equilibrium", "Stability",
}


def test_every_experiment_has_three_layers_and_a_guided_tour():
    from app import content

    for experiment_id in content.explanations()["experiments"]:
        detail = content.explanation_for(experiment_id)
        assert detail["levels"]["simple"].strip(), experiment_id
        assert detail["levels"]["math"].strip(), experiment_id
        assert detail["what"].strip(), experiment_id
        assert detail["why"].strip(), experiment_id
        assert detail["try"].strip(), experiment_id
        assert len(detail["guided_steps"]) >= 3, experiment_id
        assert detail["controls"], experiment_id
        for step in detail["guided_steps"]:
            assert step["title"] and step["body"]
        for control in detail["controls"].values():
            assert control.get("simple") and control.get("deeper")


def test_glossary_has_searchable_three_level_entries():
    from app import content

    glossary = content.explanations()["glossary"]
    terms = {entry["term"] for entry in glossary}
    assert REQUIRED_GLOSSARY <= terms
    rich = [entry for entry in glossary if entry.get("simple") and entry.get("analogy") and entry.get("deeper")]
    assert len(rich) >= 25
    for entry in rich:
        assert entry["math"], entry["term"]


def test_guided_steps_only_reference_real_presets(client):
    detail = client.get("/api/experiments/life").json()
    preset_ids = {preset["id"] for preset in detail["presets"]}
    for step in detail["explanation"]["guided_steps"]:
        action = step.get("action")
        if action and action.get("preset"):
            assert action["preset"] in preset_ids


def test_explanations_endpoint_is_local_and_complete(client):
    response = client.get("/api/explanations")
    assert response.status_code == 200
    body = response.json()
    assert body["schema_version"] == 2
    assert len(body["experiments"]) == 8
    assert len(body["glossary"]) >= 32
