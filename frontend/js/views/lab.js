/** The Laboratory: one experiment, its parameters, measurements and explanations. */

import { api } from "../api.js";
import { Chart } from "../charts.js";
import { icon } from "../icons.js";
import { depthFor, depthPickerHtml, openGlossary, openLearn } from "../learn.js";
import { PALETTES } from "../palettes.js";
import { Stage } from "../stage.js";
import * as ui from "../ui.js";
import {
  EXPERIMENT_CHARTS,
  OBSERVATORY_METRICS,
  chartHeadHtml,
  metricTiles,
  takePending,
} from "./common.js";

const CLEARABLE = new Set(["life", "brians_brain", "langtons_ant", "reaction_diffusion"]);
const HUD_LABELS = {
  life: ["Generation", "Population", "Render"],
  brians_brain: ["Generation", "Firing", "Render"],
  langtons_ant: ["Generation", "Trail cells", "Render"],
  eca: ["Generation", "Cells in row", "Render"],
  reaction_diffusion: ["Generation", "Active field", "Render"],
  boids: ["Generation", "Agents", "Render"],
  lorenz: ["Steps", "Speed", "Render"],
  mandelbrot: ["Centre", "Span", "Zoom"],
};

function num(value, digits = 0) {
  return ui.formatNumber(value, digits);
}

function formatControlValue(spec, value) {
  if (spec.type === "int" || spec.type === "seed") return String(value);
  if (spec.type === "float") {
    const step = Number(spec.step) || 0.01;
    if (step < 0.0005) return Number(value).toPrecision(5);
    const digits = step < 0.005 ? 4 : step < 0.05 ? 3 : 2;
    return Number(value).toFixed(digits).replace(/\.?0+$/, "") || "0";
  }
  return String(value);
}

function controlHtml(spec, value, note = "") {
  const id = `ctl-${spec.key}`;
  const hint = spec.help
    ? `<span class="info" data-tip="${ui.escapeHtml(spec.help)}" tabindex="0" role="note" aria-label="${ui.escapeHtml(spec.help)}">i</span>`
    : "";
  const describedBy = note ? ` aria-describedby="${id}-desc"` : "";
  const noteHtml = note ? `<p class="control-desc" id="${id}-desc">${ui.escapeHtml(note)}</p>` : "";
  const showValue = !["bool", "choice", "seed", "text"].includes(spec.type);
  let input = "";
  let switchControl = "";

  if (spec.type === "bool") {
    switchControl = `<label class="switch"><input type="checkbox" id="${id}" data-control="${spec.key}" ${value ? "checked" : ""} aria-label="${ui.escapeHtml(spec.label)}"${describedBy}><span class="track"></span></label>`;
  } else if (spec.type === "choice") {
    input = `<select id="${id}" data-control="${spec.key}" aria-label="${ui.escapeHtml(spec.label)}"${describedBy}>
      ${(spec.options || []).map((option) => {
        const optionValue = typeof option === "object" ? option.value : option;
        const label = typeof option === "object" ? option.label || option.value : option;
        return `<option value="${ui.escapeHtml(optionValue)}" ${String(optionValue) === String(value) ? "selected" : ""}>${ui.escapeHtml(label)}</option>`;
      }).join("")}
    </select>`;
  } else if (spec.type === "seed") {
    input = `<div class="seed-row">
      <input type="number" id="${id}" data-control="${spec.key}" value="${value}" min="0" max="4294967295" step="1" aria-label="${ui.escapeHtml(spec.label)}"${describedBy}>
      <button class="icon-only" data-random-seed data-tip="Draw a new deterministic seed" aria-label="New seed">${icon("shuffle", 15)}</button>
    </div>`;
  } else if (spec.type === "float" && Number(spec.step) < 0.0005) {
    input = `<input type="number" id="${id}" data-control="${spec.key}" value="${value}" min="${spec.min}" max="${spec.max}" step="${spec.step}" aria-label="${ui.escapeHtml(spec.label)}" style="font-family:var(--font-mono)"${describedBy}>`;
  } else if (spec.type === "int" || spec.type === "float") {
    const min = Number(spec.min);
    const max = Number(spec.max);
    const step = Number(spec.step) || (spec.type === "int" ? 1 : 0.01);
    const pct = Math.max(0, Math.min(100, ((Number(value) - min) / Math.max(1e-9, max - min)) * 100));
    input = `<input type="range" id="${id}" data-control="${spec.key}" data-live="${spec.type === "float" ? "1" : "0"}"
      min="${min}" max="${max}" step="${step}" value="${value}" style="--fill:${pct}%"
      aria-label="${ui.escapeHtml(spec.label)}" aria-valuetext="${formatControlValue(spec, value)}"${describedBy}>`;
  } else {
    input = `<input type="text" id="${id}" data-control="${spec.key}" value="${ui.escapeHtml(value)}" maxlength="64" aria-label="${ui.escapeHtml(spec.label)}"${describedBy}>`;
  }

  return `<div class="control" data-control-wrap="${spec.key}">
    <div class="control-head">
      <label class="control-label" for="${id}">${ui.escapeHtml(spec.label)} ${hint}</label>
      <span style="display:flex;align-items:center;gap:7px">
        ${showValue ? `<span class="control-value" data-value="${spec.key}">${formatControlValue(spec, value)}</span>` : ""}
        <button class="icon-only reset-ctl" data-reset-control="${spec.key}" data-tip="Reset to default" aria-label="Reset ${ui.escapeHtml(spec.label)}">${icon("refresh", 12)}</button>
        ${switchControl}
      </span>
    </div>
    ${noteHtml}
    ${input}
  </div>`;
}

function speedToSlider(value, spec) {
  const min = Math.max(1e-6, Number(spec.min) || 1);
  const max = Math.max(min, Number(spec.max) || min);
  if (max <= min) return 0;
  const t = Math.log(Math.max(min, value) / min) / Math.log(max / min);
  return Math.round(Math.max(0, Math.min(1, t)) * 1000);
}

function sliderToSpeed(position, spec) {
  const min = Math.max(1e-6, Number(spec.min) || 1);
  const max = Math.max(min, Number(spec.max) || min);
  if (max <= min) return min;
  return Math.max(1, Math.round(min * Math.pow(max / min, position / 1000)));
}

export async function mountLab(root, ctx) {
  const { app, data, route } = ctx;
  const expId = route.parts[1];
  const exp = data.byId[expId];
  if (!exp) {
    root.innerHTML = `<div class="view-scroll"><div class="page"><div class="error-box">
      <strong>No experiment called “${ui.escapeHtml(expId || "")}”.</strong>
      <a class="btn btn-sm" href="#/experiments">Browse the collection</a>
    </div></div></div>`;
    return () => {};
  }

  const detail = await api.experiment(expId);
  ui.setAccent(exp.accent);
  const palette = app.settings.palette || exp.palette;
  const isStatic = Boolean(exp.static);
  const comparable = exp.id !== "mandelbrot";
  const pending = takePending();
  const presetParam = route.query.get("preset");
  const presetFromRoute = (detail.presets || []).find((preset) => preset.id === presetParam);
  const pendingForMe = pending && pending.experiment === expId ? pending : null;

  root.innerHTML = `
    <div class="lab-shell" id="lab-shell">
      <div class="stage-column">
        <div class="lab-head">
          <div class="lab-head-main">
            <div class="lab-title-row">
              <a class="icon-only" href="#/experiments" aria-label="Back to experiments" data-tip="All experiments" style="transform:rotate(180deg)">${icon("arrow", 15)}</a>
              <h1 class="lab-title">${ui.escapeHtml(exp.name)}</h1>
              <span class="chip accent">${ui.escapeHtml(exp.category)}</span>
              <span class="chip">${ui.escapeHtml(exp.complexity)}</span>
              <span class="chip" id="conn-state">connecting</span>
            </div>
            <div class="lab-sub">${ui.escapeHtml(exp.tagline)}</div>
          </div>
          <div class="mode-tabs" role="navigation" aria-label="Modes">
            <a class="mode-tab active" href="#/lab/${exp.id}">Simulate</a>
            ${comparable ? `<a class="mode-tab" href="#/butterfly/${exp.id}">Butterfly</a>` : ""}
            <a class="mode-tab" href="#/discovery">Discovery</a>
          </div>
          <div class="lab-head-actions">
            <button class="btn btn-sm" data-action="save" data-tip="Store the exact state in the local archive">${icon("save", 15)} Save</button>
            <button class="icon-only" data-action="panel" aria-label="Toggle information panel" data-tip="Show or hide the side panel">${icon("chevron", 16)}</button>
          </div>
        </div>

        <div class="stage" id="lab-stage">
          <canvas class="stage-canvas" id="lab-canvas" aria-label="${ui.escapeHtml(exp.name)} simulation canvas"></canvas>
          <div class="hud">
            ${(HUD_LABELS[exp.id] || HUD_LABELS.life).map((label, index) => `
              <div class="hud-stat"><div class="k">${label}</div><div class="v" data-hud="${index}">—</div></div>
            `).join("")}
          </div>
          <div class="stage-tools">
            <button class="icon-only" data-zoom-in aria-label="Zoom in" data-tip="Zoom in (+)">${icon("plus", 15)}</button>
            <div class="zoom-label" data-zoom>1.0×</div>
            <button class="icon-only" data-zoom-out aria-label="Zoom out" data-tip="Zoom out (−)">${icon("minus", 15)}</button>
            <button class="icon-only" data-zoom-reset aria-label="Reset the view" data-tip="Reset view">${icon("target", 15)}</button>
            <button class="icon-only" data-action="image" aria-label="Save the current image" data-tip="Save this image as PNG">${icon("camera", 15)}</button>
            <button class="icon-only" data-fullscreen aria-label="Fullscreen" data-tip="Fullscreen (F)">${icon("expand", 15)}</button>
          </div>
          <div class="transport" id="transport"></div>
        </div>
      </div>

      <aside class="side-panel" aria-label="Information panel">
        <div class="panel-tabs" role="tablist">
          <button class="panel-tab active" data-panel="controls" role="tab" aria-selected="true">Controls</button>
          <button class="panel-tab" data-panel="observe" role="tab" aria-selected="false">Observatory</button>
          <button class="panel-tab" data-panel="learn" role="tab" aria-selected="false">Learn</button>
        </div>
        <div class="panel-body" id="panel-body"></div>
      </aside>
    </div>
  `;

  const shell = root.querySelector("#lab-shell");
  shell.classList.add("panel-hidden");
  const stageHolder = root.querySelector("#lab-stage");
  const canvas = root.querySelector("#lab-canvas");
  const panelBody = root.querySelector("#panel-body");
  const transport = root.querySelector("#transport");
  const connState = root.querySelector("#conn-state");

  const stage = new Stage(canvas, {
    palette,
    glow: app.settings.glow,
    trails: app.settings.trails,
    quality: app.settings.quality,
    intensity: app.settings.intensity,
    reducedMotion: app.settings.reducedMotion,
    showGrid: app.settings.grid,
    onPaint: (x, y, brush, value) => session?.paint(x, y, brush, value),
    onViewChange: () => updateZoom(),
  });
  stage.setBrush(app.settings.brush);
  stage.setBrushPreview(app.settings.interactionPreview !== false);
  app.activeStage = stage;

  let session = null;
  let activePanel = "controls";
  let activePreset = presetFromRoute?.id || null;
  let charts = [];
  let chartsPaused = false;
  let lastStats = null;
  let destroyed = false;
  let pendingPatch = {};
  let patchTimer = null;
  let coachIndex = 0;
  let coachHidden = false;
  let lastDepth = depthFor(app);

  const controlMap = Object.fromEntries((detail.experiment?.controls || []).map((spec) => [spec.key, spec]));
  const offs = [];

  /* ------------------------------------------------------------ session */
  const initConfig = {
    ...(presetFromRoute?.config || {}),
    ...(pendingForMe?.config || {}),
  };
  const forceNew = Boolean(pendingForMe?.archiveId);
  const existingUsable = app.session && app.session.experimentId === expId && app.session.ready && !forceNew;

  try {
    if (existingUsable) {
      session = app.session;
      if (Object.keys(initConfig).length && !pendingForMe?.archiveId) session.setConfig(initConfig);
    } else {
      session = await app.createSession({
        experiment: expId,
        config: initConfig,
        autoplay: !isStatic,
        ...(pendingForMe?.archiveId ? { archive_id: pendingForMe.archiveId } : {}),
      });
    }
  } catch (error) {
    connState.textContent = "offline";
    panelBody.innerHTML = `<div class="error-box"><strong>The simulation could not start.</strong><span>${ui.escapeHtml(error.message)}</span>
      <div class="actions"><a class="btn btn-sm" href="#/experiments">Choose another experiment</a>
      <button class="btn btn-sm btn-primary" id="retry-connect">Retry</button></div></div>`;
    panelBody.querySelector("#retry-connect")?.addEventListener("click", () => app.renderRoute());
    return () => stage.destroy();
  }

  const currentSpec = () => session.spec || detail.experiment;

  const controlNote = (control) => {
    const depth = depthFor(app);
    const entry = detail.explanation?.controls?.[control.key];
    if (entry) return entry[depth] || entry.deeper || entry.simple || "";
    // Fall back only when there is no plain-language entry and the reader has
    // explicitly asked for the technical view.
    return depth === "math" ? control.help || "" : "";
  };

  const flushPatch = () => {
    if (patchTimer) {
      clearTimeout(patchTimer);
      patchTimer = null;
    }
    if (Object.keys(pendingPatch).length && session) {
      session.setConfig(pendingPatch);
      pendingPatch = {};
    }
  };

  const queuePatch = (patch) => {
    Object.assign(pendingPatch, patch);
    if (patchTimer) return;
    patchTimer = setTimeout(() => {
      patchTimer = null;
      if (!session) return;
      session.setConfig(pendingPatch);
      pendingPatch = {};
    }, 110);
  };

  /* ------------------------------------------------------------ transport */
  function renderTransport() {
    const speedSpec = session?.speedSpec || exp.speed || { min: 1, max: 120, default: 12, unit: "gen/s" };
    if (isStatic) {
      transport.innerHTML = `
        <span class="chip accent">${icon("target", 12)} Static render</span>
        <div class="divider-v"></div>
        <div class="readout">
          <div><div class="k">Iterations</div><div class="v" data-readout="iterations">—</div></div>
          <div><div class="k">Span</div><div class="v" data-readout="span">—</div></div>
        </div>
        <div class="divider-v"></div>
        <button class="btn btn-sm btn-ghost" data-reset-view>Reset view</button>
      `;
      transport.querySelector("[data-reset-view]").addEventListener("click", () => {
        stage.resetView();
        updateZoom();
      });
      return;
    }
    const speed = session?.speed ?? speedSpec.default;
    transport.innerHTML = `
      <button class="play-button" data-play aria-label="Play or pause" data-tip="Play / pause (Space)">${icon(session?.running ? "pause" : "play", 18)}</button>
      <button class="icon-only" data-step aria-label="Advance one step" data-tip="Single step (→)">${icon("step", 17)}</button>
      <button class="icon-only" data-reset aria-label="Reset the simulation" data-tip="Reset (R)">${icon("reset", 17)}</button>
      <div class="divider-v"></div>
      <div class="speed-control">
        <div class="top"><span>Speed</span><b data-speed-label>${num(speed)} ${ui.escapeHtml(speedSpec.unit || "")}</b></div>
        <input type="range" data-speed min="0" max="1000" step="1" value="${speedToSlider(speed, speedSpec)}" aria-label="Simulation speed">
      </div>
      <div class="divider-v"></div>
      <div class="readout">
        <div><div class="k">Gen</div><div class="v" data-readout="generation">0</div></div>
        <div><div class="k">Step</div><div class="v" data-readout="step">—</div></div>
        <div><div class="k">Render</div><div class="v" data-readout="fps">—</div></div>
      </div>
      ${CLEARABLE.has(exp.id) ? `<div class="divider-v"></div><button class="icon-only" data-clear aria-label="Clear the board" data-tip="Clear the board">${icon("scissors", 16)}</button>` : ""}
      <button class="icon-only" data-randomize aria-label="Randomize the initial state" data-tip="Randomize the seed and restart">${icon("shuffle", 16)}</button>
    `;

    transport.querySelector("[data-play]")?.addEventListener("click", () => session?.toggle());
    transport.querySelector("[data-step]")?.addEventListener("click", () => session?.step(1));
    transport.querySelector("[data-reset]")?.addEventListener("click", () => session?.reset());
    transport.querySelector("[data-clear]")?.addEventListener("click", () => session?.clear());
    transport.querySelector("[data-randomize]")?.addEventListener("click", () => session?.randomize());
    const speedInput = transport.querySelector("[data-speed]");
    speedInput?.addEventListener("input", () => {
      const speedSpecNow = session?.speedSpec || speedSpec;
      const value = sliderToSpeed(Number(speedInput.value), speedSpecNow);
      const label = transport.querySelector("[data-speed-label]");
      if (label) label.textContent = `${num(value)} ${speedSpecNow.unit || ""}`;
      session?.setSpeed(value);
    });
  }

  function syncSpeed() {
    if (!session || session.speedSpec.max <= session.speedSpec.min) return;
    const input = transport.querySelector("[data-speed]");
    const label = transport.querySelector("[data-speed-label]");
    if (input && document.activeElement !== input) input.value = String(speedToSlider(session.speed, session.speedSpec));
    if (label) label.textContent = `${num(session.speed)} ${session.speedSpec.unit || ""}`;
  }

  function setPlayIcon(running) {
    const button = transport.querySelector("[data-play]");
    if (button) button.innerHTML = icon(running ? "pause" : "play", 18);
  }

  /* ---------------------------------------------------------------- HUD */
  function updateHud(stats) {
    const values = [];
    const generation = stats?.generation ?? session?.meta?.generation ?? 0;
    const metrics = stats?.metrics || session?.meta?.metrics || {};
    if (exp.id === "mandelbrot" && stage.fractalView) {
      const view = stage.fractalView;
      values.push(`${view.centerX.toFixed(4)}, ${view.centerY.toFixed(4)}`);
      values.push(view.span.toExponential(2));
      values.push(stage.zoomLabel);
    } else if (exp.id === "lorenz") {
      values.push(num(generation));
      values.push(typeof metrics.speed === "number" ? metrics.speed.toFixed(1) : "—");
      values.push(stage.fps >= 1 ? `${Math.round(stage.fps)}<small>fps</small>` : "—");
    } else if (exp.id === "boids") {
      values.push(num(generation));
      values.push(num(metrics.population));
      values.push(stage.fps >= 1 ? `${Math.round(stage.fps)}<small>fps</small>` : "—");
    } else {
      values.push(num(generation));
      values.push(num(metrics.population ?? stats?.stats?.population));
      values.push(stage.fps >= 1 ? `${Math.round(stage.fps)}<small>fps</small>` : "—");
    }
    root.querySelectorAll("[data-hud]").forEach((node, index) => {
      node.innerHTML = values[index] ?? "—";
    });
    const generationReadout = transport.querySelector('[data-readout="generation"]');
    if (generationReadout) generationReadout.textContent = num(generation);
    const stepReadout = transport.querySelector('[data-readout="step"]');
    if (stepReadout) stepReadout.textContent = typeof stats?.step_ms === "number" ? `${stats.step_ms.toFixed(2)} ms` : "—";
    const fpsReadout = transport.querySelector('[data-readout="fps"]');
    if (fpsReadout) fpsReadout.textContent = stage.fps >= 1 ? `${Math.round(stage.fps)}` : "—";
    const iterations = transport.querySelector('[data-readout="iterations"]');
    if (iterations) iterations.textContent = num(stats?.metrics?.iterations);
    const span = transport.querySelector('[data-readout="span"]');
    if (span && stage.fractalView) span.textContent = stage.fractalView.span.toExponential(2);
  }

  function updateZoom() {
    const label = root.querySelector("[data-zoom]");
    if (label) label.textContent = stage.zoomLabel;
  }

  /* ------------------------------------------------------------- controls */
  function syncControls(config) {
    if (!config) return;
    Object.entries(config).forEach(([key, value]) => {
      const input = panelBody.querySelector(`[data-control="${key}"]`);
      const spec = controlMap[key];
      if (!input || !spec) return;
      if (document.activeElement !== input) {
        if (input.type === "checkbox") input.checked = Boolean(value);
        else input.value = String(value);
      }
      const output = panelBody.querySelector(`[data-value="${key}"]`);
      if (output) output.textContent = formatControlValue(spec, value);
      if (input.type === "range") {
        const min = Number(input.min);
        const max = Number(input.max);
        input.style.setProperty("--fill", `${Math.max(0, Math.min(100, ((Number(value) - min) / Math.max(1e-9, max - min)) * 100))}%`);
      }
    });
    syncSpeed();
  }

  function highlightPreset() {
    panelBody.querySelectorAll("[data-preset]").forEach((button) => {
      button.classList.toggle("active", button.dataset.preset === activePreset);
    });
  }

  function applyPreset(preset) {
    activePreset = preset.id;
    flushPatch();
    session?.setConfig(preset.config || {});
    const description = panelBody.querySelector("[data-preset-desc]");
    if (description) {
      description.textContent = `${preset.description || ""}${preset.expected ? ` Expected: ${preset.expected}` : ""}`;
    }
    highlightPreset();
  }

  function bindControl(input, spec) {
    const isLive = input.type === "range" && input.dataset.live === "1";
    const eventName = isLive ? "input" : "change";
    input.addEventListener(eventName, () => {
      let value;
      if (input.type === "checkbox") value = input.checked;
      else if (spec.type === "int" || spec.type === "seed") value = parseInt(input.value, 10);
      else if (spec.type === "float") value = parseFloat(input.value);
      else value = input.value;
      if (typeof value === "number" && !Number.isFinite(value)) return;
      const output = panelBody.querySelector(`[data-value="${spec.key}"]`);
      if (output) output.textContent = formatControlValue(spec, value);
      if (input.type === "range") {
        const min = Number(input.min);
        const max = Number(input.max);
        input.style.setProperty("--fill", `${Math.max(0, Math.min(100, ((Number(value) - min) / Math.max(1e-9, max - min)) * 100))}%`);
        input.setAttribute("aria-valuetext", formatControlValue(spec, value));
      }
      activePreset = null;
      highlightPreset();
      if (isLive) queuePatch({ [spec.key]: value });
      else {
        flushPatch();
        session?.setConfig({ [spec.key]: value });
      }
    });
  }

  function bindAppearance() {
    panelBody.querySelectorAll("[data-palette]").forEach((button) => {
      button.addEventListener("click", () => {
        app.setSettings({ palette: button.dataset.palette });
        panelBody.querySelectorAll("[data-palette]").forEach((other) => other.classList.toggle("active", other === button));
      });
    });
    panelBody.querySelectorAll("[data-setting]").forEach((input) => {
      input.addEventListener("input", () => {
        const key = input.dataset.setting;
        const raw = input.type === "checkbox" ? input.checked : Number(input.value);
        app.setSettings({ [key]: raw });
        const out = panelBody.querySelector(`[data-out="${key}"]`);
        if (out) out.textContent = key === "brush" ? `${raw}px` : `${Math.round(raw * 100)}%`;
      });
    });
    panelBody.querySelectorAll("[data-quality]").forEach((button) => {
      button.addEventListener("click", () => {
        app.setSettings({ quality: button.dataset.quality });
        panelBody.querySelectorAll("[data-quality]").forEach((other) => other.classList.toggle("active", other === button));
      });
    });
  }

  function appearanceHtml() {
    return `
      <details class="advanced">
        <summary>Appearance</summary>
        <div class="panel-section" style="margin-top:10px">
          <div class="panel-heading"><span class="label">Palette</span></div>
          <div class="palette-grid">
            ${Object.entries(PALETTES).map(([key, entry]) => {
              const stops = entry.stops.map(([at, rgb]) => `rgb(${rgb.join(",")}) ${Math.round(at * 100)}%`).join(", ");
              return `<button class="palette-swatch ${app.settings.palette === key || (!app.settings.palette && key === exp.palette) ? "active" : ""}" data-palette="${key}" data-tip="${ui.escapeHtml(entry.label)}" aria-label="${ui.escapeHtml(entry.label)} palette">
                <span style="background:linear-gradient(120deg, ${stops})"></span>
                <small>${ui.escapeHtml(entry.label)}</small>
              </button>`;
            }).join("")}
          </div>
        </div>
        <div class="control">
          <div class="control-head"><span class="control-label">Glow</span><span class="control-value" data-out="glow">${Math.round(app.settings.glow * 100)}%</span></div>
          <input type="range" data-setting="glow" min="0" max="1" step="0.05" value="${app.settings.glow}" aria-label="Glow">
        </div>
        <div class="control">
          <div class="control-head"><span class="control-label">Trails</span><span class="control-value" data-out="trails">${Math.round(app.settings.trails * 100)}%</span></div>
          <input type="range" data-setting="trails" min="0" max="1" step="0.05" value="${app.settings.trails}" aria-label="Trails">
        </div>
        <div class="control">
          <div class="control-head"><span class="control-label">Visual intensity</span><span class="control-value" data-out="intensity">${Math.round(app.settings.intensity * 100)}%</span></div>
          <input type="range" data-setting="intensity" min="0.2" max="1" step="0.05" value="${app.settings.intensity}" aria-label="Visual intensity">
        </div>
        <div class="control">
          <div class="control-head"><span class="control-label">Grid lines</span>
            <label class="switch"><input type="checkbox" data-setting="grid" ${app.settings.grid ? "checked" : ""} aria-label="Grid lines"><span class="track"></span></label>
          </div>
        </div>
        <div class="control">
          <div class="control-head"><span class="control-label">Rendering quality</span></div>
          <div class="segmented">
            ${[["performance", "Performance"], ["balanced", "Balanced"], ["cinematic", "Cinematic"]].map(([value, label]) => `<button data-quality="${value}" class="${app.settings.quality === value ? "active" : ""}">${label}</button>`).join("")}
          </div>
        </div>
        <div class="control">
          <div class="control-head"><span class="control-label">Brush size</span><span class="control-value" data-out="brush">${app.settings.brush}px</span></div>
          <input type="range" data-setting="brush" min="4" max="48" step="2" value="${app.settings.brush}" aria-label="Brush size">
        </div>
        <div class="control" style="border-bottom:0">
          <button class="btn btn-sm btn-ghost" data-fullscreen style="width:100%">${icon("expand", 14)} Fullscreen stage</button>
        </div>
      </details>`;
  }

  function renderControlsPanel() {
    destroyCharts();
    const spec = currentSpec();
    const config = session?.config || spec.config || {};
    const presets = detail.presets || [];
    const basic = (spec.controls || []).filter((control) => control.group !== "advanced");
    const advanced = (spec.controls || []).filter((control) => control.group === "advanced");
    const preset = presets.find((item) => item.id === activePreset);

    panelBody.innerHTML = `
      <div class="panel-section">
        <div class="panel-heading"><span class="label">Presets</span><span class="tiny muted">${presets.length}</span></div>
        <div class="preset-list">
          ${presets.map((item) => `<button class="preset-pill ${item.id === activePreset ? "active" : ""}" data-preset="${item.id}">${ui.escapeHtml(item.name)}</button>`).join("")}
        </div>
        <p class="tiny muted" style="margin-top:9px" data-preset-desc>${ui.escapeHtml(preset ? `${preset.description}${preset.expected ? ` Expected: ${preset.expected}` : ""}` : "Every preset is a complete, deterministic configuration.")}</p>
      </div>

      <div class="panel-section">
        <div class="panel-heading"><span class="label">Parameters</span><button class="text-button" data-reset-all style="font-size:11px;padding:2px 6px">Reset all</button></div>
        ${basic.map((control) => controlHtml(control, config[control.key], controlNote(control))).join("") || `<p class="tiny muted">This experiment has no live parameters.</p>`}
        ${advanced.length ? `<details class="advanced"><summary>Advanced parameters</summary>${advanced.map((control) => controlHtml(control, config[control.key], controlNote(control))).join("")}</details>` : ""}
      </div>

      <div class="panel-section">
        <div class="panel-heading"><span class="label">Actions</span></div>
        <div class="hero-actions" style="gap:6px;margin:0">
          <button class="btn btn-sm" data-action="save">${icon("save", 14)} Save snapshot</button>
          <button class="btn btn-sm" data-action="image">${icon("camera", 14)} Save image</button>
          <button class="btn btn-sm" data-action="randomize" ${isStatic ? "disabled" : ""}>${icon("shuffle", 14)} Randomize</button>
        </div>
        ${exp.interactive ? `<p class="tiny muted" style="margin-top:9px">Drag on the stage to draw. Hold <kbd>Alt</kbd> to erase, shift-drag to pan, scroll to zoom.</p>` : ""}
      </div>

      ${appearanceHtml()}
    `;

    panelBody.querySelectorAll("[data-preset]").forEach((button) => {
      button.addEventListener("click", () => {
        const chosen = presets.find((item) => item.id === button.dataset.preset);
        if (chosen) applyPreset(chosen);
      });
    });
    panelBody.querySelectorAll("[data-control]").forEach((input) => {
      const spec = controlMap[input.dataset.control];
      if (spec) bindControl(input, spec);
    });
    panelBody.querySelector("[data-reset-all]").addEventListener("click", () => {
      activePreset = null;
      flushPatch();
      session?.setConfig(detail.experiment.defaults || {});
      highlightPreset();
      panelBody.querySelector("[data-preset-desc]").textContent = "Defaults restored.";
      ui.toast("Parameters restored to their defaults");
    });
    panelBody.querySelectorAll("[data-reset-control]").forEach((button) => {
      button.addEventListener("click", () => {
        const spec = controlMap[button.dataset.resetControl];
        if (!spec) return;
        activePreset = null;
        session?.setConfig({ [spec.key]: spec.default });
        highlightPreset();
      });
    });
    panelBody.querySelectorAll("[data-random-seed]").forEach((button) => {
      button.addEventListener("click", () => {
        const seed = Math.floor(Math.random() * 2147483647);
        const input = panelBody.querySelector('[data-control="seed"]');
        if (input) input.value = String(seed);
        session?.setConfig({ seed });
        activePreset = null;
        highlightPreset();
      });
    });
    panelBody.querySelectorAll('[data-action="save"]').forEach((button) => button.addEventListener("click", saveSnapshot));
    panelBody.querySelectorAll('[data-action="image"]').forEach((button) => button.addEventListener("click", saveImage));
    panelBody.querySelectorAll('[data-action="randomize"]').forEach((button) => button.addEventListener("click", () => {
      activePreset = null;
      highlightPreset();
      session?.randomize();
    }));
    panelBody.querySelectorAll("[data-fullscreen]").forEach((button) => button.addEventListener("click", toggleFullscreen));
    bindAppearance();
    syncControls(config);
  }

  /* ----------------------------------------------------------- observatory */
  function destroyCharts() {
    charts.forEach(({ chart }) => chart.destroy());
    charts = [];
  }

  function chartSpecs() {
    return EXPERIMENT_CHARTS[exp.id] || [];
  }

  function renderObserve() {
    destroyCharts();
    if (exp.id === "mandelbrot") {
      panelBody.innerHTML = `
        <div class="panel-section">
          <div class="panel-heading"><span class="label">Measurements</span><span class="tiny muted">sampled view</span></div>
          <div id="obs-metrics">${metricTiles(lastStats?.metrics || session.meta?.metrics || {}, OBSERVATORY_METRICS.mandelbrot)}</div>
          <p class="tiny muted" style="margin-top:10px;line-height:1.6">These numbers come from the engine sampling the <em>configured</em> view. Pan or zoom on the stage, then sample it to bring the measurements to the current view.</p>
          <button class="btn btn-sm" data-sample-view style="margin-top:9px">${icon("target", 14)} Sample this view</button>
        </div>
        <div class="panel-section">
          <div class="panel-heading"><span class="label">About the numbers</span></div>
          <p class="tiny muted" style="line-height:1.65">Interior is the fraction of sampled points that never escape within the iteration budget. Boundary is the fraction that escapes slowly. Detail combines both and is not a measure of beauty.</p>
        </div>
        <div class="panel-section"><a class="btn btn-sm btn-ghost" href="#/observatory" style="width:100%">${icon("waveform", 14)} Full observatory</a></div>
      `;
      panelBody.querySelector("[data-sample-view]")?.addEventListener("click", () => {
        const view = stage.fractalView;
        if (!view) return;
        session?.setConfig({
          center_x: Number(view.centerX.toFixed(8)),
          center_y: Number(view.centerY.toFixed(8)),
          span: Number(view.span.toPrecision(8)),
          max_iter: view.maxIter,
        });
        ui.toast("Measured the current view");
      });
      return;
    }

    const specs = chartSpecs();
    const metrics = lastStats?.metrics || session.meta?.metrics || {};
    panelBody.innerHTML = `
      <div class="panel-section">
        <div class="panel-heading"><span class="label">Live measurements</span><span class="tiny muted" data-updated>updating</span></div>
        <div id="obs-metrics">${metricTiles(metrics, OBSERVATORY_METRICS[exp.id] || Object.keys(metrics))}</div>
      </div>
      <div class="panel-section">
        <div class="panel-heading">
          <span class="label">Time series</span>
          <span style="display:flex;gap:4px">
            <button class="icon-only" data-pause-charts data-tip="Pause or resume graph updates" aria-label="Pause graphs">${icon(chartsPaused ? "play" : "pause", 13)}</button>
            <button class="icon-only" data-reset-history data-tip="Clear the recorded history" aria-label="Reset graph history">${icon("reset", 13)}</button>
            <button class="icon-only" data-export-all data-tip="Download every recorded series as CSV" aria-label="Export series">${icon("download", 13)}</button>
          </span>
        </div>
        ${specs.map(([key, label, color]) => chartHeadHtml(key, label, color)).join("")}
        <p class="tiny muted" style="margin-top:10px;line-height:1.55">The engine emits measurements about every 0.3 s; graphs keep the last 900 samples. Hover a chart to inspect a value.</p>
      </div>
      <div class="panel-section"><a class="btn btn-sm btn-ghost" href="#/observatory" style="width:100%">${icon("waveform", 14)} Full observatory</a></div>
    `;

    charts = specs.map(([key, label, color]) => {
      const canvas = panelBody.querySelector(`canvas[data-chart="${key}"]`);
      const chart = new Chart(canvas, { label, color });
      chart.setPaused(chartsPaused);
      chart.setData(session.series(key), session.history.generation.slice());
      return { key, label, chart };
    });
    charts.forEach(({ key }) => {
      panelBody.querySelector(`[data-chart-csv="${key}"]`)?.addEventListener("click", () => {
        const entry = charts.find((c) => c.key === key);
        entry?.chart.exportCSV(`${exp.id}-${key}`);
      });
      panelBody.querySelector(`[data-chart-png="${key}"]`)?.addEventListener("click", () => {
        const entry = charts.find((c) => c.key === key);
        entry?.chart.exportPNG(`${exp.id}-${key}`);
      });
    });
    panelBody.querySelector("[data-pause-charts]")?.addEventListener("click", (event) => {
      chartsPaused = !chartsPaused;
      charts.forEach(({ chart }) => chart.setPaused(chartsPaused));
      event.currentTarget.innerHTML = icon(chartsPaused ? "play" : "pause", 13);
      event.currentTarget.setAttribute("aria-label", chartsPaused ? "Resume graphs" : "Pause graphs");
    });
    panelBody.querySelector("[data-reset-history]")?.addEventListener("click", () => {
      session?.resetHistory();
      charts.forEach(({ chart }) => chart.setData([], []));
      ui.toast("Graph history cleared");
    });
    panelBody.querySelector("[data-export-all]")?.addEventListener("click", exportAllSeries);
    updateObservatory(lastStats);
  }

  function updateObservatory(stats) {
    if (activePanel !== "observe") return;
    const metrics = stats?.metrics;
    if (!metrics) return;
    const grid = panelBody.querySelector("#obs-metrics");
    if (grid) grid.innerHTML = metricTiles(metrics, OBSERVATORY_METRICS[exp.id] || Object.keys(metrics));
    if (chartsPaused || !session) return;
    charts.forEach(({ key, chart }) => {
      chart.setData(session.series(key), session.history.generation.slice());
      const out = panelBody.querySelector(`[data-chart-value="${key}"]`);
      const series = session.series(key);
      if (out) {
        const value = series[series.length - 1];
        out.textContent = typeof value !== "number" ? "—"
          : Math.abs(value) >= 100 ? ui.formatNumber(value)
          : Math.abs(value) < 0.01 && value !== 0 ? value.toExponential(1) : value.toFixed(2);
      }
    });
    const updated = panelBody.querySelector("[data-updated]");
    if (updated) updated.textContent = `${stats.fps ?? 0} fps stream`;
  }

  function exportAllSeries() {
    if (!session) return;
    const keys = Object.keys(session.history.metrics);
    const rows = [["t_ms", "generation", ...keys].join(",")];
    const length = session.history.generation.length;
    for (let i = 0; i < length; i += 1) {
      const row = [session.history.t[i]?.toFixed(1) ?? "", session.history.generation[i] ?? "", ...keys.map((key) => session.history.metrics[key][i] ?? "")];
      rows.push(row.join(","));
    }
    ui.downloadText(`${exp.id}-observatory.csv`, rows.join("\n"), "text/csv");
  }

  /* --------------------------------------------------------------- learn */
  function renderLearn() {
    destroyCharts();
    const explanation = detail.explanation || { levels: {}, facts: [] };
    const depth = depthFor(app);
    const glossary = data.glossary || detail.glossary || [];
    const simple = explanation.levels?.simple || explanation.levels?.intuitive || "No explanation is bundled for this experiment yet.";
    const deeper = explanation.levels?.deeper || explanation.levels?.how || "";
    const math = explanation.levels?.math || "";
    const facts = explanation.facts || [];
    const terms = (explanation.glossary_terms || []).map((name) => glossary.find((entry) => entry.term.toLowerCase() === name.toLowerCase())).filter(Boolean);
    const related = (explanation.related || []).map((id) => data.byId[id]).filter(Boolean);
    const steps = explanation.guided_steps || [];
    const step = steps[Math.min(coachIndex, Math.max(0, steps.length - 1))] || null;
    const preset = step?.action?.preset ? (detail.presets || []).find((item) => item.id === step.action.preset) : null;
    const tabs = [
      ["simple", "The simple version"],
      ["deeper", "What's happening?"],
      ["math", "Mathematics"],
    ];
    const customControls = (detail.experiment?.controls || [])
      .filter((control) => explanation.controls?.[control.key])
      .filter((control) => control.group !== "advanced")
      .slice(0, 4);
    const controlNote = (control) => {
      const entry = explanation.controls?.[control.key] || {};
      return entry[depth] || entry.deeper || entry.simple || "";
    };

    panelBody.innerHTML = `
      <div class="learn-hero">
        <div class="learn-eyebrow">UNDERSTANDING · ${ui.escapeHtml(exp.category)}</div>
        <h2>${ui.escapeHtml(exp.name)}</h2>
        <p class="learn-deck">${ui.escapeHtml(exp.tagline)}</p>
        <div class="level-tabs depth-tabs" role="tablist" aria-label="Explanation depth">
          ${tabs.map(([key, label]) => `<button class="level-tab ${key === depth ? "active" : ""}" data-level="${key}" role="tab" aria-selected="${key === depth}">${label}</button>`).join("")}
        </div>
        <p class="learn-depth-note">You are reading <strong>${depth === "simple" ? "the simple version" : depth === "deeper" ? "the mechanism" : "the mathematics"}</strong>. Switch any time; your depth is remembered.</p>
      </div>

      <div class="learn-content">
        ${depth === "simple" ? `
          <section class="learn-block">
            <div class="label">What am I looking at?</div>
            <div class="prose">${ui.renderProse(simple)}</div>
          </section>
          <div class="learn-cards">
            <div class="learn-card">
              <span class="learn-card-kicker">Why it's interesting</span>
              <p>${ui.escapeHtml(explanation.why || "")}</p>
            </div>
            <div class="learn-card">
              <span class="learn-card-kicker">What can I try?</span>
              <p>${ui.escapeHtml(explanation.try || "")}</p>
            </div>
            <div class="learn-card">
              <span class="learn-card-kicker">Did you notice?</span>
              <p>${ui.escapeHtml(explanation.notice || "")}</p>
            </div>
          </div>
        ` : ""}

        ${depth === "deeper" ? `
          <section class="learn-block">
            <div class="label">What's actually happening?</div>
            <div class="prose">${ui.renderProse(explanation.what || "")}</div>
            <div class="prose">${ui.renderProse(deeper)}</div>
          </section>
          <section class="learn-block">
            <div class="label">Why this behaviour appears</div>
            <p class="learn-prose">${ui.escapeHtml(explanation.why || "")}</p>
          </section>
          ${customControls.length ? `<section class="learn-block">
            <div class="label">The controls that matter</div>
            <div class="learn-controls">
              ${customControls.map((control) => `<div class="learn-control"><strong>${ui.escapeHtml(control.label)}</strong><p>${ui.escapeHtml(controlNote(control))}</p></div>`).join("")}
            </div>
          </section>` : ""}
        ` : ""}

        ${depth === "math" ? `
          <section class="learn-block">
            <div class="label">The mathematics</div>
            <div class="prose">${ui.renderProse(math || "No mathematical model is bundled for this experiment.")}</div>
          </section>
          <p class="learn-note">These equations describe the model this engine actually integrates. Numerical limits, boundary conditions and assumptions are stated above where they matter.</p>
          ${customControls.length ? `<details class="advanced learn-controls-math">
            <summary>Parameter definitions</summary>
            ${customControls.map((control) => `<div class="learn-control"><strong>${ui.escapeHtml(control.label)}</strong><p>${ui.escapeHtml(controlNote(control))}</p></div>`).join("")}
          </details>` : ""}
        ` : ""}

        ${facts.length ? `<div class="facts learn-facts">
          <div class="label">Did you know?</div>
          <ul>${facts.map((fact) => `<li>${ui.escapeHtml(fact)}</li>`).join("")}</ul>
        </div>` : ""}

        ${steps.length && !coachHidden && step ? `
          <div class="coach" role="region" aria-label="Guided walkthrough">
            <div class="coach-head">
              <span>GUIDED TOUR · ${coachIndex + 1} / ${steps.length}</span>
              <button class="coach-hide" data-coach-hide>Hide</button>
            </div>
            <h3>${ui.escapeHtml(step.title)}</h3>
            <p>${ui.escapeHtml(step.body)}</p>
            <div class="coach-actions">
              ${preset ? `<button class="btn btn-sm" data-coach-apply>${icon("play", 13)} Load ${ui.escapeHtml(preset.name)}</button>` : ""}
              <button class="btn btn-sm btn-ghost" data-coach-prev ${coachIndex === 0 ? "disabled" : ""}>Back</button>
              <button class="btn btn-sm btn-primary" data-coach-next>${coachIndex >= steps.length - 1 ? "Finish" : "Next"}</button>
            </div>
            <div class="coach-dots">${steps.map((_, index) => `<i class="${index === coachIndex ? "active" : ""}"></i>`).join("")}</div>
          </div>
        ` : steps.length ? `<button class="btn btn-sm btn-ghost coach-reopen" data-coach-open>${icon("sparkles", 14)} Start the guided tour</button>` : ""}

        <div class="learn-explore">
          ${terms.length ? `<div class="learn-terms">
            <div class="label">Words in this explanation</div>
            <div class="term-chips">${terms.map((entry) => `<button class="term-chip" data-term="${ui.escapeHtml(entry.term)}">${ui.escapeHtml(entry.term)}</button>`).join("")}</div>
          </div>` : ""}
          <div class="learn-links">
            <button class="btn btn-sm btn-ghost" data-open-glossary>${icon("book", 14)} Full glossary</button>
            ${related.map((item) => `<a class="btn btn-sm btn-ghost" href="#/lab/${ui.escapeHtml(item.id)}">${icon("arrow", 13)} ${ui.escapeHtml(item.name)}</a>`).join("")}
            ${exp.id !== "mandelbrot" ? `<a class="btn btn-sm btn-ghost" href="#/butterfly/${exp.id}">${icon("sparkles", 13)} See two futures</a>` : ""}
          </div>
        </div>
      </div>
    `;

    panelBody.querySelectorAll("[data-level]").forEach((button) => {
      button.addEventListener("click", () => {
        if (button.dataset.level === depth) return;
        app.setSettings({ explanationDepth: button.dataset.level });
      });
    });
    panelBody.querySelectorAll("[data-term]").forEach((button) => {
      button.addEventListener("click", () => openGlossary(app, button.dataset.term));
    });
    panelBody.querySelector("[data-open-glossary]")?.addEventListener("click", () => openLearn(app, { tab: "glossary" }));
    panelBody.querySelector("[data-coach-hide]")?.addEventListener("click", () => { coachHidden = true; renderLearn(); });
    panelBody.querySelector("[data-coach-open]")?.addEventListener("click", () => { coachHidden = false; coachIndex = 0; renderLearn(); });
    panelBody.querySelector("[data-coach-prev]")?.addEventListener("click", () => {
      coachIndex = Math.max(0, coachIndex - 1);
      renderLearn();
    });
    panelBody.querySelector("[data-coach-next]")?.addEventListener("click", () => {
      if (coachIndex >= steps.length - 1) {
        coachHidden = true;
        coachIndex = 0;
        ui.toast("Tour complete. Change one thing and keep exploring.");
      } else {
        coachIndex += 1;
      }
      renderLearn();
    });
    panelBody.querySelector("[data-coach-apply]")?.addEventListener("click", () => {
      if (!preset) return;
      applyPreset(preset);
      if (coachIndex < steps.length - 1) coachIndex += 1;
      renderLearn();
    });
  }

  function renderPanel(name) {
    activePanel = name;
    root.querySelectorAll(".panel-tab").forEach((tab) => {
      const active = tab.dataset.panel === name;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    });
    if (name === "controls") renderControlsPanel();
    else if (name === "observe") renderObserve();
    else renderLearn();
  }

  /* ------------------------------------------------------------- actions */
  async function saveSnapshot() {
    if (!session?.sessionId) {
      ui.toast("The simulation is still starting.", "error");
      return;
    }
    const values = await ui.promptDialog({
      title: "Save to the archive",
      body: "The complete numerical state is stored on this computer, so reopening it resumes exactly here.",
      confirmLabel: "Save snapshot",
      fields: [
        { label: "Title", value: `${exp.name} · generation ${session.lastStats?.generation ?? session.meta?.generation ?? 0}`, maxlength: 110 },
        { label: "Description", type: "textarea", value: "", maxlength: 500 },
      ],
    });
    if (!values) return;
    const [title, description] = values;
    try {
      let preview = stage.snapshot(960);
      if (preview.length > 880000) preview = stage.snapshot(640);
      await api.sessions.snapshot(session.sessionId, {
        kind: "snapshot",
        title,
        description,
        preview: { kind: "png", data: preview },
      });
      ui.toast("Snapshot saved to the local archive");
    } catch (error) {
      ui.toast(`Could not save: ${error.message}`, "error");
    }
  }

  function saveImage() {
    const link = document.createElement("a");
    link.href = stage.snapshot(1600);
    link.download = `${exp.id}-${Date.now()}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    ui.toast("Image saved");
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else stageHolder.requestFullscreen?.().catch(() => ui.toast("Fullscreen is not available in this browser.", "error"));
  }

  /* -------------------------------------------------------------- events */
  const settingsOff = app.on("settings", (settings) => {
    stage.setGlow(settings.glow);
    stage.setTrails(settings.trails);
    stage.setQuality(settings.quality);
    stage.setIntensity(settings.intensity);
    stage.setReducedMotion(settings.reducedMotion);
    stage.setGrid(settings.grid);
    stage.setBrush(settings.brush);
    stage.setBrushPreview(settings.interactionPreview !== false);
    if (settings.palette) stage.setPalette(settings.palette);
    if (settings.explanationDepth !== lastDepth) {
      lastDepth = settings.explanationDepth;
      coachIndex = 0;
      if (activePanel === "learn") renderLearn();
      else if (activePanel === "controls") renderControlsPanel();
    }
    if (activePanel === "controls") {
      panelBody.querySelectorAll("[data-palette]").forEach((button) => {
        button.classList.toggle("active", button.dataset.palette === settings.palette);
      });
      panelBody.querySelectorAll("[data-quality]").forEach((button) => {
        button.classList.toggle("active", button.dataset.quality === settings.quality);
      });
    }
  });

  const sessionClosedOff = app.on("session:closed", () => {
    if (destroyed) return;
    connState.textContent = "disconnected";
    setPlayIcon(false);
    ui.toast("The simulation stream closed. Open the experiment again to restart it.", "error");
  });

  function handleMeta(meta) {
    if (destroyed) return;
    connState.textContent = meta.reset ? "connected" : "live";
    const isStaticMeta = meta.render?.mode === "mandelbrot";
    const shapeChanged = !stage.spec || stage.spec.mode !== meta.render.mode
      || stage.spec.width !== meta.render.width || stage.spec.height !== meta.render.height;
    if (!stage.spec || meta.reset || isStaticMeta || shapeChanged) {
      stage.setSpec(meta.render);
    }
    if (session.lastFrame && session.lastFrame.side === 0) stage.pushFrame(session.lastFrame);
    if (meta.changed || meta.reset) syncControls(meta.config);
    syncSpeed();
    setPlayIcon(Boolean(meta.running));
    updateHud({ generation: meta.generation, metrics: meta.metrics, stats: meta.stats });
    updateZoom();
    const speedSpecEl = transport.querySelector("[data-speed]");
    if (!speedSpecEl && !isStatic) renderTransport();
  }

  function handleStats(stats) {
    if (destroyed) return;
    lastStats = stats;
    setPlayIcon(Boolean(stats.running));
    updateHud(stats);
    updateZoom();
    updateObservatory(stats);
  }

  offs.push(session.on("meta", handleMeta));
  offs.push(session.on("stats", handleStats));
  offs.push(session.on("frame", (frame) => {
    if (frame.side === 0) stage.pushFrame(frame);
  }));
  offs.push(session.on("error", (message) => ui.toast(message, "error")));

  offs.push(session.on("close", () => {
    if (destroyed) return;
    connState.textContent = "disconnected";
    setPlayIcon(false);
    ui.toast("The simulation stream closed unexpectedly.", "error");
  }));

  if (session.meta) handleMeta(session.meta);
  if (session.spec) {
    renderTransport();
    renderPanel("controls");
  } else {
    renderTransport();
    renderPanel("controls");
  }
  if (session.running) setPlayIcon(true);
  syncSpeed();
  updateHud(session.lastStats || { generation: session.meta?.generation, metrics: session.meta?.metrics });

  root.querySelectorAll(".panel-tab").forEach((tab) => {
    tab.addEventListener("click", () => renderPanel(tab.dataset.panel));
  });
  root.querySelector('[data-action="panel"]').addEventListener("click", () => {
    shell.classList.toggle("panel-hidden");
  });
  root.querySelector("[data-zoom-in]").addEventListener("click", () => {
    stage.zoomBy(1.3);
    updateZoom();
  });
  root.querySelector("[data-zoom-out]").addEventListener("click", () => {
    stage.zoomBy(1 / 1.3);
    updateZoom();
  });
  root.querySelector("[data-zoom-reset]").addEventListener("click", () => {
    stage.resetView();
    updateZoom();
  });
  root.querySelector("[data-fullscreen]").addEventListener("click", toggleFullscreen);
  root.querySelector('[data-action="save"]').addEventListener("click", saveSnapshot);
  root.querySelector('[data-action="image"]').addEventListener("click", saveImage);

  const onKey = (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target.closest("input, textarea, select, [contenteditable='true']")) return;
    if (document.querySelector("#overlay-root .overlay, .tutorial")) return;
    switch (event.key) {
      case " ":
        event.preventDefault();
        session?.toggle();
        break;
      case "ArrowRight":
        event.preventDefault();
        session?.step(1);
        break;
      case "r":
      case "R":
        session?.reset();
        break;
      case "f":
      case "F":
        event.preventDefault();
        toggleFullscreen();
        break;
      case "+":
      case "=":
        stage.zoomBy(1.3);
        updateZoom();
        break;
      case "-":
      case "_":
        stage.zoomBy(1 / 1.3);
        updateZoom();
        break;
      case "h":
      case "H":
        event.preventDefault();
        app.openHelp();
        break;
      default:
        break;
    }
  };
  document.addEventListener("keydown", onKey);

  return () => {
    destroyed = true;
    document.removeEventListener("keydown", onKey);
    settingsOff();
    sessionClosedOff();
    offs.forEach((off) => off());
    flushPatch();
    if (patchTimer) clearTimeout(patchTimer);
    destroyCharts();
    if (app.activeStage === stage) app.activeStage = null;
    stage.destroy();
  };
}
