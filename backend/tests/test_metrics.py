"""Metric correctness tests."""

from __future__ import annotations

import numpy as np

from app.metrics.core import (
    activity_fraction,
    bounding_box,
    connected_components,
    density,
    pattern_entropy,
    periodicity,
    spatial_complexity,
    stability,
    value_entropy,
)


def test_value_entropy_bounds():
    uniform = np.zeros((20, 20), dtype=np.uint8)
    assert value_entropy(uniform) == 0.0
    spread = np.arange(256, dtype=np.uint8).reshape(16, 16)
    assert 0.99 <= value_entropy(spread) <= 1.0


def test_connected_components_counts_islands():
    grid = np.zeros((10, 10), dtype=np.uint8)
    grid[1:3, 1:3] = 1
    grid[6:8, 6:8] = 1
    result = connected_components(grid)
    assert result["count"] == 2
    assert result["largest"] == 4
    assert result["largest_fraction"] == 0.04


def test_connected_components_diagonal_is_not_connected():
    grid = np.zeros((5, 5), dtype=np.uint8)
    grid[1, 1] = 1
    grid[2, 2] = 1
    assert connected_components(grid)["count"] == 2


def test_bounding_box():
    grid = np.zeros((10, 10), dtype=np.uint8)
    grid[2:5, 3:8] = 1
    assert bounding_box(grid) == [3, 2, 7, 4]
    assert bounding_box(np.zeros((4, 4))) is None


def test_activity_fraction():
    a = np.zeros((4, 4), dtype=np.uint8)
    b = a.copy()
    b[0, 0] = 1
    assert activity_fraction(a, b) == 1 / 16


def test_periodicity_detects_two_cycle():
    history = [1, 2, 1, 2, 1, 2]
    assert periodicity(history) == 2
    assert periodicity([1, 2, 3, 4, 5]) is None


def test_stability():
    assert stability([5, 5, 5, 5]) > 0.99
    assert stability([0, 10, 0, 10]) < 0.1


def test_spatial_complexity_and_density():
    empty = np.zeros((40, 40))
    assert spatial_complexity(empty) == 0.0
    half = np.zeros((40, 40))
    half[:, :20] = 1
    assert spatial_complexity(half) >= 0.5
    assert density(half) == 0.5


def test_pattern_entropy_detects_order():
    ordered = np.zeros((30, 30), dtype=np.uint8)
    rng = np.random.default_rng(1)
    noisy = (rng.random((30, 30)) > 0.5).astype(np.uint8)
    assert pattern_entropy(noisy) > pattern_entropy(ordered)
