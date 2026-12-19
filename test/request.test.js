import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRequest, MAX_CUISINES, RADIUS } from "../api/restaurants.js";
import { cleanEvent } from "../api/event.js";

const parse = (qs) => parseRequest(new URLSearchParams(qs));

test("valid request is canonicalised", () => {
  const r = parse("lat=49.28&lng=-123.12&cuisines=french, belgian ,EUROPEAN&radiusKm=5");
  assert.deepEqual(r, { lat: 49.28, lng: -123.12, cuisines: ["French", "Belgian", "European"], radiusKm: 5 });
});

test("lat and lng are required numbers", () => {
  assert.ok(parse("lng=1&cuisines=French").error);
  assert.ok(parse("lat=abc&lng=1&cuisines=French").error);
  assert.ok(parse("lat=&lng=1&cuisines=French").error, "empty lat is not 0");
});

test("lat/lng are clamped to valid ranges", () => {
  const r = parse("lat=999&lng=-999&cuisines=French");
  assert.equal(r.lat, 90);
  assert.equal(r.lng, -180);
});

test("cuisines: required, known, at most MAX_CUISINES, de-duplicated", () => {
  assert.ok(parse("lat=1&lng=1").error);
  assert.match(parse("lat=1&lng=1&cuisines=Klingon").error, /Unknown cuisine/);
  const many = Array(MAX_CUISINES + 1).fill("French").join(",");
  assert.match(parse(`lat=1&lng=1&cuisines=${many}`).error, /At most/);
  assert.deepEqual(parse("lat=1&lng=1&cuisines=French,french").cuisines, ["French"]);
});

test("radiusKm is clamped and defaults to 8", () => {
  assert.equal(parse("lat=1&lng=1&cuisines=French").radiusKm, RADIUS.default);
  assert.equal(parse("lat=1&lng=1&cuisines=French&radiusKm=99").radiusKm, RADIUS.max);
  assert.equal(parse("lat=1&lng=1&cuisines=French&radiusKm=0").radiusKm, RADIUS.min);
  assert.equal(parse("lat=1&lng=1&cuisines=French&radiusKm=nope").radiusKm, RADIUS.default);
});

test("usage events keep only whitelisted fields", () => {
  const e = cleanEvent({ country: "UZ", matchedCuisine: "afghan", tier: "fallback", resultCount: 2, radiusKm: 8, guaranteed: true, lat: 49.2, address: "x" }, 0);
  assert.deepEqual(e, { country: "UZ", matchedCuisine: "Afghan", tier: "fallback", resultCount: 2, radiusKm: 8, guaranteed: true, timestamp: "1970-01-01T00:00:00.000Z" });
  assert.equal(cleanEvent({ country: "XX", tier: "none", resultCount: 0, radiusKm: 8 }), null);
  assert.equal(cleanEvent({ country: "UZ", tier: "maybe", resultCount: 0, radiusKm: 8 }), null);
  assert.equal(cleanEvent({ country: "UZ", tier: "none", resultCount: 0, radiusKm: 99 }), null);
});
