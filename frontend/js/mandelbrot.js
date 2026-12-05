/**
 * Mandelbrot / Julia renderer.
 *
 * Primary path: WebGL fragment shader (interactive, GPU accelerated).
 * Fallback: a Web Worker that computes bands with pure JavaScript.
 * Both use the exact same equations and the same palette.
 */

import { buildLut } from "./palettes.js";

const VERTEX = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAGMENT = `
precision highp float;
varying vec2 vUv;
uniform vec2 uCenter;
uniform vec2 uSpan;
uniform int uMode;
uniform vec2 uJulia;
uniform int uMaxIter;
uniform sampler2D uPalette;
uniform float uExposure;

void main() {
  vec2 p = uCenter + (vUv - 0.5) * uSpan;
  vec2 c = (uMode == 0) ? p : uJulia;
  vec2 z = (uMode == 0) ? vec2(0.0) : p;
  float n = 0.0;
  float escaped = 0.0;
  for (int i = 0; i < 4096; i++) {
    if (i >= uMaxIter) break;
    z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
    float m = dot(z, z);
    if (m > 256.0) {
      n = float(i) + 1.0 - log2(log(sqrt(m)) / log(2.0));
      escaped = 1.0;
      break;
    }
  }
  if (escaped < 0.5) {
    gl_FragColor = vec4(0.018, 0.026, 0.045, 1.0);
    return;
  }
  float t = clamp(log(1.0 + max(n, 0.0)) / log(1.0 + float(uMaxIter)), 0.0, 1.0);
  vec4 col = texture2D(uPalette, vec2(t, 0.5));
  gl_FragColor = vec4(col.rgb * (0.58 + 0.62 * sqrt(t)) * uExposure, 1.0);
}`;

function paletteBytes(name) {
  const lut = buildLut(name, 256);
  const bytes = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i += 1) {
    const value = lut[i];
    bytes[i * 4 + 0] = value & 255;
    bytes[i * 4 + 1] = (value >> 8) & 255;
    bytes[i * 4 + 2] = (value >> 16) & 255;
    bytes[i * 4 + 3] = (value >> 24) & 255;
  }
  return bytes;
}

export class MandelbrotRenderer {
  constructor(width, height, { palette = "spectral", onUpdate = null } = {}) {
    this.width = Math.max(2, Math.round(width));
    this.height = Math.max(2, Math.round(height));
    this.palette = palette;
    this.onUpdate = onUpdate;
    this.view = null;
    this.backend = "webgl";
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    this.dirty = true;
    this._raf = null;
    this._worker = null;
    this._job = 0;
    this._initWebGL();
    if (!this.gl) this._initWorker();
  }

  get available() {
    return this.backend === "webgl" ? !!this.gl : !!this._worker;
  }

  _initWebGL() {
    const options = { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true };
    let gl = null;
    try {
      gl = this.canvas.getContext("webgl", options) || this.canvas.getContext("experimental-webgl", options);
    } catch {
      gl = null;
    }
    if (!gl) return;
    const compile = (type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    };
    const vs = compile(gl.VERTEX_SHADER, VERTEX);
    const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
    if (!vs || !fs) return;
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      return;
    }
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    this.gl = gl;
    this.program = program;
    this.uniforms = {
      center: gl.getUniformLocation(program, "uCenter"),
      span: gl.getUniformLocation(program, "uSpan"),
      mode: gl.getUniformLocation(program, "uMode"),
      julia: gl.getUniformLocation(program, "uJulia"),
      maxIter: gl.getUniformLocation(program, "uMaxIter"),
      palette: gl.getUniformLocation(program, "uPalette"),
      exposure: gl.getUniformLocation(program, "uExposure"),
    };
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.texture = texture;
    this._uploadPalette();
  }

  _uploadPalette() {
    const gl = this.gl;
    if (!gl) return;
    const bytes = paletteBytes(this.palette);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
  }

  _initWorker() {
    this.backend = "worker";
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    this.ctx2d = this.canvas.getContext("2d");
    this.ctx2d.fillStyle = "#05070b";
    this.ctx2d.fillRect(0, 0, this.width, this.height);
    try {
      this._worker = new Worker("/workers/mandelbrot.worker.js");
      this._worker.onmessage = (event) => this._onWorkerMessage(event.data);
      this._worker.onerror = () => {
        this._worker = null;
      };
    } catch {
      this._worker = null;
    }
  }

  _onWorkerMessage(message) {
    if (!message || message.jobId !== this._job) return;
    if (message.type === "rows") {
      const rows = message.height;
      const width = message.width;
      const data = new Uint8ClampedArray(message.buffer);
      const image = new ImageData(data, width, rows);
      this.ctx2d.putImageData(image, 0, message.y);
      this.dirty = true;
      if (this.onUpdate) this.onUpdate(false);
    }
    if (message.type === "done") {
      this.dirty = true;
      if (this.onUpdate) this.onUpdate(true);
    }
  }

  setPalette(name) {
    this.palette = name;
    if (this.gl) {
      this._uploadPalette();
      this.render();
    } else if (this.view) {
      this.render();
    }
  }

  setView(view) {
    this.view = view;
    this.render();
  }

  resize(width, height) {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    if (this.ctx2d) {
      this.ctx2d.fillStyle = "#05070b";
      this.ctx2d.fillRect(0, 0, w, h);
    }
    this.render();
  }

  render() {
    if (!this.view) return;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = requestAnimationFrame(() => {
      this._raf = null;
      if (this.gl) this._renderGL();
      else this._renderWorker();
    });
  }

  _renderGL() {
    const gl = this.gl;
    const view = this.view;
    if (!gl || !view) return;
    const spanX = view.span;
    const spanY = view.span * (this.height / this.width);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(this.program);
    gl.uniform2f(this.uniforms.center, view.centerX, view.centerY);
    gl.uniform2f(this.uniforms.span, spanX, spanY);
    gl.uniform1i(this.uniforms.mode, view.mode === "julia" ? 1 : 0);
    gl.uniform2f(this.uniforms.julia, view.juliaX, view.juliaY);
    gl.uniform1i(this.uniforms.maxIter, Math.max(16, Math.min(4096, view.maxIter | 0)));
    gl.uniform1f(this.uniforms.exposure, 1.0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.uniform1i(this.uniforms.palette, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.dirty = true;
    if (this.onUpdate) this.onUpdate(true);
  }

  _renderWorker() {
    if (!this._worker) return;
    const view = this.view;
    this._job += 1;
    const jobId = this._job;
    this._worker.postMessage({
      jobId,
      width: this.width,
      height: this.height,
      view,
      palette: this.palette,
    });
  }

  destroy() {
    if (this._raf) cancelAnimationFrame(this._raf);
    if (this._worker) {
      this._worker.terminate();
      this._worker = null;
    }
    if (this.gl) {
      const lose = this.gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
      this.gl = null;
    }
  }
}

export function complexFromScreen(view, width, height, px, py) {
  const spanY = view.span * (height / width);
  return {
    x: view.centerX + (px / width - 0.5) * view.span,
    y: view.centerY + (0.5 - py / height) * spanY,
  };
}
