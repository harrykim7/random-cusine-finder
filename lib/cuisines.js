// Cuisine catalogue derived from public/data/countries.json (the single source of truth).
import countries from "../public/data/countries.json" with { type: "json" };

export { countries };

/** A country's fallback cuisines as [{ cuisine, sharedDishes }] (accepts the old string form too). */
export function similarOf(country) {
  return (country.similar ?? []).map((s) => (typeof s === "string" ? { cuisine: s, sharedDishes: [] } : s));
}

const canonical = new Map(); // lower-case name -> canonical name
for (const c of countries) {
  for (const name of [c.cuisine, ...similarOf(c).map((s) => s.cuisine)]) canonical.set(name.toLowerCase(), name);
}

/** Every cuisine name the app knows (each country's cuisine plus its fallbacks). */
export const KNOWN_CUISINES = [...new Set(canonical.values())];

/** Returns the canonical spelling of a known cuisine, or null. */
export function canonicalCuisine(name) {
  return canonical.get(String(name).trim().toLowerCase()) ?? null;
}

// ---- Geoapify categories (https://apidocs.geoapify.com/docs/places/#categories) ----
const GEO_CATEGORIES = new Set(("afghan african american arab argentinian asian austrian balkan barbecue bavarian beef_bowl belgian bolivian brazilian burger caribbean chicken chili chinese croatian cuban curry czech danish dumpling ethiopian european filipino fish fish_and_chips french friture georgian german greek hawaiian hungarian indian indonesian international irish italian jamaican japanese kebab korean latin_american lebanese malay malaysian mediterranean mexican moroccan nepalese noodle oriental pakistani persian peruvian pita pizza portuguese ramen regional russian sandwich seafood soup spanish steak_house sushi swedish syrian tacos taiwanese tapas tex-mex thai turkish ukrainian uzbek vietnamese western wings").split(" "));
const GEO_ALIASES = {
  "middle eastern": ["arab", "lebanese", "syrian", "persian", "turkish"],
  "west african": ["african"], "eritrean": ["ethiopian", "african"],
  "tex-mex": ["tex-mex", "mexican"],
  "british": ["fish_and_chips"], "balkan": ["balkan", "croatian"]
};

/** Geoapify category ids (without the "catering.restaurant." prefix) for a cuisine. */
export function geoCategoryIds(cuisine) {
  const key = cuisine.toLowerCase();
  const ids = GEO_ALIASES[key] ?? [key.replace(/\s+/g, "_")];
  return ids.filter((i) => GEO_CATEGORIES.has(i));
}

/** Comma-separated Geoapify categories for a cuisine, or null if it has none. */
export function geoCategories(cuisine) {
  const ok = geoCategoryIds(cuisine);
  return ok.length ? ok.map((i) => "catering.restaurant." + i).join(",") : null;
}
