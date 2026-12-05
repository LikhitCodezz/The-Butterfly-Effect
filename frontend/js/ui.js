/** Small UI toolkit: formatting, dialogs, toasts, markdown and tooltips. */

import { icon } from "./icons.js";

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function debounce(fn, wait = 200) {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

export function throttle(fn, wait = 100) {
  let last = 0;
  let timer = null;
  return (...args) => {
    const now = performance.now();
    const remaining = wait - (now - last);
    if (remaining <= 0) {
      clearTimeout(timer);
      timer = null;
      last = now;
      fn(...args);
    } else if (!timer) {
      timer = setTimeout(() => {
        last = performance.now();
        timer = null;
        fn(...args);
      }, remaining);
    }
  };
}

export function formatNumber(value, digits = 0) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  const n = Number(value);
  if (Math.abs(n) >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (Math.abs(n) >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (Math.abs(n) >= 1e4) return `${(n / 1e3).toFixed(1)}k`;
  return n.toLocaleString(undefined, { maximumFractionDigits: digits });
}

export function formatValue(value, digits = 2) {
  if (value === null || value === undefined) return "—";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "—";
    if (Math.abs(value) >= 1000) return formatNumber(value, 0);
    if (Math.abs(value) > 0 && Math.abs(value) < 0.001) return value.toExponential(1);
    return value.toFixed(digits).replace(/\.?0+$/, "") || "0";
  }
  return String(value);
}

export function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
}

export function formatTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} kB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/* ------------------------------------------------------------------ toasts */
export function toast(message, kind = "success", timeout = 4200) {
  const root = $("#toast-root");
  if (!root) return;
  const node = document.createElement("div");
  node.className = `toast ${kind === "error" ? "error" : ""}`;
  node.innerHTML = `${icon(kind === "error" ? "warning" : "check", 15)}<span>${escapeHtml(message)}</span>`;
  root.appendChild(node);
  setTimeout(() => {
    node.style.opacity = "0";
    node.style.transition = "opacity .3s ease, transform .3s ease";
    node.style.transform = "translateY(6px)";
    setTimeout(() => node.remove(), 320);
  }, timeout);
}

/* ----------------------------------------------------------------- dialogs */
export function openOverlay(innerHtml, { className = "", onMount, dismissible = true } = {}) {
  const root = $("#overlay-root");
  const overlay = document.createElement("div");
  overlay.className = `overlay ${className}`;
  overlay.innerHTML = innerHtml;
  root.appendChild(overlay);
  document.body.style.overflow = "hidden";

  const close = () => {
    overlay.remove();
    if (!root.children.length) document.body.style.overflow = "";
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (event) => {
    if (event.key === "Escape" && dismissible) {
      event.stopPropagation();
      close();
    }
  };
  document.addEventListener("keydown", onKey);
  if (dismissible) {
    overlay.addEventListener("mousedown", (event) => {
      if (event.target === overlay) close();
    });
  }
  overlay.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", close));
  if (onMount) onMount(overlay, close);
  return { element: overlay, close };
}

export function confirmDialog({ title, body, confirmLabel = "Confirm", danger = false }) {
  return new Promise((resolve) => {
    const { element, close } = openOverlay(`
      <div class="modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <h3>${escapeHtml(title)}</h3>
        <p>${body}</p>
        <div class="modal-actions">
          <button class="btn btn-ghost" data-close>Cancel</button>
          <button class="btn ${danger ? "btn-danger" : "btn-primary"}" data-confirm>${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `);
    element.querySelector("[data-confirm]").addEventListener("click", () => {
      close();
      resolve(true);
    });
    element.addEventListener("click", (event) => {
      if (event.target === element) resolve(false);
    });
    element.querySelector("[data-close]").addEventListener("click", () => resolve(false));
    document.addEventListener("keydown", function onKey(e) {
      if (e.key === "Escape") {
        document.removeEventListener("keydown", onKey);
        resolve(false);
      }
    });
  });
}

export function promptDialog({ title, body = "", fields = [], confirmLabel = "Save" }) {
  return new Promise((resolve) => {
    const inputs = fields.map((field, index) => {
      if (field.type === "textarea") {
        return `<div class="field"><label for="pf-${index}">${escapeHtml(field.label)}</label>
          <textarea id="pf-${index}" rows="3" maxlength="${field.maxlength || 500}" style="font:inherit;color:var(--text);background:rgba(255,255,255,.035);border:1px solid var(--line);border-radius:10px;padding:9px 11px;resize:vertical">${escapeHtml(field.value || "")}</textarea></div>`;
      }
      return `<div class="field"><label for="pf-${index}">${escapeHtml(field.label)}</label>
        <input id="pf-${index}" type="text" maxlength="${field.maxlength || 120}" value="${escapeHtml(field.value || "")}" placeholder="${escapeHtml(field.placeholder || "")}"></div>`;
    }).join("");
    const { element, close } = openOverlay(`
      <div class="modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <h3>${escapeHtml(title)}</h3>
        ${body ? `<p>${body}</p>` : ""}
        ${inputs}
        <div class="modal-actions">
          <button class="btn btn-ghost" data-close>Cancel</button>
          <button class="btn btn-primary" data-confirm>${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `);
    const first = element.querySelector("input, textarea");
    if (first) setTimeout(() => first.focus(), 60);
    const submit = () => {
      const values = fields.map((_, index) => element.querySelector(`#pf-${index}`).value);
      close();
      resolve(values);
    };
    element.querySelector("[data-confirm]").addEventListener("click", submit);
    element.querySelectorAll("input, textarea").forEach((input) => {
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          submit();
        }
      });
    });
    element.addEventListener("click", (event) => {
      if (event.target === element) resolve(null);
    });
    element.querySelector("[data-close]").addEventListener("click", () => resolve(null));
  });
}

export function openDrawer(title, contentHtml, { onMount } = {}) {
  const root = $("#overlay-root");
  const overlay = document.createElement("div");
  overlay.className = "overlay";
  overlay.style.padding = "0";
  overlay.style.placeItems = "stretch end";
  overlay.innerHTML = `
    <div class="drawer" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <div class="drawer-head">
        <h3>${escapeHtml(title)}</h3>
        <button class="icon-only" data-close aria-label="Close">${icon("close", 17)}</button>
      </div>
      <div class="drawer-body">${contentHtml}</div>
    </div>`;
  root.appendChild(overlay);
  const close = () => {
    overlay.remove();
    document.body.style.overflow = "";
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (event) => {
    if (event.key === "Escape") close();
  };
  document.addEventListener("keydown", onKey);
  overlay.addEventListener("mousedown", (event) => {
    if (event.target === overlay) close();
  });
  overlay.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", close));
  if (onMount) onMount(overlay, close);
  return { close };
}

/* ------------------------------------------------------------------- tooltip */
let tooltipBound = false;
export function initTooltips() {
  if (tooltipBound) return;
  tooltipBound = true;
  const tip = $("#tooltip");
  if (!tip) return;
  let owner = null;
  const show = (event) => {
    const target = event.target.closest("[data-tip]");
    if (!target) return;
    owner = target;
    tip.textContent = target.getAttribute("data-tip");
    tip.hidden = false;
    const rect = target.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    let x = rect.left + rect.width / 2 - tipRect.width / 2;
    let y = rect.top - tipRect.height - 9;
    if (y < 8) y = rect.bottom + 9;
    x = clamp(x, 8, window.innerWidth - tipRect.width - 8);
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  };
  const hide = (event) => {
    if (owner && (!event || !event.target || !event.target.closest("[data-tip]"))) {
      tip.hidden = true;
      owner = null;
    }
  };
  document.addEventListener("mouseover", show);
  document.addEventListener("mouseout", hide);
  document.addEventListener("scroll", () => { tip.hidden = true; }, true);
}

/* ------------------------------------------------------------------- markdown */
const TEX_SYMBOLS = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", Delta: "Δ", epsilon: "ε", zeta: "ζ",
  eta: "η", theta: "θ", Theta: "Θ", kappa: "κ", lambda: "λ", Lambda: "Λ", mu: "μ",
  nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", Sigma: "Σ", tau: "τ", phi: "φ",
  Phi: "Φ", chi: "χ", psi: "ψ", omega: "ω", Omega: "Ω",
  partial: "∂", nabla: "∇", infty: "∞", cdot: "·", times: "×", pm: "±", approx: "≈",
  le: "≤", ge: "≥", ne: "≠", to: "→", in: "∈", sum: "Σ", lVert: "‖", rVert: "‖",
  lbrace: "{", rbrace: "}", quad: " ", qquad: "  ", log: "log", exp: "exp", max: "max",
  min: "min", mod: "mod", text: "text", mathrm: "", mathbf: "", left: "", right: "",
};

const SUPERSCRIPTS = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "+": "⁺", "-": "⁻", "=": "⁼", n: "ⁿ", i: "ⁱ" };

export function texToText(source) {
  let text = String(source);
  // fractions, innermost first
  for (let i = 0; i < 8; i += 1) {
    const next = text.replace(/\\d?frac\{([^{}]*)\}\{([^{}]*)\}/g, (_m, a, b) => `(${a}) / (${b})`);
    if (next === text) break;
    text = next;
  }
  text = text.replace(/\\text\{([^{}]*)\}/g, "$1");
  text = text.replace(/\\(?:mathrm|mathbf|mathit)\{([^{}]*)\}/g, "$1");
  text = text.replace(/\\hat\{([^{}]*)\}/g, "$1̂");
  text = text.replace(/\\[a-zA-Z]+/g, (match) => {
    const name = match.slice(1);
    return Object.prototype.hasOwnProperty.call(TEX_SYMBOLS, name) ? TEX_SYMBOLS[name] : name;
  });
  text = text.replace(/[{}]/g, "");
  text = text.replace(/\\[,;!]/g, " ");
  text = text.replace(/\^\{([^{}]+)\}/g, (_m, exp) => `^${exp}`);
  text = text.replace(/\^(\w)/g, (m, ch) => SUPERSCRIPTS[ch] || m);
  text = text.replace(/_\{([^{}]+)\}/g, (_m, sub) => `_${sub}`);
  text = text.replace(/_(\w)/g, (_m, sub) => `_${sub}`);
  text = text.replace(/\\/g, "");
  return text.replace(/\s+/g, " ").trim();
}

function inline(text) {
  let out = text;
  out = out.replace(/\$([^$]+)\$/g, (_m, expr) => `<code class="math">${texToText(expr)}</code>`);
  out = out.replace(/`([^`]+)`/g, (_m, code) => `<code>${code}</code>`);
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  return out;
}

export function renderProse(source) {
  const safe = escapeHtml(source || "");
  const blocks = safe.split(/\n{2,}/);
  return blocks.map((block) => {
    const trimmed = block.trim();
    if (!trimmed) return "";
    const lines = trimmed.split("\n").map((l) => l.trim());
    if (lines.every((line) => line.startsWith("- "))) {
      return `<ul>${lines.map((line) => `<li>${inline(line.slice(2))}</li>`).join("")}</ul>`;
    }
    if (/^\$[^$]+\$$/.test(trimmed) && lines.length === 1) {
      return `<div class="equation"><code>${texToText(trimmed.slice(1, -1))}</code></div>`;
    }
    if (trimmed.startsWith("### ")) return `<h4>${inline(trimmed.slice(4))}</h4>`;
    if (trimmed.startsWith("## ")) return `<h3>${inline(trimmed.slice(3))}</h3>`;
    return `<p>${inline(trimmed.replace(/\n/g, " "))}</p>`;
  }).join("");
}

/* -------------------------------------------------------------------- misc */
export function setAccent(accent) {
  const map = {
    cyan: [80, 231, 255], violet: [168, 139, 255], magenta: [241, 107, 219],
    amber: [255, 190, 105], mint: [116, 240, 189], spectral: [168, 139, 255],
    ocean: [67, 184, 217],
  };
  const rgb = map[accent] || map.cyan;
  document.documentElement.style.setProperty("--accent", `rgb(${rgb.join(",")})`);
  document.documentElement.style.setProperty("--accent-rgb", rgb.join(","));
  document.body.dataset.accent = accent || "cyan";
}

export function animateValue(node, to, { duration = 600, format = (v) => Math.round(v).toLocaleString() } = {}) {
  if (!node) return;
  const from = Number(node.dataset.value || 0);
  const target = Number(to) || 0;
  if (document.body.classList.contains("reduced-motion")) {
    node.textContent = format(target);
    node.dataset.value = String(target);
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const value = from + (target - from) * eased;
    node.textContent = format(value);
    if (t < 1) requestAnimationFrame(step);
    else node.dataset.value = String(target);
  };
  requestAnimationFrame(step);
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function downloadText(filename, text, type = "text/plain") {
  downloadBlob(filename, new Blob([text], { type }));
}

export function csvEscape(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function slugify(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
}

export function readStored(key, fallback) {
  try {
    const raw = localStorage.getItem(`butterfly.${key}`);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeStored(key, value) {
  try {
    localStorage.setItem(`butterfly.${key}`, JSON.stringify(value));
  } catch {
    /* storage may be disabled; the app keeps working in memory */
  }
}
