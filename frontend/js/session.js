/** WebSocket clients for a single simulation and for a two-system comparison. */

import { parseFrame } from "./frames.js";

const MAX_HISTORY = 900;

function blankHistory() {
  return { t: [], generation: [], metrics: {}, divergence: [], similarity: [] };
}

export class SimClient {
  constructor() {
    this.listeners = new Map();
    this.ws = null;
    this.ready = false;
    this.intentionalClose = false;
    this.mode = "sim";
    this.meta = null;
    this.spec = null;
    this.config = {};
    this.sessionId = null;
    this.experimentId = null;
    this.running = false;
    this.speedSpec = { default: 12, min: 1, max: 120, unit: "gen/s" };
    this.speed = 12;
    this.history = blankHistory();
    this.startedAt = 0;
    this.lastFrame = null;
    this.lastStats = null;
    this.error = null;
    this.framesReceived = 0;
  }

  on(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(handler);
    return () => this.listeners.get(event)?.delete(handler);
  }

  emit(event, payload) {
    const set = this.listeners.get(event);
    if (!set) return;
    set.forEach((handler) => {
      try {
        handler(payload);
      } catch (error) {
        console.error(`[session:${event}]`, error);
      }
    });
  }

  async connect(payload, { lab = false } = {}) {
    this.mode = lab ? "lab" : "sim";
    this.intentionalClose = false;
    this.ready = false;
    this.error = null;
    this.experimentId = payload.experiment || null;
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${protocol}//${location.host}${lab ? "/ws/lab" : "/ws/sim"}`;
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.close();
        reject(new Error("The simulation server did not respond. Is the local server running?"));
      }, 25000);

      ws.onopen = () => {
        this.startedAt = performance.now();
        ws.send(JSON.stringify({ type: "init", ...payload }));
      };
      ws.onmessage = (event) => {
        if (typeof event.data === "string") {
          let message;
          try {
            message = JSON.parse(event.data);
          } catch {
            return;
          }
          this._handleJson(message);
          if (message.type === "meta" && !settled) {
            settled = true;
            clearTimeout(timer);
            this.ready = true;
            resolve(this);
          }
          if (message.type === "error" && !settled) {
            settled = true;
            clearTimeout(timer);
            this.error = message.message;
            reject(new Error(message.message));
          }
        } else {
          let frame;
          try {
            frame = parseFrame(event.data);
          } catch {
            return;
          }
          this.framesReceived += 1;
          this.lastFrame = frame;
          this.emit("frame", frame);
        }
      };
      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error("Could not connect to the simulation stream."));
        }
      };
      ws.onclose = () => {
        this.ready = false;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(this.error || "The simulation stream closed before it started."));
        }
        if (!this.intentionalClose) this.emit("close");
      };
    });
  }

  _handleJson(message) {
    if (message.type === "meta") {
      this.meta = message;
      this.spec = message.describe || this.spec;
      this.config = message.config || this.config;
      this.sessionId = message.session_id || this.sessionId;
      this.experimentId = message.experiment || this.experimentId;
      this.running = !!message.running;
      if (message.speedSpec) {
        this.speedSpec = message.speedSpec;
        this.speed = typeof message.speed === "number" ? message.speed : this.speedSpec.default;
      } else if (typeof message.speed === "number") {
        this.speed = message.speed;
      }
      if (message.reset) this.history = blankHistory();
      this.emit("meta", message);
      return;
    }
    if (message.type === "stats") {
      this.running = !!message.running;
      if (typeof message.speed === "number") this.speed = message.speed;
      this.lastStats = message;
      this._record(message);
      this.emit("stats", message);
      return;
    }
    if (message.type === "error") {
      this.error = message.message;
      this.emit("error", message.message);
    }
  }

  _record(stats) {
    const history = this.history;
    const metrics = stats.metrics || {};
    history.t.push(performance.now() - this.startedAt);
    history.generation.push(stats.generation ?? 0);
    Object.entries(metrics).forEach(([key, value]) => {
      if (typeof value === "number" && Number.isFinite(value)) {
        if (!history.metrics[key]) history.metrics[key] = [];
        history.metrics[key].push(value);
      }
    });
    if (typeof stats.divergence === "number") history.divergence.push(stats.divergence);
    if (typeof stats.similarity === "number") history.similarity.push(stats.similarity);
    if (history.t.length > MAX_HISTORY) {
      history.t.shift();
      history.generation.shift();
      Object.keys(history.metrics).forEach((key) => history.metrics[key].shift());
      if (history.divergence.length > MAX_HISTORY) history.divergence.shift();
      if (history.similarity.length > MAX_HISTORY) history.similarity.shift();
    }
  }

  resetHistory() {
    this.history = blankHistory();
  }

  series(key) {
    return (this.history.metrics[key] || []).slice();
  }

  send(message) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
      return true;
    }
    return false;
  }

  play() { this.send({ type: "run" }); }
  pause() { this.send({ type: "pause" }); }
  toggle() { this.running ? this.pause() : this.play(); }
  step(n = 1) { this.send({ type: "step", n }); }
  reset() { this.send({ type: "reset" }); }
  randomize() { this.send({ type: "randomize" }); }
  clear() { this.send({ type: "clear" }); }
  setSpeed(value) { this.speed = value; this.send({ type: "speed", value }); }
  setConfig(patch) { this.send({ type: "config", patch }); }
  paint(x, y, brush = 2, value = null) { this.send({ type: "paint", x, y, brush, value }); }
  setEpsilon(value) { this.send({ type: "epsilon", value }); }

  close() {
    this.intentionalClose = true;
    this.ready = false;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        /* already closed */
      }
    }
    this.ws = null;
  }
}
