/**
 * The pointer as an instrument: a custom cursor layer with contextual states,
 * canvas-aware readouts, subtle magnetics, click ripples and a pooled trail.
 * Everything is optional and falls back to the native cursor.
 */

const HOVER_SELECTOR = [
  "a",
  "button",
  "[role='button']",
  "summary",
  ".filter-chip",
  ".preset-pill",
  ".mode-tab",
  ".panel-tab",
  ".palette-swatch",
  ".exp-card",
  ".archive-card",
  ".result-card",
  ".switch",
  ".chart-canvas",
  ".segmented button",
].join(",");

const INPUT_SELECTOR = [
  "input[type='text']",
  "input[type='search']",
  "input[type='number']",
  "input[type='email']",
  "input[type='password']",
  "textarea",
  "[contenteditable='true']",
  "select",
].join(",");

const SELECTABLE_SELECTOR = [
  ".prose",
  ".lede",
  ".lab-sub",
  ".archive-desc",
  ".result-detail",
  ".daily-copy",
  ".idea-copy",
  ".glossary-def",
  ".fact-list",
].join(",");

const CANVAS_SELECTOR = "canvas[data-cursor], canvas.stage-canvas, canvas.chart-canvas";
const MAGNET_SELECTOR = ".rail-link, .btn-primary, .exp-card, .filter-chip, .preset-pill";

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export class CursorLayer {
  constructor(app) {
    this.app = app;
    this.settings = {};
    this.state = "default";
    this.labelText = "";
    this.native = false;
    this.enabled = false;
    this.touch = false;
    this.failed = false;
    this._loop = this._loop.bind(this);
    this.x = -100;
    this.y = -100;
    this.trail = [];
    this.particles = [];
    this.trailDrawn = false;
    this.magnetEl = null;
    this.prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    this.lowPower = (navigator.hardwareConcurrency || 8) <= 4;

    try {
      this._build();
      this._bind();
      this._raf = requestAnimationFrame(this._loop);
    } catch (error) {
      this.failed = true;
      document.body.classList.remove("has-custom-cursor");
      console.warn("[cursor] falling back to the native pointer", error);
    }
  }

  /* ------------------------------------------------------------------ setup */
  _build() {
    const layer = document.createElement("div");
    layer.className = "cursor-layer";
    layer.setAttribute("aria-hidden", "true");
    layer.innerHTML = `
      <canvas class="cursor-trail"></canvas>
      <div class="cursor" data-state="default">
        <span class="cursor-ring"></span>
        <span class="cursor-dot"></span>
        <span class="cursor-label"></span>
      </div>
    `;
    document.body.appendChild(layer);
    this.root = layer;
    this.cursorEl = layer.querySelector(".cursor");
    this.labelEl = layer.querySelector(".cursor-label");
    this.trailCanvas = layer.querySelector(".cursor-trail");
    this.ctx = this.trailCanvas.getContext("2d");
    this.dpr = Math.min(1.5, window.devicePixelRatio || 1);
    this._sizeTrail();
  }

  _bind() {
    this._onMove = (event) => this._move(event);
    this._onDown = (event) => this._down(event);
    this._onUp = () => this.cursorEl.classList.remove("is-down");
    this._onOut = (event) => {
      if (!event.relatedTarget) this._hide();
    };
    this._onLeave = () => this._hide();
    this._onResize = () => this._sizeTrail();
    this._onKey = (event) => {
      if (event.key === "Alt" || event.key === "Shift") this._resolveAt(this.x, this.y);
    };
    this._onRoute = () => {
      this._resetMagnets();
      this._applyState({ state: "default" });
    };

    window.addEventListener("pointermove", this._onMove, { passive: true });
    window.addEventListener("pointerdown", this._onDown, { passive: true, capture: true });
    window.addEventListener("pointerup", this._onUp, { passive: true });
    window.addEventListener("blur", this._onLeave);
    window.addEventListener("resize", this._onResize);
    document.addEventListener("pointerout", this._onOut);
    document.addEventListener("keydown", this._onKey);
    document.addEventListener("keyup", this._onKey);
    document.addEventListener("visibilitychange", () => { if (document.hidden) this._hide(); });
    window.addEventListener("hashchange", this._onRoute);
    this.prefersReduced.addEventListener?.("change", () => this._applySettings());
  }

  setSettings(settings) {
    this.settings = { ...this.settings, ...settings };
    this._applySettings();
  }

  _applySettings() {
    const s = this.settings;
    if (s.reducedMotion === undefined) return;
    const supported = this.finePointer.matches && !this.touch;
    this.enabled = supported && s.cursorMode === "custom" && !this.failed;
    this.reduced = Boolean(s.reducedMotion) || this.prefersReduced.matches;

    document.body.classList.toggle("has-custom-cursor", this.enabled);
    document.body.style.setProperty("--cursor-size", `${clamp(Number(s.cursorSize) || 18, 12, 30)}px`);
    document.body.style.setProperty("--cursor-glow", String(clamp(Number(s.cursorGlow ?? 0.65), 0, 1)));
    if (!this.enabled) {
      this.root.classList.add("is-hidden");
      this._clearTrail();
      this.trail = [];
      this.particles = [];
      this._resetMagnets();
      document.body.classList.remove("native-cursor");
    } else {
      this.root.classList.remove("is-hidden");
    }
    if (this.reduced) {
      this._clearTrail();
      this.trail = [];
      this.particles = [];
      this._resetMagnets();
    }
  }

  _disable() {
    this.enabled = false;
    this.root.classList.add("is-hidden");
    document.body.classList.remove("has-custom-cursor");
    document.body.classList.remove("native-cursor");
    this._clearTrail();
    this._resetMagnets();
  }

  /* ----------------------------------------------------------------- motion */
  _move(event) {
    if (event.pointerType === "touch") {
      this.touch = true;
      this.enabled = false;
      this._disable();
      return;
    }
    if (!this.enabled) return;
    const x = event.clientX;
    const y = event.clientY;
    if (x === this.x && y === this.y) return;
    this.x = x;
    this.y = y;
    this.root.classList.remove("is-hidden");
    this.cursorEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    this.cursorEl.classList.toggle("flip", x > window.innerWidth - 260);
    this.cursorEl.classList.toggle("flip-y", y > window.innerHeight - 96);
    const target = document.elementFromPoint(x, y);
    this._applyState(this._resolve(target));
    this._magnetAt(target, x, y);
    this._trailPoint(x, y);
  }

  _resolveAt(x, y) {
    const info = this._resolve(document.elementFromPoint(x, y));
    this._applyState(info);
  }

  _resolve(target) {
    if (!target || target === document.body || target === document.documentElement) return { state: "default" };
    const canvas = target.closest(CANVAS_SELECTOR);
    if (canvas && canvas.dataset.cursor) {
      return {
        state: canvas.dataset.cursor,
        label: canvas.dataset.cursorInfo || "",
        crosshair: canvas.dataset.cursorCrosshair === "1",
      };
    }
    if (target.closest(INPUT_SELECTOR)) return { state: "text" };
    if (target.closest("[disabled], [aria-disabled='true']")) return { state: "disabled", label: "unavailable" };
    if (target.closest("input[type='range']")) return { state: "resize" };
    if (target.closest(HOVER_SELECTOR)) return { state: "hover" };
    if (target.closest(SELECTABLE_SELECTOR)) return { state: "text" };
    return { state: "default" };
  }

  _applyState(info) {
    if (info.state !== this.state) {
      this.state = info.state;
      this.cursorEl.dataset.state = info.state;
    }
    const native = info.state === "text";
    if (native !== this.native) {
      this.native = native;
      this.root.classList.toggle("native", native);
      document.body.classList.toggle("native-cursor", native);
    }
    const label = info.label || "";
    if (label !== this.labelText) {
      this.labelText = label;
      this.labelEl.textContent = label;
      this.cursorEl.classList.toggle("has-label", Boolean(label));
    }
    this.cursorEl.classList.toggle("has-crosshair", Boolean(info.crosshair) && !native);
  }

  _hide() {
    this.root.classList.add("is-hidden");
    this.cursorEl.classList.remove("is-down");
  }

  /* --------------------------------------------------------------- magnetics */
  _magnetAt(target, x, y) {
    const el = this.settings.magnetics && !this.reduced ? target?.closest(MAGNET_SELECTOR) : null;
    if (el !== this.magnetEl) {
      this._resetMagnets();
      this.magnetEl = el || null;
    }
    if (!el) return;
    el.dataset.magnet = "";
    const rect = el.getBoundingClientRect();
    const dx = (x - (rect.left + rect.width / 2)) / Math.max(1, rect.width / 2);
    const dy = (y - (rect.top + rect.height / 2)) / Math.max(1, rect.height / 2);
    const max = el.classList.contains("exp-card") ? 4 : 2.2;
    el.style.setProperty("--mag-x", `${(dx * max).toFixed(2)}px`);
    el.style.setProperty("--mag-y", `${(dy * max).toFixed(2)}px`);
  }

  _resetMagnets() {
    document.querySelectorAll("[data-magnet]").forEach((el) => {
      el.style.removeProperty("--mag-x");
      el.style.removeProperty("--mag-y");
      el.removeAttribute("data-magnet");
    });
    if (this.magnetEl) {
      this.magnetEl.style.removeProperty("--mag-x");
      this.magnetEl.style.removeProperty("--mag-y");
      this.magnetEl = null;
    }
  }

  /* ------------------------------------------------------------------ clicks */
  _down(event) {
    if (!this.enabled || event.button !== 0) return;
    if (this.state === "text" || this.state === "disabled") return;
    this.cursorEl.classList.add("is-down");
    this._ripple(event.clientX, event.clientY);
  }

  _ripple(x, y) {
    if (this.reduced || this.settings.cursorRipples === false) return;
    const ripple = document.createElement("span");
    ripple.className = "cursor-ripple";
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;
    this.root.appendChild(ripple);
    while (this.root.querySelectorAll(".cursor-ripple").length > 5) {
      this.root.querySelector(".cursor-ripple")?.remove();
    }
    ripple.addEventListener("animationend", () => ripple.remove(), { once: true });
  }

  /* ------------------------------------------------------------------ trails */
  _trailPoint(x, y) {
    const style = this.settings.cursorTrail;
    if (this.reduced || !style || style === "minimal") return;
    const now = performance.now();
    const last = this.trail[this.trail.length - 1];
    if (last && Math.hypot(x - last.x, y - last.y) < 2.2) return;
    this.trail.push({ x, y, t: now });
    if (this.trail.length > 26) this.trail.shift();
    if (style === "particle") {
      const count = this.lowPower ? 1 : 2;
      for (let i = 0; i < count; i += 1) {
        this.particles.push({
          x: x + (Math.random() - 0.5) * 4,
          y: y + (Math.random() - 0.5) * 4,
          vx: (Math.random() - 0.5) * 0.3,
          vy: (Math.random() - 0.5) * 0.3,
          t: now,
          life: 380 + Math.random() * 280,
        });
      }
      if (this.particles.length > 42) this.particles.splice(0, this.particles.length - 42);
    }
  }

  _loop(now) {
    this._raf = requestAnimationFrame(this._loop);
    if (!this.enabled) return;
    const style = this.settings.cursorTrail;
    const active = !this.reduced && style !== "minimal" && (this.trail.length > 1 || this.particles.length > 0);
    if (!active) {
      if (this.trailDrawn) {
        this._clearTrail();
        this.trailDrawn = false;
      }
      return;
    }
    this.trail = this.trail.filter((point) => now - point.t < 520);
    if (style === "particle") {
      this.particles = this.particles.filter((particle) => now - particle.t < particle.life);
      this.particles.forEach((particle) => {
        particle.x += particle.vx;
        particle.y += particle.vy;
      });
    }
    this._drawTrail(now);
    this.trailDrawn = true;
  }

  _drawTrail(now) {
    const ctx = this.ctx;
    const w = this.cssW;
    const h = this.cssH;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const accent = this.accent();
    const intensity = clamp(Number(this.settings.cursorTrailIntensity ?? 0.55), 0, 1);
    const style = this.settings.cursorTrail;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (style === "aurora" || style === "energy") {
      const points = this.trail;
      const n = points.length;
      for (let i = 1; i < n; i += 1) {
        const p0 = points[i - 1];
        const p1 = points[i];
        const alpha = ((i / n) ** 2) * 0.34 * intensity;
        if (alpha <= 0.002) continue;
        ctx.strokeStyle = `rgba(${accent},${alpha.toFixed(3)})`;
        ctx.lineWidth = 0.9 + (i / n) * 1.7;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        if (style === "energy") {
          const dx = p1.x - p0.x;
          const dy = p1.y - p0.y;
          const len = Math.hypot(dx, dy) || 1;
          const offset = Math.sin(i * 0.8 + now * 0.006) * 2.6;
          ctx.lineTo(p1.x + (-dy / len) * offset, p1.y + (dx / len) * offset);
        } else {
          ctx.lineTo(p1.x, p1.y);
        }
        ctx.stroke();
      }
    }

    if (style === "particle") {
      this.particles.forEach((particle) => {
        const age = (now - particle.t) / particle.life;
        const alpha = Math.max(0, 1 - age) * 0.5 * intensity;
        if (alpha <= 0.003) return;
        ctx.fillStyle = `rgba(${accent},${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(particle.x, particle.y, 1.5 * (1 - age) + 0.5, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    ctx.restore();
  }

  _sizeTrail() {
    this.cssW = window.innerWidth;
    this.cssH = window.innerHeight;
    this.dpr = Math.min(1.5, window.devicePixelRatio || 1);
    this.trailCanvas.width = Math.round(this.cssW * this.dpr);
    this.trailCanvas.height = Math.round(this.cssH * this.dpr);
    this._clearTrail();
  }

  _clearTrail() {
    if (!this.ctx) return;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.trailCanvas.width, this.trailCanvas.height);
  }

  accent() {
    const now = performance.now();
    if (!this._accentCache || now - this._accentAt > 700) {
      this._accentCache = getComputedStyle(document.documentElement).getPropertyValue("--accent-rgb").trim() || "80, 231, 255";
      this._accentAt = now;
    }
    return this._accentCache;
  }

  destroy() {
    cancelAnimationFrame(this._raf);
    window.removeEventListener("pointermove", this._onMove);
    window.removeEventListener("pointerdown", this._onDown, true);
    window.removeEventListener("pointerup", this._onUp);
    window.removeEventListener("blur", this._onLeave);
    window.removeEventListener("resize", this._onResize);
    document.removeEventListener("pointerout", this._onOut);
    document.removeEventListener("keydown", this._onKey);
    document.removeEventListener("keyup", this._onKey);
    window.removeEventListener("hashchange", this._onRoute);
    this._resetMagnets();
    this.root.remove();
    document.body.classList.remove("has-custom-cursor", "native-cursor");
  }
}
