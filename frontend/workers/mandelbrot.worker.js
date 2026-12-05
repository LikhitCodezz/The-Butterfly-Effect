/* Progressive escape-time renderer used when WebGL is unavailable. */

let currentJob = 0;
let lut = null;

function buildPalette(name) {
  const stops = {
    aurora: [[3, 7, 14], [7, 32, 54], [14, 92, 112], [40, 190, 202], [80, 231, 255], [236, 255, 251]],
    bioluminescence: [[1, 5, 9], [3, 30, 48], [7, 84, 102], [12, 170, 168], [80, 231, 255], [240, 255, 252]],
    plasma: [[8, 3, 16], [34, 10, 62], [86, 24, 132], [168, 44, 178], [241, 107, 219], [255, 244, 253]],
    ember: [[7, 4, 3], [32, 12, 6], [92, 31, 10], [184, 71, 18], [255, 138, 61], [255, 245, 214]],
    deep_ocean: [[2, 6, 14], [5, 22, 44], [8, 58, 92], [20, 122, 158], [67, 184, 217], [240, 253, 255]],
    ultraviolet: [[5, 3, 12], [16, 8, 40], [46, 22, 96], [96, 58, 180], [168, 139, 255], [250, 247, 255]],
    monochrome: [[3, 4, 6], [26, 31, 40], [86, 96, 112], [168, 179, 196], [255, 255, 255], [255, 255, 255]],
    spectral: [[4, 8, 18], [32, 34, 96], [50, 120, 220], [80, 231, 255], [116, 240, 189], [241, 107, 219]],
  }[name] || null;
  const table = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i += 1) {
    let r;
    let g;
    let b;
    if (!stops) {
      r = g = b = i;
    } else {
      const pos = i / 255;
      const scaled = pos * (stops.length - 1);
      const idx = Math.min(stops.length - 2, Math.floor(scaled));
      const f = scaled - idx;
      const a = stops[idx];
      const c = stops[idx + 1];
      r = a[0] + (c[0] - a[0]) * f;
      g = a[1] + (c[1] - a[1]) * f;
      b = a[2] + (c[2] - a[2]) * f;
    }
    table[i * 4] = r;
    table[i * 4 + 1] = g;
    table[i * 4 + 2] = b;
    table[i * 4 + 3] = 255;
  }
  return table;
}

function render(job) {
  const { width, height, view } = job;
  lut = buildPalette(job.palette);
  const spanY = view.span * (height / width);
  const maxIter = Math.max(16, Math.min(4000, view.maxIter | 0));
  const julia = view.mode === "julia";
  const BAND = 8;
  const invW = 1 / width;
  const invH = 1 / height;
  const logMax = Math.log(1 + maxIter);

  for (let y0 = 0; y0 < height; y0 += BAND) {
    if (job.jobId !== currentJob) return;
    const rows = Math.min(BAND, height - y0);
    const buffer = new ArrayBuffer(rows * width * 4);
    const data = new Uint8ClampedArray(buffer);
    for (let ry = 0; ry < rows; ry += 1) {
      const py = y0 + ry;
      const ci = view.centerY + (0.5 - (py + 0.5) * invH) * spanY;
      for (let x = 0; x < width; x += 1) {
        const cr = view.centerX + ((x + 0.5) * invW - 0.5) * view.span;
        let zr = julia ? cr : 0;
        let zi = julia ? ci : 0;
        const ar = julia ? view.juliaX : cr;
        const ai = julia ? view.juliaY : ci;
        let n = maxIter;
        let escaped = false;
        for (let i = 0; i < maxIter; i += 1) {
          const zr2 = zr * zr;
          const zi2 = zi * zi;
          if (zr2 + zi2 > 256) {
            n = i + 1 - Math.log2(Math.log(Math.sqrt(zr2 + zi2)) / Math.LN2);
            escaped = true;
            break;
          }
          zi = 2 * zr * zi + ai;
          zr = zr2 - zi2 + ar;
        }
        const offset = (ry * width + x) * 4;
        if (!escaped) {
          data[offset] = 5;
          data[offset + 1] = 7;
          data[offset + 2] = 11;
          data[offset + 3] = 255;
          continue;
        }
        const t = Math.max(0, Math.min(1, Math.log(1 + Math.max(n, 0)) / logMax));
        const idx = Math.min(255, Math.round(t * 255)) * 4;
        const exposure = 0.58 + 0.62 * Math.sqrt(t);
        data[offset] = lut[idx] * exposure;
        data[offset + 1] = lut[idx + 1] * exposure;
        data[offset + 2] = lut[idx + 2] * exposure;
        data[offset + 3] = 255;
      }
    }
    self.postMessage({ type: "rows", jobId: job.jobId, y: y0, width, height: rows, buffer }, [buffer]);
  }
  if (job.jobId === currentJob) self.postMessage({ type: "done", jobId: job.jobId });
}

self.onmessage = (event) => {
  const job = event.data;
  if (!job || typeof job.jobId !== "number") return;
  currentJob = Math.max(currentJob, job.jobId);
  render(job);
};
