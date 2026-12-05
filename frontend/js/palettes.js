/**
 * Colour palettes.
 *
 * Each palette is a sequence of stops in perceptual order, sampled into a
 * 256-entry lookup table. The same palettes colour the live simulation, the
 * previews, the archive and the exportable charts, so a saved image always
 * matches what was on screen.
 */

export const PALETTES = {
  aurora: {
    label: "Aurora",
    stops: [
      [0.0, [3, 7, 14]],
      [0.18, [7, 32, 54]],
      [0.4, [14, 92, 112]],
      [0.62, [40, 190, 202]],
      [0.8, [80, 231, 255]],
      [0.92, [116, 240, 189]],
      [1.0, [236, 255, 251]],
    ],
  },
  bioluminescence: {
    label: "Biolum.",
    stops: [
      [0.0, [1, 5, 9]],
      [0.2, [3, 30, 48]],
      [0.42, [7, 84, 102]],
      [0.64, [12, 170, 168]],
      [0.82, [80, 231, 255]],
      [0.93, [160, 255, 236]],
      [1.0, [240, 255, 252]],
    ],
  },
  plasma: {
    label: "Plasma",
    stops: [
      [0.0, [8, 3, 16]],
      [0.22, [34, 10, 62]],
      [0.44, [86, 24, 132]],
      [0.64, [168, 44, 178]],
      [0.82, [241, 107, 219]],
      [0.94, [255, 189, 245]],
      [1.0, [255, 244, 253]],
    ],
  },
  ember: {
    label: "Ember",
    stops: [
      [0.0, [7, 4, 3]],
      [0.2, [32, 12, 6]],
      [0.42, [92, 31, 10]],
      [0.63, [184, 71, 18]],
      [0.8, [255, 138, 61]],
      [0.92, [255, 190, 105]],
      [1.0, [255, 245, 214]],
    ],
  },
  deep_ocean: {
    label: "Deep sea",
    stops: [
      [0.0, [2, 6, 14]],
      [0.2, [5, 22, 44]],
      [0.42, [8, 58, 92]],
      [0.64, [20, 122, 158]],
      [0.82, [67, 184, 217]],
      [0.94, [160, 235, 250]],
      [1.0, [240, 253, 255]],
    ],
  },
  ultraviolet: {
    label: "Ultraviol.",
    stops: [
      [0.0, [5, 3, 12]],
      [0.2, [16, 8, 40]],
      [0.42, [46, 22, 96]],
      [0.64, [96, 58, 180]],
      [0.82, [168, 139, 255]],
      [0.94, [220, 205, 255]],
      [1.0, [250, 247, 255]],
    ],
  },
  monochrome: {
    label: "Mono",
    stops: [
      [0.0, [3, 4, 6]],
      [0.25, [26, 31, 40]],
      [0.5, [86, 96, 112]],
      [0.72, [168, 179, 196]],
      [0.88, [222, 230, 242]],
      [1.0, [255, 255, 255]],
    ],
  },
  spectral: {
    label: "Spectral",
    stops: [
      [0.0, [4, 8, 18]],
      [0.16, [32, 34, 96]],
      [0.34, [50, 120, 220]],
      [0.5, [80, 231, 255]],
      [0.64, [116, 240, 189]],
      [0.78, [255, 190, 105]],
      [0.9, [241, 107, 219]],
      [1.0, [255, 248, 252]],
    ],
  },
};

export const PALETTE_NAMES = Object.keys(PALETTES);

const LUT_CACHE = new Map();

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function samplePalette(name, t) {
  const palette = PALETTES[name] || PALETTES.aurora;
  const x = clamp01(t);
  const stops = palette.stops;
  for (let i = 1; i < stops.length; i += 1) {
    if (x <= stops[i][0]) {
      const [p0, c0] = stops[i - 1];
      const [p1, c1] = stops[i];
      const f = p1 === p0 ? 0 : (x - p0) / (p1 - p0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ];
    }
  }
  return stops[stops.length - 1][1].slice();
}

export function paletteCss(name, t) {
  const [r, g, b] = samplePalette(name, t);
  return `rgb(${r},${g},${b})`;
}

/** Uint32 ARGB values for fast ImageData writes (little-endian RGBA). */
export function buildLut(name, size = 256) {
  const key = `${name}:${size}`;
  if (LUT_CACHE.has(key)) return LUT_CACHE.get(key);
  const lut = new Uint32Array(size);
  for (let i = 0; i < size; i += 1) {
    const t = size === 1 ? 1 : i / (size - 1);
    const [r, g, b] = samplePalette(name, t);
    lut[i] = (255 << 24) | (b << 16) | (g << 8) | r;
  }
  LUT_CACHE.set(key, lut);
  return lut;
}

export function rgbaToUint32(r, g, b, a = 255) {
  return ((a & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255);
}

/** Discrete state colours for automatic cellular automata. */
export function stateLut(name, states = 2) {
  const lut = new Uint32Array(256);
  const table = [];
  if (states <= 2) {
    table[0] = [0, 0, 0, 0];
    const [r, g, b] = samplePalette(name, 0.78);
    table[1] = [r, g, b, 255];
  } else if (states === 3) {
    table[0] = [0, 0, 0, 0];
    const hot = samplePalette(name, 0.95);
    const mid = samplePalette(name, 0.42);
    table[1] = [hot[0], hot[1], hot[2], 255];
    table[2] = [mid[0], mid[1], mid[2], 170];
  } else {
    table[0] = [0, 0, 0, 0];
    const trail = samplePalette(name, 0.28);
    const ant = samplePalette(name, 0.98);
    const second = samplePalette(name, 0.7);
    table[1] = [trail[0], trail[1], trail[2], 235];
    table[2] = [ant[0], ant[1], ant[2], 255];
    table[3] = [second[0], second[1], second[2], 255];
  }
  for (let i = 0; i < 256; i += 1) {
    const c = table[i] || [0, 0, 0, 0];
    lut[i] = rgbaToUint32(c[0], c[1], c[2], c[3]);
  }
  return lut;
}

/** Continuous field LUT with a soft alpha ramp so dark areas stay atmospheric. */
export function fieldLut(name) {
  const key = `${name}:field`;
  if (LUT_CACHE.has(key)) return LUT_CACHE.get(key);
  const lut = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    const t = i / 255;
    const [r, g, b] = samplePalette(name, t);
    const a = Math.round(70 + 185 * Math.pow(t, 0.6));
    lut[i] = rgbaToUint32(r, g, b, a);
  }
  LUT_CACHE.set(key, lut);
  return lut;
}

export function cssGradient(name, angle = 90) {
  const palette = PALETTES[name] || PALETTES.aurora;
  const stops = palette.stops.map(([p, c]) => `rgb(${c[0]},${c[1]},${c[2]}) ${Math.round(p * 100)}%`);
  return `linear-gradient(${angle}deg, ${stops.join(", ")})`;
}

export function accentHex(accent) {
  return {
    cyan: "#50E7FF",
    violet: "#A88BFF",
    magenta: "#F16BDB",
    amber: "#FFBE69",
    mint: "#74F0BD",
    spectral: "#A88BFF",
    ocean: "#43B8D9",
  }[accent] || "#50E7FF";
}

export function accentRgb(accent) {
  const hex = accentHex(accent).replace("#", "");
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
  ];
}
