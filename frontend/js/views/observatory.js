/** Observatory: live measurements and genuine time series for the running session. */

import { Chart } from "../charts.js";
import { icon } from "../icons.js";
import { PALETTES } from "../palettes.js";
import * as ui from "../ui.js";
import { EXPERIMENT_CHARTS, OBSERVATORY_METRICS, chartHeadHtml, experimentCard, hydrate, metricTiles } from "./common.js";

const EXTRA_CHARTS = {
  life: ["components", "Components", "#FFBE69"],
  brians_brain: ["components", "Components", "#FFBE69"],
  reaction_diffusion: ["components", "Components", "#FFBE69"],
  boids: ["entropy", "Entropy", "#FFBE69"],
  lorenz: ["activity", "Activity", "#FFBE69"],
};

export async function mountObservatory(root, ctx) {
  const { app, data } = ctx;
  ui.setAccent("cyan");
  const session = app.session && app.session.ready ? app.session : null;

  if (!session) {
    root.innerHTML = `
      <div class="view-scroll"><div class="page page-wide">
        <div class="section-head">
          <div>
            <span class="eyebrow">Observatory</span>
            <h1 style="font-size:clamp(32px,4vw,52px)">Measure the behaviour.</h1>
            <p class="lede" style="margin-top:12px;max-width:66ch">
              The observatory attaches to a running simulation and plots the engine's own measurements.
              Open an experiment first; the readouts below are always computed from its live state.
            </p>
          </div>
        </div>
        <div class="card-grid">
          ${data.experiments.map((exp, index) => experimentCard(exp, index)).join("")}
        </div>
        <div class="panel-card" style="margin-top:26px">
          <div class="panel-card-head"><h3>Reading the measurements</h3><span class="chip">definitions</span></div>
          <div class="panel-card-body">
            <div class="idea-grid">
              <div class="idea"><span class="num">ENTROPY</span><h3>Disorder, normalised</h3><p>Shannon entropy of the state distribution divided by its maximum. 0 is uniform; 1 is maximally mixed at that resolution.</p></div>
              <div class="idea"><span class="num">ACTIVITY</span><h3>How much is moving</h3><p>The fraction of cells (or agents) whose state changed in the most recent update. A still life has activity 0.</p></div>
              <div class="idea"><span class="num">COMPONENTS</span><h3>Connected structure</h3><p>The number of 8-connected groups of live cells. One island is one component, however irregular its shape.</p></div>
              <div class="idea"><span class="num">SENSITIVITY</span><h3>Separation of neighbours</h3><p>A finite-time Lyapunov estimate: how fast a shadow trajectory diverges. Positive values indicate chaotic separation over the window.</p></div>
            </div>
          </div>
        </div>
      </div></div>`;
    hydrate(root);
    return () => {};
  }

  const exp = data.byId[session.experimentId];
  const paletteName = app.settings.palette || exp.palette;
  const palette = PALETTES[paletteName] || PALETTES.aurora;
  const specs = [...(EXPERIMENT_CHARTS[exp.id] || [])];
  if (EXTRA_CHARTS[exp.id]) specs.push(EXTRA_CHARTS[exp.id]);

  root.innerHTML = `
    <div class="view-scroll"><div class="page page-wide">
      <div class="section-head">
        <div>
          <span class="eyebrow">Observatory · live session</span>
          <h1 style="font-size:clamp(30px,3.6vw,46px)">${ui.escapeHtml(exp.name)}</h1>
          <p class="lede" style="margin-top:10px;max-width:64ch">${ui.escapeHtml(exp.tagline)}</p>
        </div>
        <div class="hero-actions" style="margin:0">
          <button class="btn" data-toggle-graphs>${icon("pause", 15)} <span data-graph-word>Pause graphs</span></button>
          <button class="btn" data-reset-history>${icon("reset", 15)} Reset history</button>
          <button class="btn" data-export-series>${icon("download", 15)} CSV</button>
          <a class="btn btn-primary" href="#/lab/${exp.id}">${icon("flask", 15)} Open in laboratory</a>
        </div>
      </div>

      <div class="observatory-grid">
        <div>
          <div class="panel-card">
            <div class="panel-card-head">
              <h3>Measurements</h3>
              <span class="chip accent" id="status-chip">${session.running ? "running" : "paused"} · gen <span data-generation>0</span></span>
            </div>
            <div class="panel-card-body">
              <div id="obs-metrics">${metricTiles(session.lastStats?.metrics || session.meta?.metrics || {}, OBSERVATORY_METRICS[exp.id], { large: true })}</div>
            </div>
          </div>

          <div class="panel-card" style="margin-top:16px">
            <div class="panel-card-head">
              <h3>Time series</h3>
              <span class="tiny muted">last 900 samples · engine stream</span>
            </div>
            <div class="panel-card-body">
              <div class="observatory-charts" id="obs-charts">
                ${specs.map(([key, label, color]) => `<div class="chart-large">${chartHeadHtml(key, label, color)}</div>`).join("")}
              </div>
              <p class="tiny muted" style="margin-top:12px;line-height:1.6">
                Each sample is a measurement of the real state at that moment, emitted roughly four times per second. Hover to inspect a value;
                the arrow buttons export the plotted data or the rendered chart.
              </p>
            </div>
          </div>

          <div class="panel-card" style="margin-top:16px">
            <div class="panel-card-head"><h3>About this session</h3></div>
            <div class="panel-card-body">
              <div class="metric-grid">
                <div class="metric"><div class="k">Experiment</div><div class="v" style="font-size:13px">${ui.escapeHtml(exp.name)}</div></div>
                <div class="metric"><div class="k">Category</div><div class="v" style="font-size:13px">${ui.escapeHtml(exp.category)}</div></div>
                <div class="metric"><div class="k">Rendered</div><div class="v"><span data-fps>0</span><small>fps</small></div></div>
                <div class="metric"><div class="k">Step cost</div><div class="v"><span data-step>—</span><small>ms</small></div></div>
                <div class="metric"><div class="k">Palette</div><div class="v" style="font-size:13px">${ui.escapeHtml(palette.label || paletteName)}</div></div>
                <div class="metric"><div class="k">Seed</div><div class="v" style="font-size:13px">${ui.escapeHtml(session.config?.seed ?? "—")}</div></div>
              </div>
              <div class="hero-actions" style="margin-top:14px">
                <button class="btn btn-sm" data-play>${icon(session.running ? "pause" : "play", 14)} <span data-play-word>${session.running ? "Pause" : "Resume"}</span></button>
                <button class="btn btn-sm" data-step-once>${icon("step", 14)} Step</button>
                <button class="btn btn-sm" data-reset>${icon("reset", 14)} Reset</button>
                <button class="btn btn-sm btn-ghost" data-stop>Stop session</button>
              </div>
            </div>
          </div>
        </div>

        <div>
          <div class="panel-card">
            <div class="panel-card-head"><h3>What to look for</h3></div>
            <div class="panel-card-body">
              <p class="tiny muted" style="line-height:1.7">
                A flat population curve with non-zero activity usually means a periodic pattern. A curve that decays to zero while entropy stays low
                is extinction. Sudden jumps in components often mark a structure breaking apart.
              </p>
              <div class="prose" style="margin-top:12px">
                <p><strong>${ui.escapeHtml(exp.name)}</strong> reports ${(OBSERVATORY_METRICS[exp.id] || []).map((key) => key.replace(/_/g, " ")).join(", ")}. Every value is computed by the experiment's own <code>metrics()</code> function.</p>
              </div>
            </div>
          </div>

          <div class="panel-card" style="margin-top:16px">
            <div class="panel-card-head"><h3>Keep this observation</h3></div>
            <div class="panel-card-body">
              <p class="tiny muted" style="line-height:1.65">Save the state as a snapshot, or export the recorded series with the CSV button above. Snapshots live in the local archive and can be reopened exactly.</p>
              <div class="hero-actions" style="margin-top:12px">
                <a class="btn btn-sm" href="#/archive">${icon("layers", 14)} Open archive</a>
                <a class="btn btn-sm btn-ghost" href="#/discovery">${icon("sparkles", 14)} Run a search</a>
              </div>
            </div>
          </div>

          <div class="panel-card" style="margin-top:16px">
            <div class="panel-card-head"><h3>Session storage</h3></div>
            <div class="panel-card-body">
              <p class="tiny muted mono" style="font-size:10px;line-height:1.7;word-break:break-all">${ui.escapeHtml(data.system.storage.data_dir)}</p>
              <p class="tiny muted" style="margin-top:8px">Nothing leaves this computer. Stop the session with the button on the left; it stays available until you do.</p>
            </div>
          </div>
        </div>
      </div>
    </div></div>
  `;

  const charts = specs.map(([key, label, color]) => {
    const canvas = root.querySelector(`canvas[data-chart="${key}"]`);
    const chart = new Chart(canvas, { label, color });
    chart.setData(session.series(key), session.history.generation.slice());
    return { key, chart };
  });
  charts.forEach(({ key }) => {
    root.querySelector(`[data-chart-csv="${key}"]`)?.addEventListener("click", () => {
      charts.find((item) => item.key === key)?.chart.exportCSV(`${exp.id}-${key}`);
    });
    root.querySelector(`[data-chart-png="${key}"]`)?.addEventListener("click", () => {
      charts.find((item) => item.key === key)?.chart.exportPNG(`${exp.id}-${key}`);
    });
  });

  let paused = false;
  let destroyed = false;
  const offs = [];

  const update = () => {
    const stats = session.lastStats;
    if (stats) {
      root.querySelector("[data-generation]").textContent = ui.formatNumber(stats.generation ?? 0);
      root.querySelector("[data-fps]").textContent = String(Math.round(stats.fps ?? 0));
      root.querySelector("[data-step]").textContent = typeof stats.step_ms === "number" ? stats.step_ms.toFixed(2) : "—";
      root.querySelector("#obs-metrics").innerHTML = metricTiles(stats.metrics || {}, OBSERVATORY_METRICS[exp.id], { large: true });
      root.querySelector("#status-chip").innerHTML = `${stats.running ? "running" : "paused"} · gen <span data-generation>${ui.formatNumber(stats.generation ?? 0)}</span>`;
      root.querySelector("[data-play-word]").textContent = stats.running ? "Pause" : "Resume";
    }
    if (paused) return;
    charts.forEach(({ key, chart }) => {
      chart.setData(session.series(key), session.history.generation.slice());
      const series = session.series(key);
      const out = root.querySelector(`[data-chart-value="${key}"]`);
      const value = series[series.length - 1];
      if (out) {
        out.textContent = typeof value !== "number" ? "—"
          : Math.abs(value) >= 100 ? ui.formatNumber(value)
          : Math.abs(value) < 0.01 && value !== 0 ? value.toExponential(1) : value.toFixed(2);
      }
    });
  };

  root.querySelector("[data-toggle-graphs]").addEventListener("click", (event) => {
    paused = !paused;
    charts.forEach(({ chart }) => chart.setPaused(paused));
    event.currentTarget.innerHTML = `${icon(paused ? "play" : "pause", 15)} <span data-graph-word>${paused ? "Resume graphs" : "Pause graphs"}</span>`;
  });
  root.querySelector("[data-reset-history]").addEventListener("click", () => {
    session.resetHistory();
    charts.forEach(({ chart }) => chart.setData([], []));
    ui.toast("Observation history cleared");
  });
  root.querySelector("[data-export-series]").addEventListener("click", () => {
    const keys = Object.keys(session.history.metrics);
    const rows = [["t_ms", "generation", ...keys].join(",")];
    for (let i = 0; i < session.history.generation.length; i += 1) {
      rows.push([session.history.t[i]?.toFixed(1) ?? "", session.history.generation[i] ?? "", ...keys.map((key) => session.history.metrics[key][i] ?? "")].join(","));
    }
    ui.downloadText(`${exp.id}-observatory.csv`, rows.join("\n"), "text/csv");
  });
  root.querySelector("[data-play]").addEventListener("click", () => session.toggle());
  root.querySelector("[data-step-once]").addEventListener("click", () => session.step(1));
  root.querySelector("[data-reset]").addEventListener("click", () => session.reset());
  root.querySelector("[data-stop]").addEventListener("click", () => {
    app.stopSession();
    app.renderRoute();
  });

  offs.push(session.on("stats", update));
  offs.push(session.on("meta", update));
  offs.push(session.on("close", () => {
    if (!destroyed) app.renderRoute();
  }));

  const onKey = (event) => {
    if (event.target.closest("input, textarea, select, [contenteditable='true']")) return;
    if (document.querySelector("#overlay-root .overlay, .tutorial")) return;
    if (event.key === " ") {
      event.preventDefault();
      session.toggle();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      session.step(1);
    }
  };
  document.addEventListener("keydown", onKey);
  update();

  return () => {
    destroyed = true;
    document.removeEventListener("keydown", onKey);
    offs.forEach((off) => off());
    charts.forEach(({ chart }) => chart.destroy());
  };
}
