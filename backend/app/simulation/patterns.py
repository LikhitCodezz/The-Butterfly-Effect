"""Classic Life pattern library.

Coordinates are (row, column) offsets from the pattern's top-left corner and
are taken from the standard LifeWiki definitions. Each pattern is verified by
the test-suite (gliders translate, oscillators return to phase 0, etc.).
"""

from __future__ import annotations

import numpy as np

# name -> (cells, period/behaviour note)
PATTERNS: dict[str, list[tuple[int, int]]] = {
    "glider": [(0, 1), (1, 2), (2, 0), (2, 1), (2, 2)],
    "lwss": [
        (0, 1), (0, 4),
        (1, 0),
        (2, 0), (2, 4),
        (3, 0), (3, 1), (3, 2), (3, 3),
    ],
    "pulsar": [
        (0, 2), (0, 3), (0, 4), (0, 8), (0, 9), (0, 10),
        (2, 0), (2, 5), (2, 7), (2, 12),
        (3, 0), (3, 5), (3, 7), (3, 12),
        (4, 0), (4, 5), (4, 7), (4, 12),
        (5, 2), (5, 3), (5, 4), (5, 8), (5, 9), (5, 10),
        (7, 2), (7, 3), (7, 4), (7, 8), (7, 9), (7, 10),
        (8, 0), (8, 5), (8, 7), (8, 12),
        (9, 0), (9, 5), (9, 7), (9, 12),
        (10, 0), (10, 5), (10, 7), (10, 12),
        (12, 2), (12, 3), (12, 4), (12, 8), (12, 9), (12, 10),
    ],
    "pentadecathlon": [
        (0, 2), (0, 7),
        (1, 0), (1, 1), (1, 3), (1, 4), (1, 5), (1, 6), (1, 8), (1, 9),
        (2, 2), (2, 7),
    ],
    "gosper_gun": [
        (0, 24),
        (1, 22), (1, 24),
        (2, 12), (2, 13), (2, 20), (2, 21), (2, 34), (2, 35),
        (3, 11), (3, 15), (3, 20), (3, 21), (3, 34), (3, 35),
        (4, 0), (4, 1), (4, 10), (4, 16), (4, 20), (4, 21),
        (5, 0), (5, 1), (5, 10), (5, 14), (5, 16), (5, 17), (5, 22), (5, 24),
        (6, 10), (6, 16), (6, 24),
        (7, 11), (7, 15),
        (8, 12), (8, 13),
    ],
    "r_pentomino": [(0, 1), (0, 2), (1, 0), (1, 1), (2, 1)],
    "diehard": [(0, 6), (1, 0), (1, 1), (2, 1), (2, 5), (2, 6), (2, 7)],
    "acorn": [(0, 1), (1, 3), (2, 0), (2, 1), (2, 4), (2, 5), (2, 6)],
    "beacon": [(0, 0), (0, 1), (1, 0), (1, 1), (2, 2), (2, 3), (3, 2), (3, 3)],
}

PATTERN_LABELS = {
    "glider": "Glider",
    "lwss": "Lightweight spaceship",
    "pulsar": "Pulsar",
    "pentadecathlon": "Pentadecathlon",
    "gosper_gun": "Gosper glider gun",
    "r_pentomino": "R-pentomino",
    "diehard": "Diehard",
    "acorn": "Acorn",
    "beacon": "Beacon",
}


def rotate(cells: list[tuple[int, int]], turns: int) -> list[tuple[int, int]]:
    """Rotate a pattern 90 degrees clockwise `turns` times."""
    out = list(cells)
    for _ in range(turns % 4):
        out = [(c, -r) for r, c in out]
        min_r = min(r for r, _ in out)
        min_c = min(c for _, c in out)
        out = [(r - min_r, c - min_c) for r, c in out]
    return out


def stamp(grid: np.ndarray, cells: list[tuple[int, int]], top: int = 0, left: int = 0) -> None:
    h, w = grid.shape
    for r, c in cells:
        y, x = top + r, left + c
        if 0 <= y < h and 0 <= x < w:
            grid[y, x] = 1


def centered_origin(cells: list[tuple[int, int]], shape: tuple[int, int]) -> tuple[int, int]:
    h, w = shape
    max_r = max(r for r, _ in cells)
    max_c = max(c for _, c in cells)
    return max(0, (h - (max_r + 1)) // 2), max(0, (w - (max_c + 1)) // 2)


def glider_fleet(grid: np.ndarray) -> None:
    """Four gliders aimed inward from the corners of the grid."""
    h, w = grid.shape
    g = PATTERNS["glider"]
    margin = max(3, min(h, w) // 8)
    placements = [
        (margin, margin, 0),
        (margin, w - margin - 3, 1),
        (h - margin - 3, w - margin - 3, 2),
        (h - margin - 3, margin, 3),
    ]
    for top, left, turns in placements:
        stamp(grid, rotate(g, turns), top, left)
