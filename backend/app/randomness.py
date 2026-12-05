"""Central randomness: named, independent streams derived from one seed.

Each concern gets its own stream. Drawing from the environment stream can never
change an initial condition, and a visual effect never consumes simulation
randomness because rendering has no generator at all.
"""

from __future__ import annotations

import secrets
from functools import lru_cache

import numpy as np

STREAMS = ("initial", "evolution", "agents", "environment", "discovery", "perturbation")
_STREAM_INDEX = {name: index + 1 for index, name in enumerate(STREAMS)}


def new_seed() -> int:
    """A fresh 31-bit seed. Uses the OS source, never global NumPy state."""
    return secrets.randbelow(2**31 - 1)


def derive_seed(seed: int, stream: str) -> int:
    index = _STREAM_INDEX.get(stream)
    if index is None:
        raise ValueError(f"Unknown random stream '{stream}'")
    child = np.random.SeedSequence([int(seed) & 0xFFFFFFFF, index])
    return int(child.generate_state(1, dtype=np.uint32)[0])


@lru_cache(maxsize=256)
def _generator(seed: int, stream: str) -> np.random.Generator:
    index = _STREAM_INDEX.get(stream)
    if index is None:
        raise ValueError(f"Unknown random stream '{stream}'")
    return np.random.default_rng(np.random.SeedSequence([int(seed) & 0xFFFFFFFF, index]))


class Randomness:
    """A seed with independently addressable streams."""

    def __init__(self, seed: int):
        self.seed = int(seed) & 0x7FFFFFFF
        if self.seed < 0:
            self.seed = new_seed()

    def stream(self, name: str) -> np.random.Generator:
        return _generator(self.seed, name)

    def child_seed(self, name: str) -> int:
        return derive_seed(self.seed, name)

    def as_dict(self) -> dict:
        return {"seed": self.seed, "streams": {name: derive_seed(self.seed, name) for name in STREAMS}}
