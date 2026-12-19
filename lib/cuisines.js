// Cuisine catalogue derived from public/data/countries.json (the single source of truth).
import countries from "../public/data/countries.json" with { type: "json" };

export { countries };

const canonical = new Map(); // lower-case name -> canonical name
for (const c of countries) {
  for (const name of [c.cuisine, ...c.similar]) canonical.set(name.toLowerCase(), name);
}

/** Every cuisine name the app knows (each country's cuisine plus its fallbacks). */
export const KNOWN_CUISINES = [...new Set(canonical.values())];

/** Returns the canonical spelling of a known cuisine, or null. */
export function canonicalCuisine(name) {
  return canonical.get(String(name).trim().toLowerCase()) ?? null;
}
