/**
 * Binary frame protocol shared with the Python engine.
 *
 * Header (16 bytes, little endian):
 *   uint8  kind      1 bits, 2 u8 grid, 3 boids, 4 trail, 5 packed rows
 *   uint8  flags     bit0 = replace history (Lorenz), bit1 = right-hand side
 *   uint16 reserved
 *   uint32 generation
 *   uint32 payloadBytes
 *   uint32 reserved
 */

export const FRAME_BITS = 1;
export const FRAME_U8 = 2;
export const FRAME_BOIDS = 3;
export const FRAME_TRAIL = 4;
export const FRAME_ROWS = 5;

export const HEADER_BYTES = 16;

export function parseFrame(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < HEADER_BYTES) {
    throw new Error("Frame too short");
  }
  const view = new DataView(buffer);
  const kind = view.getUint8(0);
  const flags = view.getUint8(1);
  const generation = view.getUint32(4, true);
  const length = view.getUint32(8, true);
  if (HEADER_BYTES + length > buffer.byteLength) {
    throw new Error("Frame length mismatch");
  }
  return {
    kind,
    flags,
    generation,
    payload: new Uint8Array(buffer, HEADER_BYTES, length),
    side: (flags >> 1) & 1,
    replace: (flags & 1) === 1,
  };
}

export function unpackBits(payload, width, height, out = new Uint8Array(width * height)) {
  const stride = Math.ceil(width / 8);
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    const base = y * width;
    for (let x = 0; x < width; x += 1) {
      out[base + x] = (payload[row + (x >> 3)] >> (7 - (x & 7))) & 1;
    }
  }
  return out;
}

/** Decode a packed 1-bit grid into a Uint8Array of 0/255 for previews. */
export function unpackBits255(payload, width, height) {
  const bits = unpackBits(payload, width, height);
  for (let i = 0; i < bits.length; i += 1) bits[i] = bits[i] ? 255 : 0;
  return bits;
}

export function unpackRows(payload, width) {
  const stride = Math.ceil(width / 8);
  const rows = Math.floor(payload.length / stride);
  const out = [];
  for (let r = 0; r < rows; r += 1) {
    const row = new Uint8Array(width);
    const base = r * stride;
    for (let x = 0; x < width; x += 1) {
      row[x] = (payload[base + (x >> 3)] >> (7 - (x & 7))) & 1;
    }
    out.push(row);
  }
  return out;
}

/** Boids: (n,4) float32 x, y, vx, vy; obstacles use vx=-1, predator vx=-2. */
export function unpackPoints(payload) {
  if (payload.byteLength % 16 !== 0) {
    const usable = payload.byteLength - (payload.byteLength % 16);
    return new Float32Array(payload.slice(0, usable).buffer);
  }
  if (payload.byteOffset % 4 === 0) {
    return new Float32Array(payload.buffer, payload.byteOffset, payload.byteLength / 4);
  }
  return new Float32Array(payload.slice().buffer);
}

/** Trail points: (m,3) float32. */
export function unpackTrail(payload) {
  if (payload.byteLength % 12 !== 0) {
    const usable = payload.byteLength - (payload.byteLength % 12);
    return new Float32Array(payload.slice(0, usable).buffer);
  }
  if (payload.byteOffset % 4 === 0) {
    return new Float32Array(payload.buffer, payload.byteOffset, payload.byteLength / 4);
  }
  return new Float32Array(payload.slice().buffer);
}
