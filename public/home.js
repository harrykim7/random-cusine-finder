import { addBasemap, hydrateIcons, icons, rollDice, wait, radiusControl, getRadius, REGION_GROUPS, getRegionGroup, inRegion, getPassport } from "./ui.js";

const $ = (id) => document.getElementById(id);
hydrateIcons();
radiusControl(document.getElementById("radius-home"), () => refreshInventory());

const countries = await fetch("data/countries.json").then((r) => r.json());
$("country-count").textContent = `${countries.length} countries`;

let loc = null; // { lat, lng, label }
try { loc = JSON.parse(localStorage.getItem("loc")); } catch {}

// Shared links land here as index.html?country=GE when no location is saved yet:
// once a location is set we spin straight to that country.
const preselect = countries.find((c) => c.code === new URLSearchParams(location.search).get("country")) ?? null;

// ---- Status caption ----
function setStatus(text, state = "") {
  $("loc-status").textContent = text;
  $("map-caption").className = "map-caption" + (state ? " is-" + state : "");
}

// ---- Map picker ----
const map = L.map("picker-map", { zoomControl: true }).setView(loc ? [loc.lat, loc.lng] : [25, 10], loc ? 12 : 2);
addBasemap(map);
const youIcon = L.divIcon({ className: "", html: '<div class="you-marker"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
let pin = null;

function setLoc(lat, lng, label, { fly = true } = {}) {
  loc = { lat, lng, label };
  localStorage.setItem("loc", JSON.stringify(loc));
  if (pin) pin.setLatLng([lat, lng]); else pin = L.marker([lat, lng], { icon: youIcon }).addTo(map);
  if (fly) map.flyTo([lat, lng], Math.max(map.getZoom(), 12), { duration: 0.8 });
  setStatus(label, "set");
  refreshInventory();
  if (pendingSpin && label !== "Dropped pin") { pendingSpin = false; spin(preselect); }
}
let pendingSpin = false;

map.on("click", async (e) => {
  const { lat, lng } = e.latlng;
  setLoc(lat, lng, "Dropped pin", { fly: false });
  pin.bindPopup("Finding place…", { closeButton: false, className: "place-popup", offset: [0, -6] }).openPopup();
  try {
    const qs = new URLSearchParams({ lat: lat.toFixed(5), lon: lng.toFixed(5), lang: "en" });
    const f = (await fetch("https://photon.komoot.io/reverse?" + qs).then((r) => r.json())).features?.[0];
    const p = f?.properties ?? {};
    const parts = [p.district || p.locality, p.city || p.county || (p.type === "city" ? p.name : null), p.country];
    const name = [...new Set(parts.filter(Boolean))].join(", ");
    if (loc.lat !== lat) return; // a newer click or search replaced this pin
    if (name) {
      setLoc(lat, lng, name, { fly: false });
      input.value = name; // keep the search box and the pin in agreement
      pin.setPopupContent(name);
    } else {
      pin.setPopupContent("Unknown place");
    }
  } catch {
    if (loc.lat === lat) pin.setPopupContent("Couldn't look up this place");
  }
});

// ---- Autocomplete ----
const input = $("loc-input"), list = $("suggestions");

/** Turns a Photon GeoJSON feature into { lat, lng, primary, secondary, full, country }. */
function photonToResult(f) {
  const p = f.properties || {};
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  const primary = p.name || street || p.city || p.county || p.state || p.country || "Unnamed place";
  const parts = [primary, p.name && street ? street : null, p.district, p.city, p.city ? null : p.county, p.state, p.country];
  const seen = new Set();
  const uniq = parts.filter((x) => x && !seen.has(x) && seen.add(x));
  return {
    lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0],
    primary, secondary: uniq.slice(1).join(", "), full: uniq.join(", "), country: p.country
  };
}
let timer, results = [], active = -1, seq = 0;

function closeList() { list.hidden = true; input.setAttribute("aria-expanded", "false"); active = -1; }
function highlight() {
  [...list.children].forEach((li, i) => li.classList.toggle("active", i === active));
  list.children[active]?.scrollIntoView({ block: "nearest" });
}
function choose(i) {
  const r = results[i]; if (!r) return;
  input.value = r.full; // the full selected address, which is also what "Near …" shows
  setLoc(r.lat, r.lng, r.full);
  pin.closePopup();
  closeList();
  input.blur();
}

input.addEventListener("input", () => {
  clearTimeout(timer);
  const q = input.value.trim();
  if (q.length < 2) return closeList();
  timer = setTimeout(async () => {
    const mine = ++seq;
    try {
      // Photon (komoot) is built for search-as-you-type; Nominatim's policy forbids autocomplete.
      const qs = new URLSearchParams({ q, limit: "6", lang: "en" });
      if (loc) { qs.set("lat", loc.lat.toFixed(3)); qs.set("lon", loc.lng.toFixed(3)); } // bias toward the current area
      const data = await fetch("https://photon.komoot.io/api/?" + qs).then((r) => r.json());
      if (mine !== seq) return;
      results = (data.features ?? []).map(photonToResult);
      list.innerHTML = "";
      if (!results.length) list.innerHTML = '<li class="empty">No matches found</li>';
      results.forEach((r, i) => {
        const li = document.createElement("li");
        li.setAttribute("role", "option");
        const p = document.createElement("span"); p.className = "primary"; p.textContent = r.primary;
        const s = document.createElement("span"); s.className = "secondary"; s.textContent = r.secondary;
        li.append(p, s);
        li.addEventListener("mousedown", (e) => { e.preventDefault(); choose(i); });
        list.append(li);
      });
      list.hidden = false; input.setAttribute("aria-expanded", "true"); active = -1;
    } catch { closeList(); }
  }, 300);
});

input.addEventListener("keydown", (e) => {
  if (list.hidden) return;
  if (e.key === "ArrowDown") { active = Math.min(active + 1, results.length - 1); highlight(); e.preventDefault(); }
  else if (e.key === "ArrowUp") { active = Math.max(active - 1, 0); highlight(); e.preventDefault(); }
  else if (e.key === "Enter") { choose(active >= 0 ? active : 0); e.preventDefault(); }
  else if (e.key === "Escape") closeList();
});
input.addEventListener("blur", closeList);

$("use-gps").addEventListener("click", () => {
  setStatus("Finding you…");
  navigator.geolocation?.getCurrentPosition(
    (p) => { input.value = ""; setLoc(p.coords.latitude, p.coords.longitude, "Your current location"); pin.closePopup(); },
    () => setStatus("Location unavailable. Search or drop a pin instead.", "warning")
  );
});

// ---- Local cuisine inventory ----
// One cached server request lists which cuisines exist near the chosen location.
let nearby = null; // Set of cuisine names present nearby, or null if unknown
let invTimer = 0, invSeq = 0;
const guaranteed = $("guaranteed");
guaranteed.checked = localStorage.getItem("guaranteed") === "1";
guaranteed.addEventListener("change", () => localStorage.setItem("guaranteed", guaranteed.checked ? "1" : "0"));

/** Countries whose own cuisine, or their first fallback, has a place nearby. */
function guaranteedPool() {
  const first = (c) => { const s = c.similar?.[0]; return typeof s === "string" ? s : s?.cuisine; };
  return countries.filter((c) => nearby.has(c.cuisine) || (first(c) && nearby.has(first(c))));
}

function refreshInventory() {
  clearTimeout(invTimer);
  if (!loc) return;
  invTimer = setTimeout(async () => {
    const mine = ++invSeq, box = $("inventory"), count = $("inventory-count");
    const km = getRadius();
    box.hidden = false;
    box.classList.add("is-loading");
    count.textContent = `Checking what's within ${km} km…`;
    try {
      const qs = new URLSearchParams({ lat: loc.lat, lng: loc.lng, radiusKm: km });
      const inv = await fetch("/api/inventory?" + qs).then((r) => r.json());
      if (mine !== invSeq) return;
      if (!inv.available) { box.hidden = true; nearby = null; return; }
      nearby = new Set(inv.cuisines);
      const exact = countries.filter((c) => nearby.has(c.cuisine)).length;
      const pool = guaranteedPool().length;
      count.innerHTML = "";
      const strong = document.createElement("strong");
      strong.textContent = `${exact} of ${countries.length}`;
      count.append(strong, ` cuisines have a restaurant within ${km} km.`);
      guaranteed.disabled = pool === 0;
      guaranteed.closest(".switch").title = `${pool} countries have their cuisine or its closest match nearby`;
      box.classList.remove("is-loading");
    } catch {
      if (mine === invSeq) { box.hidden = true; nearby = null; }
    }
  }, 250);
}

// ---- Passport ----
{
  const stamps = getPassport().map((e) => ({ ...e, country: countries.find((c) => c.code === e.code) })).filter((e) => e.country);
  if (stamps.length) {
    $("passport").hidden = false;
    $("passport-count").textContent = `${stamps.length} of ${countries.length} countries`;
    const pmap = L.map("passport-map", {
      zoomControl: false, attributionControl: false, dragging: false, scrollWheelZoom: false,
      doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, worldCopyJump: true
    }).setView([25, 15], 0);
    addBasemap(pmap);
    const bounds = [];
    for (const s of stamps) {
      L.circleMarker(s.country.center, { radius: 5, color: "#fff", weight: 1.5, fillColor: "#b5401d", fillOpacity: 1 })
        .addTo(pmap).bindTooltip(`${s.country.flag} ${s.country.name}`);
      bounds.push(s.country.center);
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = "results.html?country=" + s.code;
      a.textContent = `${s.country.flag} ${s.country.name}`;
      a.title = `Ate this on ${s.date}`;
      li.append(a);
      $("passport-list").append(li);
    }
    pmap.fitBounds(bounds, { padding: [24, 24], maxZoom: 3 });
  }
}

// ---- Region filter ----
{
  const select = $("region");
  select.append(new Option("Anywhere", ""));
  for (const g of Object.keys(REGION_GROUPS)) select.append(new Option(g, g));
  select.value = getRegionGroup();
  select.addEventListener("change", () => localStorage.setItem("regionGroup", select.value));
}

// ---- Spin ----
const spinBtn = $("spin"), reveal = $("reveal");

function showCountry(c) {
  reveal.innerHTML = "";
  const f = document.createElement("span"); f.className = "flag"; f.textContent = c.flag;
  const n = document.createElement("span"); n.className = "name"; n.textContent = c.name;
  reveal.append(f, n);
}

async function spin(forced = null) {
  if (!loc) {
    setStatus("Set a location first", "warning");
    input.focus();
    return;
  }
  spinBtn.disabled = true;
  reveal.classList.remove("settled");

  let base = inRegion(countries);
  if (guaranteed.checked && nearby && !guaranteed.disabled) base = base.filter((c) => guaranteedPool().includes(c));
  if (!forced && !base.length) {
    setStatus(`Nothing nearby in ${getRegionGroup()}: try another region or turn off Guaranteed`, "warning");
    spinBtn.disabled = false;
    return;
  }
  const pool = base.length > 1 ? base.filter((c) => c.code !== localStorage.getItem("last")) : base;
  const pick = forced ?? pool[Math.floor(Math.random() * pool.length)];

  // Slot-machine shuffle that decelerates, running alongside the dice roll.
  const dice = rollDice(spinBtn);
  const steps = 16;
  for (let i = 0; i < steps; i++) {
    showCountry(countries[Math.floor(Math.random() * countries.length)]);
    await wait(40 + Math.pow(i / steps, 2.2) * 220);
  }
  await dice;
  showCountry(pick);
  reveal.classList.add("settled");
  localStorage.setItem("last", pick.code);

  await wait(900);
  location.href = "results.html?country=" + pick.code; // location stays in localStorage, not the URL
}
spinBtn.addEventListener("click", () => spin());

// Restore the saved location (done last, once everything setLoc touches exists).
if (loc) setLoc(loc.lat, loc.lng, loc.label, { fly: false });

if (preselect) {
  if (loc) spin(preselect);
  else {
    pendingSpin = true;
    showCountry(preselect);
    const note = document.createElement("span");
    note.className = "reveal-note";
    note.textContent = "Set your location to see restaurants for this pick.";
    reveal.append(note);
  }
}

// Re-enable the button if the user comes back via the browser's back button.
addEventListener("pageshow", () => { spinBtn.disabled = false; });
