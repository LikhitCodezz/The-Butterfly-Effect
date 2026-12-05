/** Shared view helpers: routes, cards, previews, metric formatting. */

import { icon } from "../icons.js";
import { hydratePreviews, registerPreview } from "../preview.js";
import { escapeHtml, formatNumber } from "../ui.js";

export const ACCENT_RGB = {
  cyan: "80, 231, 255",
  violet: "168, 139, 255",
  magenta: "241, 107, 219",
  amber: "255, 190, 105",
  mint: "116, 240, 189",
  spectral: "168, 139, 255",
  ocean: "67, 184, 217",
};

export function accentRgb(accent) {
  return ACCENT_RGB[accent] || ACCENT_RGB.cyan;
}

export function parseRoute(hash = location.hash) {
  const raw = (hash || "#/discover").replace(/^#/, "");
  const [path, search] = raw.split("?");
  const parts = path.split("/").filter(Boolean);
  return {
    parts,
    name: parts[0] || "discover",
    query: new URLSearchParams(search || ""),
  };
}

const PENDING_KEY = "butterfly-engine:pending";

export function setPending(payload) {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(payload));
  } catch {
    /* session storage can be unavailable; the route still works */
  }
}

export function takePending() {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function previewCanvas(preview, { w = 480, h = 300, palette = "", className = "", alt = "" } = {}) {
  if (!preview || preview.kind === "none" || !preview.kind) {
    return `<div class="skeleton" style="width:100%;height:100%;min-height:120px"></div>`;
  }
  if (preview.kind === "png") {
    return `<img src="${preview.data}" alt="${escapeHtml(alt)}" loading="lazy">`;
  }
  const key = registerPreview(preview);
  const usedPalette = palette || preview.palette || "aurora";
  return `<canvas data-preview="${key}" data-palette="${escapeHtml(usedPalette)}" data-w="${w}" data-h="${h}" class="${className}" aria-label="${escapeHtml(alt)}"></canvas>`;
}

export function hydrate(root = document) {
  hydratePreviews(root);
}

export function experimentCard(exp, index) {
  const number = String(index + 1).padStart(2, "0");
  return `
    <a class="exp-card" href="#/lab/${exp.id}" style="--card-accent: ${accentRgb(exp.accent)}">
      <div class="exp-preview">
        <span class="exp-badge"><i></i>${escapeHtml(exp.category)}</span>
        ${previewCanvas(exp.preview, { palette: exp.palette, alt: `${exp.name} simulation preview` })}
      </div>
      <div class="exp-body">
        <div class="exp-name">
          <h3>${escapeHtml(exp.name)}</h3>
          <span class="chip">${escapeHtml(exp.complexity)}</span>
        </div>
        <p>${escapeHtml(exp.tagline)}</p>
        <div class="exp-foot">
          <span>${number} · ${escapeHtml(exp.media)}</span>
          <span class="exp-explore">Explore ${icon("arrow", 13)}</span>
        </div>
      </div>
    </a>`;
}

export function emptyState(title, body, actionHtml = "") {
  return `<div class="empty-state">${icon("layers", 28)}<h3>${escapeHtml(title)}</h3><p>${body}</p>${actionHtml}</div>`;
}

/* --------------------------------------------------------------- metrics */

const METRIC_META = {
  generation: { label: "Generation", format: (v) => formatNumber(v) },
  population: { label: "Population", format: (v) => formatNumber(v), hint: "Counted from the live state, not estimated." },
  density: { label: "Density", format: (v) => `${(v * 100).toFixed(1)}%` },
  activity: { label: "Activity", format: (v) => `${(v * 100).toFixed(1)}%`, hint: "Fraction of cells or agents that changed in the last step." },
  entropy: { label: "Entropy", format: (v) => v.toFixed(3), hint: "Normalised Shannon entropy of the state distribution." },
  complexity: { label: "Complexity", format: (v) => v.toFixed(3) },
  components: { label: "Components", format: (v) => formatNumber(v), hint: "Connected groups of live cells (8-connected)." },
  largest: { label: "Largest island", format: (v) => formatNumber(v) },
  refractory: { label: "Refractory", format: (v) => formatNumber(v) },
  explored: { label: "Explored", format: (v) => formatNumber(v), hint: "Distinct world cells visited by an ant." },
  steps: { label: "Ant steps", format: (v) => formatNumber(v) },
  polarization: { label: "Polarisation", format: (v) => `${Math.round(v * 100)}%`, hint: "1 means every agent faces the same direction." },
  spread: { label: "Spread", format: (v) => v.toFixed(3) },
  radius: { label: "Radius", format: (v) => (v < 10 ? v.toFixed(2) : v.toFixed(1)) },
  avg_speed: { label: "Average speed", format: (v) => v.toFixed(4) },
  speed: { label: "Speed", format: (v) => v.toFixed(2) },
  sensitivity: { label: "Sensitivity", format: (v) => v.toFixed(3), hint: "Finite-time Lyapunov estimate: a positive value means nearby trajectories separate." },
  t: { label: "Time", format: (v) => v.toFixed(2) },
  iterations: { label: "Iterations", format: (v) => formatNumber(v) },
  interior: { label: "Interior", format: (v) => `${(v * 100).toFixed(1)}%` },
  boundary: { label: "Boundary", format: (v) => `${(v * 100).toFixed(1)}%` },
  detail: { label: "Detail", format: (v) => v.toFixed(3) },
  period: { label: "Period", format: (v) => (v ? String(v) : "none") },
  changed: { label: "Changed", format: (v) => formatNumber(v) },
  coverage: { label: "Coverage", format: (v) => `${(v * 100).toFixed(1)}%` },
  centroid: { label: "Centroid", format: (v) => (Array.isArray(v) ? v.map((n) => n.toFixed(2)).join(", ") : "—") },
};

export const OBSERVATORY_METRICS = {
  life: ["population", "density", "activity", "entropy", "components", "largest"],
  brians_brain: ["population", "density", "activity", "entropy", "components", "refractory"],
  langtons_ant: ["steps", "population", "density", "explored", "activity", "components"],
  eca: ["population", "density", "activity", "entropy", "complexity"],
  reaction_diffusion: ["density", "activity", "entropy", "components", "complexity"],
  boids: ["population", "polarization", "avg_speed", "spread", "radius", "entropy"],
  lorenz: ["speed", "radius", "sensitivity", "activity", "entropy"],
  mandelbrot: ["interior", "boundary", "density", "entropy", "detail", "iterations"],
};

export const EXPERIMENT_CHARTS = {
  life: [
    ["population", "Population", "#50E7FF"],
    ["activity", "Activity", "#A88BFF"],
    ["entropy", "Entropy", "#74F0BD"],
  ],
  brians_brain: [
    ["population", "Firing cells", "#50E7FF"],
    ["activity", "Activity", "#A88BFF"],
    ["entropy", "Entropy", "#74F0BD"],
  ],
  langtons_ant: [
    ["explored", "Explored cells", "#50E7FF"],
    ["density", "Trail density", "#A88BFF"],
    ["activity", "Activity", "#74F0BD"],
  ],
  eca: [
    ["entropy", "Entropy", "#50E7FF"],
    ["complexity", "Complexity", "#A88BFF"],
    ["population", "Live cells per row", "#74F0BD"],
  ],
  reaction_diffusion: [
    ["density", "Pattern coverage", "#50E7FF"],
    ["entropy", "Entropy", "#A88BFF"],
    ["activity", "Activity", "#74F0BD"],
  ],
  boids: [
    ["polarization", "Polarisation", "#50E7FF"],
    ["radius", "Flock radius", "#A88BFF"],
    ["avg_speed", "Average speed", "#74F0BD"],
  ],
  lorenz: [
    ["sensitivity", "Sensitivity estimate", "#FFBE69"],
    ["speed", "Orbital speed", "#50E7FF"],
    ["radius", "Orbit radius", "#A88BFF"],
  ],
  mandelbrot: [],
};

export function metricTiles(metrics, keys, { large = false } = {}) {
  const source = keys || Object.keys(metrics || {});
  const tiles = [];
  source.forEach((key) => {
    const value = metrics?.[key];
    if (typeof value !== "number" || !Number.isFinite(value)) return;
    const meta = METRIC_META[key] || { label: key.replace(/_/g, " "), format: (v) => formatNumber(v, 2) };
    const title = meta.hint ? ` data-tip="${escapeHtml(meta.hint)}"` : "";
    tiles.push(`<div class="metric"${title}>
      <div class="k">${escapeHtml(meta.label)}</div>
      <div class="v">${meta.format(value)}</div>
    </div>`);
  });
  if (!tiles.length) return `<p class="tiny muted">No measurements are available for this view yet.</p>`;
  return `<div class="metric-grid${large ? " metric-grid-lg" : ""}">${tiles.join("")}</div>`;
}

export function chartHeadHtml(id, label, color) {
  return `<div class="chart-wrap">
    <div class="chart-head">
      <span class="k">${escapeHtml(label)}</span>
      <span class="chart-actions">
        <span class="v" data-chart-value="${id}" style="color:${color}">—</span>
        <button class="icon-only" data-chart-csv="${id}" data-tip="Download this series as CSV" aria-label="Download ${escapeHtml(label)} CSV">${icon("download", 13)}</button>
        <button class="icon-only" data-chart-png="${id}" data-tip="Save this chart as PNG" aria-label="Save ${escapeHtml(label)} chart">${icon("camera", 13)}</button>
      </span>
    </div>
    <canvas class="chart-canvas" data-chart="${id}"></canvas>
  </div>`;
}

export const BUTTERFLY_NOTES = {
  life: "Both boards use the same rules and the same seed. The copy on the right differs by a single cell. Life is discrete, so some perturbations are swallowed by stable ash while others seed a travelling glider. Watch the difference map before assuming chaos.",
  brians_brain: "Brian's Brain is excitable: a cell fires, rests, then becomes ready again. A single firing cell can send a wave through the whole field, but the wave can also annihilate itself at the boundary.",
  langtons_ant: "The ant's direction is stored exactly, so an epsilon smaller than one cell changes nothing. Set the difference to one ant or one cell and watch how the highway is delayed or redirected.",
  eca: "Both rows start identically except for one bit in the right-hand copy. Rule 30 amplifies that bit into a different-looking cone; rule 90 often copies it as a clean interference pattern.",
  reaction_diffusion: "The perturbation is added to chemical B as a tiny concentration at the centre. Smooth fields heal small differences for a while, then can switch to a different spot pattern at a bifurcation.",
  boids: "Each agent on the right starts with a velocity nudged by epsilon. Flocking is often robust: the flock re-forms even after a visible split. Compare polarisation rather than exact positions.",
  lorenz: "The right trajectory starts one millionth away in x. The systems stay glued together for a few seconds, then separate exponentially. That separation is the definition of sensitive dependence.",
};

export const MEDIA_LABEL = {
  grid: "Lattice",
  agents: "Agent system",
  curve: "Continuous orbit",
  gpu: "GPU image",
};
