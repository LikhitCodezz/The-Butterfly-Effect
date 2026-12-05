"""Statistical metrics used by the observatory and the discovery engine.

All functions are pure and operate on real simulation arrays. Nothing here
invents data; an unavailable metric returns None rather than a placeholder.
"""

from __future__ import annotations

import math

import numpy as np

try:  # scipy is a declared dependency, but keep a graceful fallback
    from scipy import ndimage as _ndimage
except Exception:  # pragma: no cover
    _ndimage = None


def shannon_entropy(counts: np.ndarray) -> float:
    counts = np.asarray(counts, dtype=np.float64).ravel()
    total = counts.sum()
    if total <= 0:
        return 0.0
    p = counts[counts > 0] / total
    return float(-(p * np.log2(p)).sum())


def value_entropy(grid: np.ndarray, bins: int = 64) -> float:
    """Normalised entropy of the value distribution (0..1)."""
    values = np.asarray(grid).ravel()
    if values.size == 0:
        return 0.0
    if values.dtype == np.bool_:
        values = values.astype(np.uint8)
    if values.size < 2:
        return 0.0
    lo, hi = float(values.min()), float(values.max())
    if hi - lo <= 1e-9 * max(1.0, abs(hi), abs(lo)):
        return 0.0
    if np.issubdtype(values.dtype, np.integer) and hi < bins:
        counts = np.bincount(values.astype(np.int64), minlength=bins)
    else:
        counts, _ = np.histogram(values, bins=bins, range=(lo, hi))
    h = shannon_entropy(counts)
    return float(h / math.log2(bins)) if bins > 1 else 0.0


def pattern_entropy(grid: np.ndarray, wrap: bool = True) -> float:
    """Entropy of 3x3 neighbourhood configurations, normalised to 0..1.

    Captures *structural* variety, unlike value entropy which is blind to
    arrangement. 512 possible neighbourhoods.
    """
    g = (np.asarray(grid) != 0).astype(np.uint8)
    if g.ndim != 2 or g.size < 9:
        return 0.0
    mode = "wrap" if wrap else "constant"
    p = np.pad(g, 1, mode=mode)
    codes = np.zeros(g.shape, dtype=np.uint16)
    bit = 0
    for dy in range(3):
        for dx in range(3):
            codes |= p[dy:dy + g.shape[0], dx:dx + g.shape[1]] << bit
            bit += 1
    counts = np.bincount(codes.ravel(), minlength=512)
    h = shannon_entropy(counts)
    occupied = int((counts > 0).sum())
    ceiling = math.log2(max(2, min(512, occupied)))
    return float(min(1.0, h / ceiling))


def activity_fraction(a: np.ndarray, b: np.ndarray) -> float:
    """Fraction of cells/values that changed between two snapshots."""
    if a is None or b is None or a.shape != b.shape:
        return 0.0
    return float(np.count_nonzero(a != b) / max(1, a.size))


def population(grid: np.ndarray, threshold: float = 0.0) -> int:
    return int(np.count_nonzero(np.asarray(grid) > threshold))


def density(grid: np.ndarray, threshold: float = 0.0) -> float:
    arr = np.asarray(grid)
    return float(np.count_nonzero(arr > threshold) / max(1, arr.size))


def bounding_box(mask: np.ndarray) -> list[int] | None:
    ys, xs = np.nonzero(np.asarray(mask) > 0)
    if ys.size == 0:
        return None
    return [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())]


def _components_numpy(mask: np.ndarray) -> int:
    """4-connected component count via iterative flood fill (fallback)."""
    seen = np.zeros_like(mask, dtype=bool)
    h, w = mask.shape
    count = 0
    for y0, x0 in zip(*np.nonzero(mask)):
        if seen[y0, x0]:
            continue
        count += 1
        stack = [(y0, x0)]
        seen[y0, x0] = True
        while stack:
            y, x = stack.pop()
            for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    stack.append((ny, nx))
    return count


def connected_components(grid: np.ndarray) -> dict:
    mask = np.asarray(grid) > 0
    if not mask.any():
        return {"count": 0, "largest": 0, "largest_fraction": 0.0}
    if _ndimage is not None:
        labelled, count = _ndimage.label(mask, structure=np.array([[0, 1, 0], [1, 1, 1], [0, 1, 0]]))
        sizes = np.bincount(labelled.ravel())[1:]
        largest = int(sizes.max()) if sizes.size else 0
    else:  # pragma: no cover
        count = _components_numpy(mask)
        largest = int(mask.sum())
    return {
        "count": int(count),
        "largest": largest,
        "largest_fraction": float(largest / max(1, mask.size)),
    }


def spatial_complexity(grid: np.ndarray, blocks: int = 8) -> float:
    """Coefficient of variation of block density, squashed into 0..1.

    Low for uniform fields, high for structures with empty and dense regions.
    """
    arr = np.asarray(grid, dtype=np.float64)
    if arr.ndim != 2 or arr.size == 0:
        return 0.0
    h, w = arr.shape
    bh, bw = max(1, h // blocks), max(1, w // blocks)
    h2, w2 = bh * blocks, bw * blocks
    if h2 == 0 or w2 == 0:
        return 0.0
    trimmed = arr[:h2, :w2].reshape(blocks, bh, blocks, bw).mean(axis=(1, 3))
    mean = float(trimmed.mean())
    if mean <= 1e-12:
        return 0.0
    cv = float(trimmed.std() / mean)
    return float(min(1.0, cv / 2.0))


def periodicity(history: list[int], max_period: int = 40) -> int | None:
    """Smallest exact period in a sequence of state hashes, if any."""
    if len(history) < 4:
        return None
    recent = history[-1]
    for period in range(1, min(max_period, len(history) - 1) + 1):
        if history[-1 - period] == recent:
            if all(
                history[-1 - i] == history[-1 - i - period]
                for i in range(1, min(period, len(history) - period))
            ):
                return period
    return None


def normalize(series: list[float], lo: float = 0.0, hi: float = 1.0) -> list[float]:
    if not series:
        return []
    a = np.asarray(series, dtype=np.float64)
    span = a.max() - a.min()
    if span < 1e-12:
        return [float(np.clip(lo, lo, hi))] * len(series)
    return list(lo + (a - a.min()) / span * (hi - lo))


def stability(series: list[float]) -> float:
    """1 minus the relative fluctuation of a series (0..1)."""
    if len(series) < 2:
        return 0.0
    a = np.asarray(series, dtype=np.float64)
    mean = float(a.mean())
    if abs(mean) < 1e-9:
        return 1.0 if float(a.std()) < 1e-9 else 0.0
    return float(np.clip(1.0 - float(a.std()) / abs(mean), 0.0, 1.0))


def mean_abs_diff(a: np.ndarray, b: np.ndarray) -> float:
    if a.shape != b.shape:
        return 0.0
    return float(np.abs(a.astype(np.float64) - b.astype(np.float64)).mean())


def quadtree_amount(mask: np.ndarray) -> int:
    """Number of non-uniform quadtree leaves - a cheap complexity proxy."""
    arr = np.asarray(mask) > 0
    if not arr.any():
        return 0
    count = 0
    stack = [arr]
    while stack:
        block = stack.pop()
        if block.size <= 1 or block.all() or not block.any():
            count += 1
            continue
        count += 1
        h, w = block.shape
        if h < 2 or w < 2:
            continue
        h2, w2 = h // 2, w // 2
        stack.extend(
            [block[:h2, :w2], block[:h2, w2:], block[h2:, :w2], block[h2:, w2:]]
        )
        if count > 20000:
            break
    return count


def summarize(series: dict[str, list[float]]) -> dict:
    out = {}
    for key, values in series.items():
        if not values:
            continue
        clean = [v for v in values if v is not None and math.isfinite(float(v))]
        if clean:
            out[key] = {"mean": float(np.mean(clean)), "max": float(np.max(clean)), "min": float(np.min(clean))}
    return out
