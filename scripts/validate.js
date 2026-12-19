// Validates public/data/countries.json.
//   npm run validate            schema + Wikipedia titles
//   npm run validate -- --offline   schema only (no network)
//   node scripts/validate.js other.json   validate another file
import { readFile } from "node:fs/promises";

const file = process.argv.find((a) => a.endsWith(".json")) ?? new URL("../public/data/countries.json", import.meta.url);
const offline = process.argv.includes("--offline");
const errors = [];
const warn = [];
const err = (where, msg) => errors.push(`${where}: ${msg}`);

const isText = (v) => typeof v === "string" && v.trim().length > 0;
const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
const flagOf = (code) => [...code].map((ch) => String.fromCodePoint(0x1f1e6 + ch.charCodeAt(0) - 65)).join("");
// Generic buckets and regional cuisines that are valid fallbacks without a country entry.
const BUCKETS = new Set(["Asian", "European", "Mediterranean", "Latin American", "Middle Eastern", "African",
  "Caribbean", "West African", "Eritrean", "Tex-Mex", "Hawaiian", "British", "Balkan"]);

const countries = JSON.parse(await readFile(file, "utf8"));
if (!Array.isArray(countries)) { console.error("countries.json must be an array"); process.exit(1); }

const own = new Set(countries.map((c) => c.cuisine));
const seen = new Set();
for (const [i, c] of countries.entries()) {
  const at = c?.code ?? `#${i}`;
  for (const k of ["code", "name", "flag", "cuisine", "region", "cuisineWiki", "flavors", "fact"]) {
    if (!isText(c[k])) err(at, `missing or empty "${k}"`);
  }
  if (typeof c.code === "string") {
    if (!/^[A-Z]{2}$/.test(c.code)) err(at, "code must be two upper-case letters");
    else {
      const name = regionNames.of(c.code);
      if (!name || name === c.code) err(at, "not an ISO 3166-1 alpha-2 code");
      if (c.flag !== flagOf(c.code)) err(at, "flag does not match code");
    }
    if (seen.has(c.code)) err(at, "duplicate code");
    seen.add(c.code);
  }
  const [clat, clng] = Array.isArray(c.center) ? c.center : [];
  if (!(Math.abs(clat) <= 90 && Math.abs(clng) <= 180)) err(at, "center must be [lat, lng]");
  if (!Array.isArray(c.staples) || !c.staples.length || !c.staples.every(isText)) err(at, "staples must be a non-empty list of strings");
  if (!Array.isArray(c.aliases) || !c.aliases.length || !c.aliases.every(isText)) err(at, "aliases must be a non-empty list of strings");
  else if (c.aliases.some((a) => a !== a.toLowerCase())) err(at, "aliases must be lower case");

  if (!Array.isArray(c.similar) || !c.similar.length || c.similar.length > 3) err(at, "similar must list 1-3 cuisines");
  else for (const s of c.similar) {
    if (!s || !isText(s.cuisine) || !Array.isArray(s.sharedDishes) || !s.sharedDishes.every(isText)) {
      err(at, `similar entry must be { cuisine, sharedDishes[] }: ${JSON.stringify(s)}`);
    } else if (!own.has(s.cuisine) && !BUCKETS.has(s.cuisine)) {
      err(at, `similar cuisine "${s.cuisine}" is not a known cuisine`);
    } else if (s.cuisine === c.cuisine) err(at, "a cuisine cannot be its own fallback");
  }

  if (!Array.isArray(c.dishes) || c.dishes.length !== 5) err(at, "must have exactly 5 dishes");
  else {
    if (!c.dishes.some((d) => d.vegetarian === true)) err(at, "needs at least one vegetarian dish");
    for (const d of c.dishes) {
      for (const k of ["name", "wiki", "description"]) if (!isText(d?.[k])) err(`${at} / ${d?.name ?? "?"}`, `dish missing "${k}"`);
      if ("vegetarian" in (d ?? {}) && typeof d.vegetarian !== "boolean") err(`${at} / ${d.name}`, "vegetarian must be true/false");
    }
  }
}

if (!offline && !errors.length) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const titles = new Map(); // title -> where it is used
  for (const c of countries) {
    titles.set(c.cuisineWiki, `${c.code} cuisine`);
    for (const d of c.dishes) titles.set(d.wiki, `${c.code} / ${d.name}`);
  }
  // Wikimedia asks API clients to identify themselves and to back off on 429.
  const UA = "random-cuisine-validate/1.0 (https://github.com/harrykim7/random-cusine-finder)";
  let done = 0;
  for (const [title, where] of titles) {
    let r, tries = 0;
    for (;;) {
      r = await fetch("https://en.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(title.replace(/ /g, "_")),
        { headers: { "User-Agent": UA, "Api-User-Agent": UA }, signal: AbortSignal.timeout(15000) }).catch((e) => ({ ok: false, status: e.name }));
      if (r.status !== 429 || ++tries > 6) break;
      const wait = Number(r.headers?.get("retry-after")) * 1000 || 5000 * tries;
      process.stdout.write(`\n  rate limited, waiting ${Math.round(wait / 1000)} s`);
      await sleep(wait);
    }
    if (!r.ok) err(where, `Wikipedia title "${title}" returned ${r.status}`);
    else {
      const j = await r.json();
      if (j.type === "disambiguation") err(where, `Wikipedia title "${title}" is a disambiguation page`);
      else if (!j.thumbnail) warn.push(`${where}: "${title}" has no image`);
    }
    if (++done % 25 === 0 || done === titles.size) process.stdout.write(`\r  ${done}/${titles.size} titles checked`);
    await sleep(500);
  }
  process.stdout.write("\n");
}

for (const w of warn) console.log("warn ", w);
for (const e of errors) console.error("error", e);
const dishes = countries.reduce((n, c) => n + (c.dishes?.length ?? 0), 0);
console.log(`${countries.length} countries, ${dishes} dishes: ${errors.length ? errors.length + " error(s)" : "OK"}${offline ? " (offline: Wikipedia not checked)" : ""}`);
process.exit(errors.length ? 1 : 0);
