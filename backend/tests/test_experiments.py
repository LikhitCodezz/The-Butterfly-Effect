"""Scientific correctness tests for every simulation."""

from __future__ import annotations

import math

import numpy as np
import pytest

from app.simulation import EXPERIMENTS, create
from app.simulation.base import ConfigError, pack_bits
from app.simulation.boids import Boids
from app.simulation.brians_brain import BriansBrain, FIRING, READY, REFRACTORY
from app.simulation.elementary_ca import ElementaryCA
from app.simulation.game_of_life import GameOfLife
from app.simulation.langtons_ant import LangtonsAnt
from app.simulation.lorenz import Lorenz
from app.simulation.mandelbrot import escape_time
from app.simulation.reaction_diffusion import ReactionDiffusion


# -- Game of Life -----------------------------------------------------------

def _life(cells, w=20, h=20, wrap=True):
    exp = GameOfLife({"width": w, "height": h, "pattern": "empty", "wrap": wrap})
    for y, x in cells:
        exp.grid[y, x] = 1
    return exp


def test_life_blinker_period_two():
    exp = _life([(5, 4), (5, 5), (5, 6)])
    assert exp.grid.sum() == 3
    exp.step(1)
    assert exp.grid[4, 5] == 1 and exp.grid[5, 5] == 1 and exp.grid[6, 5] == 1
    assert exp.grid[5, 4] == 0
    exp.step(1)
    assert [tuple(p) for p in np.argwhere(exp.grid)] == [(5, 4), (5, 5), (5, 6)]


def test_life_block_is_still_life():
    cells = [(3, 3), (3, 4), (4, 3), (4, 4)]
    exp = _life(cells)
    exp.step(25)
    assert [tuple(p) for p in np.argwhere(exp.grid)] == cells


def test_life_glider_translates_after_four_generations():
    exp = _life([(1, 2), (2, 3), (3, 1), (3, 2), (3, 3)], w=24, h=24)
    exp.step(4)
    expected = {(2, 3), (3, 4), (4, 2), (4, 3), (4, 4)}
    assert {tuple(p) for p in np.argwhere(exp.grid)} == expected


def test_life_lwss_translates_two_cells_after_four_generations():
    exp = GameOfLife({"width": 30, "height": 30, "pattern": "lwss", "wrap": False})
    before = {tuple(p) for p in np.argwhere(exp.grid)}
    exp.step(4)
    after = {tuple(p) for p in np.argwhere(exp.grid)}
    assert {(r, c - 2) for r, c in before} == after


def test_life_pulsar_period_three():
    exp = GameOfLife({"width": 40, "height": 40, "pattern": "pulsar"})
    start = exp.grid.copy()
    exp.step(3)
    assert np.array_equal(start, exp.grid)


def test_life_pentadecathlon_period_fifteen():
    exp = GameOfLife({"width": 40, "height": 40, "pattern": "pentadecathlon"})
    start = exp.grid.copy()
    exp.step(15)
    assert np.array_equal(start, exp.grid)


def test_life_gosper_gun_grows():
    exp = GameOfLife({"width": 120, "height": 80, "pattern": "gosper_gun"})
    exp.step(60)
    first = int(exp.grid.sum())
    exp.step(90)
    assert int(exp.grid.sum()) > first


def test_life_methuselahs_survive():
    r = GameOfLife({"width": 160, "height": 160, "pattern": "r_pentomino"})
    r.step(400)
    assert r.grid.sum() > 0
    acorn = GameOfLife({"width": 200, "height": 200, "pattern": "acorn"})
    acorn.step(300)
    assert acorn.grid.sum() > 0


def test_life_diehard_extinguishes():
    exp = GameOfLife({"width": 60, "height": 60, "pattern": "diehard", "wrap": False})
    exp.step(130)
    assert exp.grid.sum() == 0


def test_life_wrapping_edges():
    exp = GameOfLife({"width": 16, "height": 16, "pattern": "glider", "wrap": True})
    start = int(exp.grid.sum())
    exp.step(40)
    assert int(exp.grid.sum()) == start  # glider survives by wrapping


def test_life_paint_and_clear():
    exp = GameOfLife({"width": 40, "height": 40, "pattern": "empty"})
    assert exp.paint(0.5, 0.5, brush=2, value=1) is True
    assert exp.grid.sum() > 0
    assert exp.clear() is True
    assert exp.grid.sum() == 0


# -- Brian's Brain ----------------------------------------------------------

def test_brians_brain_state_cycle():
    exp = BriansBrain({"width": 12, "height": 12, "density": 0.0})
    exp.grid[5, 5] = FIRING
    exp.step(1)
    assert exp.grid[5, 5] == REFRACTORY
    exp.step(1)
    assert exp.grid[5, 5] == READY


def test_brians_brain_needs_exactly_two_firing_neighbours():
    exp = BriansBrain({"width": 12, "height": 12, "density": 0.0})
    exp.grid[5, 4] = FIRING
    exp.grid[5, 6] = FIRING
    exp.step(1)
    assert exp.grid[5, 5] == FIRING
    exp2 = BriansBrain({"width": 12, "height": 12, "density": 0.0})
    exp2.grid[5, 4] = FIRING
    exp2.step(1)
    assert exp2.grid[5, 5] == READY


def test_brians_brain_random_field_is_alive():
    exp = BriansBrain({"width": 80, "height": 80, "density": 0.2, "seed": 3})
    exp.step(10)
    assert 0 < exp.grid.sum() < exp.grid.size


# -- Langton's Ant ----------------------------------------------------------

def test_langton_ant_first_steps():
    exp = LangtonsAnt({"width": 96, "height": 96, "ants": 1, "initial": "empty"})
    # the constructor centres the ant heading north
    assert exp.ants == [[47, 47, 0]]
    exp.step(1)
    assert exp.grid[47, 47] == 1
    assert exp.ants == [[47, 48, 1]]
    exp.step(1)
    assert exp.ants == [[48, 48, 2]]
    exp.step(1)
    assert exp.ants == [[48, 47, 3]]
    exp.step(1)
    assert exp.ants == [[47, 47, 0]]
    # now the ant is standing on a black cell and must turn left
    exp.step(1)
    assert exp.ants[0] == [47, 46, 3]
    assert exp.grid[47, 47] == 0


def test_langton_ant_highway_after_ten_thousand_steps():
    exp = LangtonsAnt({"width": 220, "height": 220, "ants": 1, "initial": "empty"})
    for _ in range(22):
        exp.step(500)
    assert exp.generation == 11000
    assert exp.grid.sum() > 200
    # the highway keeps growing rather than freezing
    before = int(exp.grid.sum())
    exp.step(500)
    assert int(exp.grid.sum()) != before


def test_langton_multiple_ants():
    exp = LangtonsAnt({"width": 60, "height": 60, "ants": 3, "initial": "random", "seed": 5})
    exp.step(200)
    assert len(exp.ants) == 3
    assert exp.stats()["steps"] == 600


# -- Elementary CA ----------------------------------------------------------

def test_eca_rule_30_first_row():
    exp = ElementaryCA({"rule": 30, "width": 96, "init": "single"})
    exp.step(1)
    centre = 48
    assert exp.row[centre - 1] == 1 and exp.row[centre] == 1 and exp.row[centre + 1] == 1
    assert exp.row.sum() == 3


def test_eca_rule_90_is_sierpinski():
    exp = ElementaryCA({"rule": 90, "width": 96, "init": "single"})
    exp.step(2)
    centre = 48
    # rule 90 is the XOR of the outer neighbours: the two cells spread outward
    assert exp.row.sum() == 2
    assert exp.row[centre - 2] == 1 and exp.row[centre] == 0 and exp.row[centre + 2] == 1


def test_eca_rule_zero_dies_and_rule_255_fills():
    dead = ElementaryCA({"rule": 0, "width": 21, "init": "random", "seed": 1})
    dead.step(3)
    assert dead.row.sum() == 0
    alive = ElementaryCA({"rule": 255, "width": 21, "init": "single"})
    alive.step(8)
    assert bool(alive.row.all())


def test_eca_rule_184_conserves_cells_with_fixed_edges():
    exp = ElementaryCA({"rule": 184, "width": 40, "init": "random", "density": 0.3, "seed": 2})
    before = int(exp.row.sum())
    exp.step(1)
    assert abs(int(exp.row.sum()) - before) <= 1


def test_eca_all_rules_run():
    for rule in (0, 1, 22, 30, 45, 60, 73, 90, 105, 110, 150, 184, 250, 255):
        exp = ElementaryCA({"rule": rule, "width": 96, "init": "single"})
        exp.step(20)
        assert np.all(np.isin(exp.row, (0, 1)))


# -- Reaction-diffusion -----------------------------------------------------

def test_rd_stays_finite_and_bounded():
    exp = ReactionDiffusion({"width": 64, "height": 64, "feed": 0.0545, "kill": 0.062,
                             "dA": 1.0, "dB": 0.5, "dt": 1.0})
    exp.step(200)
    assert np.isfinite(exp.A).all() and np.isfinite(exp.B).all()
    assert exp.A.min() >= 0 and exp.A.max() <= 1.00001
    assert exp.B.min() >= 0 and exp.B.max() <= 1.00001
    assert float(exp.B.std()) > 0.01  # a pattern actually formed


def test_rd_extreme_supported_parameters_are_stable():
    exp = ReactionDiffusion({"width": 60, "height": 60, "feed": 0.098, "kill": 0.057,
                             "dA": 1.4, "dB": 0.9, "dt": 1.4, "seed_mode": "noise"})
    exp.step(120)
    assert np.isfinite(exp.A).all() and np.isfinite(exp.B).all()
    assert 0.0 <= float(exp.B.mean()) <= 1.0


def test_rd_produces_structure_from_a_single_seed():
    exp = ReactionDiffusion({"width": 80, "height": 80, "feed": 0.0545, "kill": 0.062,
                             "seed_mode": "center"})
    exp.step(400)
    coverage = float((exp.B > 0.2).mean())
    assert 0.0 < coverage < 0.9


# -- Boids ------------------------------------------------------------------

def test_boids_separation_pushes_apart():
    exp = Boids({"count": 40, "separation": 3.0, "alignment": 0.0, "cohesion": 0.0,
                 "perception": 0.2, "wrap": False, "seed": 1})
    exp.pos = np.array([[0.5, 0.5], [0.505, 0.5]], dtype=np.float32)
    exp.vel = np.zeros((2, 2), dtype=np.float32)
    before = float(np.linalg.norm(exp.pos[0] - exp.pos[1]))
    exp.step(1)
    after = float(np.linalg.norm(exp.pos[0] - exp.pos[1]))
    assert after > before


def test_boids_alignment_creates_polarisation():
    exp = Boids({"count": 300, "seed": 11})
    exp.step(250)
    assert exp.metrics()["polarization"] > 0.7


def test_boids_stay_inside_the_world():
    exp = Boids({"count": 120, "wrap": False, "seed": 4, "predator": True, "obstacles": 2})
    exp.step(100)
    assert np.all(exp.pos >= 0.0) and np.all(exp.pos <= 1.0)
    assert np.isfinite(exp.vel).all()


# -- Mandelbrot -------------------------------------------------------------

def test_mandelbrot_known_points():
    c = np.array([[0.0, -1.0, 2.0, 0.5, -2.0]], dtype=np.complex128)
    mu, escaped = escape_time(c, np.zeros_like(c), 200)
    assert not escaped[0, 0]  # 0 is in the set
    assert not escaped[0, 1]  # -1 is a period-2 interior point
    assert escaped[0, 2]      # 2 escapes immediately
    assert escaped[0, 3]      # 0.5 escapes
    assert not escaped[0, 4]  # -2 is on the boundary but bounded
    assert mu[0, 0] == 200


def test_mandelbrot_symmetry_about_real_axis():
    exp = Gam = create("mandelbrot", {"center_x": -0.6, "center_y": 0.0, "span": 1.0, "max_iter": 120})
    mu = exp.sample(41, 81, 120)
    assert np.allclose(mu, np.flipud(mu), atol=1e-6)


def test_julia_set_changes_with_c():
    a = create("mandelbrot", {"mode": "julia", "julia_x": -0.8, "julia_y": 0.156, "max_iter": 120})
    b = create("mandelbrot", {"mode": "julia", "julia_x": 0.0, "julia_y": 1.0, "max_iter": 120})
    assert not np.allclose(a.sample(40, 40, 120), b.sample(40, 40, 120))


# -- Lorenz -----------------------------------------------------------------

def test_lorenz_derivative():
    exp = Lorenz({"sigma": 10.0, "rho": 28.0, "beta": 8 / 3})
    d = exp._deriv(np.array([1.0, 2.0, 3.0]))
    assert np.allclose(d, [10.0, 23.0, 2.0 - 8.0])


def test_rk4_matches_a_high_precision_reference_step():
    from scipy.integrate import solve_ivp

    exp = Lorenz({"sigma": 10.0, "rho": 28.0, "beta": 8 / 3, "dt": 0.01})
    start = np.array([1.0, 1.0, 1.05])
    reference = solve_ivp(lambda t, y: exp._deriv(y), [0.0, 0.01], start,
                          method="DOP853", rtol=1e-13, atol=1e-13)
    numerical = exp._rk4(start)
    assert np.allclose(numerical, reference.y[:, -1], atol=1e-9)


def test_lorenz_trajectory_is_bounded_and_deterministic():
    a = Lorenz({"x0": 1.0, "y0": 1.0, "z0": 1.05})
    b = Lorenz({"x0": 1.0, "y0": 1.0, "z0": 1.05})
    a.step(400)
    b.step(400)
    assert np.array_equal(a.trail(), b.trail())
    assert np.isfinite(a.pos).all()
    assert np.linalg.norm(a.pos) < 120


def test_lorenz_sensitive_to_tiny_perturbation():
    a = Lorenz({"x0": 1.0, "y0": 1.0, "z0": 1.05})
    b = Lorenz({"x0": 1.0, "y0": 1.0, "z0": 1.05})
    b.perturb(1e-6)
    for _ in range(8):
        a.step(500)
        b.step(500)
    assert np.linalg.norm(a.pos - b.pos) > 1e-3
    assert a.metrics()["sensitivity"] > 0.2


# -- shared behaviour -------------------------------------------------------

@pytest.mark.parametrize("exp_id", list(EXPERIMENTS))
def test_every_experiment_frames_and_metrics(exp_id):
    exp = create(exp_id)
    if not exp.STATIC:
        exp.step(3)
    kind, payload, flags = exp.frame()
    assert isinstance(kind, int)
    assert isinstance(payload, bytes)
    assert isinstance(flags, int)
    metrics = exp.metrics()
    assert isinstance(metrics, dict)
    preview = exp.preview(48)
    assert preview["kind"] and preview["data"]
    assert exp.stats() is not None


@pytest.mark.parametrize("exp_id", ["life", "brians_brain", "langtons_ant", "eca",
                                    "reaction_diffusion", "boids", "lorenz"])
def test_state_round_trip(exp_id):
    exp = create(exp_id)
    exp.step(2)
    arrays = exp.serialize_state()
    other = create(exp_id, exp.config)
    other.load_state(arrays)
    assert other.metrics().keys() == exp.metrics().keys()
    before = {k: np.asarray(v).copy() for k, v in exp.serialize_state().items()}
    for key, value in before.items():
        assert np.array_equal(np.asarray(other.serialize_state()[key]), value)


@pytest.mark.parametrize("bad", [
    {"width": "not a number"},
    {"density": float("nan")},
    {"pattern": "not-a-pattern"},
])
def test_invalid_configs_are_rejected(bad):
    with pytest.raises(ConfigError):
        GameOfLife({"width": 64, "height": 64, **bad})


def test_out_of_range_values_are_clamped_to_the_supported_range():
    exp = GameOfLife({"width": 5000, "height": 5000, "density": 9})
    assert exp.config["width"] == 320
    assert exp.config["height"] == 320
    assert exp.config["density"] == 0.85


def test_apply_patch_resets_only_when_structural():
    exp = GameOfLife({"width": 64, "height": 64, "pattern": "glider"})
    exp.step(5)
    result = exp.apply({"wrap": False})
    assert result["reset"] is False
    assert exp.generation == 5
    result = exp.apply({"width": 96})
    assert result["reset"] is True
    assert exp.generation == 0
    assert exp.grid.shape == (64, 96)


def test_pack_bits_padding():
    grid = np.array([[1, 0, 0], [0, 1, 1]], dtype=np.uint8)
    packed = pack_bits(grid)
    assert len(packed) == 2
    assert packed[0] == 0b10000000
    assert packed[1] == 0b01100000


def test_preview_is_real_simulation_data():
    exp = GameOfLife({"width": 96, "height": 96, "pattern": "pulsar"})
    preview = exp.preview(48)
    assert preview["w"] <= 48 and preview["h"] <= 48
    raw = np.frombuffer(__import__("base64").b64decode(preview["data"]), dtype=np.uint8)
    assert raw.size == preview["w"] * preview["h"]
    assert raw.max() > 0
