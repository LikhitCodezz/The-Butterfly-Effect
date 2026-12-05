/** Application shell: data loading, routing, sessions, settings and onboarding. */

import { api } from "./api.js";
import { CursorLayer } from "./cursor.js";
import { SimClient } from "./session.js";
import { icon } from "./icons.js";
import * as ui from "./ui.js";
import { parseRoute } from "./views/common.js";
import { mountDiscover } from "./views/discover.js";
import { mountExperiments } from "./views/experiments.js";
import { mountLab } from "./views/lab.js";
import { mountButterfly } from "./views/butterfly.js";
import { mountOneChange } from "./views/onechange.js";
import { mountObservatory } from "./views/observatory.js";
import { mountDiscovery } from "./views/discovery.js";
import { mountArchive } from "./views/archive.js";
import { openLearn, depthPickerHtml } from "./learn.js";

const VIEWS = {
  discover: mountDiscover,
  experiments: mountExperiments,
  lab: mountLab,
  butterfly: mountButterfly,
  onechange: mountOneChange,
  observatory: mountObservatory,
  discovery: mountDiscovery,
  archive: mountArchive,
};

const NAV_FOR_ROUTE = {
  discover: "discover",
  experiments: "experiments",
  lab: "laboratory",
  butterfly: "laboratory",
  observatory: "observatory",
  archive: "archive",
  onechange: "discover",
};

const DEFAULT_SETTINGS = {
  intensity: 0.85,
  glow: 0.62,
  trails: 0.5,
  quality: "balanced",
  reducedMotion: false,
  atmosphere: true,
  grid: true,
  brush: 16,
  palette: null,
  cursorMode: "custom",
  cursorSize: 18,
  cursorGlow: 0.65,
  cursorTrail: "aurora",
  cursorTrailIntensity: 0.55,
  cursorRipples: true,
  magnetics: true,
  interactionPreview: true,
  explanationDepth: "simple",
};

const QUALITY_LABELS = { performance: "Performance", balanced: "Balanced", cinematic: "Cinematic" };

class App {
  constructor() {
    this.data = null;
    this.session = null;
    this.settings = { ...DEFAULT_SETTINGS };
    this.cleanup = null;
    this.route = parseRoute();
    this.listeners = new Map();
    this.routeToken = 0;
    this._stopAtmosphere = null;
    this._tutorial = null;
  }

  on(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(handler);
    return () => this.listeners.get(event)?.delete(handler);
  }

  emit(event, payload) {
    this.listeners.get(event)?.forEach((handler) => {
      try {
        handler(payload);
      } catch (error) {
        console.error(`[app:${event}]`, error);
      }
    });
  }

  /* ------------------------------------------------------------------ boot */
  async boot() {
    ui.initTooltips();
    this.settings = { ...DEFAULT_SETTINGS, ...ui.readStored("settings", {}) };
    this.applySettings();
    this.cursor = new CursorLayer(this);
    this.cursor.setSettings(this.settings);
    this.startAtmosphere();

    document.querySelector("#settings-button")?.addEventListener("click", (event) => this.openSettings(event.currentTarget));
    document.querySelector("#top-settings")?.addEventListener("click", (event) => this.openSettings(event.currentTarget));
    document.querySelector("#help-button")?.addEventListener("click", () => this.openHelp());
    document.querySelector("#top-help")?.addEventListener("click", () => openLearn(this));
    document.querySelector("#live-stop")?.addEventListener("click", () => this.stopSession());

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && document.fullscreenElement) {
        document.exitFullscreen?.();
      }
    });

    window.addEventListener("hashchange", () => {
      this.route = parseRoute();
      this.renderRoute();
    });

    if (!location.hash) history.replaceState(null, "", "#/discover");
    this.route = parseRoute();
    this.showLoading();

    try {
      await this.load();
    } catch (error) {
      this.showBootError(error);
      return;
    }

    await this.renderRoute();
    if (!ui.readStored("tutorialSeen", false)) {
      setTimeout(() => this.openTutorial(), 1100);
    }
  }

  async load() {
    const [experiments, presets, explanations, daily, system] = await Promise.all([
      api.experiments(),
      api.presets(),
      api.explanations(),
      api.daily(),
      api.system(),
    ]);
    const list = experiments.experiments || [];
    this.data = {
      experiments: list,
      byId: Object.fromEntries(list.map((exp) => [exp.id, exp])),
      presets,
      explanations,
      glossary: explanations.glossary || [],
      daily,
      system,
      labDemos: presets.lab_demos || [],
    };
  }

  showLoading() {
    const view = document.querySelector("#view");
    view.innerHTML = `<div class="loading-view"><span class="spinner"></span>Starting the local engine…</div>`;
  }

  showBootError(error) {
    const view = document.querySelector("#view");
    view.innerHTML = `<div class="view-scroll"><div class="page">
      <div class="error-box">
        <strong>The local engine is not answering.</strong>
        <span>${ui.escapeHtml(error.message || String(error))}</span>
        <span class="tiny muted">Start the server with <code class="mono">.venv\\Scripts\\python.exe run.py</code> and reload this page. Nothing was lost.</span>
        <div class="actions"><button class="btn btn-primary" id="retry-boot">${icon("refresh", 15)} Retry</button></div>
      </div>
    </div></div>`;
    view.querySelector("#retry-boot")?.addEventListener("click", () => location.reload());
  }

  /* ----------------------------------------------------------------- route */
  async renderRoute() {
    if (!this.data) return;
    const view = document.querySelector("#view");
    const route = this.route;
    const mount = VIEWS[route.name] || mountDiscover;
    const token = ++this.routeToken;

    if (this.cleanup) {
      try {
        this.cleanup();
      } catch (error) {
        console.error("[route cleanup]", error);
      }
      this.cleanup = null;
    }

    this.setNav(NAV_FOR_ROUTE[route.name] || null);
    const exp = route.parts[1] ? this.data.byId[route.parts[1]] : null;
    if (exp) document.title = `${exp.name} · The Butterfly Engine`;
    else document.title = route.name === "discover" ? "The Butterfly Engine" : `${this.titleFor(route.name)} · The Butterfly Engine`;

    view.innerHTML = "";
    this.emit("route", route);
    try {
      const cleanup = await mount(view, { app: this, data: this.data, route });
      if (token !== this.routeToken) {
        if (typeof cleanup === "function") cleanup();
        return;
      }
      this.cleanup = typeof cleanup === "function" ? cleanup : null;
    } catch (error) {
      console.error("[route mount]", error);
      if (token !== this.routeToken) return;
      view.innerHTML = `<div class="view-scroll"><div class="page">
        <div class="error-box">
          <strong>This view could not start.</strong>
          <span>${ui.escapeHtml(error.message || String(error))}</span>
          <div class="actions">
            <a class="btn btn-sm" href="#/discover">Back to Discover</a>
            <button class="btn btn-sm btn-primary" id="retry-view">Retry</button>
          </div>
        </div>
      </div></div>`;
      view.querySelector("#retry-view")?.addEventListener("click", () => this.renderRoute());
    }
  }

  titleFor(name) {
    return { experiments: "Experiments", observatory: "Observatory", archive: "Archive", discovery: "Discovery engine", onechange: "One small change" }[name] || "The Butterfly Engine";
  }

  setNav(name) {
    document.querySelectorAll(".rail-link").forEach((link) => {
      link.classList.toggle("active", link.dataset.nav === name);
    });
  }

  /* --------------------------------------------------------------- sessions */
  async createSession(init) {
    if (this.session) {
      this.session.close();
      this.session = null;
    }
    const client = new SimClient();
    this.session = client;
    client.on("close", () => {
      if (this.session === client) {
        this.session = null;
        this.updateLiveChip();
        this.emit("session:closed");
      }
    });
    client.on("stats", () => this.updateLiveChip());
    client.on("meta", () => this.updateLiveChip());
    try {
      await client.connect(init);
    } catch (error) {
      if (this.session === client) this.session = null;
      this.updateLiveChip();
      throw error;
    }
    this.updateLiveChip();
    this.emit("session:opened", client);
    return client;
  }

  stopSession() {
    if (this.session) {
      this.session.close();
      this.session = null;
    }
    this.updateLiveChip();
    this.emit("session:closed");
  }

  updateLiveChip() {
    const chip = document.querySelector("#live-chip");
    const text = document.querySelector("#live-text");
    if (!chip || !text) return;
    const session = this.session;
    if (!session || !session.ready) {
      chip.hidden = true;
      return;
    }
    chip.hidden = false;
    const exp = this.data?.byId?.[session.experimentId];
    const generation = session.lastStats?.generation ?? session.meta?.generation ?? 0;
    text.textContent = `${exp?.name || session.experimentId || "Simulation"} · gen ${ui.formatNumber(generation)}${session.running ? "" : " · paused"}`;
  }

  /* --------------------------------------------------------------- settings */
  applySettings() {
    document.documentElement.style.setProperty("--intensity", String(this.settings.intensity));
    document.body.classList.toggle("no-atmosphere", !this.settings.atmosphere);
    document.body.classList.toggle("reduced-motion", this.settings.reducedMotion);
    this.emit("settings", this.settings);
    this.cursor?.setSettings(this.settings);
  }

  setSettings(patch) {
    this.settings = { ...this.settings, ...patch };
    ui.writeStored("settings", this.settings);
    this.applySettings();
  }

  openSettings(anchor) {
    document.querySelectorAll(".popover").forEach((node) => node.remove());
    const pop = document.createElement("div");
    pop.className = "popover";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Appearance settings");
    pop.innerHTML = `
      <h4>Appearance</h4>
      <div class="control">
        <div class="control-head"><span class="control-label">Visual intensity</span><span class="control-value" data-out="intensity">${Math.round(this.settings.intensity * 100)}%</span></div>
        <input type="range" data-setting="intensity" min="0.2" max="1" step="0.05" value="${this.settings.intensity}" aria-label="Visual intensity">
      </div>
      <div class="control">
        <div class="control-head"><span class="control-label">Glow</span><span class="control-value" data-out="glow">${Math.round(this.settings.glow * 100)}%</span></div>
        <input type="range" data-setting="glow" min="0" max="1" step="0.05" value="${this.settings.glow}" aria-label="Glow intensity">
      </div>
      <div class="control">
        <div class="control-head"><span class="control-label">Motion trails</span><span class="control-value" data-out="trails">${Math.round(this.settings.trails * 100)}%</span></div>
        <input type="range" data-setting="trails" min="0" max="1" step="0.05" value="${this.settings.trails}" aria-label="Motion trails">
      </div>
      <div class="control">
        <div class="control-head"><span class="control-label">Rendering quality</span></div>
        <div class="segmented" data-quality-group>
          ${Object.entries(QUALITY_LABELS).map(([value, label]) => `<button data-quality="${value}" class="${this.settings.quality === value ? "active" : ""}">${label}</button>`).join("")}
        </div>
      </div>
      <div class="control">
        <div class="control-head"><span class="control-label">Reduced motion</span>
          <label class="switch"><input type="checkbox" data-setting="reducedMotion" ${this.settings.reducedMotion ? "checked" : ""} aria-label="Reduced motion"><span class="track"></span></label>
        </div>
        <div class="control-help" style="display:block">Stops automatic camera drift and interface animation.</div>
      </div>
      <div class="control">
        <div class="control-head"><span class="control-label">Background atmosphere</span>
          <label class="switch"><input type="checkbox" data-setting="atmosphere" ${this.settings.atmosphere ? "checked" : ""} aria-label="Background atmosphere"><span class="track"></span></label>
        </div>
      </div>
      <div class="control">
        <div class="control-head"><span class="control-label">Brush size</span><span class="control-value" data-out="brush">${this.settings.brush}px</span></div>
        <input type="range" data-setting="brush" min="4" max="48" step="2" value="${this.settings.brush}" aria-label="Brush size">
      </div>
      <div style="height:1px;background:var(--line);margin:12px 0 10px"></div>
      <h4>Cursor &amp; interaction</h4>
      <div class="control">
        <div class="control-head"><span class="control-label">Pointer</span></div>
        <div class="segmented" data-cursor-mode-group>
          <button data-cursor-mode="custom" class="${this.settings.cursorMode === "custom" ? "active" : ""}">Custom</button>
          <button data-cursor-mode="native" class="${this.settings.cursorMode === "native" ? "active" : ""}">Native</button>
        </div>
      </div>
      <div class="control">
        <div class="control-head"><span class="control-label">Cursor glow</span><span class="control-value" data-out="cursorGlow">${Math.round(this.settings.cursorGlow * 100)}%</span></div>
        <input type="range" data-setting="cursorGlow" min="0" max="1" step="0.05" value="${this.settings.cursorGlow}" aria-label="Cursor glow">
      </div>
      <div class="control">
        <div class="control-head"><span class="control-label">Cursor size</span><span class="control-value" data-out="cursorSize">${this.settings.cursorSize}px</span></div>
        <input type="range" data-setting="cursorSize" min="12" max="30" step="1" value="${this.settings.cursorSize}" aria-label="Cursor size">
      </div>
      <div class="control">
        <div class="control-head"><span class="control-label">Trail style</span></div>
        <select data-setting="cursorTrail" aria-label="Cursor trail style">
          ${[["minimal", "Minimal"], ["aurora", "Aurora"], ["particle", "Particle"], ["energy", "Energy"]].map(([value, label]) => `<option value="${value}" ${this.settings.cursorTrail === value ? "selected" : ""}>${label}</option>`).join("")}
        </select>
      </div>
      <div class="control">
        <div class="control-head"><span class="control-label">Trail intensity</span><span class="control-value" data-out="cursorTrailIntensity">${Math.round(this.settings.cursorTrailIntensity * 100)}%</span></div>
        <input type="range" data-setting="cursorTrailIntensity" min="0" max="1" step="0.05" value="${this.settings.cursorTrailIntensity}" aria-label="Cursor trail intensity">
      </div>
      <div class="control">
        <div class="control-head"><span class="control-label">Click ripples</span>
          <label class="switch"><input type="checkbox" data-setting="cursorRipples" ${this.settings.cursorRipples ? "checked" : ""} aria-label="Click ripples"><span class="track"></span></label>
        </div>
      </div>
      <div class="control">
        <div class="control-head"><span class="control-label">Magnetic hover</span>
          <label class="switch"><input type="checkbox" data-setting="magnetics" ${this.settings.magnetics ? "checked" : ""} aria-label="Magnetic hover"><span class="track"></span></label>
        </div>
      </div>
      <div class="control">
        <div class="control-head"><span class="control-label">Canvas brush preview</span>
          <label class="switch"><input type="checkbox" data-setting="interactionPreview" ${this.settings.interactionPreview ? "checked" : ""} aria-label="Canvas brush preview"><span class="track"></span></label>
        </div>
      </div>
      <button class="btn btn-sm btn-ghost" data-reset-appearance style="width:100%;margin-top:8px">Reset appearance</button>
    `;
    document.body.appendChild(pop);
    const rect = anchor?.getBoundingClientRect?.();
    if (rect) {
      pop.style.right = `${Math.max(10, window.innerWidth - rect.right - 6)}px`;
      pop.style.top = `${Math.min(window.innerHeight - pop.offsetHeight - 12, rect.bottom + 8)}px`;
    } else {
      pop.style.right = "20px";
      pop.style.top = "60px";
    }

    const syncOut = () => {
      pop.querySelectorAll("[data-out]").forEach((node) => {
        const key = node.dataset.out;
        node.textContent = key === "brush" || key === "cursorSize" ? `${this.settings[key]}px` : `${Math.round(this.settings[key] * 100)}%`;
      });
      pop.querySelectorAll("[data-quality]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.quality === this.settings.quality);
      });
      pop.querySelectorAll("[data-cursor-mode]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.cursorMode === this.settings.cursorMode);
      });
      pop.querySelectorAll("input[type=range]").forEach((input) => {
        const value = Number(input.value);
        const min = Number(input.min);
        const max = Number(input.max);
        input.style.setProperty("--fill", `${((value - min) / (max - min)) * 100}%`);
      });
    };
    syncOut();

    pop.querySelectorAll("[data-setting]").forEach((input) => {
      const key = input.dataset.setting;
      const read = () => (input.type === "checkbox" ? input.checked : input.tagName === "SELECT" ? input.value : Number(input.value));
      const handler = () => {
        this.setSettings({ [key]: read() });
        syncOut();
      };
      input.addEventListener("input", handler);
      input.addEventListener("change", handler);
    });
    pop.querySelectorAll("[data-quality]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.setSettings({ quality: btn.dataset.quality });
        syncOut();
      });
    });
    pop.querySelectorAll("[data-cursor-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.setSettings({ cursorMode: btn.dataset.cursorMode });
        syncOut();
      });
    });
    pop.querySelector("[data-reset-appearance]").addEventListener("click", () => {
      this.setSettings({ ...DEFAULT_SETTINGS });
      pop.querySelectorAll("[data-setting]").forEach((input) => {
        const key = input.dataset.setting;
        if (input.type === "checkbox") input.checked = Boolean(this.settings[key]);
        else input.value = this.settings[key];
      });
      syncOut();
    });

    const onOutside = (event) => {
      if (!pop.contains(event.target) && event.target !== anchor) {
        pop.remove();
        document.removeEventListener("pointerdown", onOutside, true);
      }
    };
    setTimeout(() => document.addEventListener("pointerdown", onOutside, true), 0);
  }

  /* ------------------------------------------------------------------- help */
  openHelp() {
    const shortcuts = [
      ["Space", "Start or pause the running simulation"],
      ["→", "Advance a single step"],
      ["R", "Reset to the current configuration"],
      ["F", "Toggle fullscreen for the stage"],
      ["+ / −", "Zoom the view in or out"],
      ["Esc", "Exit fullscreen or close an overlay"],
      ["H", "Open or close this panel"],
    ];
    const storage = this.data?.system?.storage;
    ui.openDrawer("Help & shortcuts", `
      <div class="panel-section">
        <div class="panel-heading"><span class="label">Keyboard</span></div>
        ${shortcuts.map(([key, text]) => `<div class="shortcut-row"><span>${ui.escapeHtml(text)}</span><kbd>${ui.escapeHtml(key)}</kbd></div>`).join("")}
      </div>
      <div class="panel-section">
        <div class="panel-heading"><span class="label">Working with a simulation</span></div>
        <p class="tiny muted" style="line-height:1.7">
          Click and drag on a lattice to draw living cells; hold <kbd>Alt</kbd> while dragging to erase.
          Shift-drag or right-drag pans, the wheel zooms. Every change is sent to the Python engine, so what you see is the real state.
        </p>
      </div>
      <div class="panel-section">
        <div class="panel-heading"><span class="label">Saving</span></div>
        <p class="tiny muted" style="line-height:1.7">
          Use <strong>Save</strong> in the laboratory to store a snapshot. Snapshots include the complete numerical state, not a picture,
          so reopening one resumes the simulation exactly where it stopped. Export the whole archive as JSON from the Archive view.
        </p>
      </div>
      <div class="panel-section">
        <div class="panel-heading"><span class="label">Privacy</span></div>
        <p class="tiny muted" style="line-height:1.7">No accounts, analytics or network requests. Everything is stored locally in
          <span class="mono" style="word-break:break-all">${ui.escapeHtml(storage?.data_dir || "the project's data directory")}</span>.</p>
      </div>
      <div class="panel-section">
        <button class="btn btn-sm" id="help-tour">${icon("sparkles", 14)} Replay the introduction</button>
      </div>
    `, {
      onMount: (overlay, close) => {
        overlay.querySelector("#help-tour")?.addEventListener("click", () => {
          close();
          this.openTutorial(true);
        });
      },
    });
  }

  /* --------------------------------------------------------------- tutorial */
  openTutorial(force = false) {
    if (this._tutorial) return;
    if (!force && ui.readStored("tutorialSeen", false)) return;
    const steps = [
      {
        title: "These worlds are not videos.",
        body: "Every shape you will see comes from a small set of rules running on this computer. You can pause it, change one condition and watch the whole world answer. Nothing is a pre-recorded loop.",
        visual: `<div class="tutorial-visual"><canvas id="tut-life"></canvas></div>`,
        foot: "The lattice above is a real Game of Life. Nothing is directing it.",
      },
      {
        title: "Nothing here can be broken.",
        body: "Drag on a world to draw. Pause it, step once, or change a slider. If a result surprises you, that is the experiment working. The reset button is always there.",
        visual: `<div class="tutorial-visual"><div class="glyph">
          <div class="shortcut-row" style="width:82%"><span>Start / pause</span><kbd>Space</kbd></div>
          <div class="shortcut-row" style="width:82%"><span>Single step</span><kbd>→</kbd></div>
          <div class="shortcut-row" style="width:82%"><span>Reset</span><kbd>R</kbd></div>
          <div class="shortcut-row" style="width:82%;border:0"><span>Fullscreen</span><kbd>F</kbd></div>
        </div></div>`,
      },
      {
        title: "Start with the simple version.",
        body: "The side panel always offers the same idea at three depths. Start with the everyday version. When you are curious about the mechanism, go one level deeper. The equations can wait until you want them.",
        depth: true,
        visual: `<div class="tutorial-visual"><div class="glyph" style="width:88%">
          <div class="prose" style="max-width:100%">
            <p><strong>The simple version.</strong> A few local rules; surprising behaviour.</p>
            <p><strong>What's actually happening?</strong> The mechanism, the parameters, the vocabulary.</p>
            <p><strong>The mathematics.</strong> The exact model the engine runs.</p>
          </div>
          <p class="tiny muted" style="margin-top:12px">Your depth is remembered on this computer.</p>
        </div></div>`,
      },
      {
        title: "Keep what you find.",
        body: "Save any run into the local SQLite archive, export it as JSON, or let the discovery engine sweep parameters for you. Discoveries are reproducible: each stores its configuration, seed and measured score. The butterfly lab runs two copies side by side to show sensitive dependence.",
        visual: `<div class="tutorial-visual"><div class="glyph">
          <div class="idea-grid" style="width:86%;padding:0">
            <div class="idea" style="padding:14px"><span class="num">ARCHIVE</span><h3 style="font-size:14px">Snapshots & exports</h3><p style="font-size:11px">SQLite metadata, NPZ state files.</p></div>
            <div class="idea" style="padding:14px"><span class="num">DISCOVERY</span><h3 style="font-size:14px">Automated sweeps</h3><p style="font-size:11px">Real runs, ranked and archived.</p></div>
          </div>
        </div></div>`,
      },
    ];
    let index = 0;
    let stopLife = null;
    const overlay = document.createElement("div");
    overlay.className = "tutorial";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Introduction to The Butterfly Engine");
    document.querySelector("#overlay-root").appendChild(overlay);
    document.body.style.overflow = "hidden";

    const close = (remember = true) => {
      if (stopLife) stopLife();
      overlay.remove();
      document.body.style.overflow = "";
      document.removeEventListener("keydown", onKey);
      this._tutorial = null;
      if (remember) ui.writeStored("tutorialSeen", true);
    };
    const onKey = (event) => {
      if (event.key === "Escape") close();
      if (event.key === "ArrowRight") next();
    };
    const render = () => {
      if (stopLife) {
        stopLife();
        stopLife = null;
      }
      const step = steps[index];
      const last = index === steps.length - 1;
      overlay.innerHTML = `
        <div class="tutorial-card">
          <div class="tutorial-step-num">STEP ${index + 1} / ${steps.length}</div>
          <h2>${ui.escapeHtml(step.title)}</h2>
          <p>${ui.escapeHtml(step.body)}</p>
          ${step.visual}
          ${step.depth ? `<div class="tutorial-depth" data-tutorial-depth>${depthPickerHtml(this.settings.explanationDepth || "simple", { compact: true })}</div>` : ""}
          ${step.foot ? `<p class="tiny muted" style="margin-top:10px">${ui.escapeHtml(step.foot)}</p>` : ""}
          <div class="tutorial-actions">
            <button class="btn btn-sm btn-ghost" data-skip>Skip</button>
            <div style="display:flex;gap:8px;align-items:center">
              <div class="tutorial-dots" style="margin:0 10px 0 0">
                ${steps.map((_, i) => `<i class="${i === index ? "active" : ""}"></i>`).join("")}
              </div>
              ${index > 0 ? `<button class="btn btn-sm" data-prev>Back</button>` : ""}
              <button class="btn btn-sm btn-primary" data-next>${last ? "Begin exploring" : "Next"} ${icon("arrow", 14)}</button>
            </div>
          </div>
        </div>`;
      overlay.querySelector("[data-skip]").addEventListener("click", () => close());
      overlay.querySelector("[data-prev]")?.addEventListener("click", () => {
        index = Math.max(0, index - 1);
        render();
      });
      overlay.querySelector("[data-next]").addEventListener("click", () => {
        if (last) {
          close();
          return;
        }
        index += 1;
        render();
      });
      overlay.querySelectorAll("[data-depth-option]").forEach((button) => {
        button.addEventListener("click", () => {
          this.setSettings({ explanationDepth: button.dataset.depthOption });
          overlay.querySelectorAll("[data-depth-option]").forEach((other) => {
            const active = other === button;
            other.classList.toggle("active", active);
            other.setAttribute("aria-checked", String(active));
          });
        });
      });
      const lifeCanvas = overlay.querySelector("#tut-life");
      if (lifeCanvas) stopLife = startTutorialLife(lifeCanvas);
    };
    const next = () => {
      if (index === steps.length - 1) close();
      else {
        index += 1;
        render();
      }
    };
    document.addEventListener("keydown", onKey);
    this._tutorial = { close };
    render();
  }

  /* ------------------------------------------------------------ atmosphere */
  startAtmosphere() {
    const canvas = document.querySelector("#atmosphere-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const particles = Array.from({ length: 54 }, () => ({
      x: Math.random(),
      y: Math.random(),
      vx: (Math.random() - 0.5) * 0.00007,
      vy: (Math.random() - 0.5) * 0.00005,
      r: 0.6 + Math.random() * 1.4,
      a: 0.05 + Math.random() * 0.18,
    }));
    let width = 0;
    let height = 0;
    let raf = 0;
    let last = 0;
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);
    const draw = (now) => {
      raf = requestAnimationFrame(draw);
      if (document.hidden || !this.settings.atmosphere) return;
      if (now - last < 33) return;
      const dt = Math.min(80, now - last || 33);
      last = now;
      ctx.clearRect(0, 0, width, height);
      for (const p of particles) {
        if (!this.settings.reducedMotion) {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (p.x < -0.02) p.x = 1.02;
          if (p.x > 1.02) p.x = -0.02;
          if (p.y < -0.02) p.y = 1.02;
          if (p.y > 1.02) p.y = -0.02;
        }
        ctx.beginPath();
        ctx.arc(p.x * width, p.y * height, p.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(150, 205, 255, ${p.a * this.settings.intensity})`;
        ctx.fill();
      }
      ctx.strokeStyle = `rgba(120, 170, 230, ${0.035 * this.settings.intensity})`;
      ctx.lineWidth = 0.6;
      for (let i = 0; i < particles.length; i += 1) {
        for (let j = i + 1; j < particles.length; j += 1) {
          const a = particles[i];
          const b = particles[j];
          const dx = (a.x - b.x) * width;
          const dy = (a.y - b.y) * height;
          if (dx * dx + dy * dy < 150 * 150) {
            ctx.beginPath();
            ctx.moveTo(a.x * width, a.y * height);
            ctx.lineTo(b.x * width, b.y * height);
            ctx.stroke();
          }
        }
      }
    };
    raf = requestAnimationFrame(draw);
    this._stopAtmosphere = () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }
}

/* A small real Game of Life used only in the tour. */
function startTutorialLife(canvas) {
  const cols = 96;
  const rows = 30;
  const grid = new Uint8Array(cols * rows);
  const next = new Uint8Array(cols * rows);
  const seed = [
    [2, 2], [3, 3], [1, 4], [2, 4], [3, 4],
  ];
  const put = (x, y) => { grid[y * cols + x] = 1; };
  seed.forEach(([x, y]) => put(x + 6, y + 6));
  const pulsar = [
    [2, 4], [2, 5], [2, 6], [7, 4], [7, 5], [7, 6],
    [4, 2], [5, 2], [6, 2], [4, 7], [5, 7], [6, 7],
    [4, 4], [5, 4], [6, 4], [4, 5], [5, 5], [6, 5], [4, 6], [5, 6], [6, 6],
  ];
  pulsar.forEach(([x, y]) => put(cols - 22 + x, 4 + y));
  for (let i = 0; i < 330; i += 1) {
    const x = 4 + Math.floor(Math.random() * (cols - 8));
    const y = 2 + Math.floor(Math.random() * (rows - 4));
    put(x, y);
  }

  const ctx = canvas.getContext("2d");
  const temp = document.createElement("canvas");
  temp.width = cols;
  temp.height = rows;
  const tctx = temp.getContext("2d");
  const image = tctx.createImageData(cols, rows);
  const pixels = new Uint32Array(image.data.buffer);
  const step = () => {
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const xx = (x + dx + cols) % cols;
            const yy = (y + dy + rows) % rows;
            n += grid[yy * cols + xx];
          }
        }
        const alive = grid[y * cols + x];
        next[y * cols + x] = alive ? (n === 2 || n === 3 ? 1 : 0) : n === 3 ? 1 : 0;
      }
    }
    grid.set(next);
  };
  step();
  const draw = () => {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(120, Math.round(rect.width * dpr));
    canvas.height = Math.max(60, Math.round(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (let i = 0; i < grid.length; i += 1) {
      pixels[i] = grid[i] ? 0xffb0f4ff : 0x00000000;
    }
    tctx.putImageData(image, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.imageSmoothingEnabled = false;
    const scale = Math.min(rect.width / cols, rect.height / rows);
    const w = cols * scale;
    const h = rows * scale;
    ctx.globalCompositeOperation = "source-over";
    ctx.drawImage(temp, (rect.width - w) / 2, (rect.height - h) / 2, w, h);
  };
  draw();
  const timer = setInterval(() => {
    step();
    draw();
  }, 140);
  return () => clearInterval(timer);
}

const app = new App();
window.butterfly = app;
app.boot();
