import { isOpenAt } from "./hours.js";
import { addBasemap, hydrateIcons, icons, rollDice, radiusControl, getRadius, inRegion } from "./ui.js";

const $ = (id) => document.getElementById(id);
hydrateIcons();

// The URL carries only the country, so shared links never expose anyone's location.
// The location itself lives in localStorage ("loc"), set on the home page.
const params = new URLSearchParams(location.search);
const countries = await fetch("data/countries.json").then((r) => r.json());
const country = countries.find((c) => c.code === params.get("country"));
let stored = null;
try { stored = JSON.parse(localStorage.getItem("loc")); } catch {}
const lat = Number(stored?.lat), lng = Number(stored?.lng);

if (!country) {
  location.replace("index.html");
  throw new Error("unknown country");
}
if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
  // Opened from a shared link without a saved location: pick a location first, then land here.
  location.replace("index.html?country=" + encodeURIComponent(country.code));
  throw new Error("no location");
}
// Strip anything but the country from older links (they used to include lat/lng/place).
if ([...params.keys()].some((k) => k !== "country")) history.replaceState(null, "", "?country=" + country.code);

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const wikiUrl = (t) => "https://en.wikipedia.org/wiki/" + encodeURIComponent(t.replace(/ /g, "_"));
const linkTo = (text, href) => {
  const a = el("a", "text-link");
  a.href = href; a.target = "_blank"; a.rel = "noopener";
  a.append(text);
  a.insertAdjacentHTML("beforeend", icons.arrowUpRight);
  return a;
};

document.title = `${country.name} · Random Cuisine`;

// ---- Map ----
const map = L.map("map", { zoomControl: false }).setView([lat, lng], 13);
L.control.zoom({ position: "bottomleft" }).addTo(map);
addBasemap(map);
L.marker([lat, lng], {
  icon: L.divIcon({ className: "", html: '<div class="you-marker"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }),
  keyboard: false, zIndexOffset: -100
}).addTo(map).bindTooltip("You", { direction: "top", offset: [0, -8] });

// ---- Hero ----
const hero = $("hero");
const heroMain = el("div", "hero-main");
const eyebrow = el("p", "eyebrow");
eyebrow.append(el("span", "flag", country.flag), country.region);
heroMain.append(
  eyebrow,
  el("h1", "display", country.name),
  el("p", "subtitle", `${country.cuisine} cuisine`)
);
const place = stored?.label;
if (place) {
  const near = el("p", "near");
  near.insertAdjacentHTML("afterbegin", icons.pin);
  const text = el("span", "near-text", `Near ${place}`);
  text.title = place; // full address on hover if it gets clamped to two lines
  near.append(text);
  heroMain.append(near);
}
hero.append(heroMain);

// Locator map (country outlined): the image Wikidata lists as the country's locator map,
// served by Wikimedia Commons. It is decorative, so a failed load simply removes it.
if (country.locator) {
  const fig = el("a", "hero-locator");
  fig.href = wikiUrl(country.name);
  fig.target = "_blank"; fig.rel = "noopener";
  fig.title = `${country.name} on Wikipedia`;
  const img = new Image();
  img.alt = `Map showing where ${country.name} is`;
  img.decoding = "async";
  img.onerror = () => fig.remove();
  img.src = "https://commons.wikimedia.org/wiki/Special:FilePath/" + encodeURIComponent(country.locator) + "?width=360";
  fig.append(img);
  hero.append(fig);
}

// ---- At a glance ----
for (const [k, v] of [["Flavor", country.flavors], ["Staples", country.staples.join(", ")], ["Did you know", country.fact]]) {
  const row = el("div");
  row.append(el("dt", "eyebrow", k), el("dd", "", v));
  $("facts").append(row);
}
// Fallback cuisines: [{ cuisine, sharedDishes }]; older data used plain strings.
const similar = (country.similar ?? []).map((s) => (typeof s === "string" ? { cuisine: s, sharedDishes: [] } : s));
similar.forEach((s) => {
  const tag = el("span", "tag", s.cuisine);
  if (s.sharedDishes?.length) tag.title = "Also serves " + s.sharedDishes.join(", ");
  $("similar").append(tag);
});
const cl = $("cuisine-link");
cl.href = wikiUrl(country.cuisineWiki);
cl.textContent = `Read about ${country.cuisine} cuisine`;
cl.insertAdjacentHTML("beforeend", icons.arrowUpRight);

// ---- Dishes ----
const vegCount = country.dishes.filter((d) => d.vegetarian).length;
$("dish-count").textContent = `${country.dishes.length} dishes${vegCount ? ` · ${vegCount} vegetarian` : ""}`;

for (const d of country.dishes) {
  const card = el("article", d.vegetarian ? "dish is-veg" : "dish");
  const media = el("div", "dish-media");
  const body = el("div", "dish-body");
  const title = el("div", "dish-title");
  title.append(el("h3", "", d.name));
  if (d.vegetarian) {
    const tag = el("span", "tag tag-veg");
    tag.insertAdjacentHTML("afterbegin", icons.leaf);
    tag.append("Vegetarian");
    title.append(tag);
  }
  const extract = el("p", "dish-extract");
  const links = el("div", "dish-links");
  const recipe = linkTo("Find a recipe", "https://duckduckgo.com/?q=" + encodeURIComponent(`${d.name} ${country.cuisine} recipe`));
  recipe.classList.add("dish-recipe"); // shown only when nothing is nearby
  links.append(linkTo("Read on Wikipedia", wikiUrl(d.wiki)), recipe);
  body.append(title, el("p", "dish-desc", d.description), extract, links);
  card.append(media, body);
  $("dishes").append(card);

  const empty = () => { media.classList.add("is-empty"); media.innerHTML = icons.plate; };
  fetch("https://en.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(d.wiki.replace(/ /g, "_")))
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((s) => {
      const src = s.originalimage?.source && s.originalimage.width <= 1600 ? s.originalimage.source : s.thumbnail?.source;
      if (src) {
        const img = new Image();
        img.alt = d.name;
        img.onload = () => media.classList.add("is-loaded");
        img.onerror = empty;
        img.src = src;
        media.append(img);
      } else empty();
      if (s.extract) extract.textContent = s.extract;
      else extract.remove();
    })
    .catch(() => { empty(); extract.remove(); });
}

// Vegetarian-only filter (saved across pages)
{
  const btn = $("veg-only"), list = $("dishes");
  const set = (on) => {
    btn.setAttribute("aria-pressed", String(on));
    list.classList.toggle("is-veg-only", on);
    localStorage.setItem("vegOnly", on ? "1" : "0");
  };
  if (vegCount && vegCount < country.dishes.length) {
    btn.hidden = false;
    set(localStorage.getItem("vegOnly") === "1");
    btn.addEventListener("click", () => set(btn.getAttribute("aria-pressed") !== "true"));
  }
}

// ---- Restaurants ----
const notice = $("notice");
const rows = [], markers = [];
let activeIdx = -1;

function setActive(i, { pan = false, scroll = false } = {}) {
  if (activeIdx >= 0) {
    rows[activeIdx].classList.remove("is-active");
    markers[activeIdx].getElement()?.querySelector(".pin")?.classList.remove("is-active");
  }
  activeIdx = i;
  rows[i].classList.add("is-active");
  markers[i].getElement()?.querySelector(".pin")?.classList.add("is-active");
  markers[i].setZIndexOffset(1000);
  markers.forEach((m, j) => j !== i && m.setZIndexOffset(0));
  if (pan) map.flyTo(markers[i].getLatLng(), Math.max(map.getZoom(), 15), { duration: 0.6 });
  if (scroll) rows[i].scrollIntoView({ behavior: "smooth", block: "center" });
}

// Drop the trailing country (and postcode) from long addresses: everything is local anyway.
const shortAddr = (a) => {
  const parts = (a || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 3) parts.pop();
  return parts.join(", ").replace(/,\s*[A-Z]{2}\s+[A-Z0-9]{3}\s?[A-Z0-9]{3}$/, "");
};

function addPlace(p, { alt = false } = {}) {
  const i = rows.length, n = i + 1;
  // Google Maps place page: a free search link (no API key) that opens the store's info card.
  const gmaps = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent([p.name, p.address].filter(Boolean).join(", "));
  p = { ...p, address: shortAddr(p.address) };
  const m = L.marker([p.lat, p.lng], {
    icon: L.divIcon({ className: "", html: `<div class="pin${alt ? " is-alt" : ""}">${n}</div>`, iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -16] }),
    title: p.name, riseOnHover: true
  }).addTo(map);

  const pop = el("div");
  pop.append(el("div", "popup-name", p.name), el("div", "popup-meta", [p.address, `${p.distanceKm} km away`].filter(Boolean).join(" · ")));
  const popLinks = el("div", "popup-links");
  popLinks.append(linkTo("Google Maps", gmaps), linkTo("Directions", `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`));
  pop.append(popLinks);
  m.bindPopup(pop, { closeButton: false });
  m.on("click", () => setActive(i, { scroll: true }));
  markers.push(m);

  const li = el("li");
  const row = el("button", "place");
  row.type = "button";
  const info = el("span");
  info.append(el("span", "place-name", p.name));
  const open = p.hours ? isOpenAt(p.hours) : null; // null: no or unparsable hours, so no badge
  if (open !== null) {
    const badge = el("span", open ? "tag tag-open" : "tag tag-closed", open ? "Open now" : "Closed now");
    badge.title = p.hours;
    info.querySelector(".place-name").append(" ", badge);
  }
  if (p.address) info.append(el("span", "place-addr", p.address));
  row.append(el("span", "place-num", String(n).padStart(2, "0")), info, el("span", "place-dist", `${p.distanceKm} km`));
  row.addEventListener("click", () => { setActive(i, { pan: true }); m.openPopup(); });
  row.addEventListener("mouseenter", () => m.getElement()?.querySelector(".pin")?.classList.add("is-active"));
  row.addEventListener("mouseleave", () => i !== activeIdx && m.getElement()?.querySelector(".pin")?.classList.remove("is-active"));
  const more = el("a", "place-gmaps");
  more.href = gmaps; more.target = "_blank"; more.rel = "noopener";
  more.setAttribute("aria-label", `${p.name} on Google Maps`);
  more.insertAdjacentHTML("afterbegin", icons.pin);
  more.append("View on Google Maps");
  more.insertAdjacentHTML("beforeend", icons.arrowUpRight);
  li.className = "place-item";
  li.append(row, more);
  $("places").append(li);
  rows.push(row);
  return [p.lat, p.lng];
}

const listFormat = new Intl.ListFormat("en", { style: "long", type: "conjunction" });

function renderResult(res) {
  const km = `${res.radiusKm} km`;
  $("dishes").classList.toggle("show-recipes", !res.primary);
  if (!res.primary) {
    notice.className = "notice";
    notice.textContent = res.widerKm > res.radiusKm
      ? `No ${country.cuisine} restaurants within ${res.widerKm} km, and no close matches within ${km}. Try a wider distance, or cook one of these dishes at home: each has a recipe link below.`
      : `No ${country.cuisine} restaurants or close matches within ${km}. Try another location, or cook one of these dishes at home: each has a recipe link below.`;
    $("place-count").textContent = "";
    return;
  }
  const p = res.primary;
  const messages = {
    exact: `${country.cuisine} restaurants within ${km}, nearest first.`,
    "exact-wider": `No ${country.cuisine} restaurants within ${km}. The nearest is ${res.nearestKm} km away.`,
    fallback: `No ${country.cuisine} restaurants within ${km}, so here are ${p.cuisine} ones instead.`
  };
  const shared = (c) => similar.find((s) => s.cuisine === c)?.sharedDishes ?? [];
  const sharedLine = (c) => (shared(c).length ? ` Look for ${listFormat.format(shared(c))}.` : "");
  notice.className = res.tier === "exact" ? "notice" : "notice is-fallback";
  notice.textContent = messages[res.tier] + (res.tier === "fallback" ? sharedLine(p.cuisine) : "");

  const bounds = L.latLngBounds([[lat, lng]]);
  p.places.forEach((pl) => bounds.extend(addPlace(pl)));
  if (res.secondary) {
    const head = el("li", "places-subhead");
    head.append(el("span", "eyebrow", "Also nearby"), el("span", "places-subhead-name", res.secondary.cuisine));
    $("places").append(head);
    res.secondary.places.slice(0, 5).forEach((pl) => bounds.extend(addPlace(pl, { alt: true })));
  }
  if ([p, res.secondary].some((g) => g?.places.some((pl) => pl.source === "google"))) {
    $("places").append(el("li", "places-credit", "Restaurant search by Google Maps"));
  }
  $("place-count").textContent = `${rows.length} ${rows.length === 1 ? "place" : "places"}`;
  map.fitBounds(bounds, { padding: [48, 48], maxZoom: 15 });
}

// One anonymous event per results page (first search only): no coordinates or addresses.
let logged = false;
function logEvent(res) {
  if (logged) return;
  logged = true;
  const body = JSON.stringify({
    country: country.code,
    matchedCuisine: res.primary?.cuisine ?? null,
    tier: res.tier,
    resultCount: (res.primary?.places.length ?? 0) + (res.secondary?.places.length ?? 0),
    radiusKm: res.radiusKm,
    guaranteed: localStorage.getItem("guaranteed") === "1"
  });
  fetch("/api/event", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
}

let searchSeq = 0;
async function runSearch() {
  const mine = ++searchSeq;
  markers.forEach((m) => map.removeLayer(m));
  markers.length = 0; rows.length = 0; activeIdx = -1;
  $("places").replaceChildren();
  $("place-count").textContent = "";
  notice.className = "notice is-loading";
  notice.innerHTML = '<span class="spinner" aria-hidden="true"></span>Finding restaurants near you…';
  try {
    const order = [country.cuisine, ...similar.map((s) => s.cuisine)];
    const qs = new URLSearchParams({ lat, lng, radiusKm: getRadius(), cuisines: order.join(",") });
    const r = await fetch("/api/restaurants?" + qs);
    if (!r.ok) throw new Error((await r.json()).error || "Search failed");
    const res = await r.json();
    if (mine === searchSeq) { renderResult(res); logEvent(res); }
  } catch {
    if (mine !== searchSeq) return;
    notice.className = "notice is-fallback";
    notice.textContent = "Restaurant search is unavailable right now. Please try again in a moment.";
  }
}
radiusControl($("radius-results"), runSearch);
runSearch();

// ---- Resizable sidebar ----
{
  const panel = $("panel"), handle = $("resizer");
  const MIN = 320, STEP = 24;
  const max = () => Math.round(window.innerWidth * 0.7);
  const isNarrow = () => matchMedia("(max-width: 800px)").matches;
  let width = Number(localStorage.getItem("panelWidth")) || 500;
  let frame = 0;

  const apply = (w, { save = false } = {}) => {
    width = Math.round(Math.min(max(), Math.max(MIN, w)));
    panel.style.setProperty("--panel-width", width + "px");
    handle.setAttribute("aria-valuenow", String(width));
    handle.setAttribute("aria-valuemin", String(MIN));
    handle.setAttribute("aria-valuemax", String(max()));
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => map.invalidateSize({ pan: false }));
    if (save) localStorage.setItem("panelWidth", String(width));
  };
  apply(width);

  handle.addEventListener("pointerdown", (e) => {
    if (isNarrow()) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    handle.classList.add("is-dragging");
    document.body.classList.add("is-resizing");
  });
  handle.addEventListener("pointermove", (e) => {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    apply(window.innerWidth - e.clientX); // the panel sits on the right edge
  });
  const end = (e) => {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    handle.releasePointerCapture(e.pointerId);
    handle.classList.remove("is-dragging");
    document.body.classList.remove("is-resizing");
    apply(width, { save: true });
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);

  handle.addEventListener("keydown", (e) => {
    const moves = { ArrowLeft: STEP, ArrowRight: -STEP, Home: max(), End: -Infinity };
    if (!(e.key in moves)) return;
    e.preventDefault();
    apply(e.key === "Home" ? max() : width + moves[e.key], { save: true });
  });
  addEventListener("resize", () => { if (!isNarrow()) apply(width); });
}

// ---- Spin again ----
const again = $("again");
again.addEventListener("click", async () => {
  again.disabled = true;
  $("panel-body").classList.add("is-leaving");
  const regional = inRegion(countries).filter((c) => c.code !== country.code);
  const pool = regional.length ? regional : countries.filter((c) => c.code !== country.code);
  const pick = pool[Math.floor(Math.random() * pool.length)];
  localStorage.setItem("last", pick.code);
  await rollDice(again);
  location.search = "?country=" + pick.code;
});
addEventListener("pageshow", () => { again.disabled = false; $("panel-body").classList.remove("is-leaving"); });
