/** Discover: the entry experience with a live, engine-driven hero. */

import { SimClient } from "../session.js";
import { Stage } from "../stage.js";
import { icon } from "../icons.js";
import * as ui from "../ui.js";
import { hydrate } from "./common.js";

const HERO_CONFIG = {
  experiment: "life",
  config: {
    width: 140,
    height: 140,
    wrap: true,
    pattern: "random",
    density: 0.32,
    seed: 20260411,
  },
  speed: 26,
  autoplay: true,
};

export async function mountDiscover(root, ctx) {
  const { app, data } = ctx;
  ui.setAccent("cyan");
  const heroExp = data.byId.life;

  root.innerHTML = `
    <div class="view-scroll">
      <section class="hero" id="discover-hero">
        <canvas class="hero-canvas" id="hero-canvas" aria-label="Live reaction-diffusion simulation"></canvas>
        <div class="hero-inner">
          <span class="eyebrow">An instrument for consequence</span>
          <h1>A tiny change is never only tiny.</h1>
          <p class="lede">Two worlds begin identical. One cell changes. The rules stay the same — and the future does not. Step inside a real, deterministic demonstration of consequence.</p>
          <div class="hero-actions">
            <a class="btn btn-primary" href="#/onechange">${icon("sparkles", 16)} Experience one small change</a>
            <a class="btn" href="#/experiments">${icon("layers", 16)} Explore the worlds</a>
          </div>
          <div class="hero-meta">
            <span><i></i> 8 worlds</span>
            <span><i></i> deterministic &amp; reproducible</span>
            <span><i></i> entirely offline</span>
          </div>
        </div>
        <aside class="hero-side" aria-live="off">
          <div class="label">A world, right now</div>
          <p class="hero-side-line">No designer. No plan. Only the last state becoming the next.</p>
          <div class="row"><span>World</span><b id="hero-name">Conway's Game of Life</b></div>
          <div class="row"><span>Generation</span><b id="hero-generation">—</b></div>
          <div class="row"><span>Alive</span><b id="hero-coverage">—</b></div>
          <div class="row"><span id="hero-status">connecting…</span><span class="live-dot"></span></div>
        </aside>
      </section>

      <section class="idea-band">
        <div class="idea-band-inner">
          <span class="eyebrow plain">The idea</span>
          <p>“You do not need to add complexity. You need only to let a simple rule run, and then change one thing.”</p>
          <a href="#/onechange">See it happen, measured ${icon("arrow", 13)}</a>
        </div>
      </section>

      <section class="discover-section">
        <hr class="divider">
        <div class="gallery-toolbar" style="margin-top:26px;align-items:flex-start">
          <div class="filter-row">
            <a class="filter-chip" href="#/archive">${icon("layers", 13)} Archive</a>
            <a class="filter-chip" href="#/observatory">${icon("waveform", 13)} Observe</a>
            <button class="filter-chip" id="replay-tour">${icon("sparkles", 13)} Tour</button>
          </div>
        </div>
      </section>
    </div>
  `;

  hydrate(root);
  root.querySelector("#replay-tour")?.addEventListener("click", () => app.openTutorial(true));

  /* ------------------------------------------------------------- live hero */
  const canvas = root.querySelector("#hero-canvas");
  const stage = new Stage(canvas, {
    palette: heroExp?.palette || "aurora",
    glow: 0.82,
    trails: 0.28,
    quality: app.settings.quality,
    intensity: 1,
    reducedMotion: app.settings.reducedMotion,
    showGrid: false,
  });
  stage.setInteractive(false);
  stage.setSpec({ mode: "none" });
  app.heroStage = stage;

  const client = new SimClient();
  const nameEl = root.querySelector("#hero-name");
  const generationEl = root.querySelector("#hero-generation");
  const coverageEl = root.querySelector("#hero-coverage");
  const statusEl = root.querySelector("#hero-status");
  let destroyed = false;

  const offs = [];
  offs.push(client.on("meta", (meta) => {
    stage.setSpec(meta.render);
    stage.setInteractive(false);
    if (meta.name) nameEl.textContent = meta.name;
    statusEl.textContent = meta.running ? "live" : "paused";
    if (client.lastFrame) stage.pushFrame(client.lastFrame);
  }));
  offs.push(client.on("frame", (frame) => {
    if (frame.side === 0) stage.pushFrame(frame);
  }));
  offs.push(client.on("stats", (stats) => {
    generationEl.textContent = ui.formatNumber(stats.generation);
    const population = stats.metrics?.population;
    coverageEl.textContent = typeof population === "number" ? ui.formatNumber(population) : "—";
    statusEl.textContent = stats.running ? "live" : "paused";
  }));
  offs.push(client.on("error", (message) => {
    statusEl.textContent = "offline";
    ui.toast(message, "error");
  }));
  offs.push(client.on("close", () => {
    if (!destroyed) statusEl.textContent = "stream closed";
  }));

  client.connect(HERO_CONFIG).catch((error) => {
    if (!destroyed) {
      statusEl.textContent = "unavailable";
      ui.toast(`Live preview unavailable: ${error.message}`, "error");
    }
  });

  return () => {
    destroyed = true;
    if (app.heroStage === stage) app.heroStage = null;
    offs.forEach((off) => off());
    client.close();
    stage.destroy();
  };
}
