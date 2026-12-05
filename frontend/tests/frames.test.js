import test from "node:test";
import assert from "node:assert/strict";

import {
  HEADER_BYTES,
  parseFrame,
  unpackBits,
  unpackBits255,
  unpackPoints,
  unpackRows,
  unpackTrail,
} from "../js/frames.js";

function makeFrame({ kind = 1, flags = 0, generation = 7, payload = new Uint8Array([1, 2, 3]) }) {
  const buffer = new ArrayBuffer(HEADER_BYTES + payload.length);
  const view = new DataView(buffer);
  view.setUint8(0, kind);
  view.setUint8(1, flags);
  view.setUint16(2, 0, true);
  view.setUint32(4, generation, true);
  view.setUint32(8, payload.length, true);
  view.setUint32(12, 0, true);
  new Uint8Array(buffer, HEADER_BYTES).set(payload);
  return buffer;
}

test("parseFrame reads the little-endian header", () => {
  const buffer = makeFrame({ kind: 5, flags: 2, generation: 123456, payload: new Uint8Array([9, 8, 7, 6]) });
  const frame = parseFrame(buffer);
  assert.equal(frame.kind, 5);
  assert.equal(frame.flags, 2);
  assert.equal(frame.generation, 123456);
  assert.equal(frame.payload.length, 4);
  assert.deepEqual(Array.from(frame.payload), [9, 8, 7, 6]);
  assert.equal(frame.side, 1);
  assert.equal(frame.replace, false);
});

test("flags decode side B and history replacement independently", () => {
  assert.equal(parseFrame(makeFrame({ flags: 0 })).side, 0);
  assert.equal(parseFrame(makeFrame({ flags: 1 })).replace, true);
  assert.equal(parseFrame(makeFrame({ flags: 3 })).side, 1);
  assert.equal(parseFrame(makeFrame({ flags: 3 })).replace, true);
});

test("parseFrame rejects truncated and inconsistent buffers", () => {
  assert.throws(() => parseFrame(new ArrayBuffer(4)), /too short/i);
  const buffer = makeFrame({ payload: new Uint8Array([1, 2, 3, 4]) });
  const view = new DataView(buffer);
  view.setUint32(8, 400, true);
  assert.throws(() => parseFrame(buffer), /length mismatch/i);
});

test("unpackBits reads MSB-first rows with byte padding", () => {
  const width = 10;
  const height = 2;
  const payload = new Uint8Array([
    0b10100000, 0b01000000,
    0b00000000, 0b01000000,
  ]);
  const bits = unpackBits(payload, width, height);
  assert.deepEqual(Array.from(bits), [
    1, 0, 1, 0, 0, 0, 0, 0, 0, 1,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
  ]);
  const white = unpackBits255(payload, width, height);
  assert.equal(white[0], 255);
  assert.equal(white[1], 0);
});

test("unpackRows returns one array per complete row", () => {
  const payload = new Uint8Array([0b10000000, 0b10000000, 0b00000000]);
  const rows = unpackRows(payload, 8);
  assert.equal(rows.length, 3);
  assert.deepEqual(Array.from(rows[0]), [1, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(Array.from(rows[1]), [1, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(Array.from(rows[2]), [0, 0, 0, 0, 0, 0, 0, 0]);
});

test("unpackPoints and unpackTrail decode float32 payloads", () => {
  const points = new Float32Array([0.5, 0.25, 1, 0, 0.125, 0.75, -1, 0.0625]);
  const pointPayload = new Uint8Array(points.buffer.slice(0));
  const decoded = unpackPoints(pointPayload);
  assert.equal(decoded.length, 8);
  assert.ok(Math.abs(decoded[0] - 0.5) < 1e-6);
  assert.ok(Math.abs(decoded[2] - 1) < 1e-6);
  assert.ok(Math.abs(decoded[6] + 1) < 1e-6);

  const trail = new Float32Array([1, 2, 3, 4, 5, 6]);
  const trailPayload = new Uint8Array(trail.buffer.slice(0));
  const trailDecoded = unpackTrail(trailPayload);
  assert.equal(trailDecoded.length, 6);
  assert.deepEqual(Array.from(trailDecoded), [1, 2, 3, 4, 5, 6]);
});

test("non-multiple payloads are truncated instead of crashing", () => {
  const payload = new Uint8Array(new Float32Array([1, 2, 3]).buffer.slice(0)).slice(0, 10);
  const decoded = unpackPoints(payload);
  assert.equal(decoded.length, 0, "10 bytes cannot hold a 16-byte point");
});
