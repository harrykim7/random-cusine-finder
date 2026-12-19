const $ = (id) => document.getElementById(id);
const countries = await fetch("data/countries.json").then((r) => r.json());

let loc = null; // { lat, lng, label }
try { loc = JSON.parse(localStorage.getItem("loc")); } catch {}

// ---- Map picker ----
const map = L.map("picker-map").setView(loc ? [loc.lat, loc.lng] : [20, 0], loc ? 11 : 2);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19, attribution: "&copy; OpenStreetMap contributors"
}).addTo(map);
let pin = null;

function setLoc(lat, lng, label, { fly = true } = {}) {
  loc = { lat, lng, label };
  localStorage.setItem("loc", JSON.stringify(loc));
  if (pin) pin.setLatLng([lat, lng]); else pin = L.marker([lat, lng]).addTo(map);
  if (fly) map.setView([lat, lng], Math.max(map.getZoom(), 11));
  $("loc-status").textContent = "📍 " + label;
}
if (loc) setLoc(loc.lat, loc.lng, loc.label, { fly: false });

map.on("click", async (e) => {
  const { lat, lng } = e.latlng;
  setLoc(lat, lng, "Dropped pin", { fly: false });
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&lat=${lat}&lon=${lng}`).then((r) => r.json());
    const a = r.address || {};
    const name = [a.city || a.town || a.village || a.county, a.state, a.country].filter(Boolean).join(", ");
    if (name && loc.lat === lat) setLoc(lat, lng, name, { fly: false });
  } catch {}
});

// ---- Autocomplete ----
const input = $("loc-input"), list = $("suggestions");
let timer, results = [], active = -1, seq = 0;

function closeList() { list.hidden = true; input.setAttribute("aria-expanded", "false"); active = -1; }
function highlight() { [...list.children].forEach((li, i) => li.classList.toggle("active", i === active)); }
function choose(i) {
  const r = results[i]; if (!r) return;
  input.value = r.short;
  setLoc(r.lat, r.lng, r.label);
  closeList();
}

input.addEventListener("input", () => {
  clearTimeout(timer);
  const q = input.value.trim();
  if (q.length < 2) return closeList();
  timer = setTimeout(async () => {
    const mine = ++seq;
    try {
      const data = await fetch("https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&addressdetails=1&q=" + encodeURIComponent(q)).then((r) => r.json());
      if (mine !== seq) return; // stale response
      results = data.map((d) => ({
        lat: +d.lat, lng: +d.lon, label: d.display_name,
        short: d.display_name.split(",").slice(0, 2).join(",").trim()
      }));
      list.innerHTML = "";
      if (!results.length) { list.innerHTML = '<li class="none">No matches</li>'; }
      results.forEach((r, i) => {
        const li = document.createElement("li");
        li.setAttribute("role", "option");
        li.textContent = r.label;
        li.addEventListener("mousedown", (e) => { e.preventDefault(); choose(i); });
        list.append(li);
      });
      list.hidden = false; input.setAttribute("aria-expanded", "true"); active = -1;
    } catch { closeList(); }
  }, 350);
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
  $("loc-status").textContent = "Finding you…";
  navigator.geolocation?.getCurrentPosition(
    (p) => { input.value = ""; setLoc(p.coords.latitude, p.coords.longitude, "Your current location"); },
    () => { $("loc-status").textContent = "Couldn't get your location. Search or click the map instead."; }
  );
});

// ---- Spin ----
$("spin").addEventListener("click", async () => {
  if (!loc) { $("loc-status").textContent = "⚠️ Choose a location first (search, GPS, or click the map)."; $("location").scrollIntoView({ behavior: "smooth" }); return; }
  $("spin").disabled = true;
  const pool = countries.filter((c) => c.code !== localStorage.getItem("last"));
  const pick = pool[Math.floor(Math.random() * pool.length)];
  const slot = $("slot");
  const end = Date.now() + 1400;
  while (Date.now() < end) {
    slot.textContent = countries[Math.floor(Math.random() * countries.length)].flag;
    await new Promise((r) => setTimeout(r, 80));
  }
  slot.textContent = pick.flag + " " + pick.name + "!";
  localStorage.setItem("last", pick.code);
  await new Promise((r) => setTimeout(r, 700));
  const q = new URLSearchParams({ country: pick.code, lat: loc.lat, lng: loc.lng, place: loc.label });
  location.href = "results.html?" + q;
});
