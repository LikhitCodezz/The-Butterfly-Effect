import test from "node:test";
import assert from "node:assert/strict";

import {
  PALETTES,
  PALETTE_NAMES,
  buildLut,
  fieldLut,
  paletteCss,
  rgbaToUint32,
  samplePalette,
  stateLut,
} from "../js/palettes.js";

test("every bundled palette is well formed and ordered", () => {
  assert.ok(PALETTE_NAMES.length >= 8, "expected at least eight palettes");
  for (const name of PALETTE_NAMES) {
    const palette = PALETTES[name];
    assert.ok(palette.label, `${name} needs a label`);
    assert.ok(palette.stops.length >= 2, `${name} needs stops`);
    assert.equal(palette.stops[0][0], 0, `${name} must begin at 0`);
    assert.equal(palette.stops[palette.stops.length - 1][0], 1, `${name} must end at 1`);
    let previous = -1;
    for (const [at, rgb] of palette.stops) {
      assert.ok(at > previous, `${name} stops must increase`);
      previous = at;
      assert.equal(rgb.length, 3);
      for (const channel of rgb) {
        assert.ok(Number.isInteger(channel) && channel >= 0 && channel <= 255);
      }
    }
  }
});

test("sampling is clamped and returns exact endpoints", () => {
  const low = samplePalette("aurora", -10);
  const high = samplePalette("aurora", 42);
  assert.deepEqual(low, PALETTES.aurora.stops[0][1]);
  assert.deepEqual(high, PALETTES.aurora.stops.at(-1)[1]);
  assert.equal(samplePalette("does-not-exist", 0.5).length, 3);
  assert.equal(paletteCss("aurora", 1).startsWith("rgb("), true);
});

test("buildLut produces opaque ARGB entries in little-endian order", () => {
  const lut = buildLut("aurora", 64);
  assert.equal(lut.length, 64);
  for (const entry of lut) assert.equal(entry >>> 24, 255);
  const sample = samplePalette("aurora", 32 / 63);
  const entry = lut[32];
  assert.equal(entry & 255, sample[0]);
  assert.equal((entry >>> 8) & 255, sample[1]);
  assert.equal((entry >>> 16) & 255, sample[2]);
});

test("field LUT ramps alpha so dark values remain atmospheric", () => {
  const lut = fieldLut("deep_ocean");
  const first = lut[0] >>> 24;
  const last = lut[255] >>> 24;
  assert.equal(lut.length, 256);
  assert.ok(first >= 60 && first < 120);
  assert.ok(last > first);
  assert.equal(lut[255] >>> 24, 255);
});

test("state LUTs map discrete automaton states to distinct colours", () => {
  const two = stateLut("aurora", 2);
  assert.equal(two[0], 0, "dead state is transparent");
  assert.notEqual(two[1], 0);
  assert.equal(two[2], 0, "unused states stay transparent");

  const three = stateLut("plasma", 3);
  assert.equal(three[0], 0);
  assert.equal(three[1] >>> 24, 255, "firing is opaque");
  assert.equal(three[2] >>> 24, 170, "refractory is translucent");
  assert.notEqual(three[1], three[2]);

  const four = stateLut("ember", 4);
  assert.equal(four[0], 0);
  assert.notEqual(four[1], four[2]);
  assert.notEqual(four[2], four[3]);
});

test("rgbaToUint32 packs bytes for ImageData", () => {
  assert.equal(rgbaToUint32(1, 2, 3, 4) >>> 0, 0x04030201);
  assert.equal(rgbaToUint32(255, 0, 0, 255) >>> 0, 0xff0000ff);
});
