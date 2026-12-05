/** ONE SMALL CHANGE — a recorded, deterministic story about consequence. */

import { api } from "../api.js";
import { Chart } from "../charts.js";
import { icon } from "../icons.js";
import { drawPreview } from "../preview.js";
import * as ui from "../ui.js";

const RUN = {
  experiment: "life",
  config: { width: 96, height: 96, pattern: "random", density: 0.32, seed: 20260411, wrap: true },
  seed: 20260411,
  intervention: { type: "toggle_cell" },
  steps: 110,
  checkpoints: 6,
};

function pct(value) {
  if (!Number.isFinite(value)) return "—";
  if (value === 0) return "0%";
  return `${(value * 100).toFixed(value < 0.001 ? 3 : 1)}%`;
}

function decodeBits(preview) {
  if (!preview || !preview.data || !preview.w || !preview.h) return null;
  const raw = atob(preview.data);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  const bits = new Uint8Array(preview.w * preview.h);
  for (let i = 0; i < bits.length; i += 1) bits[i] = (bytes[i >> 3] >> (7 - (i & 7))) & 1;
  return { bits, w: preview.w, h: preview.h };
}

function sceneCopy(index, run, frame) {
  const frames = run.checkpoints;
  const last = frames[frames.length - 1];
  const initial = run.initial;
  const where = run.intervention.location || {};
  const before = run.intervention.before;
  const after = run.intervention.after;
  const switchText = before === null || before === undefined ? "changed" : `${before} → ${after}`;
  const total = run.config.width * run.config.height;
  const scenes = [
    {
      kicker: "01 · IDENTICAL",
      title: "Two worlds, one rule.",
      body: `They begin as the same world. Not similar — identical. Every cell, every seed, every decision already made. For a moment, their futures are indistinguishable.`,
    },
    {
      kicker: "02 · THE CHANGE",
      title: "One cell.",
      body: `At generation 0, the cell at (${where.x ?? 48}, ${where.y ?? 48}) is switched ${switchText}. That is 1 of ${ui.formatNumber(total)} cells. The rule has not changed. The seed has not changed. Only the world.`,
    },
    {
      kicker: "03 · THE FIRST CONSEQUENCE",
      title: "The difference finds a neighbour.",
      body: `At generation ${frame.generation}, ${pct(frame.divergence)} of the world differs. The boards still look almost the same. But the smallest difference is now inside the rule’s field of view — and the rule will treat it exactly like anything else.`,
    },
    {
      kicker: "04 · PROPAGATION",
      title: "No one adds anything else.",
      body: `The change spreads without being pushed. Each generation reads the last, and the last already contains the difference. By generation ${frame.generation}, ${pct(frame.divergence)} of cells have been drawn into it. The rule is still the same four lines.`,
    },
    {
      kicker: "05 · CONSEQUENCE",
      title: "The difference is no longer where you put it.",
      body: `It has become structure. At generation ${frame.generation}, ${pct(frame.divergence)} of the world differs. Look at the difference map: the brightened edge is where the two futures are still deciding what to become.`,
    },
    {
      kicker: "06 · TWO WORLDS",
      title: "The same law, a different history.",
      body: `By generation ${frame.generation}, ${pct(frame.divergence)} of the world differs — about ${ui.formatNumber(run.initial > 0 ? frame.divergence / run.initial : 0, 0)}× the original difference. Nothing supernatural happened. The rules were applied to a present that was already different.`,
    },
    {
      kicker: "07 · WHAT THIS MEANS",
      title: run.verdict === "divergent" ? "A cause is a difference that survives." : "Not every difference becomes a catastrophe.",
      body: run.verdict === "divergent"
        ? `The change was never added again. It was carried forward, generation after generation, by the same four rules. By the end, the two worlds shared a law but not a history. This is sensitivity, not randomness: no dice were rolled after the first state.`
        : run.verdict === "convergent" || run.verdict === "stable"
          ? `Here the difference was absorbed. The worlds drifted back toward the same behaviour. That is equally important: a small change is not a promise of disaster. Determinism can also heal.`
          : `The difference survived without becoming an explosion. The worlds remained legibly different, shaped by the same rules but no longer the same history.`,
    },
  ];
  return scenes[Math.min(index, scenes.length - 1)];
}

export async function mountOneChange(root, ctx) {
  const { app } = ctx;
  ui.setAccent("magenta");
  let run = null;
  let frames = [];
  let index = 0;
  let playing = false;
  let timer = null;
  let chart = null;
  let destroyed = false;

  root.innerHTML = `
    <div class="story-shell">
      <header class="story-top">
        <a class="icon-only" href="#/discover" aria-label="Back to Discover" style="transform:rotate(180deg)">${icon("arrow", 15)}</a>
        <div class="story-brand">ONE SMALL CHANGE <span>· a real comparison, not an animation</span></div>
        <div class="story-top-right">
          <span class="story-seed mono" data-seed>seed —</span>
          <a class="story-exit" href="#/butterfly/life">Open the laboratory ${icon("arrow", 13)}</a>
        </div>
      </header>
      <div class="story-loading" data-loading>
        <span class="spinner"></span>
        <div>
          <strong>Building two identical worlds.</strong>
          <span>Running the same rules from the same seed. Nothing is pre-rendered.</span>
        </div>
      </div>
      <div class="story-main" data-main hidden>
        <div class="story-stage">
          <div class="story-panes">
            <figure class="story-pane original">
              <canvas id="story-left" width="620" height="620" aria-label="The original world"></canvas>
              <figcaption><span class="story-dot cyan"></span> THE WORLD <b>as it was</b></figcaption>
            </figure>
            <figure class="story-pane altered">
              <canvas id="story-right" width="620" height="620" aria-label="The altered world"></canvas>
              <figcaption><span class="story-dot violet"></span> THE WORLD <b>one cell different</b></figcaption>
            </figure>
          </div>
          <div class="story-diff">
            <div class="story-diff-head">
              <span>DIFFERENCE, NOT CAUSAL ANCESTRY</span>
              <span class="story-diff-legend"><i class="amber"></i> differs <i class="pale"></i> newly differs</span>
            </div>
            <canvas id="story-diff" width="900" height="128" aria-label="Difference map"></canvas>
          </div>
        </div>

        <aside class="story-copy">
          <div class="story-scene" data-kicker>01 · IDENTICAL</div>
          <h1 data-title>Two worlds, one rule.</h1>
          <p data-body></p>
          <div class="story-readout">
            <span data-generation>generation 0</span>
            <span data-divergence>0% different</span>
          </div>

          <p class="story-hint" data-hint>Click any cell on the left world to choose where the single change begins.</p>

          <div class="story-controls">
            <button class="story-play" data-play aria-label="Play or pause the story">${icon("pause", 15)}<span data-play-label>Pause</span></button>
            <button class="icon-only" data-back aria-label="Previous step" data-tip="Previous">${icon("arrow", 14)}</button>
            <button class="icon-only" data-forward aria-label="Next step" data-tip="Next">${icon("arrow", 14)}</button>
            <button class="icon-only" data-replay aria-label="Replay from the beginning" data-tip="Replay">${icon("reset", 14)}</button>
            <button class="story-skip" data-skip>See the outcome</button>
          </div>

          <div class="story-timeline">
            <input type="range" data-time min="0" max="6" step="1" value="0" aria-label="Timeline of recorded checkpoints">
            <div class="story-ticks" data-ticks></div>
          </div>

          <details class="story-numbers">
            <summary>What was actually measured ${icon("chevron", 12)}</summary>
            <div class="story-numbers-body" data-numbers></div>
            <canvas class="story-chart" id="story-chart" height="110" aria-label="Divergence over recorded time"></canvas>
          </details>
        </aside>
      </div>
    </div>
  `;

  const $ = (selector) => root.querySelector(selector);
  const leftCanvas = $("#story-left");
  const rightCanvas = $("#story-right");
  const diffCanvas = $("#story-diff");

  let loading = false;
  async function load(cell) {
    if (loading || destroyed) return;
    loading = true;
    const loadingEl = $("[data-loading]");
    const mainEl = $("[data-main]");
    if (run) {
      loadingEl.hidden = false;
      loadingEl.innerHTML = `<span class="spinner"></span><div><strong>Re-running the comparison.</strong><span>Changing where the single cell flips.</span></div>`;
    }
    const intervention = { type: "toggle_cell" };
    if (cell) intervention.cell = cell;
    RUN.intervention = intervention;
    try {
      const result = await api.butterfly.compare(RUN);
      if (destroyed) return;
      run = result;
      frames = [run.baseline, ...run.checkpoints];
      loadingEl.hidden = true;
      mainEl.hidden = false;
      $("[data-seed]").textContent = `seed ${run.seed}`;
      $("[data-seed]").title = "Every run of this story uses this seed.";
      buildTimeline();
      chart?.destroy();
      chart = buildNumbers();
      render(0);
      playing = false;
      $("[data-play]").innerHTML = `${icon("play", 15)}<span data-play-label>Play</span>`;
      if (timer) { clearTimeout(timer); timer = null; }
    } catch (error) {
      loadingEl.hidden = false;
      loadingEl.innerHTML = `<div class="story-error"><strong>The story could not start.</strong><span>${ui.escapeHtml(error.message)}</span><div class="actions"><a class="btn btn-sm" href="#/discover">Back</a><button class="btn btn-sm btn-primary" onclick="location.reload()">Retry</button></div></div>`;
    } finally {
      loading = false;
    }
  }

  function cellFromClick(event) {
    const rect = leftCanvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const preview = run?.baseline?.left || run?.checkpoints?.[0]?.left;
    const gw = preview?.w || RUN.config.width;
    const gh = preview?.h || RUN.config.height;
    // drawPreview uses cover scaling with max; for square preview on square canvas it's 1:1.
    const cellX = Math.floor(x / (rect.width / gw));
    const cellY = Math.floor(y / (rect.height / gh));
    if (cellX < 0 || cellY < 0 || cellX >= gw || cellY >= gh) return null;
    return [cellY, cellX];
  }

  const onCanvasClick = (event) => {
    if (loading || destroyed || !run) return;
    const cell = cellFromClick(event);
    if (!cell) return;
    stop();
    load(cell);
  };
  leftCanvas.addEventListener("click", onCanvasClick);
  leftCanvas.style.cursor = "crosshair";

  function stop() {
    playing = false;
    if (timer) clearTimeout(timer);
    timer = null;
    const button = $("[data-play]");
    if (button) {
      button.innerHTML = `${icon("play", 15)}<span data-play-label>Play</span>`;
    }
  }

  function schedule() {
    if (timer) clearTimeout(timer);
    if (!playing || destroyed) return;
    timer = setTimeout(() => {
      if (!playing) return;
      if (index >= frames.length - 1) {
        stop();
        return;
      }
      render(index + 1, { fromPlay: true });
      schedule();
    }, index === 0 ? 2600 : 1900);
  }

  function play() {
    if (index >= frames.length - 1) index = 0;
    playing = true;
    const button = $("[data-play]");
    button.innerHTML = `${icon("pause", 15)}<span data-play-label>Pause</span>`;
    render(index);
    schedule();
  }

  function drawDiff(frame, previous) {
    const preview = frame?.diff;
    const ctx = diffCanvas.getContext("2d");
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = diffCanvas.clientWidth || 900;
    const cssH = diffCanvas.clientHeight || 128;
    diffCanvas.width = Math.round(cssW * dpr);
    diffCanvas.height = Math.round(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = "#05070b";
    ctx.fillRect(0, 0, cssW, cssH);
    const current = decodeBits(preview);
    if (!current) {
      ctx.fillStyle = "rgba(163,174,192,.72)";
      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.textAlign = "center";
      ctx.fillText("No pixel difference for this medium — read the divergence series below.", cssW / 2, cssH / 2);
      return;
    }
    const prior = decodeBits(previous?.diff);
    const image = ctx.createImageData(current.w, current.h);
    const pixels = new Uint32Array(image.data.buffer);
    for (let i = 0; i < current.bits.length; i += 1) {
      if (!current.bits[i]) {
        pixels[i] = 0xff0a0d12;
      } else if (!prior || !prior.bits[i]) {
        pixels[i] = 0xfff4f0ff;
      } else {
        pixels[i] = 0xff69beff;
      }
    }
    const temp = document.createElement("canvas");
    temp.width = current.w;
    temp.height = current.h;
    temp.getContext("2d").putImageData(image, 0, 0);
    const scale = Math.min(cssW / current.w, (cssH - 2) / current.h);
    const w = current.w * scale;
    const h = current.h * scale;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(temp, (cssW - w) / 2, (cssH - h) / 2, w, h);
  }

  function highlight(canvas, frame) {
    if (!run || index !== 1) return;
    const location = run.intervention.location;
    if (!location || location.x === undefined) return;
    const preview = frame.left;
    if (!preview?.w) return;
    const ctx = canvas.getContext("2d");
    const scale = canvas.width / preview.w;
    const x = (location.x + (location.w || 1) / 2) * scale;
    const y = (location.y + (location.h || 1) / 2) * scale;
    ctx.save();
    ctx.strokeStyle = "rgba(255, 214, 150, .95)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(9, 5.5 * scale), 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255, 214, 150, .3)";
    ctx.beginPath();
    ctx.arc(x, y, Math.max(16, 9 * scale), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function render(frameIndex, { fromPlay = false } = {}) {
    if (!run) return;
    index = Math.max(0, Math.min(frames.length - 1, frameIndex));
    const frame = frames[index];
    drawPreview(leftCanvas, frame.left, "aurora");
    drawPreview(rightCanvas, frame.right, "aurora");
    highlight(leftCanvas, frame);
    highlight(rightCanvas, frame);
    drawDiff(frame, frames[index - 1]);
    const scene = sceneCopy(index, run, frame);
    $("[data-kicker]").textContent = scene.kicker;
    $("[data-title]").textContent = scene.title;
    $("[data-body]").textContent = scene.body;
    $("[data-generation]").textContent = `generation ${ui.formatNumber(frame.generation)}`;
    $("[data-divergence]").textContent = index === 0 ? "identical" : `${pct(frame.divergence)} different`;
    $("[data-time]").value = String(index);
    $("[data-pane]")?.classList.toggle("highlight", index === 1);
    root.querySelectorAll("[data-tick]").forEach((tick) => {
      tick.classList.toggle("active", Number(tick.dataset.tick) === index);
    });
    if (index === frames.length - 1) stop();
    if (!fromPlay && playing) schedule();
  }

  function buildTimeline() {
    const ticks = $("[data-ticks]");
    ticks.innerHTML = frames.map((frame, i) => {
      const label = i === 0 ? "before" : i === 1 ? "change" : ui.formatNumber(frame.generation);
      return `<button data-tick="${i}" class="${i === 0 ? "active" : ""}" aria-label="Go to generation ${frame.generation}">${label}</button>`;
    }).join("");
    ticks.querySelectorAll("[data-tick]").forEach((button) => {
      button.addEventListener("click", () => { stop(); render(Number(button.dataset.tick)); });
    });
    $("[data-time]").max = String(frames.length - 1);
  }

  function buildNumbers() {
    const growth = run.initial > 0 ? run.final / run.initial : 0;
    const location = run.intervention.location || {};
    $("[data-numbers]").innerHTML = `
      <div><span>Intervention</span><b>${ui.escapeHtml(run.intervention.type.replace(/_/g, " "))} at (${location.x ?? "—"}, ${location.y ?? "—"})</b></div>
      <div><span>Cell state</span><b>${run.intervention.before ?? "—"} → ${run.intervention.after ?? "—"}</b></div>
      <div><span>Initial difference</span><b>1 cell of ${ui.formatNumber(run.config.width * run.config.height)} (${pct(run.initial)})</b></div>
      <div><span>Final difference</span><b>${pct(run.final)} · ${ui.formatNumber(growth, 0)}× initial</b></div>
      <div><span>Verdict</span><b>${ui.escapeHtml(run.verdict)}</b></div>
      <div><span>Seed</span><b>${run.seed} · reproducible</b></div>
      <p class="story-caveat">${ui.escapeHtml(run.summary)} ${ui.escapeHtml(run.caveat)}</p>
    `;
    const chart = new Chart($("#story-chart"), { label: "Difference", color: "#FFBE69" });
    chart.setData(run.series.divergence, run.series.generation);
    return chart;
  }

  function onKey(event) {
    if (event.target.closest("input, textarea, select, [contenteditable='true']")) return;
    if (event.key === " " || event.key === "ArrowRight" || event.key === "ArrowLeft" || event.key === "Escape" || event.key.toLowerCase() === "r") {
      event.preventDefault();
    }
    if (event.key === " ") (playing ? stop() : play());
    else if (event.key === "ArrowRight") { stop(); render(index + 1); }
    else if (event.key === "ArrowLeft") { stop(); render(index - 1); }
    else if (event.key.toLowerCase() === "r") { stop(); render(0); play(); }
    else if (event.key === "Escape") location.hash = "#/discover";
  }

  $("[data-play]").addEventListener("click", () => (playing ? stop() : play()));
  $("[data-back]").addEventListener("click", () => { stop(); render(index - 1); });
  $("[data-forward]").addEventListener("click", () => { stop(); render(index + 1); });
  $("[data-replay]").addEventListener("click", () => { stop(); render(0); play(); });
  $("[data-skip]").addEventListener("click", () => { stop(); render(frames.length - 1); });
  $("[data-time]").addEventListener("input", (event) => { stop(); render(Number(event.target.value)); });
  document.addEventListener("keydown", onKey);
  const onResize = () => { if (run) drawDiff(frames[index], frames[index - 1]); };
  window.addEventListener("resize", onResize);

  load(null);

  return () => {
    destroyed = true;
    stop();
    leftCanvas.removeEventListener("click", onCanvasClick);
    chart?.destroy();
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", onResize);
  };
}
