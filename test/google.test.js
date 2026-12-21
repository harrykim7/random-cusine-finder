import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { googleSearch, toGooglePlace, takeGoogleBudget, dailyLimit } from "../lib/google.js";
import { searchRestaurants } from "../lib/search.js";

const realFetch = globalThis.fetch;
const env = { ...process.env };
let calls;

// Mocks Google Text Search: `byCuisine` maps the cuisine word in the query to places [name, dLat].
function mockGoogle(byCuisine, status = 200) {
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /places\.googleapis\.com/, "tests must not reach other hosts");
    const body = JSON.parse(init.body);
    calls.push(body);
    const list = byCuisine[body.textQuery.replace(" restaurant", "")] ?? [];
    return new Response(JSON.stringify({ places: list.map(([name, d]) => ({
      displayName: { text: name }, formattedAddress: name + " St",
      location: { latitude: 49.28 + d, longitude: -123.12 }, googleMapsUri: "https://maps.google.com/?cid=" + name
    })) }), { status });
  };
}

beforeEach(() => {
  calls = [];
  delete process.env.GEOAPIFY_API_KEY;
  delete process.env.KV_REST_API_URL; delete process.env.UPSTASH_REDIS_REST_URL;
  process.env.GOOGLE_PLACES_KEY = "test-key";
  process.env.GOOGLE_DAILY_LIMIT = "1000";
});
afterEach(() => { globalThis.fetch = realFetch; process.env = { ...env }; });

test("googleSearch asks for free-tier fields only and maps places", async () => {
  mockGoogle({ Korean: [["Seoul House", 0.001]] });
  let headers;
  const inner = globalThis.fetch;
  globalThis.fetch = async (u, i) => { headers = i.headers; return inner(u, i); };
  const places = await googleSearch(49.28, -123.12, "Korean", 8);
  assert.equal(places.length, 1);
  assert.deepEqual(Object.keys(places[0]).sort(), ["address", "hours", "lat", "lng", "name", "rating", "source", "url"]);
  assert.equal(places[0].source, "google");
  assert.ok(!/rating|opening/i.test(headers["X-Goog-FieldMask"]), "rating and hours would use a pricier tier");
  assert.equal(calls[0].locationBias.circle.radius, 8000);
});

test("googleSearch throws on API errors", async () => {
  mockGoogle({}, 403);
  await assert.rejects(googleSearch(1, 1, "Korean", 8), /403/);
});

test("toGooglePlace tolerates a missing Maps link", () => {
  const p = toGooglePlace({ displayName: { text: "X" }, location: { latitude: 1, longitude: 2 } });
  assert.equal(p.url, null);
  assert.equal(p.address, "");
});

test("daily budget: counts calls, stops at the limit, and 0 disables Google", async () => {
  process.env.GOOGLE_DAILY_LIMIT = "2";
  const day = new Date("2031-01-01T12:00:00Z");
  assert.equal(await takeGoogleBudget(day), true);
  assert.equal(await takeGoogleBudget(day), true);
  assert.equal(await takeGoogleBudget(day), false);
  assert.equal(await takeGoogleBudget(new Date("2031-01-02T00:00:01Z")), true, "a new day starts a new count");
  process.env.GOOGLE_DAILY_LIMIT = "0";
  assert.equal(await takeGoogleBudget(new Date("2031-02-01")), false);
  process.env.GOOGLE_DAILY_LIMIT = "abc";
  assert.equal(dailyLimit(), 150);
});

test("one Google call covers the exact cuisine, and results are split by radius", async () => {
  mockGoogle({ Korean: [["Near A", 0.005], ["Near B", 0.01], ["Near C", 0.02], ["Far D", 0.12]] });
  const r = await searchRestaurants({ lat: 49.28, lng: -123.12, cuisines: ["Korean", "Japanese"], radiusKm: 3 });
  assert.equal(calls.length, 1);
  assert.equal(r.tier, "exact");
  assert.deepEqual(r.primary.places.map((p) => p.name), ["Near A", "Near B", "Near C"]);
  assert.equal(r.secondary, null);
  assert.equal(calls[0].locationBias.circle.radius, 7500, "biased to the wider radius");
});

test("exact-wider tier when only a far place matches", async () => {
  mockGoogle({ Korean: [["Far D", 0.05]], Japanese: [] }); // about 5.5 km away
  const r = await searchRestaurants({ lat: 49.28, lng: -123.12, cuisines: ["Korean", "Japanese"], radiusKm: 3 });
  assert.equal(r.tier, "exact-wider");
  assert.equal(r.primary.places[0].name, "Far D");
});

test("fallback cuisines are only asked for when exact matches are few", async () => {
  mockGoogle({ Uzbek: [], Afghan: [], Turkish: [["Istanbul Grill", 0.01]] });
  const r = await searchRestaurants({ lat: 49.28, lng: -123.12, cuisines: ["Uzbek", "Afghan", "Turkish"], radiusKm: 5 });
  assert.deepEqual(calls.map((c) => c.textQuery), ["Uzbek restaurant", "Afghan restaurant", "Turkish restaurant"]);
  assert.equal(r.tier, "fallback");
  assert.equal(r.primary.cuisine, "Turkish");
});

test("a failing Google call falls through to the other sources", async () => {
  // Google fails; with no Geoapify key the Nominatim path runs, so mock that host too.
  globalThis.fetch = async (url) => {
    if (String(url).includes("googleapis")) return new Response("{}", { status: 500 });
    assert.match(String(url), /nominatim/);
    return new Response(JSON.stringify([{ category: "amenity", type: "restaurant", name: "OSM Place", lat: "49.281", lon: "-123.12", display_name: "OSM Place", osm_type: "node", osm_id: 1 }]));
  };
  const r = await searchRestaurants({ lat: 49.28, lng: -123.12, cuisines: ["Korean"], radiusKm: 5 });
  assert.equal(r.primary.places[0].name, "OSM Place");
});

test("Google is skipped entirely once the daily budget is spent", async () => {
  process.env.GOOGLE_DAILY_LIMIT = "0";
  globalThis.fetch = async (url) => {
    assert.doesNotMatch(String(url), /googleapis/);
    return new Response("[]");
  };
  const r = await searchRestaurants({ lat: 10.5, lng: 20.5, cuisines: ["Korean"], radiusKm: 5 }); // fresh area: nothing cached
  assert.equal(r.tier, "none");
});
