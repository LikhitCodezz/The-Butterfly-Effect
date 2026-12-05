<div align="center">

<h1>The Butterfly Engine</h1>

<p><sub>S M A L L &nbsp; R U L E S &nbsp; · &nbsp; I N F I N I T E &nbsp; C O N S E Q U E N C E S</sub></p>

<h3><em>A tiny change is never only tiny.</em></h3>

<p>Eight worlds of cellular automata, flocking, reaction–diffusion,<br>
fractals and chaos, computed live by a Python engine on your own machine.<br>
Nothing is pre-recorded.</p>

<p>
<code>Python 3.10+</code> &nbsp;
<code>FastAPI</code> &nbsp;
<code>NumPy · SciPy</code> &nbsp;
<code>Vanilla JS</code> &nbsp;
<code>SQLite</code> &nbsp;
<code>MIT</code>
</p>

</div>

![The Butterfly Engine start screen](screenshots/discover.jpg)

<p align="center"><sub>A real Game of Life runs behind the headline. The generation count is live, not a caption.</sub></p>

---

The Butterfly Engine is a browser interface for a simulation engine that actually runs. Start it on your computer, open the local address, and you get eight classic complex systems computed frame by frame in Python: Conway's Game of Life, Brian's Brain, Langton's Ant, elementary cellular automata, Gray–Scott reaction–diffusion, Boids, the Mandelbrot set, and the Lorenz attractor.

You can paint on a lattice, step one generation at a time, change a parameter mid-run, save the complete numerical state, and reopen it later exactly where it stopped. The same seed always produces the same world.

---

## 01 · The premise

Most demonstrations of emergence are videos. A video hides the only part worth watching: the complexity is being produced right now, by rules small enough to read in a sentence.

> Four rules fit on a line. The behaviour they produce is still being catalogued fifty years later.

So this project is built the other way around. The browser is a window, not an animation player. Every frame comes from a NumPy kernel running on your machine, and the controls are wired straight into that kernel: pause it, step it, repaint it, change the neighbourhood, and watch the consequences arrive. When the result looks like design, it is only the rule.

That makes it useful in two directions. It is a place to build intuition about emergence without taking anyone's word for it, and it is a readable reference implementation of eight numerical models behind one small interface.

## 02 · The eight worlds

Each world is a single module that implements the same `Experiment` interface: declarative controls, a seeded initial state, an update rule, a frame encoder, and metrics. The catalogue, the laboratory, the comparison view and the discovery engine all drive that one interface, so a world becomes part of every feature the moment it is registered.

| World | The rule | What to watch |
|---|---|---|
| **Conway's Game of Life** | A cell lives with 2 or 3 neighbours | Gliders crossing toroidal edges, a Gosper gun, a blinker that never stops |
| **Brian's Brain** | Three states; a cell fires on exactly two firing neighbours | Wave fronts that leave a refractory trail behind them |
| **Langton's Ant** | Turn on white, turn on black, move forward | Ten thousand steps of apparent chaos, then a repeating diagonal highway |
| **Elementary CA** | One 8-bit rule applied to a one-dimensional row | Rule 90's Sierpiński triangle, rule 30's aperiodic texture |
| **Reaction–Diffusion** | Gray–Scott: two chemicals, feed and kill rates | Spots that split into worms, and the labyrinth at f=0.0545, k=0.062 |
| **Boids** | Separation, alignment, cohesion | A flock with no leader; polarisation is measured, not assumed |
| **Mandelbrot Set** | Escape-time iteration of z² + c | Filaments at the boundary, or the Julia set for the same c |
| **Lorenz Attractor** | RK4 integration of three coupled equations | Two trajectories 10⁻⁶ apart losing all resemblance |

<table>
<tr>
<td width="50%"><img src="screenshots/reaction-diffusion.jpg" alt="Reaction-diffusion at generation 335" width="100%"><br>
<sub><i>Gray–Scott at f=0.0545, k=0.062. The parameters are live sliders, not a preset animation.</i></sub></td>
<td width="50%"><img src="screenshots/mandelbrot.jpg" alt="The Mandelbrot set" width="100%"><br>
<sub><i>The escape-time field, computed in a Web Worker while you pan and zoom.</i></sub></td>
</tr>
</table>

## 03 · What you can do

Eight routes, one running engine behind all of them.

| View | Route | What it gives you |
|---|---|---|
| Discover | `#/discover` | A live hero, a specimen chosen deterministically by today's date, and the entrance to the story |
| Experiments | `#/experiments` | The full catalogue: previews rendered from real runs, presets, explanations |
| Laboratory | `#/lab/life` | Paint, erase, step, tune parameters, save a snapshot or an image |
| Butterfly lab | `#/butterfly` | Two copies of one system, one perturbation, divergence measured every tick |
| One small change | `#/onechange` | Click a single cell, then watch the difference grow into a measured percentage |
| Observatory | `#/observatory` | Live metrics and time series for the running session, exportable as CSV |
| Discovery engine | `#/discovery` | Real parameter sweeps, ranked by a decomposed interest score |
| Archive | `#/archive` | SQLite-backed snapshots, discoveries and comparisons; export and import as JSON |

![The laboratory running Conway's Game of Life](screenshots/game-of-life.jpg)

<p align="center"><sub>The laboratory. Controls are generated from each experiment's own specification, so a new world gets a working UI without new interface code.</sub></p>

The comparison view is the centre of the project. Both boards start from the same configuration and seed; only the right-hand copy receives one deliberate change, and the difference is recomputed from the actual state rather than illustrated.

![Butterfly lab comparing two Game of Life boards](screenshots/butterfly-lab.jpg)

<p align="center"><sub>One cell changed, 8.06% of the board different. The difference map and the divergence chart are the measurement, not a summary of it.</sub></p>

![One small change comparison](screenshots/one-small-change.jpg)

<p align="center"><sub>"One small change" turns the same comparison into a story: choose the cell, press play, read the number.</sub></p>

## 04 · How it works

One Python process serves the interface, the API and the simulation streams. The browser never owns the state.

```mermaid
flowchart LR
  subgraph Browser
    Views["Views & controls"]
    Canvas["Canvas stage"]
    Worker["Mandelbrot worker"]
  end
  subgraph Python["Single Python process (FastAPI)"]
    API["REST API<br/>/api/*"]
    WS["WebSocket streams<br/>/ws/sim · /ws/lab"]
    Sims["Simulation kernels<br/>NumPy · SciPy"]
    Metrics["Metrics"]
    Discovery["Discovery threads"]
    Store[("SQLite archive<br/>+ NPZ snapshots")]
  end
  Views -->|"run, step, paint, config"| WS
  WS -->|"binary frames + JSON stats"| Canvas
  Views -->|"presets, archive, discovery"| API
  WS --> Sims
  Sims --> Metrics
  API --> Discovery
  Discovery --> Sims
  API --> Store
  Discovery --> Store
  Worker --> Canvas
```

**A frame, end to end**

1. `session.js` opens `/ws/sim` and sends `{ "type": "init", "experiment": "life", "config": {...} }`.
2. The server validates the configuration against the experiment's control spec, clamping numbers to their supported range and seeding state from an integer seed.
3. A render loop accumulates `elapsed × speed` and steps the kernel, capping catch-up at 400 steps so a backgrounded tab cannot fast-forward the world.
4. The kernel emits one of six payload kinds behind a fixed 16-byte header: kind, flags, generation, and payload length.
5. The client decodes packed bits, bytes or float32 points into a canvas. Apart from the Mandelbrot field, it never runs the physics.
6. Stats and metrics follow as JSON roughly 3.5 times a second; frames are capped at 60 per second and sent only when the state is dirty.

<details>
<summary><b>Frame payload kinds and the binary contract</b></summary>

<br>

| Kind | Payload | Used by |
|---|---|---|
| `bits` | 1-bit rows, packed with `np.packbits` | Life, Brian's Brain, Langton's Ant |
| `u8` | One byte per cell | Reaction–diffusion fields |
| `boids` | `float32` points, `(n, 4)`: x, y, vx, vy | Boids |
| `trail` | `float32` points, `(m, 3)` | Lorenz attractor |
| `rows` | Packed 1-bit rows, chronological | Elementary cellular automata |
| `none` | No streamed frame | Mandelbrot, rendered client-side |

The header is `struct.Struct("<BBHIII")`: payload kind, flags, reserved, generation, payload length, reserved. Two flag bits matter to the client: bit 0 asks the renderer to replace its display history rather than accumulate on top of it (the Lorenz trail), and bit 1 marks the right-hand lane of a comparison stream.

</details>

## 05 · Built to be reproducible

An interactive toy is easy. An interactive toy you can re-run identically a year later is the actual constraint, and it shaped most of the backend.

**One seed, six streams.** A seed is split with `SeedSequence` into independent streams: `initial`, `evolution`, `agents`, `environment`, `discovery`, `perturbation`. Rendering has no generator at all, so a visual effect can never consume simulation randomness and shift an initial condition. Because the seed is an ordinary control, it travels with every saved item.

**Snapshots are state, not pictures.** `serialize_state()` returns the actual arrays of each experiment. Saving writes them to a compressed `.npz` next to the SQLite row, so reopening resumes at the same generation instead of approximating the picture you were looking at. The archive stores config, seed, generation and metrics; the file stores the numbers.

**Parameters know whether they invalidate the run.** Each experiment declares a `STRUCTURAL` set. `apply()` normalises a patch, decides whether it destroys accumulated state, and returns `{ reset, changed }` so the interface can tell you what just happened. Changing grid width resets; toggling toroidal edges does not.

**Metrics return nothing rather than something wrong.** The observatory and the discovery engine share pure functions: value entropy, 3×3 pattern entropy over 512 possible neighbourhoods, connected components (SciPy, with a NumPy flood-fill fallback), spatial complexity, stability, and periodicity detected from CRC32 state hashes. When a metric has nothing to measure it returns zero or `None`, never a plausible placeholder.

**The interest score admits it is a heuristic.** A discovery run generates valid configurations, steps each one for real, samples eight checkpoints, and scores a weighted decomposition: structural entropy, population balance, spatial fragmentation, polarisation, a finite-time sensitivity estimate, and so on, with different weights per world. Near-duplicate families are capped, the top four results are archived with their seed and configuration, and the API serves the breakdown with a sentence saying the score is a guide for exploration, not a claim of scientific importance.

![The discovery engine after a sweep](screenshots/discovery-gallery.jpg)

<p align="center"><sub>A standard sweep: 14 real runs, ranked, each reproducible from the seed shown on the card.</sub></p>

## 06 · Running it

**Requirements:** Python 3.10 or newer and a current browser. No database server, no build step, no account, no keys.

The launchers create a virtual environment, install `requirements.txt` on first run, pick a free port, and open the app once it answers.

```sh
# Windows
start.bat

# macOS / Linux
./start.sh
```

Or do it explicitly:

```sh
python -m venv .venv

# Windows
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe run.py

# macOS / Linux
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python run.py
```

The default address is `http://127.0.0.1:8765`. If that port is taken, the launcher tries the next 24 before giving up.

| Launcher option | Default | Purpose |
|---|---|---|
| `--port` | `8765` | Preferred port |
| `--host` | `127.0.0.1` | Bind address; localhost only unless you change it |
| `--no-browser` | off | Start without opening a browser |
| `--reload` | off | Restart the server when backend files change |

| Environment variable | Equivalent to |
|---|---|
| `BUTTERFLY_PORT` | `--port` |
| `BUTTERFLY_NO_BROWSER` | `--no-browser` |

There is no `.env` file and no secret to configure: the app talks to nothing outside your machine.

**Where your data goes**

| Path | Contents |
|---|---|
| `data/archive.db` | SQLite (WAL) index of snapshots, discoveries and comparisons |
| `data/snapshots/*.npz` | Compressed numerical state for saved snapshots |
| Browser `localStorage` | Appearance settings, explanation depth, tutorial state |

Runtime data is gitignored. The bundled content it reads from, `data/presets/presets.json` and `data/explanations/explanations.json`, is part of the repository.

## 07 · Using it

A first session takes about two minutes:

1. **Discover** shows a live world and today's specimen. Press `Space` to pause it.
2. Open **One small change**, click any cell in the left world, and press play. The right world is identical except for that choice; the percentage is measured from the two states.
3. Go to **Experiments**, pick a world, and open it in the **Laboratory**. Drag to paint, hold `Alt` to erase, shift-drag or right-drag to pan, and use the wheel to zoom.
4. Change a parameter while it runs. Structural changes reset the board and say so; cosmetic ones apply immediately.
5. **Save** writes a snapshot with its full state. **Observatory** shows the metrics behind what you are looking at; **Discovery** will search the parameter space for you; **Archive** keeps what you found.

Keyboard, inside a simulation:

| Key | Action |
|---|---|
| `Space` | Play or pause |
| `→` | Advance one generation |
| `R` | Reset to the current configuration |
| `F` | Fullscreen the stage |
| `+` / `−` | Zoom in / out |
| `H` | Help and shortcuts |
| `Esc` | Exit fullscreen or close an overlay |

The interface is a normal HTTP app, so it can also be driven directly. Interactive API documentation is served at `/api/docs`.

```bash
curl -s http://127.0.0.1:8765/api/health
# {"status":"ok","version":"1.0.0","experiments":8,"offline":true}

# Start a sweep, then poll the job it returns
curl -s -X POST http://127.0.0.1:8765/api/discovery/jobs \
  -H "Content-Type: application/json" \
  -d '{"experiment":"life","budget":"quick","runs":8}'
```

<details>
<summary><b>HTTP surface</b></summary>

<br>

| Area | Endpoints |
|---|---|
| System | `GET /api/health`, `/api/system` |
| Catalogue | `GET /api/experiments`, `/api/experiments/{id}`, `/api/presets`, `/api/daily` |
| Learning | `GET /api/explanations`, `/api/glossary` |
| Discovery | `GET /api/discovery/options`, `POST /api/discovery/jobs`, `GET /api/discovery/jobs/{id}`, `POST /api/discovery/jobs/{id}/cancel` |
| Archive | `GET /api/archive`, `POST /api/archive`, `GET /api/archive/export`, `POST /api/archive/import`, `POST /api/archive/clear?confirm=true`, `GET`/`DELETE /api/archive/{id}`, `POST /api/archive/{id}/reproduce` |
| Comparison | `GET /api/butterfly/interventions`, `GET /api/butterfly/outcomes`, `POST /api/butterfly/compare`, `POST /api/random` |
| Sessions | `POST /api/sessions/{id}/snapshot`, `WS /ws/sim`, `WS /ws/lab` |

</details>

## 08 · Tests

Two suites, both runnable without any extra setup beyond the install above.

```sh
# from the project root, using the environment created above
cd backend
../.venv/Scripts/python.exe -m pytest -q     # Windows      → 109 passed
../.venv/bin/python -m pytest -q             # macOS / Linux
```

```sh
npm test                 # 13 passed
```

The backend suite checks science rather than plumbing where it can: a blinker has period 2, a pulsar 3, a pentadecathlon 15, Diehard dies out, a glider and a lightweight spaceship translate by the right cells, Langton's ant builds its highway after ten thousand steps, rule 90 produces the Sierpiński pattern, and RK4 matches a DOP853 reference integration to 1e-9. It also covers configuration validation and clamping, the frame codec, state round-trips, archive import/export, discovery reproducibility, and the HTTP and WebSocket lifecycles. The frontend suite tests the binary frame decoder and the palette code, which are the two places a rendering bug is most expensive.

## 09 · Project layout

```
backend/app/
  main.py          application factory, routers, static mount
  api/             REST routes, comparison endpoints, WebSocket streams
  simulation/      one module per world + shared Experiment base and frame codec
  butterfly.py     deterministic two-system comparison and interventions
  discovery/       parameter sweeps, candidate generation, interest scoring
  archive/         SQLite store and NPZ snapshots
  metrics/         entropy, components, periodicity, stability
  content.py       presets, three-level explanations, glossary, daily specimen
  randomness.py    named random streams derived from one seed
backend/tests/     pytest suite
data/
  presets/         bundled preset library (59 presets, 6 lab demos)
  explanations/    explanations for eight worlds, 32 glossary terms
frontend/
  index.html       shell
  css/styles.css   the visual system
  js/              router, views, canvas stage, charts, connection client
  workers/         Mandelbrot renderer
  tests/           Node test runner
screenshots/       the images used here
run.py             launcher: environment check, port picking, browser
```

## 10 · What it doesn't do

- **Desktop browser only.** There is no mobile layout and no hosted demo; the engine is meant to run as a local process.
- **Single user.** No accounts, sharing, sync, or collaboration. Your archive is your own SQLite file.
- **No build or packaging step.** It runs from source, which keeps it readable and keeps the checkout honest.
- **Geometry is clamped per experiment** (Life allows up to 320×320, smaller worlds cap lower). The render loop caps catch-up at 400 steps and frames at 60 per second.
- **Mandelbrot is still.** It does not step or accept paint; its field is rendered in a worker, while the discovery engine computes it in Python.
- **Cancellation is cooperative.** A running sweep stops at the next chunk of steps rather than mid-step.
- **Interface chrome is not selectable** (code and inputs are). It prevents accidental text selection while dragging on a lattice, but it is a preference, not a law.

## 11 · What I learnt

**A frame is a contract.** The engine and the browser agree on very little: a 16-byte header carrying kind, flags, generation and payload length, then packed bits, a byte field, or float32 points. Fixing that early is what let eight very different models share one renderer, and it forced the size question. A 320×320 boolean grid is 102,400 values before packing and about 12.8 kB after `np.packbits`; once you have to send state sixty times a second, the representation stops being an afterthought.

**Concurrency is mostly about the quiet cases.** Each socket has a reader coroutine and a render loop writing to the same connection, so sends are serialised through a small channel that marks itself closed on the first failure. The subtler problems were not races at all. A paused world must not resend an unchanged frame, which is why the loop tracks a dirty flag; and a tab left in the background must not return and fast-forward thousands of generations, which is why catch-up is capped.

**Randomness is a dependency, so it has to be scheduled.** If rendering drew from the same generator as the simulation, turning on a visual effect could change the world. Splitting one seed into named streams with `SeedSequence` removes that class of bug entirely: the initial state, the evolution, and the perturbation each get their own stream. It also made the seed small enough to store with every archive item, which is what makes a discovery replayable rather than merely saved.

**Not all parameters are the same kind of thing.** Some settings can change mid-run and some destroy the state that makes the current picture meaningful. Encoding that split in the model, instead of in the interface, kept the UI free of special cases: changing grid width resets and says so, while toggling toroidal edges just applies.

**Comparison only works if each world reports in its own units.** Cell fraction makes sense for Life, mean |ΔB| for a chemical field, mean displacement for agents, phase-space distance for Lorenz. A single generic "difference" number would have been easy and meaningless. Naming the unit per experiment was the difference between a measurement and a decoration.

**Metrics need the discipline to return nothing.** Writing value entropy, pattern entropy, connected components and periodicity made it clear how easy it is to produce a number that looks scientific and says nothing. Periodicity, for example, is detected from CRC32 hashes of successive states rather than by comparing images, because two boards can look alike at different generations. The same instinct shaped the discovery score: decompose it, publish the weights, and say out loud that it is a guide, not a verdict.

**Tests are worth writing against mathematics, not against the implementation.** Asserting that RK4 matches a high-precision reference, or that a pentadecathlon returns to its exact starting cells after fifteen generations, catches the errors that matter. A test that only checks "the array changed" passes for a wrong sign in the Lorenz derivative.

## Contributing

Issues and focused pull requests are welcome. There is no formal contribution process, so small, self-contained changes are easiest to review.

If you change a simulation, run both suites first, and prefer an assertion from the mathematics over a snapshot of current output. Please keep the project local-first: no telemetry, no accounts, no paid services, no network calls after installation.

## License

[MIT](LICENSE). The bundled fonts — Inter, Space Grotesk and JetBrains Mono — are licensed under the SIL Open Font License 1.1; see `frontend/assets/fonts/OFL.txt` and the notes in `LICENSE`.

## Credits

The models are not mine. Conway's Game of Life, Langton's Ant, Reynolds' Boids, the Gray–Scott system, Lorenz's equations and the Mandelbrot set are all established work, implemented here from their published rules. The presets, explanations and glossary in `data/` were written for this project.

<div align="center">
<br>
<sub>Designed, developed & documented by <strong>Likhit</strong>.</sub>
</div>
