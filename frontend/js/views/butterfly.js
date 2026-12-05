/** The Butterfly Effect Lab: two nearly identical systems, measured apart. */

import { Chart } from "../charts.js";
import { unpackBits, unpackPoints } from "../frames.js";
import { icon } from "../icons.js";
import { SimClient } from "../session.js";
import { Stage } from "../stage.js";
import * as ui from "../ui.js";
import { BUTTERFLY_NOTES, takePending } from "./common.js";

const COMPARABLE = new Set(["life", "brians_brain", "langtons_ant", "eca", "reaction_diffusion", "boids", "lorenz"]);
const DEFAULT_EPSILON = {
  life: 1, brians_brain: 1, langtons_ant: 1, eca: 1,
  reaction_diffusion: 0.002, boids: 0.0004, lorenz: 1e-6,
};
const EPSILON_STEP = {
  life: 1, brians_brain: 1, langtons_ant: 1, eca: 1,
  reaction_diffusion: 0.0005, boids: 0.0001, lorenz: 0.000001,
};

function formatDivergence(expId, value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  if (expId === "life" || expId === "brians_brain" || expId === "langtons_ant" || expId === "eca") {
    return `${(value * 100).toFixed(2)}%`;
  }
  if (expId === "reaction_diffusion") return value.toExponential(2);
  if (expId === "boids") return value.toFixed(4);
  if (expId === "lorenz") return value.toFixed(3);
  return value.toFixed(4);
}

function divergenceUnit(expId) {
  return {
    life: "of cells differ", brians_brain: "of cells differ", langtons_ant: "of cells differ",
    eca: "of the newest row differs", reaction_diffusion: "mean |ΔB|",
    boids: "world units", lorenz: "phase-space distance",
  }[expId] || "difference";
}

function speedToSlider(value, spec) {
  const min = Math.max(1e-6, Number(spec.min) || 1);
  const max = Math.max(min, Number(spec.max) || min);
  if (max <= min) return 0;
  return Math.round(Math.max(0, Math.min(1, Math.log(Math.max(min, value) / min) / Math.log(max / min))) * 1000);
}

function sliderToSpeed(position, spec) {
  const min = Math.max(1e-6, Number(spec.min) || 1);
  const max = Math.max(min, Number(spec.max) || min);
  if (max <= min) return min;
  return Math.max(1, Math.round(min * Math.pow(max / min, position / 1000)));
}

export async function mountButterfly(root, ctx) {
  const { app, data, route } = ctx;
  let expId = route.parts[1];
  if (!COMPARABLE.has(expId)) {
    location.hash = "#/butterfly/life";
    return () => {};
  }
  const exp = data.byId[expId];
  ui.setAccent("magenta");
  const presetParam = route.query.get("preset");
  const presets = data.presets.presets?.[expId] || [];
  const preset = presets.find((item) => item.id === presetParam);
  const pending = takePending();
  const pendingForMe = pending && pending.experiment === expId ? pending : null;
  const demos = (data.labDemos || []).filter((demo) => demo.experiment === expId);
  const epsilon = pendingForMe?.epsilon ?? preset?.epsilon ?? DEFAULT_EPSILON[expId] ?? 1;

  root.innerHTML = `
    <div class="butterfly-shell">
      <div class="lab-head">
        <div class="lab-head-main">
          <div class="lab-title-row">
            <a class="icon-only" href="#/experiments" aria-label="Back to experiments" style="transform:rotate(180deg)">${icon("arrow", 15)}</a>
            <h1 class="lab-title">Butterfly lab</h1>
            <span class="chip accent">Sensitive dependence</span>
            <span class="chip" data-conn>connecting</span>
          </div>
          <div class="lab-sub">${ui.escapeHtml(exp.name)} · two copies, one deliberate difference</div>
        </div>
        <div class="mode-tabs" role="navigation" aria-label="Modes">
          <a class="mode-tab" href="#/lab/${exp.id}">Simulate</a>
          <a class="mode-tab active" href="#/butterfly/${exp.id}">Butterfly</a>
          <a class="mode-tab" href="#/discovery">Discovery</a>
        </div>
        <div class="lab-head-actions">
          <button class="play-button" data-play aria-label="Play or pause" style="width:34px;height:34px;border-radius:9px" data-tip="Play / pause (Space)">${icon("pause", 16)}</button>
          <button class="icon-only" data-step aria-label="Step both systems once" data-tip="Step both (→)">${icon("step", 16)}</button>
          <button class="icon-only" data-reset aria-label="Reset both systems" data-tip="Reset (R)">${icon("reset", 16)}</button>
          <select data-experiment aria-label="Choose a comparison" style="height:32px;font-size:12px;max-width:190px">
            ${[...COMPARABLE].map((id) => `<option value="${id}" ${id === expId ? "selected" : ""}>${ui.escapeHtml(data.byId[id].name)}</option>`).join("")}
          </select>
        </div>
      </div>

      <div class="split-stage">
        <div class="split-pane" id="pane-a">
          <span class="split-label left"><span class="dot"></span>A · <b>original</b></span>
          <canvas class="stage-canvas" id="canvas-a" aria-label="Original system"></canvas>
        </div>
        <div class="split-pane" id="pane-b">
          <span class="split-label right"><span class="dot"></span>B · <b>perturbed</b> +ε</span>
          <canvas class="stage-canvas" id="canvas-b" aria-label="Perturbed system"></canvas>
        </div>
      </div>

      <div class="difference-map" id="difference-map">
        <span class="difference-label" data-diff-label>Difference map</span>
        <canvas id="diff-canvas"></canvas>
      </div>

      <div class="butterfly-strip">
        <div class="butterfly-notes">
          <h3>What is being compared</h3>
          <p>${ui.escapeHtml(BUTTERFLY_NOTES[expId] || "Two copies of the same model, initialised from one seed.")}</p>
          <div class="seed-row" style="margin-top:2px;align-items:center">
            <label class="tiny muted mono" for="epsilon-input" style="letter-spacing:.1em">ε</label>
            <input type="number" id="epsilon-input" data-epsilon value="${epsilon}" min="0.000001" max="100" step="${EPSILON_STEP[expId] || 0.001}" style="height:32px;font-family:var(--font-mono)">
            <button class="btn btn-sm" data-apply-eps>Perturb</button>
            <button class="btn btn-sm btn-ghost" data-default-eps>Default</button>
          </div>
          <div class="control" style="border:0;padding:6px 0 0">
            <div class="control-head"><span class="control-label">Speed</span><span class="control-value" data-speed-label>—</span></div>
            <input type="range" data-speed min="0" max="1000" step="1" value="700" aria-label="Comparison speed">
          </div>
          <div class="preset-list" style="margin-top:6px">
            ${demos.map((demo) => `<button class="preset-pill" data-demo="${demo.id}" data-tip="${ui.escapeHtml(demo.description || "")}">${ui.escapeHtml(demo.name)}</button>`).join("")}
          </div>
        </div>
        <div class="butterfly-side">
          <div class="chart-wrap">
            <div class="chart-head">
              <span class="k">Divergence over time</span>
              <span class="chart-actions">
                <span class="v" data-div-chart-value style="color:#F16BDB">—</span>
                <button class="icon-only" data-export-div data-tip="Download the divergence series as CSV" aria-label="Export divergence CSV">${icon("download", 13)}</button>
              </span>
            </div>
            <canvas class="chart-canvas" id="divergence-chart" style="height:52px"></canvas>
          </div>
          <div class="butterfly-stat">
            <div class="k">Divergence</div>
            <div class="v" data-div>0</div>
            <div class="sub" data-div-unit>${ui.escapeHtml(divergenceUnit(expId))}</div>
            <div class="sub" data-similarity>similarity 100%</div>
          </div>
          <div class="butterfly-stat" style="border-top:1px solid var(--line)">
            <div class="k">Generation</div>
            <div class="v" data-generation style="color:var(--accent)">0</div>
            <div class="sub" data-epsilon-label>ε = ${epsilon}</div>
            <div class="sub" data-initial>initial difference —</div>
          </div>
        </div>
      </div>
    </div>
  `;

  const canvasA = root.querySelector("#canvas-a");
  const canvasB = root.querySelector("#canvas-b");
  const options = {
    palette: app.settings.palette || exp.palette,
    glow: app.settings.glow,
    trails: app.settings.trails,
    quality: app.settings.quality,
    intensity: app.settings.intensity,
    reducedMotion: app.settings.reducedMotion,
    showGrid: app.settings.grid,
  };
  const stageA = new Stage(canvasA, options);
  const stageB = new Stage(canvasB, options);
  stageA.setInteractive(false);
  stageB.setInteractive(false);
  app.activeStages = [stageA, stageB];

  const chart = new Chart(root.querySelector("#divergence-chart"), { label: "Divergence", color: "#F16BDB" });
  const diffCanvas = root.querySelector("#diff-canvas");
  const diffHolder = root.querySelector("#difference-map");
  const diffLabel = root.querySelector("[data-diff-label]");
  const frames = [null, null];
  const buffers = { a: null, b: null };
  let session = null;
  let lastMeta = null;
  let destroyed = false;
  let lastDiffAt = 0;
  const offs = [];

  const client = new SimClient();
  session = client;

  function setPlayIcon(running) {
    const button = root.querySelector("[data-play]");
    if (button) button.innerHTML = icon(running ? "pause" : "play", 16);
  }

  function updateStats(stats) {
    if (destroyed || !stats) return;
    const divergence = stats.divergence ?? 0;
    root.querySelector("[data-div]").textContent = formatDivergence(expId, divergence);
    root.querySelector("[data-similarity]").textContent = `similarity ${(100 * (stats.similarity ?? 1)).toFixed(1)}%`;
    root.querySelector("[data-generation]").textContent = ui.formatNumber(stats.generation ?? 0);
    root.querySelector("[data-epsilon-label]").textContent = `ε = ${stats.epsilon ?? epsilon}`;
    const initial = stats.initial_divergence;
    root.querySelector("[data-initial]").textContent = `initial difference ${typeof initial === "number" ? initial.toExponential(1) : "—"}`;
    const last = session.history.divergence.at(-1);
    const valueEl = root.querySelector("[data-div-chart-value]");
    if (valueEl) valueEl.textContent = typeof last === "number" ? formatDivergence(expId, last) : "—";
    setPlayIcon(Boolean(stats.running));
    if (!chart.paused) {
      chart.setData(session.history.divergence.slice(), session.history.generation.slice());
    }
    if (performance.now() - lastDiffAt > 200) {
      lastDiffAt = performance.now();
      drawDifference();
    }
  }

  function drawDifference() {
    const a = frames[0];
    const b = frames[1];
    const spec = lastMeta?.render || null;
    const rect = diffHolder.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(80, Math.round(rect.width * dpr));
    const height = Math.max(40, Math.round(rect.height * dpr));
    if (diffCanvas.width !== width || diffCanvas.height !== height) {
      diffCanvas.width = width;
      diffCanvas.height = height;
    }
    const ctx = diffCanvas.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#05070b";
    ctx.fillRect(0, 0, width, height);
    if (!a || !b || !spec) {
      diffLabel.textContent = "Difference map · waiting for frames";
      return;
    }
    const top = Math.round(26 * dpr);
    const areaHeight = Math.max(20, height - top);
    if (a.kind === 1 && b.kind === 1 && spec.width && spec.height) {
      const size = spec.width * spec.height;
      if (!buffers.a || buffers.a.length !== size) {
        buffers.a = new Uint8Array(size);
        buffers.b = new Uint8Array(size);
      }
      unpackBits(a.payload, spec.width, spec.height, buffers.a);
      unpackBits(b.payload, spec.width, spec.height, buffers.b);
      const image = ctx.createImageData(spec.width, spec.height);
      const pixels = new Uint32Array(image.data.buffer);
      for (let i = 0; i < size; i += 1) {
        pixels[i] = buffers.a[i] !== buffers.b[i] ? 0xf0db6bf1 : 0xff0a121e;
      }
      const temp = document.createElement("canvas");
      temp.width = spec.width;
      temp.height = spec.height;
      temp.getContext("2d").putImageData(image, 0, 0);
      ctx.imageSmoothingEnabled = false;
      const scale = Math.max(width / spec.width, areaHeight / spec.height);
      const w = spec.width * scale;
      const h = spec.height * scale;
      ctx.drawImage(temp, (width - w) / 2, top + (areaHeight - h) / 2, w, h);
      diffLabel.textContent = "Difference map · magenta = differs";
      return;
    }
    if (a.kind === 2 && b.kind === 2 && spec.width && spec.height) {
      const size = spec.width * spec.height;
      if (!buffers.a || buffers.a.length !== size) {
        buffers.a = new Uint8Array(size);
        buffers.b = new Uint8Array(size);
      }
      buffers.a.set(a.payload.subarray(0, size));
      buffers.b.set(b.payload.subarray(0, size));
      const image = ctx.createImageData(spec.width, spec.height);
      const pixels = new Uint32Array(image.data.buffer);
      for (let i = 0; i < size; i += 1) {
        const diff = Math.abs(buffers.a[i] - buffers.b[i]);
        pixels[i] = diff > 0 ? 0xf0db6bf1 : 0xff0a121e;
      }
      const temp = document.createElement("canvas");
      temp.width = spec.width;
      temp.height = spec.height;
      temp.getContext("2d").putImageData(image, 0, 0);
      ctx.imageSmoothingEnabled = false;
      const scale = Math.max(width / spec.width, areaHeight / spec.height);
      ctx.drawImage(temp, (width - spec.width * scale) / 2, top + (areaHeight - spec.height * scale) / 2, spec.width * scale, spec.height * scale);
      diffLabel.textContent = "Difference map · magenta = differs";
      return;
    }
    if (a.kind === 3 && b.kind === 3) {
      const draw = (payload, color, radius) => {
        const points = unpackPoints(payload);
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.fillStyle = color;
        for (let i = 0; i < points.length / 4; i += 1) {
          const px = points[i * 4];
          const py = points[i * 4 + 1];
          if (px < 0 || py < 0) continue;
          ctx.beginPath();
          ctx.arc(px * width, py * height, radius, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      };
      draw(a.payload, "rgba(80,231,255,.5)", 1.4);
      draw(b.payload, "rgba(241,107,219,.55)", 1.4);
      diffLabel.textContent = "Position overlay · cyan = A, magenta = B";
      return;
    }
    if (a.kind === 5 && b.kind === 5 && spec.width) {
      const stride = Math.ceil(spec.width / 8);
      const rows = Math.min(20, Math.floor(Math.max(a.payload.length, b.payload.length) / stride));
      const barHeight = Math.max(2, Math.floor(areaHeight / Math.max(1, rows)));
      for (let r = 0; r < rows; r += 1) {
        let diff = 0;
        for (let byte = 0; byte < stride; byte += 1) {
          const av = a.payload[r * stride + byte] || 0;
          const bv = b.payload[r * stride + byte] || 0;
          if (av !== bv) diff += 1;
        }
        ctx.fillStyle = diff ? "rgba(241,107,219,.85)" : "rgba(80,231,255,.16)";
        ctx.fillRect(0, top + r * barHeight, width, Math.max(1, barHeight - 1));
      }
      diffLabel.textContent = "Newest rows · magenta = differing bits";
      return;
    }
    diffLabel.textContent = "No pixelwise difference for this medium — use the divergence graph";
    ctx.fillStyle = "rgba(101,113,135,.8)";
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.textAlign = "center";
    ctx.fillText("continuous medium: compare the trajectories", width / 2, height / 2);
  }

  function applyEpsilon() {
    const input = root.querySelector("[data-epsilon]");
    const value = Number(input.value);
    if (!Number.isFinite(value) || value <= 0) {
      ui.toast("Epsilon must be a positive number.", "error");
      return;
    }
    client.setEpsilon(value);
    root.querySelector("[data-epsilon-label]").textContent = `ε = ${value}`;
    ui.toast(`Perturbation set to ${value}`);
  }

  root.querySelector("[data-apply-eps]").addEventListener("click", applyEpsilon);
  root.querySelector("[data-epsilon]").addEventListener("keydown", (event) => {
    if (event.key === "Enter") applyEpsilon();
  });
  root.querySelector("[data-default-eps]").addEventListener("click", () => {
    const value = lastMeta?.default_epsilon ?? DEFAULT_EPSILON[expId] ?? 1;
    root.querySelector("[data-epsilon]").value = String(value);
    client.setEpsilon(value);
  });

  root.querySelectorAll("[data-demo]").forEach((button) => {
    button.addEventListener("click", () => {
      const demo = demos.find((item) => item.id === button.dataset.demo);
      if (!demo) return;
      client.setConfig(demo.config || {});
      if (demo.epsilon) {
        root.querySelector("[data-epsilon]").value = String(demo.epsilon);
        client.setEpsilon(demo.epsilon);
      }
      ui.toast(`${demo.name} loaded`);
    });
  });

  root.querySelector("[data-experiment]").addEventListener("change", (event) => {
    location.hash = `#/butterfly/${event.target.value}`;
  });
  root.querySelector("[data-play]").addEventListener("click", () => client.toggle());
  root.querySelector("[data-step]").addEventListener("click", () => client.step(1));
  root.querySelector("[data-reset]").addEventListener("click", () => client.reset());

  const speedInput = root.querySelector("[data-speed]");
  const speedLabel = root.querySelector("[data-speed-label]");
  let speedSpec = exp.speed || { min: 1, max: 4000, default: 900, unit: "steps/s" };
  speedInput.value = String(speedToSlider(speedSpec.default, speedSpec));
  speedLabel.textContent = `${ui.formatNumber(speedSpec.default)} ${speedSpec.unit || ""}`;
  speedInput.addEventListener("input", () => {
    const value = sliderToSpeed(Number(speedInput.value), speedSpec);
    speedLabel.textContent = `${ui.formatNumber(value)} ${speedSpec.unit || ""}`;
    client.setSpeed(value);
  });

  root.querySelector("[data-export-div]").addEventListener("click", () => {
    const history = client.history;
    const rows = [["index", "generation", "divergence"]];
    history.divergence.forEach((value, index) => rows.push([index, history.generation[index] ?? "", value]));
    ui.downloadText(`${exp.id}-divergence.csv`, rows.map((row) => row.join(",")).join("\n"), "text/csv");
  });

  offs.push(client.on("meta", (meta) => {
    if (destroyed) return;
    lastMeta = meta;
    stageA.setSpec(meta.render);
    stageB.setSpec(meta.render);
    stageA.setInteractive(false);
    stageB.setInteractive(false);
    root.querySelector("[data-conn]").textContent = "connected";
    if (meta.speedSpec) {
      speedSpec = meta.speedSpec;
      speedInput.value = String(speedToSlider(client.speed, speedSpec));
      speedLabel.textContent = `${ui.formatNumber(client.speed)} ${speedSpec.unit || ""}`;
    }
    if (typeof meta.epsilon === "number") {
      root.querySelector("[data-epsilon]").value = String(meta.epsilon);
      root.querySelector("[data-epsilon-label]").textContent = `ε = ${meta.epsilon}`;
    }
    setPlayIcon(Boolean(meta.running));
    if (client.history.divergence.length) chart.setData(client.history.divergence.slice(), client.history.generation.slice());
    if (frames[0]) stageA.pushFrame(frames[0]);
    if (frames[1]) stageB.pushFrame(frames[1]);
    drawDifference();
  }));
  offs.push(client.on("frame", (frame) => {
    frames[frame.side] = frame;
    (frame.side === 1 ? stageB : stageA).pushFrame(frame);
  }));
  offs.push(client.on("stats", updateStats));
  offs.push(client.on("error", (message) => ui.toast(message, "error")));
  offs.push(client.on("close", () => {
    if (destroyed) return;
    root.querySelector("[data-conn]").textContent = "disconnected";
    setPlayIcon(false);
    ui.toast("The comparison stream closed.", "error");
  }));

  try {
    await client.connect({
      experiment: expId,
      config: pendingForMe?.config || preset?.config || {},
      epsilon,
      speed: speedSpec.default,
      autoplay: true,
    }, { lab: true });
  } catch (error) {
    root.querySelector("[data-conn]").textContent = "offline";
    ui.toast(`Could not start the comparison: ${error.message}`, "error");
  }
  if (!destroyed) drawDifference();

  const onKey = (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target.closest("input, textarea, select, [contenteditable='true']")) return;
    if (document.querySelector("#overlay-root .overlay, .tutorial")) return;
    if (event.key === " ") {
      event.preventDefault();
      client.toggle();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      client.step(1);
    } else if (event.key === "r" || event.key === "R") {
      client.reset();
    } else if (event.key === "h" || event.key === "H") {
      event.preventDefault();
      app.openHelp();
    } else if (event.key === "f" || event.key === "F") {
      event.preventDefault();
      const holder = root.querySelector(".split-stage");
      if (document.fullscreenElement) document.exitFullscreen?.();
      else holder?.requestFullscreen?.();
    }
  };
  document.addEventListener("keydown", onKey);

  return () => {
    destroyed = true;
    document.removeEventListener("keydown", onKey);
    if (app.activeStages && app.activeStages.includes(stageA)) app.activeStages = null;
    offs.forEach((off) => off());
    client.close();
    chart.destroy();
    stageA.destroy();
    stageB.destroy();
  };
}
