import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve, widerRadius, FEW_EXACT } from "../lib/resolve.js";

const places = (n, from = 0.5) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, distanceKm: from + i }));
const cuisines = ["Uzbek", "Afghan", "Turkish"];

test("exact tier when the exact cuisine has enough places", () => {
  const r = resolve({ cuisines, radiusKm: 8, within: { Uzbek: places(5), Afghan: places(2) } });
  assert.equal(r.tier, "exact");
  assert.equal(r.primary.cuisine, "Uzbek");
  assert.equal(r.primary.places.length, 5);
  assert.equal(r.secondary, null);
  assert.equal(r.nearestKm, 0.5);
});

test("a single exact match is shown first, with the first fallback below it", () => {
  const r = resolve({ cuisines, radiusKm: 8, within: { Uzbek: places(1), Afghan: [], Turkish: places(3) } });
  assert.equal(r.tier, "exact");
  assert.equal(r.primary.cuisine, "Uzbek");
  assert.equal(r.primary.places.length, 1);
  assert.equal(r.secondary.cuisine, "Turkish"); // first fallback *with results*
});

test(`no secondary group once there are ${FEW_EXACT} exact matches`, () => {
  const r = resolve({ cuisines, radiusKm: 8, within: { Uzbek: places(FEW_EXACT), Afghan: places(4) } });
  assert.equal(r.secondary, null);
});

test("exact-wider tier uses places within the wider radius and reports the nearest", () => {
  const r = resolve({ cuisines, radiusKm: 8, within: { Uzbek: [], Afghan: places(2) }, wider: places(1, 14) });
  assert.equal(r.tier, "exact-wider");
  assert.equal(r.widerKm, 20);
  assert.equal(r.nearestKm, 14);
  assert.equal(r.primary.cuisine, "Uzbek");
  assert.equal(r.secondary.cuisine, "Afghan");
});

test("places beyond the wider radius are ignored", () => {
  const r = resolve({ cuisines, radiusKm: 2, within: { Uzbek: [], Afghan: [] }, wider: places(1, 9) });
  assert.equal(r.widerKm, 5);
  assert.equal(r.tier, "none");
});

test("fallback tier picks the first similar cuisine that has results", () => {
  const r = resolve({ cuisines, radiusKm: 8, within: { Uzbek: [], Afghan: [], Turkish: places(2) } });
  assert.equal(r.tier, "fallback");
  assert.equal(r.primary.cuisine, "Turkish");
  assert.equal(r.secondary, null);
});

test("none tier when nothing is found", () => {
  const r = resolve({ cuisines, radiusKm: 8, within: { Uzbek: [] } });
  assert.deepEqual([r.tier, r.primary, r.secondary], ["none", null, null]);
});

test("wider radius is 2.5x, capped at 25 km", () => {
  assert.equal(widerRadius(2), 5);
  assert.equal(widerRadius(8), 20);
  assert.equal(widerRadius(15), 25);
  assert.equal(widerRadius(25), 25);
});

test("at the maximum radius there is no wider rung", () => {
  const r = resolve({ cuisines, radiusKm: 25, within: { Uzbek: [], Afghan: [] }, wider: places(1, 10) });
  assert.equal(r.tier, "none");
});
