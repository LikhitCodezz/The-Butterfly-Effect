/**
 * The rendering stage.
 *
 * Draws simulation frames with a reusable offscreen scene layer so bloom can
 * be composited without accumulating light, supports zoom/pan, brush painting
 * and three radically different render modes (fields, agents, curves).
 */

import { buildLut, fieldLut, paletteCss, samplePalette, stateLut } from "./palettes.js";
import { unpackBits, unpackPoints, unpackTrail } from "./frames.js";
import { MandelbrotRenderer } from "./mandelbrot.js";
import { clamp } from "./ui.js";

const MAX_HISTORY_ROWS = 1600;

export class Stage {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: true });
    this.holder = canvas.parentElement;
    this.spec = null;
    this.mode = "none";
    this.palette = options.palette || "aurora";
    this.glow = options.glow ?? 0.65;
    this.trails = options.trails ?? 0.55;
    this.quality = options.quality || "balanced";
    this.showGrid = options.showGrid ?? false;
    this.intensity = options.intensity ?? 1;
    this.reducedMotion = options.reducedMotion ?? false;
    this.showBrushPreview = options.brushPreview ?? true;

    this.scene = document.createElement("canvas");
    this.sceneCtx = this.scene.getContext("2d", { alpha: true });
    this.bloom = document.createElement("canvas");
    this.bloomCtx = this.bloom.getContext("2d", { alpha: true });

    this.field = document.createElement("canvas");
    this.fieldCtx = this.field.getContext("2d", { alpha: true });
    this.imageData = null;
    this.pixels = null;
    this.lut = null;
    this.grid = null;
    this.gridW = 0;
    this.gridH = 0;
    this.gridDirty = false;

    this.historyCanvas = null;
    this.historyCtx = null;
    this.historyY = 0;
    this.historyWidth = 0;

    this.points = null;
    this.pointCount = 0;
    this.speedColors = [];

    this.trail = new Float32Array(60000 * 3);
    this.trailCount = 0;
    this.trailColors = [];

    this.view = { zoom: 1, panX: 0, panY: 0 };
    this.camera = { yaw: 0.55, pitch: 0.3, scale: 1 };
    this.fractalView = null;
    this.initialFractalView = null;
    this.mandelbrot = null;

    this.cssW = 300;
    this.cssH = 200;
    this.dpr = 1;
    this.generation = 0;

    this.pointer = { x: 0, y: 0, inside: false, down: false, painting: false, panning: false, brush: 16 };
    this.lastPaint = 0;
    this.onPaint = options.onPaint || null;
    this.onViewChange = options.onViewChange || null;

    this.frames = 0;
    this.fps = 0;
    this.lastFpsAt = performance.now();
    this.lastDrawAt = 0;
    this.running = false;
    this._raf = null;

    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(this.holder);
    this._bindPointer();
    this.resize();
    this.start();
  }

  /* ------------------------------------------------------------- lifecycle */
  resize() {
    const rect = this.holder.getBoundingClientRect();
    const cssW = Math.max(160, rect.width);
    const cssH = Math.max(120, rect.height);
    const cap = this.quality === "performance" ? 1 : this.quality === "cinematic" ? 2 : 1.5;
    const dpr = Math.min(window.devicePixelRatio || 1, cap);
    const width = Math.round(cssW * dpr);
    const height = Math.round(cssH * dpr);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.cssW = cssW;
    this.cssH = cssH;
    this.dpr = dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.scene.width = width;
    this.scene.height = height;
    this.sceneCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.bloom.width = Math.max(1, Math.round(cssW / 2));
    this.bloom.height = Math.max(1, Math.round(cssH / 2));
    if (this.mandelbrot) {
      this.mandelbrot.resize(Math.round(cssW * dpr), Math.round(cssH * dpr));
      this.mandelbrot.setView(this.fractalView);
    }
    this.clearScene();
    this.gridDirty = true;
  }

  setSpec(spec) {
    const modeChanged = !this.spec || this.spec.mode !== spec.mode;
    const interactive = this._interactiveOverride === undefined ? spec.interactive : this._interactiveOverride;
    this.spec = { ...spec, interactive };
    this.mode = spec.mode || "none";
    this.resetData();
    this.view = { zoom: 1, panX: 0, panY: 0 };
    this.camera = { yaw: 0.55, pitch: 0.3, scale: 1 };
    this.clearScene();
    this.rebuildPalette();

    if (spec.mode === "bits" || spec.mode === "u8") {
      this.gridW = spec.width;
      this.gridH = spec.height;
      this.field.width = spec.width;
      this.field.height = spec.height;
      this.imageData = this.fieldCtx.createImageData(spec.width, spec.height);
      this.pixels = new Uint32Array(this.imageData.data.buffer);
      this.grid = new Uint8Array(spec.width * spec.height);
      this.fieldCtx.clearRect(0, 0, spec.width, spec.height);
    } else if (spec.mode === "rows") {
      this.historyWidth = spec.width;
      if (!this.historyCanvas) {
        this.historyCanvas = document.createElement("canvas");
        this.historyCtx = this.historyCanvas.getContext("2d", { alpha: true });
      }
      this.historyCanvas.width = spec.width;
      this.historyCanvas.height = MAX_HISTORY_ROWS;
      this.historyCtx.clearRect(0, 0, spec.width, MAX_HISTORY_ROWS);
      this.historyY = 0;
    } else if (spec.mode === "mandelbrot") {
      this.fractalView = { ...spec.view };
      this.initialFractalView = { ...spec.view };
      if (this.mandelbrot) this.mandelbrot.destroy();
      this.mandelbrot = new MandelbrotRenderer(
        Math.round(this.cssW * this.dpr),
        Math.round(this.cssH * this.dpr),
        { palette: this.palette, onUpdate: () => { this.gridDirty = true; } },
      );
      this.mandelbrot.setView(this.fractalView);
    }
    if (modeChanged) this.gridDirty = true;
    this._updateCursorAttrs();
  }

  resetData() {
    if (this.mode === "rows") {
      this.historyY = 0;
      if (this.historyCtx) this.historyCtx.clearRect(0, 0, this.historyWidth, MAX_HISTORY_ROWS);
    }
    if (this.mode === "trail") {
      this.trailCount = 0;
      this.clearScene();
    }
    if (this.mode === "boids") {
      this.points = null;
      this.pointCount = 0;
      this.clearScene();
    }
    if (this.grid) this.grid.fill(0);
    this.gridDirty = true;
  }

  rebuildPalette() {
    if (!this.spec) return;
    if (this.spec.mode === "u8" && this.spec.smooth) {
      this.lut = fieldLut(this.palette);
    } else if (this.spec.mode === "u8" && this.spec.paletteStates) {
      this.lut = stateLut(this.palette, this.spec.paletteStates);
    } else if (this.spec.mode === "bits" || this.spec.mode === "rows") {
      this.lut = stateLut(this.palette, 2);
    } else {
      this.lut = stateLut(this.palette, 2);
    }
    this.speedColors = [];
    for (let i = 0; i < 32; i += 1) {
      this.speedColors.push(paletteCss(this.palette, 0.42 + (i / 31) * 0.58));
    }
    this.trailColors = [];
    for (let i = 0; i < 48; i += 1) {
      const [r, g, b] = samplePalette(this.palette, 0.35 + (i / 47) * 0.65);
      this.trailColors.push([r, g, b]);
    }
    if (this.mandelbrot) this.mandelbrot.setPalette(this.palette);
    this.gridDirty = true;
  }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = (now) => {
      if (!this.running) return;
      this._raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      if (this.quality === "performance" && now - this.lastDrawAt < 32) return;
      this.lastDrawAt = now;
      this.render(now);
    };
    this._raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
  }

  destroy() {
    this.stop();
    this._resizeObserver.disconnect();
    if (this.mandelbrot) this.mandelbrot.destroy();
    this.mandelbrot = null;
    this._unbindPointer();
  }

  /* ------------------------------------------------------------------ input */
  setPalette(name) {
    this.palette = name;
    this.rebuildPalette();
  }
  setQuality(quality) {
    this.quality = quality;
    this.resize();
    this.rebuildPalette();
  }
  setGlow(value) { this.glow = clamp(value, 0, 1); }
  setTrails(value) { this.trails = clamp(value, 0, 1); }
  setGrid(value) { this.showGrid = !!value; }
  setIntensity(value) { this.intensity = clamp(value, 0, 1); }
  setReducedMotion(value) { this.reducedMotion = !!value; }
  setInteractive(value) {
    if (this.spec) this.spec = { ...this.spec, interactive: !!value };
    this._interactiveOverride = !!value;
  }

  setBrush(pixels) {
    this.pointer.brush = clamp(pixels, 2, 96);
  }

  setBrushPreview(value) {
    this.showBrushPreview = !!value;
  }

  clearScene() {
    this.sceneCtx.save();
    this.sceneCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.sceneCtx.clearRect(0, 0, this.scene.width, this.scene.height);
    this.sceneCtx.restore();
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.restore();
  }

  resetView() {
    this.view = { zoom: 1, panX: 0, panY: 0 };
    this.camera = { yaw: 0.55, pitch: 0.3, scale: 1 };
    if (this.mode === "mandelbrot" && this.initialFractalView) {
      this.fractalView = { ...this.initialFractalView };
      if (this.mandelbrot) this.mandelbrot.setView(this.fractalView);
      if (this.onViewChange) this.onViewChange(this.fractalView);
    }
    this.gridDirty = true;
  }

  zoomBy(factor, screenX = null, screenY = null) {
    if (this.mode === "mandelbrot") {
      this.zoomFractal(factor, screenX ?? this.cssW / 2, screenY ?? this.cssH / 2);
      return;
    }
    if (this.mode === "trail") {
      this.camera.scale = clamp(this.camera.scale * factor, 0.35, 6);
      return;
    }
    const mx = screenX ?? this.cssW / 2;
    const my = screenY ?? this.cssH / 2;
    const before = this.contentRect();
    const anchorX = (mx - before.x) / Math.max(1, before.w);
    const anchorY = (my - before.y) / Math.max(1, before.h);
    const next = clamp(this.view.zoom * factor, 0.35, 80);
    if (next === this.view.zoom) return;
    this.view.zoom = next;
    const after = this.contentRect();
    this.view.panX += mx - (after.x + anchorX * after.w);
    this.view.panY += my - (after.y + anchorY * after.h);
    this.gridDirty = true;
  }

  zoomFractal(factor, screenX, screenY) {
    if (!this.fractalView) return;
    const view = { ...this.fractalView };
    const fx = screenX / this.cssW;
    const fy = screenY / this.cssH;
    const spanY = view.span * (this.cssH / this.cssW);
    const nextSpan = clamp(view.span / factor, 2e-6, 6);
    if (nextSpan === view.span) return;
    const scale = nextSpan / view.span;
    view.centerX += (fx - 0.5) * view.span * (1 - scale);
    view.centerY -= (fy - 0.5) * spanY * (1 - scale);
    view.span = nextSpan;
    view.centerX = clamp(view.centerX, -2.6, 1.6);
    view.centerY = clamp(view.centerY, -1.8, 1.8);
    if (nextSpan < 0.2) {
      view.maxIter = Math.min(4000, Math.max(view.maxIter, Math.round(300 + 120 * Math.log10(3 / nextSpan))));
    }
    this.fractalView = view;
    if (this.mandelbrot) this.mandelbrot.setView(view);
    this.gridDirty = true;
    if (this.onViewChange) this.onViewChange(view);
  }

  panBy(dx, dy) {
    if (this.mode === "mandelbrot") {
      if (!this.fractalView) return;
      const view = { ...this.fractalView };
      const spanY = view.span * (this.cssH / this.cssW);
      view.centerX -= (dx / this.cssW) * view.span;
      view.centerY += (dy / this.cssH) * spanY;
      this.fractalView = view;
      if (this.mandelbrot) this.mandelbrot.setView(view);
      if (this.onViewChange) this.onViewChange(view);
      return;
    }
    if (this.mode === "trail") {
      this.camera.yaw += dx * 0.012;
      this.camera.pitch = clamp(this.camera.pitch + dy * 0.01, -1.15, 1.15);
      this.gridDirty = true;
      return;
    }
    this.view.panX += dx;
    this.view.panY += dy;
  }

  applyView(view) {
    if (this.mode !== "mandelbrot") return;
    this.fractalView = { ...view };
    if (this.mandelbrot) this.mandelbrot.setView(this.fractalView);
  }

  /* -------------------------------------------------------------- transforms */
  worldRect() {
    const pad = 16;
    const w = (this.cssW - pad * 2) * this.view.zoom;
    const h = (this.cssH - pad * 2) * this.view.zoom;
    return {
      x: (this.cssW - w) / 2 + this.view.panX,
      y: (this.cssH - h) / 2 + this.view.panY,
      w,
      h,
    };
  }

  gridRect() {
    if (!this.gridW || !this.gridH) return { x: 0, y: 0, w: this.cssW, h: this.cssH, cell: 1 };
    const pad = 18;
    const base = Math.min((this.cssW - pad * 2) / this.gridW, (this.cssH - pad * 2) / this.gridH);
    const scale = base * this.view.zoom;
    const w = this.gridW * scale;
    const h = this.gridH * scale;
    return {
      x: (this.cssW - w) / 2 + this.view.panX,
      y: (this.cssH - h) / 2 + this.view.panY,
      w,
      h,
      cell: scale,
    };
  }

  screenToWorld(x, y) {
    const rect = this.worldRect();
    return { x: (x - rect.x) / Math.max(1, rect.w), y: (y - rect.y) / Math.max(1, rect.h) };
  }

  contentRect() {
    if (this.mode === "boids" || this.mode === "trail") return this.worldRect();
    if (this.mode === "rows" || this.mode === "mandelbrot") {
      return { x: 0, y: 0, w: this.cssW, h: this.cssH };
    }
    return this.gridRect();
  }

  screenToBoard(x, y) {
    const rect = this.contentRect();
    return {
      x: (x - rect.x) / Math.max(1, rect.w),
      y: (y - rect.y) / Math.max(1, rect.h),
      inside: x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h,
    };
  }

  boardToScreen(x, y) {
    const rect = this.gridRect();
    return { x: rect.x + x * rect.w, y: rect.y + y * rect.h };
  }

  /* ------------------------------------------------------------------- data */
  pushFrame(frame) {
    this.generation = frame.generation;
    if (!this.spec) return;
    if (frame.kind === 1 && this.mode === "bits") {
      if (!this.grid || this.grid.length !== this.spec.width * this.spec.height) return;
      unpackBits(frame.payload, this.spec.width, this.spec.height, this.grid);
      this.gridDirty = true;
    } else if (frame.kind === 2 && this.mode === "u8") {
      if (frame.payload.length !== this.spec.width * this.spec.height) return;
      this.grid = frame.payload;
      this.gridDirty = true;
    } else if (frame.kind === 3 && this.mode === "boids") {
      this.points = unpackPoints(frame.payload);
      this.pointCount = Math.floor(this.points.length / 4);
    } else if (frame.kind === 4 && this.mode === "trail") {
      this.appendTrail(frame.payload, frame.replace);
    } else if (frame.kind === 5 && this.mode === "rows") {
      this.appendRows(frame.payload);
    }
  }

  appendTrail(payload, replace) {
    const incoming = unpackTrail(payload);
    if (replace) this.trailCount = 0;
    const available = Math.floor(incoming.length / 3);
    const capacity = Math.floor(this.trail.length / 3);
    if (available >= capacity) {
      this.trail.set(incoming.subarray((available - capacity) * 3), 0);
      this.trailCount = capacity;
      return;
    }
    if (this.trailCount + available > capacity) {
      const overflow = this.trailCount + available - capacity;
      this.trail.copyWithin(0, overflow * 3, this.trailCount * 3);
      this.trailCount -= overflow;
    }
    this.trail.set(incoming, this.trailCount * 3);
    this.trailCount += available;
  }

  appendRows(payload) {
    if (!this.historyCtx) return;
    const stride = Math.ceil(this.historyWidth / 8);
    const count = Math.floor(payload.length / stride);
    if (!count) return;
    const rowImage = this.historyCtx.createImageData(this.historyWidth, 1);
    const pixels = new Uint32Array(rowImage.data.buffer);
    const liveColor = this.lut ? this.lut[1] : 0xffffffff;
    for (let r = 0; r < count; r += 1) {
      for (let x = 0; x < this.historyWidth; x += 1) {
        const bit = (payload[r * stride + (x >> 3)] >> (7 - (x & 7))) & 1;
        pixels[x] = bit ? liveColor : 0;
      }
      if (this.historyY >= MAX_HISTORY_ROWS) {
        this.shiftHistory();
      }
      this.historyCtx.putImageData(rowImage, 0, this.historyY);
      this.historyY += 1;
    }
    this.gridDirty = true;
  }

  shiftHistory() {
    const half = Math.floor(MAX_HISTORY_ROWS / 2);
    const temp = document.createElement("canvas");
    temp.width = this.historyWidth;
    temp.height = half;
    temp.getContext("2d").drawImage(
      this.historyCanvas, 0, half, this.historyWidth, half, 0, 0, this.historyWidth, half,
    );
    this.historyCtx.clearRect(0, 0, this.historyWidth, MAX_HISTORY_ROWS);
    this.historyCtx.drawImage(temp, 0, 0);
    this.historyY = half;
  }

  /* ----------------------------------------------------------------- render */
  render(now) {
    if (!this.spec) {
      this.ctx.clearRect(0, 0, this.cssW, this.cssH);
      return;
    }
    const sctx = this.sceneCtx;
    const persistent = this.mode === "boids" || this.mode === "trail";
    if (persistent) {
      sctx.save();
      sctx.globalCompositeOperation = "destination-out";
      const fade = this.trails <= 0.01 ? 1 : 0.015 + (1 - this.trails) ** 2 * 0.42;
      sctx.fillStyle = `rgba(0,0,0,${fade})`;
      sctx.fillRect(0, 0, this.cssW, this.cssH);
      sctx.restore();
    } else {
      sctx.clearRect(0, 0, this.cssW, this.cssH);
    }

    if (this.mode === "bits" || this.mode === "u8") {
      this.paintField();
      this.drawField(sctx);
    } else if (this.mode === "rows") {
      this.drawRows(sctx);
    } else if (this.mode === "boids") {
      this.drawBoids(sctx);
    } else if (this.mode === "trail") {
      this.drawTrail(sctx, now);
    } else if (this.mode === "mandelbrot") {
      this.drawFractal(sctx);
    }

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.cssW, this.cssH);
    ctx.drawImage(this.scene, 0, 0, this.cssW, this.cssH);
    this.bloomPass(ctx);
    this.drawGridOverlay(ctx);
    this.drawBrush(ctx);

    this.frames += 1;
    if (now - this.lastFpsAt > 700) {
      this.fps = (this.frames * 1000) / (now - this.lastFpsAt);
      this.frames = 0;
      this.lastFpsAt = now;
    }
  }

  paintField() {
    if (!this.gridDirty || !this.grid || !this.pixels) return;
    const lut = this.lut || buildLut(this.palette);
    const pixels = this.pixels;
    const grid = this.grid;
    for (let i = 0; i < grid.length; i += 1) pixels[i] = lut[grid[i]];
    this.fieldCtx.putImageData(this.imageData, 0, 0);
    this.gridDirty = false;
  }

  drawField(ctx) {
    const rect = this.gridRect();
    ctx.save();
    ctx.imageSmoothingEnabled = !!this.spec.smooth;
    ctx.beginPath();
    ctx.rect(0, 0, this.cssW, this.cssH);
    ctx.clip();
    ctx.drawImage(this.field, rect.x, rect.y, rect.w, rect.h);
    ctx.restore();
  }

  drawRows(ctx) {
    if (!this.spec || !this.historyCanvas) return;
    const w = this.historyWidth;
    const pad = 18;
    const base = (this.cssW - pad * 2) / w;
    const scale = base * this.view.zoom;
    const dw = w * scale;
    const rowsVisible = Math.max(1, Math.floor((this.cssH - pad * 2) / Math.max(1, scale)));
    const dh = rowsVisible * scale;
    const x = (this.cssW - dw) / 2 + this.view.panX;
    const y = this.cssH - dh - pad + this.view.panY;
    const srcRows = Math.min(this.historyY, rowsVisible);
    if (srcRows <= 0) return;
    const srcY = Math.max(0, this.historyY - rowsVisible);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      this.historyCanvas,
      0, srcY, w, srcRows,
      x, y + (rowsVisible - srcRows) * scale, dw, srcRows * scale,
    );
    ctx.restore();
  }

  drawBoids(ctx) {
    if (!this.points || !this.spec) return;
    const rect = this.worldRect();
    const points = this.points;
    const count = this.pointCount;
    const maxSpeed = this.spec.max_speed || 0.004;
    const cinematic = this.quality === "cinematic";
    const performance = this.quality === "performance";
    const colors = this.speedColors;

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < count; i += 1) {
      const base = i * 4;
      const px = points[base];
      const py = points[base + 1];
      const vx = points[base + 2];
      const vy = points[base + 3];
      if (vx === -1) {
        const cx = rect.x + px * rect.w;
        const cy = rect.y + py * rect.h;
        const r = Math.max(3, vy * Math.min(rect.w, rect.h));
        ctx.globalCompositeOperation = "source-over";
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(163,178,204,.24)";
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.fillStyle = "rgba(80,231,255,.035)";
        ctx.fill();
        ctx.globalCompositeOperation = "lighter";
        continue;
      }
      if (vx === -2) {
        const cx = rect.x + px * rect.w;
        const cy = rect.y + py * rect.h;
        ctx.globalCompositeOperation = "source-over";
        ctx.beginPath();
        ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(241,107,219,.9)";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cx, cy, 11, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(241,107,219,.35)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.globalCompositeOperation = "lighter";
        continue;
      }
      const speed = Math.hypot(vx, vy);
      const bucket = clamp(Math.round((speed / maxSpeed) * 31), 0, 31);
      const cx = rect.x + px * rect.w;
      const cy = rect.y + py * rect.h;
      ctx.fillStyle = colors[bucket] || colors[20];
      if (performance) {
        ctx.fillRect(cx - 1.1, cy - 1.1, 2.2, 2.2);
        continue;
      }
      ctx.beginPath();
      ctx.arc(cx, cy, cinematic ? 2.1 : 1.8, 0, Math.PI * 2);
      ctx.fill();
      if (cinematic) {
        ctx.beginPath();
        ctx.arc(cx, cy, 4.8, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(80,231,255,.05)";
        ctx.fill();
        const vscale = 34;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + vx * vscale, cy + vy * vscale);
        ctx.strokeStyle = "rgba(200,245,255,.16)";
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  projectLorenz(x, y, z) {
    const extent = (this.spec && this.spec.extent) || 40;
    const cosY = Math.cos(this.camera.yaw);
    const sinY = Math.sin(this.camera.yaw);
    const cosP = Math.cos(this.camera.pitch);
    const sinP = Math.sin(this.camera.pitch);
    const zc = z - 25;
    const x1 = x * cosY - y * sinY;
    const y1 = x * sinY + y * cosY;
    const y2 = y1 * cosP - zc * sinP;
    const z2 = y1 * sinP + zc * cosP;
    const scale = (Math.min(this.cssW, this.cssH) * 0.46 * this.camera.scale) / Math.max(10, extent);
    const persp = 1 / (1 + z2 * 0.006);
    return {
      x: this.cssW / 2 + x1 * scale * persp,
      y: this.cssH / 2 - y2 * scale * persp,
      depth: z2,
    };
  }

  drawTrail(ctx, now) {
    if (!this.trailCount) return;
    if (!this.reducedMotion && !this.pointer.panning) {
      this.camera.yaw += 0.0016;
    }
    const count = this.trailCount;
    const step = this.quality === "performance" ? 3 : 1;
    const batches = 44;
    const per = Math.ceil(count / batches);
    const trail = this.trail;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let b = 0; b < batches; b += 1) {
      const start = b * per;
      if (start >= count - 1) break;
      const end = Math.min(count, start + per + 1);
      const mid = Math.floor((start + end) / 2);
      const age = mid / count;
      const z = trail[mid * 3 + 2];
      const t = clamp(z / 50, 0, 1);
      const col = this.trailColors[clamp(Math.round(t * 47), 0, 47)] || [200, 240, 255];
      const alpha = 0.08 + 0.55 * Math.pow(age, 1.6);
      ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${alpha * Math.min(1, 0.6 + this.trails * 0.7)})`;
      ctx.lineWidth = (this.quality === "cinematic" ? 1.5 : 1.05) + age * 0.7;
      ctx.beginPath();
      let started = false;
      for (let i = start; i < end; i += step) {
        const p = this.projectLorenz(trail[i * 3], trail[i * 3 + 1], trail[i * 3 + 2]);
        if (!started) {
          ctx.moveTo(p.x, p.y);
          started = true;
        } else {
          ctx.lineTo(p.x, p.y);
        }
      }
      ctx.stroke();
    }
    const head = this.projectLorenz(trail[(count - 1) * 3], trail[(count - 1) * 3 + 1], trail[(count - 1) * 3 + 2]);
    const glow = ctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, 16);
    glow.addColorStop(0, "rgba(255,220,170,.9)");
    glow.addColorStop(1, "rgba(255,140,60,0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(head.x, head.y, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    void now;
  }

  drawFractal(ctx) {
    if (!this.mandelbrot || !this.mandelbrot.canvas) return;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.mandelbrot.canvas, 0, 0, this.cssW, this.cssH);
    ctx.restore();
  }

  bloomPass(ctx) {
    const intensity = this.intensity * this.glow;
    if (this.quality === "performance" || intensity <= 0.02) return;
    const bctx = this.bloomCtx;
    const bw = this.bloom.width;
    const bh = this.bloom.height;
    bctx.clearRect(0, 0, bw, bh);
    const blur = this.quality === "cinematic" ? 9 : 6;
    try {
      bctx.filter = `blur(${blur}px)`;
    } catch {
      /* filter unsupported: the upscale itself softens the light */
    }
    bctx.drawImage(this.scene, 0, 0, bw, bh);
    bctx.filter = "none";
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.55 * intensity;
    ctx.drawImage(this.bloom, 0, 0, this.cssW, this.cssH);
    if (this.quality === "cinematic") {
      bctx.clearRect(0, 0, bw, bh);
      bctx.filter = "blur(20px)";
      bctx.drawImage(this.scene, 0, 0, bw, bh);
      bctx.filter = "none";
      ctx.globalAlpha = 0.32 * intensity;
      ctx.drawImage(this.bloom, 0, 0, this.cssW, this.cssH);
    }
    ctx.restore();
  }

  drawGridOverlay(ctx) {
    if (!this.showGrid) return;
    if (this.mode !== "bits" && this.mode !== "u8") return;
    const rect = this.gridRect();
    if (rect.cell < 7) return;
    ctx.save();
    ctx.strokeStyle = "rgba(200,220,255,.055)";
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    for (let x = 0; x <= this.gridW; x += 1) {
      const px = rect.x + x * rect.cell;
      ctx.moveTo(px, rect.y);
      ctx.lineTo(px, rect.y + rect.h);
    }
    for (let y = 0; y <= this.gridH; y += 1) {
      const py = rect.y + y * rect.cell;
      ctx.moveTo(rect.x, py);
      ctx.lineTo(rect.x + rect.w, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  drawBrush(ctx) {
    if (!this.showBrushPreview) return;
    if (!this.spec || !this.spec.interactive || !this.pointer.inside) return;
    if (this.mode !== "bits" && this.mode !== "u8") return;
    const board = this.screenToBoard(this.pointer.x, this.pointer.y);
    if (!board.inside) return;
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent-rgb").trim() || "80, 231, 255";
    const color = this.pointer.value === 0 ? "241, 107, 219" : accent;
    const rect = this.gridRect();
    const cell = Math.max(0.5, rect.w / Math.max(1, this.gridW));
    const brush = Math.max(0, Math.round(this.pointer.brush / cell / 2));
    const gx = Math.floor(board.x * this.gridW);
    const gy = Math.floor(board.y * this.gridH);
    ctx.save();
    if (this.spec.smooth) {
      const px = board.x * rect.w + rect.x;
      const py = board.y * rect.h + rect.y;
      const radius = this.pointer.brush;
      const gradient = ctx.createRadialGradient(px, py, 0, px, py, radius);
      gradient.addColorStop(0, `rgba(${color},.16)`);
      gradient.addColorStop(0.6, `rgba(${color},.06)`);
      gradient.addColorStop(1, `rgba(${color},0)`);
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = `rgba(${color},.5)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      const x0 = rect.x + (gx - brush) * cell;
      const y0 = rect.y + (gy - brush) * cell;
      const size = (brush * 2 + 1) * cell;
      ctx.fillStyle = `rgba(${color},.14)`;
      ctx.fillRect(x0, y0, size, size);
      ctx.strokeStyle = `rgba(${color},.55)`;
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 + 0.5, y0 + 0.5, Math.max(1, size - 1), Math.max(1, size - 1));
    }
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(this.pointer.x, this.pointer.y, 1.2, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,.92)";
    ctx.fill();
    ctx.restore();
  }

  /* --------------------------------------------------------------- pointer */
  _localPoint(event) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  _bindPointer() {
    this._handlers = {
      pointerdown: (event) => {
        if (!this.spec) return;
        const point = this._localPoint(event);
        this.pointer.x = point.x;
        this.pointer.y = point.y;
        this.pointer.inside = true;
        this.pointer.value = event.altKey || event.buttons === 2 ? 0 : 1;
        this._updateCursorInfo(point, event);
        this.canvas.setPointerCapture?.(event.pointerId);
        const board = this.screenToBoard(point.x, point.y);
        if (this.mode === "mandelbrot" || event.button === 1 || event.button === 2 || event.shiftKey) {
          this.pointer.panning = true;
          this.pointer.lastX = point.x;
          this.pointer.lastY = point.y;
          event.preventDefault();
          return;
        }
        if (this.spec.interactive && board.inside) {
          this.pointer.painting = true;
          this.pointer.down = true;
          this.paintAt(point, event);
        } else {
          this.pointer.panning = true;
          this.pointer.lastX = point.x;
          this.pointer.lastY = point.y;
        }
      },
      pointermove: (event) => {
        const point = this._localPoint(event);
        this.pointer.x = point.x;
        this.pointer.y = point.y;
        this.pointer.inside = true;
        this.pointer.value = event.altKey || (event.buttons & 2) ? 0 : 1;
        this._updateCursorInfo(point, event);
        if (this.pointer.panning) {
          if (this.pointer.lastX !== undefined) {
            this.panBy(point.x - this.pointer.lastX, point.y - this.pointer.lastY);
          }
          this.pointer.lastX = point.x;
          this.pointer.lastY = point.y;
        } else if (this.pointer.painting) {
          const board = this.screenToBoard(point.x, point.y);
          if (board.inside) this.paintAt(point, event);
        }
      },
      pointerup: (event) => {
        this.pointer.painting = false;
        this.pointer.panning = false;
        this.pointer.down = false;
        try {
          this.canvas.releasePointerCapture?.(event.pointerId);
        } catch {
          /* ignore */
        }
      },
      pointerleave: () => {
        this.pointer.inside = false;
        this.canvas.dataset.cursorInfo = "";
      },
      pointerenter: () => {
        this.pointer.inside = true;
      },
      wheel: (event) => {
        if (!this.spec) return;
        event.preventDefault();
        const factor = Math.exp(-event.deltaY * 0.0012);
        const point = this._localPoint(event);
        this.zoomBy(factor, point.x, point.y);
      },
      dblclick: () => {
        if (this.mode === "trail" || this.mode === "mandelbrot") this.resetView();
      },
      contextmenu: (event) => {
        if (this.spec?.interactive) event.preventDefault();
      },
    };
    Object.entries(this._handlers).forEach(([name, handler]) => {
      this.canvas.addEventListener(name, handler, { passive: name !== "wheel" });
    });
  }

  _unbindPointer() {
    if (!this._handlers) return;
    Object.entries(this._handlers).forEach(([name, handler]) => {
      this.canvas.removeEventListener(name, handler);
    });
    this._handlers = null;
  }

  paintAt(point, event) {
    const board = this.screenToBoard(point.x, point.y);
    if (!board.inside) return;
    const rect = this.gridRect();
    const cell = Math.max(1, rect.w / Math.max(1, this.gridW));
    const brush = Math.max(0, Math.round(this.pointer.brush / cell / 2));
    const value = event.altKey || event.buttons === 2 ? 0 : 1;
    this.pointer.brushCells = brush;
    this.pointer.value = value;
    if (this.onPaint) this.onPaint(board.x, board.y, brush, value);
  }

  /* ------------------------------------------------------------- cursor info */
  _updateCursorAttrs() {
    if (!this.canvas) return;
    let state = "inspect";
    if (this.mode === "mandelbrot") state = "zoom";
    else if (this.mode === "trail") state = "rotate";
    else if ((this.mode === "bits" || this.mode === "u8") && this.spec?.interactive) {
      state = this.spec?.smooth ? "brush" : "paint";
    }
    this.canvas.dataset.cursor = state;
    this.canvas.dataset.cursorCrosshair = state === "zoom" ? "1" : "0";
    this.canvas.dataset.cursorInfo = "";
  }

  _updateCursorInfo(point, event) {
    if (!this.spec || !this.canvas) return;
    const board = this.screenToBoard(point.x, point.y);
    if (!board.inside) {
      this.canvas.dataset.cursorInfo = "";
      return;
    }

    if (this.mode === "mandelbrot" && this.fractalView) {
      const view = this.fractalView;
      const spanY = view.span * (this.cssH / this.cssW);
      const cx = view.centerX + (point.x / this.cssW - 0.5) * view.span;
      const cy = view.centerY - (point.y / this.cssH - 0.5) * spanY;
      this.canvas.dataset.cursor = "zoom";
      this.canvas.dataset.cursorInfo = `${cx.toFixed(6)} ${cy >= 0 ? "+" : "-"} ${Math.abs(cy).toFixed(6)}i`;
      return;
    }

    if ((this.mode === "bits" || this.mode === "u8") && this.spec.interactive) {
      const gx = Math.min(this.gridW - 1, Math.max(0, Math.floor(board.x * this.gridW)));
      const gy = Math.min(this.gridH - 1, Math.max(0, Math.floor(board.y * this.gridH)));
      const cell = Math.max(0.5, this.gridRect().w / Math.max(1, this.gridW));
      const brush = Math.max(0, Math.round(this.pointer.brush / cell / 2));
      const erase = this.pointer.value === 0;
      if (this.spec.smooth) {
        this.canvas.dataset.cursor = "brush";
        this.canvas.dataset.cursorInfo = `inject · ${Math.round(this.pointer.brush)}px · ${gx},${gy}`;
      } else {
        this.canvas.dataset.cursor = erase ? "erase" : "paint";
        this.canvas.dataset.cursorInfo = `${erase ? "erase" : "draw"} · ${brush * 2 + 1}×${brush * 2 + 1} · ${gx},${gy}`;
      }
      return;
    }

    if (this.mode === "rows") {
      const gx = Math.min(this.historyWidth - 1, Math.max(0, Math.floor(board.x * this.historyWidth)));
      this.canvas.dataset.cursor = "inspect";
      this.canvas.dataset.cursorInfo = `cell ${gx} · row ${this.generation}`;
      return;
    }

    if (this.mode === "boids" && this.points) {
      const rect = this.worldRect();
      const count = this.pointCount;
      let best = -1;
      let bestDist = 18 * 18;
      for (let i = 0; i < count; i += 1) {
        const sx = rect.x + this.points[i * 4] * rect.w;
        const sy = rect.y + this.points[i * 4 + 1] * rect.h;
        const dx = sx - point.x;
        const dy = sy - point.y;
        const dist = dx * dx + dy * dy;
        if (dist < bestDist) {
          bestDist = dist;
          best = i;
        }
      }
      this.canvas.dataset.cursor = "inspect";
      if (best < 0) {
        this.canvas.dataset.cursorInfo = "inspect agents";
        return;
      }
      const px = this.points[best * 4];
      const py = this.points[best * 4 + 1];
      const vx = this.points[best * 4 + 2];
      const vy = this.points[best * 4 + 3];
      const kind = vx === -2 ? "predator" : vx === -1 ? "obstacle" : "agent";
      const perception = this.spec.perception || 0.08;
      let neighbours = 0;
      if (vx > -0.5) {
        for (let i = 0; i < count; i += 1) {
          if (i === best || this.points[i * 4 + 2] <= -0.5) continue;
          const dx = this.points[i * 4] - px;
          const dy = this.points[i * 4 + 1] - py;
          if (dx * dx + dy * dy < perception * perception) neighbours += 1;
        }
      }
      this.canvas.dataset.cursorInfo = `${kind} · ${px.toFixed(3)}, ${py.toFixed(3)} · v ${Math.hypot(vx, vy).toFixed(4)} · ${neighbours} near`;
      return;
    }

    if (this.mode === "trail" && this.trailCount > 0) {
      let nearest = null;
      let bestDist = 18 * 18;
      const start = Math.max(0, this.trailCount - 2400);
      for (let i = start; i < this.trailCount; i += 4) {
        const p = this.projectLorenz(this.trail[i * 3], this.trail[i * 3 + 1], this.trail[i * 3 + 2]);
        const dx = p.x - point.x;
        const dy = p.y - point.y;
        const dist = dx * dx + dy * dy;
        if (dist < bestDist) {
          bestDist = dist;
          nearest = i;
        }
      }
      this.canvas.dataset.cursor = "rotate";
      this.canvas.dataset.cursorInfo = nearest === null
        ? "drag to rotate"
        : `x ${this.trail[nearest * 3].toFixed(2)} · y ${this.trail[nearest * 3 + 1].toFixed(2)} · z ${this.trail[nearest * 3 + 2].toFixed(2)}`;
      return;
    }

    this.canvas.dataset.cursorInfo = "";
  }

  /* ------------------------------------------------------------------ misc */
  get zoomLabel() {
    if (this.mode === "mandelbrot" && this.fractalView) {
      return `${(3 / this.fractalView.span).toFixed(this.fractalView.span < 0.1 ? 0 : 1)}×`;
    }
    if (this.mode === "trail") return `${this.camera.scale.toFixed(1)}×`;
    return `${this.view.zoom.toFixed(1)}×`;
  }

  snapshot(width = 720) {
    const ratio = (this.cssH || 1) / (this.cssW || 1);
    const w = Math.round(width);
    const h = Math.max(180, Math.round(w * ratio));
    const out = document.createElement("canvas");
    out.width = w;
    out.height = h;
    const ctx = out.getContext("2d");
    ctx.fillStyle = "#06080d";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(this.canvas, 0, 0, w, h);
    return out.toDataURL("image/png");
  }
}
