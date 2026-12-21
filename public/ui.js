// Shared UI helpers: icons, dice, map tiles.

// Basemap: OpenFreeMap "Positron" vector style (free, no key), rendered via MapLibre inside Leaflet.
// Falls back to standard OSM raster tiles if MapLibre didn't load.
export function addBasemap(map) {
  const attribution = '<a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
  if (L.maplibreGL) {
    L.maplibreGL({ style: "https://tiles.openfreemap.org/styles/positron", attribution }).addTo(map);
  } else {
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap contributors" }).addTo(map);
  }
}

/** Replaces <span data-icon="name"> and <span data-dice> placeholders, keeping their classes. */
export function hydrateIcons(root = document) {
  root.querySelectorAll("[data-icon], [data-dice]").forEach((ph) => {
    const tpl = document.createElement("template");
    tpl.innerHTML = ph.hasAttribute("data-dice") ? diceIcon(5) : icons[ph.dataset.icon];
    const node = tpl.content.firstElementChild;
    ph.classList.forEach((c) => node.classList.add(c));
    ph.replaceWith(node);
  });
}

const svg = (body, extra = "") =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${body}</svg>`;

export const icons = {
  arrowLeft: svg('<path d="M19 12H5M11 18l-6-6 6-6"/>'),
  arrowUpRight: svg('<path d="M7 17 17 7M8 7h9v9"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/>'),
  locate: svg('<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/><circle cx="12" cy="12" r="7"/>'),
  pin: svg('<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/>'),
  leaf: svg('<path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14Z"/><path d="M5 19 13 11"/>'),
  plate: svg('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/>')
};

// ---- Dice ----
const PIPS = {
  1: [[12, 12]],
  2: [[8.5, 8.5], [15.5, 15.5]],
  3: [[8, 8], [12, 12], [16, 16]],
  4: [[8.5, 8.5], [15.5, 8.5], [8.5, 15.5], [15.5, 15.5]],
  5: [[8, 8], [16, 8], [12, 12], [8, 16], [16, 16]],
  6: [[8.5, 7.5], [15.5, 7.5], [8.5, 12], [15.5, 12], [8.5, 16.5], [15.5, 16.5]]
};
const pips = (face) => PIPS[face].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.55" fill="currentColor" stroke="none"/>`).join("");

export function diceIcon(face = 5) {
  return svg(`<rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><g class="pips">${pips(face)}</g>`, 'class="dice"');
}

const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Rolls the dice inside `button`, resolving once the animation finishes. */
export function rollDice(button) {
  const die = button.querySelector(".dice");
  if (!die) return Promise.resolve();
  const group = die.querySelector(".pips");
  const duration = reduceMotion() ? 0 : 760;
  die.classList.remove("rolling");
  void die.getBoundingClientRect(); // restart animation
  die.classList.add("rolling");
  let last = 0;
  const swap = () => {
    let f; do { f = 1 + Math.floor(Math.random() * 6); } while (f === last);
    last = f; group.innerHTML = pips(f);
  };
  const timer = setInterval(swap, 95);
  return new Promise((resolve) => setTimeout(() => {
    clearInterval(timer); swap();
    die.classList.remove("rolling");
    resolve();
  }, duration));
}

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Search distance ----
export const RADIUS = { min: 1, max: 25, default: 8 };
export function getRadius() {
  const v = Math.round(Number(localStorage.getItem("radiusKm")));
  return v >= RADIUS.min && v <= RADIUS.max ? v : RADIUS.default;
}

/**
 * Renders a distance slider (1-25 km) into `host`. The label follows the thumb while dragging;
 * the value is saved and onChange(km) fires when the thumb is released (or a key is pressed).
 */
export function radiusControl(host, onChange = () => {}) {
  const wrap = document.createElement("div");
  wrap.className = "slider";
  const input = document.createElement("input");
  input.type = "range";
  input.min = RADIUS.min; input.max = RADIUS.max; input.step = 1;
  input.setAttribute("aria-label", "Search distance in kilometres");
  const out = document.createElement("output");
  out.className = "slider-value";
  const paint = () => {
    out.textContent = `${input.value} km`;
    input.setAttribute("aria-valuetext", `${input.value} kilometres`);
    input.style.setProperty("--fill", ((input.value - RADIUS.min) / (RADIUS.max - RADIUS.min)) * 100 + "%");
  };
  input.value = getRadius();
  paint();
  input.addEventListener("input", paint);
  input.addEventListener("change", () => {
    const km = Number(input.value);
    if (km === getRadius()) return;
    localStorage.setItem("radiusKm", String(km));
    onChange(km);
  });
  wrap.append(input, out);
  host.replaceChildren(wrap);
}

// ---- Region filter ----
// Broad groups over the dataset's finer "region" values.
export const REGION_GROUPS = {
  Africa: ["East Africa", "West Africa", "North Africa", "Southern Africa"],
  Americas: ["North America", "Central America", "South America", "Caribbean"],
  Asia: ["East Asia", "Southeast Asia", "South Asia", "Central Asia"],
  Europe: ["Europe", "Eastern Europe"],
  "Middle East & Caucasus": ["Middle East", "Eurasia", "Caucasus"],
  Oceania: ["Oceania"]
};
export function getRegionGroup() {
  const g = localStorage.getItem("regionGroup");
  return g && g in REGION_GROUPS ? g : "";
}
/** Countries in the saved region group (all countries when no group is chosen). */
export function inRegion(countries, group = getRegionGroup()) {
  return group ? countries.filter((c) => REGION_GROUPS[group].includes(c.region)) : countries;
}
