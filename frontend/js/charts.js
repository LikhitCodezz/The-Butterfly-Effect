/** A responsive, hardware-conscious canvas line chart with hover inspection. */

import { downloadBlob, downloadText, csvEscape } from "./ui.js";

const FONT = '10px "JetBrains Mono", monospace';
const FONT_SMALL = '9px "JetBrains Mono", monospace';

export class Chart {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: true });
    this.label = options.label || "";
    this.unit = options.unit || "";
    this.color = options.color || "#50E7FF";
    this.data = [];
    this.labels = [];
    this.paused = false;
    this.hover = null;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this._raf = null;
    this._timer = null;
    this._observer = new ResizeObserver(() => this.resize());
    this._observer.observe(canvas);
    this._onMove = (event) => {
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left) / Math.max(1, rect.width);
      const pad = 0.04;
      const usable = 1 - pad * 2;
      const idx = Math.round(((x - pad) / usable) * (this.data.length - 1));
      this.hover = idx >= 0 && idx < this.data.length ? idx : null;
      this.schedule();
    };
    this._onLeave = () => {
      this.hover = null;
      this.schedule();
    };
    canvas.addEventListener("mousemove", this._onMove);
    canvas.addEventListener("mouseleave", this._onLeave);
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(80, Math.round(rect.width * this.dpr));
    const height = Math.max(40, Math.round(rect.height * this.dpr));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.schedule();
  }

  setData(values, labels = []) {
    this.data = Array.isArray(values) ? values.filter((v) => typeof v === "number" && Number.isFinite(v)) : [];
    this.labels = labels;
    if (this.hover !== null && this.hover >= this.data.length) this.hover = null;
    this.schedule();
  }

  setPaused(paused) {
    this.paused = paused;
    this.schedule();
  }

  schedule() {
    if (this._raf || this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      if (document.hidden) {
        // Background tabs suspend requestAnimationFrame; still reflect new data.
        this.draw();
        return;
      }
      this._raf = requestAnimationFrame(() => {
        this._raf = null;
        this.draw();
      });
    }, 0);
  }

  draw() {
    const ctx = this.ctx;
    const { width, height } = this.canvas;
    ctx.clearRect(0, 0, width, height);
    if (!this.data.length) {
      ctx.fillStyle = "rgba(101,113,135,.75)";
      ctx.font = FONT_SMALL;
      ctx.textAlign = "center";
      ctx.fillText("collecting data…", width / 2, height / 2 + 3);
      return;
    }
    const dpr = this.dpr;
    const padL = 30 * dpr;
    const padR = 5 * dpr;
    const padT = 14 * dpr;
    const padB = 15 * dpr;
    const w = width - padL - padR;
    const h = height - padT - padB;

    let min = Math.min(...this.data);
    let max = Math.max(...this.data);
    if (!Number.isFinite(min) || !Number.isFinite(max)) return;
    if (max - min < 1e-9) {
      const bump = Math.max(1, Math.abs(max) * 0.2);
      min -= bump;
      max += bump;
    }
    const pad = (max - min) * 0.12;
    min -= pad;
    max += pad;
    const range = max - min;

    ctx.strokeStyle = "rgba(163,178,204,.09)";
    ctx.lineWidth = 1;
    ctx.font = FONT_SMALL;
    ctx.fillStyle = "rgba(101,113,135,.9)";
    ctx.textAlign = "left";
    for (let i = 0; i < 3; i += 1) {
      const y = padT + (h * i) / 2;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + w, y);
      ctx.stroke();
      const value = max - (range * i) / 2;
      ctx.fillText(formatAxis(value), padL, Math.min(height - 2, y + (i === 0 ? 9 * dpr : -3 * dpr)));
    }

    const xAt = (index) => padL + (this.data.length === 1 ? w / 2 : (index / (this.data.length - 1)) * w);
    const yAt = (value) => padT + h - ((value - min) / range) * h;

    const gradient = ctx.createLinearGradient(0, padT, 0, padT + h);
    gradient.addColorStop(0, hexToRgba(this.color, 0.24 * (this.color === "#50E7FF" ? 1 : 0.9)));
    gradient.addColorStop(1, hexToRgba(this.color, 0));
    ctx.beginPath();
    ctx.moveTo(xAt(0), yAt(this.data[0]));
    for (let i = 1; i < this.data.length; i += 1) ctx.lineTo(xAt(i), yAt(this.data[i]));
    ctx.lineTo(xAt(this.data.length - 1), padT + h);
    ctx.lineTo(xAt(0), padT + h);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(xAt(0), yAt(this.data[0]));
    for (let i = 1; i < this.data.length; i += 1) ctx.lineTo(xAt(i), yAt(this.data[i]));
    ctx.strokeStyle = this.color;
    ctx.lineWidth = 1.6 * dpr;
    ctx.lineJoin = "round";
    ctx.stroke();

    const last = this.data.length - 1;
    ctx.beginPath();
    ctx.arc(xAt(last), yAt(this.data[last]), 2.2 * dpr, 0, Math.PI * 2);
    ctx.fillStyle = this.color;
    ctx.fill();

    if (this.hover !== null && this.hover < this.data.length) {
      const x = xAt(this.hover);
      const y = yAt(this.data[this.hover]);
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + h);
      ctx.strokeStyle = "rgba(255,255,255,.16)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 3 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      const text = `${formatAxis(this.data[this.hover])}${this.unit ? ` ${this.unit}` : ""}`;
      ctx.font = FONT;
      const textWidth = ctx.measureText(text).width + 8 * dpr;
      let bx = x + 7 * dpr;
      if (bx + textWidth > width) bx = x - textWidth - 7 * dpr;
      const by = Math.max(2, y - 9 * dpr);
      ctx.fillStyle = "rgba(8,12,20,.92)";
      ctx.strokeStyle = "rgba(255,255,255,.12)";
      ctx.beginPath();
      ctx.roundRect(bx, by, textWidth, 15 * dpr, 4 * dpr);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#eaf6ff";
      ctx.fillText(text, bx + 4 * dpr, by + 11 * dpr);
    }
  }

  exportCSV(name = "chart") {
    const rows = [["index", "generation", this.label || "value"]];
    this.data.forEach((value, index) => {
      rows.push([index, this.labels[index] ?? "", value]);
    });
    downloadText(`${name}.csv`, rows.map((row) => row.map(csvEscape).join(",")).join("\n"), "text/csv");
  }

  exportPNG(name = "chart") {
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = this.canvas.width;
    exportCanvas.height = this.canvas.height;
    const ctx = exportCanvas.getContext("2d");
    ctx.fillStyle = "#07090d";
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
    ctx.drawImage(this.canvas, 0, 0);
    exportCanvas.toBlob((blob) => {
      if (blob) downloadBlob(`${name}.png`, blob);
    }, "image/png");
  }

  destroy() {
    this._observer.disconnect();
    this.canvas.removeEventListener("mousemove", this._onMove);
    this.canvas.removeEventListener("mouseleave", this._onLeave);
    if (this._raf) cancelAnimationFrame(this._raf);
    if (this._timer) clearTimeout(this._timer);
  }
}

function formatAxis(value) {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 10000) return `${(value / 1000).toFixed(0)}k`;
  if (abs >= 100) return value.toFixed(0);
  if (abs >= 1) return value.toFixed(1);
  if (abs >= 0.01) return value.toFixed(3);
  if (abs === 0) return "0";
  return value.toExponential(1);
}

function hexToRgba(hex, alpha) {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}
